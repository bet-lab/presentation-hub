#!/usr/bin/env bash
# 설치한 허브를 원격 origin 의 main 에 맞춘다. install.sh --auto-update 가 건 타이머가 부르고, 손으로도 돌린다.
#
#   ops/linux/update.sh --name <이름>
#
# 도는 허브의 체크아웃 C 에는 손대지 않는다. 옆 폴더 C.next 에서 새 판을 빌드해 따로 띄워 본 뒤, 서비스를 내리고 C 를 C.previous 로,
# C.next 를 C 로 이름을 바꿔 새 판의 install.sh 로 다시 띄운다. 새 판이 제대로 뜨지 않으면 이름을 되돌려 앞 판을 띄운다. 물러난
# C.previous 는 다음 업데이트가 C.next 로 다시 쓴다. C 의 경로가 그대로라 캐시와 데이터도 그대로 이어진다.
# 새 판이 없으면 아무 말 없이 0 으로 끝난다. 바꾸지 못하면 까닭을 내고 1 로 끝난다.
#
# 상태 폴더의 update/ 에 남기는 것: failed(쓰지 못한 커밋과 까닭), deferred(미룬 횟수), pending(바꾸는 중인 두 커밋), 마지막 빌드와
# 설치의 기록.
set -eu

# 사용자 systemd 의 환경에 이 값이 있어도 새로 설치하는 서비스에 들어가지 않게 한다
unset HUB_WRITER_HOOK_PROOF
export GIT_TERMINAL_PROMPT=0

here=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source-path=SCRIPTDIR source=platform.sh
. "$here/platform.sh"
# shellcheck source-path=SCRIPTDIR source=../shared/common.sh
. "$here/../shared/common.sh"

name=''
while [ $# -gt 0 ]; do
	case "$1" in
	--name) [ $# -ge 2 ] || fail '--name 의 값이 빠졌다'; name=$2; shift 2 ;;
	*) fail "모르는 인자: $1 (--name)" ;;
	esac
done
[ -n "$name" ] || fail '--name 이 필요하다'
check_name "$name"

node_cmd=${HUB_NODE:-$(command -v node || true)}
[ -n "$node_cmd" ] || fail 'node 를 찾지 못했다. HUB_NODE 에 그 경로를 준다'
definition=$(definition_of "$name")
state=$(state_of "$name")
record="$state/service.json"
[ -f "$record" ] || fail "설치 기록이 없다($record). 먼저 install.sh 로 설치한다"
manager_ready
take_lock "$state"

# 설치할 때의 값. 값마다 한 줄이고, 빈 값이 끝에 와도 줄 수가 맞게 마지막에 한 줄을 더 낸다
values=$("$node_cmd" -e '
	const s = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
	for (const key of ["port", "httpsPort", "checkout", "content", "syncRemote", "mediaStore", "node", "pnpm", "git", "tailscale", "hookProof"]) {
		console.log(s[key] ?? "");
	}
	console.log("-");
' -- "$record")
{
	read -r port
	read -r https_port
	IFS= read -r checkout
	IFS= read -r content
	IFS= read -r sync_remote
	IFS= read -r media_store
	IFS= read -r node
	IFS= read -r pnpm
	IFS= read -r git
	IFS= read -r tailscale
	read -r hook_proof
} <<< "$values"
[ -n "$checkout" ] || fail '설치 기록에 체크아웃의 자리가 없다(이전 판의 기록). install.sh 를 한 번 다시 돌린다'
[ "$hook_proof" != true ] || fail '훅 진단값을 받아 설치한 서비스다. 진단값은 기록해 두지 않으므로 install.sh 를 손으로 다시 돌린다'
[ -x "$node" ] || fail "설치할 때의 Node 가 없다($node). install.sh 를 다시 돌린다"
if [ -n "$git" ]; then
	PATH="$(dirname "$git"):$PATH"
	export PATH
fi

target="http://127.0.0.1:$port"
next="$checkout.next"
previous="$checkout.previous"
work="$state/update"
# C.next 가 빌드와 시험을 마친 커밋
built="$next/.git/presentation-hub-built"
auto=0
if auto_update_set; then auto=1; fi
install_args=(--name "$name" --port "$port" --https-port "$https_port" --checkout "$checkout" --content "$content")
if [ -n "$sync_remote" ]; then install_args+=(--sync-remote "$sync_remote"); fi
if [ -n "$media_store" ]; then install_args+=(--media-store "$media_store"); fi
if [ "$auto" = 1 ]; then install_args+=(--auto-update); fi
# 빌드하는 동안 허브와 그 기기의 다른 작업이 느려지지 않게 한다
low=(nice -n 15)
if command -v ionice >/dev/null; then low=(ionice -c 3 -t "${low[@]}"); fi

# 이 기기의 훅을 돌리지 않고, 정리를 뒤에 남겨 두지 않는다. 남으면 이름을 바꾼 폴더에 계속 쓴다
quiet_git() { git -c core.hooksPath=/dev/null -c gc.autoDetach=false -c maintenance.autoDetach=false "$@"; }
head_of() { git -C "$1" rev-parse HEAD; }
short() { printf '%.9s' "$1"; }
# 받는 자리에 폴더가 있으면 mv 는 그 안으로 옮긴다
move() { [ ! -e "$2" ] && mv "$1" "$2"; }
# 전원이 끊겨도 이름만 바뀌고 내용은 빈 파일이 남지 않게, 그 자리의 디스크에 다 쓴다. 이 옵션이 없는 기기에서는 넘어간다
flush() { sync -f "$1" 2>/dev/null || true; }

failed_commit() { head -n 1 "$work/failed" 2>/dev/null || true; }
note_failure() { printf '%s\n%s\n' "$to" "$1" > "$work/failed"; }
# 새 판이 쓸 만하지 않다. 도는 허브는 아직 건드리지 않았다
give_up() {
	note_failure "$1"
	fail "새 판 $(short "$to") 으로 바꾸지 않는다. 도는 허브는 그대로다. $1"
}

# ---------- 바꾸고 되돌리기 ----------

# 지금 C 에 있는 판을 띄운다. install.sh 가 서비스와 Serve, HTTPS 응답까지 확인한다. 실패한 까닭은 install.log 의 끝에 있다
bring_up() {
	HUB_LOCK_OWNER=$$ HUB_NODE="$node" HUB_PNPM="$pnpm" HUB_TAILSCALE="$tailscale" \
		bash "$checkout/ops/linux/install.sh" "${install_args[@]}" --built > "$work/install.log" 2>&1 || return 1
	cat "$work/install.log"
}

# 바꾸기 전에 읽히던 덱이 새 판에서도 읽히는지 본다. 아니면 까닭을 내고 실패한다. 화면은 장면을 하나도 빌드하지 못해도 200 이므로
# 장면이 빌드됐는지와, 덱에 없던 「없는 장면」이 생겼는지도 견준다
decks_kept() {
	curl -fs --max-time 300 "$target/decks.json" > "$work/decks.after" || { echo "새 판이 덱 목록을 내지 않는다($target/decks.json)"; return 1; }
	"$node" -e '
		const { existsSync, readFileSync } = require("node:fs");
		const { join } = require("node:path");
		const [beforeFile, afterFile, content] = process.argv.slice(1);
		const read = (file) => JSON.parse(readFileSync(file, "utf8"));
		const stop = (reason) => { console.log(reason); process.exit(1); };
		const missing = (deck) => (deck.warnings ?? []).some(({ rule }) => rule === "unknown-scene");
		let before = { decks: [] };
		// 바꾸기 전에 이미 답하지 않던 허브면 견줄 것이 없다
		try { before = read(beforeFile); } catch {}
		let after = {};
		try { after = read(afterFile); } catch {}
		if (!Array.isArray(after.decks) || !Array.isArray(after.unreadable)) stop("새 판의 덱 목록을 알아보지 못했다");
		if (before.generation && !after.generation) stop("새 판이 장면을 빌드하지 못한다");
		const now = new Map(after.decks.map((deck) => [deck.id, deck]));
		const unreadable = new Set(after.unreadable.map(({ id }) => id));
		const lost = [];
		for (const deck of before.decks) {
			const next = now.get(deck.id);
			// 그사이 사람이 지웠거나 동기화로 사라진 덱은 새 판의 잘못이 아니다
			if (next ? missing(next) && !missing(deck) : unreadable.has(deck.id) || existsSync(join(content, "decks", deck.id, "deck.json"))) lost.push(deck.id);
		}
		if (lost.length > 0) stop("새 판에서 열리지 않는 덱이 있다: " + lost.join(", "));
	' -- "$work/decks.before" "$work/decks.after" "$content" || return 1
}

# C 에 새 판이 들어간 뒤의 일. 잘 뜨면 끝내고 아니면 앞 판으로 되돌린다
finish() {
	local reason
	if ! bring_up; then roll_back "$(tail -n 5 "$work/install.log")"; fi
	if ! reason=$(decks_kept); then roll_back "$reason"; fi
	rm -f "$work/pending" "$work/failed" "$work/deferred"
	echo "새 판으로 바꿨다: $(short "$from") → $(short "$to")"
}

roll_back() {
	# 되돌리다 끊겨도 다음 회차가 이 커밋을 다시 띄우지 않게 먼저 적는다
	note_failure "$1"
	echo "새 판 $(short "$to") 이 제대로 뜨지 않아 앞 판으로 되돌린다. $1" >&2
	restore || by_hand
	fail "앞 판 $(short "$from") 으로 되돌렸다. $(short "$to") 은 다시 시도하지 않는다. 까닭: $work/failed"
}

# 물러난 폴더가 있으면 C 로 되돌리고, C 에 있는 판을 띄운다
restore() {
	if update_owned "$previous"; then
		(service_pause) || return 1
		if [ -e "$checkout" ]; then move "$checkout" "$next" || return 1; fi
		move "$previous" "$checkout" || return 1
	fi
	bring_up || return 1
	rm -f "$work/pending"
}

# 되돌리지도 못했다. pending 이 남아 있어 다음 회차가 다시 해 본다
by_hand() {
	{
		tail -n 5 "$work/install.log" 2>/dev/null || true
		echo '앞 판을 띄우지 못했다. 허브가 내려가 있을 수 있다. 까닭을 고치고 아래 명령으로 다시 띄운다'
		if update_owned "$previous"; then
			printf '  systemctl --user stop %s\n' "$(unit_of "$name")"
			if [ -e "$checkout" ]; then printf '  mv %q %q\n' "$checkout" "$next"; fi
			printf '  mv %q %q\n' "$previous" "$checkout"
		fi
		printf '  HUB_NODE=%q HUB_PNPM=%q HUB_TAILSCALE=%q' "$node" "$pnpm" "$tailscale"
		printf ' %q' "$checkout/ops/linux/install.sh" "${install_args[@]}"
		printf '\n'
	} >&2
	exit 1
}

# 앞 회차가 바꾸다 끊겼으면 마무리한다. 바꾸기 직전에 적는 pending 이 남아 있거나 C 가 없으면 끊긴 것이다
recover() {
	[ -e "$work/pending" ] || [ ! -e "$checkout" ] || return 0
	from=''
	to=''
	if [ -e "$work/pending" ]; then read -r from to < "$work/pending" || true; fi
	if [ ! -e "$checkout" ]; then
		update_owned "$previous" || fail "체크아웃이 없고 되돌릴 앞 판도 없다: $checkout"
		move "$previous" "$checkout"
	fi
	if [ -n "$to" ] && [ "$(head_of "$checkout")" = "$to" ] && [ "$(failed_commit)" != "$to" ]; then
		echo "끊긴 업데이트를 잇는다: $(short "$from") → $(short "$to")"
		finish
	else
		echo '끊긴 업데이트를 되돌리고 앞 판을 띄운다'
		restore || by_hand
	fi
	exit 0
}

# ---------- 새 판 준비 ----------

# C.next 를 C 의 이력이 든 저장소로 만든다. 이미 있으면 다시 쓴다. 여기서 실패하면 폴더가 상한 것이다
seed_next() {
	if [ ! -e "$next" ]; then
		mkdir "$next" "$next/.git" && : > "$next/.git/$UPDATE_MARK" &&
			git -c init.defaultBranch=main init -q "$next" &&
			git -C "$next" config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*' || return 1
	fi
	# 끊긴 Git 의 잠금. 이 폴더를 쓰는 것은 잠금을 쥔 이 스크립트뿐이다
	find "$next/.git" -name '*.lock' -type f -exec rm -f {} + &&
		git -C "$next" config remote.origin.url "$(git -C "$checkout" config --get remote.origin.url)" &&
		quiet_git -C "$next" fetch -q --no-tags --update-shallow "$checkout" '+HEAD:refs/presentation-hub/running'
}

# 원격의 main 을 C.next 에 받는다
fetch_next() {
	if [ -e "$previous" ]; then
		if [ -e "$next" ] || ! update_owned "$previous"; then
			fail "업데이트가 쓸 자리에 다른 폴더가 있다. 옮기거나 지운다: $previous"
		fi
		move "$previous" "$next"
	fi
	if [ -e "$next" ] && ! update_owned "$next"; then
		# 만들자마자 끊긴 빈 폴더면 치운다
		rmdir "$next/.git" 2>/dev/null || true
		rmdir "$next" 2>/dev/null || fail "업데이트가 쓸 자리에 다른 폴더가 있다. 옮기거나 지운다: $next"
	fi
	if ! seed_next; then
		rm -rf "${next:?}"
		seed_next || fail "새 판을 빌드할 폴더를 만들지 못했다: $next"
	fi
	quiet_git -C "$next" fetch -q --no-tags origin '+refs/heads/main:refs/remotes/origin/main' || fail '원격 origin 의 main 을 받지 못했다'
	to=$(git -C "$next" rev-parse refs/remotes/origin/main)
}

# 도는 허브와 상관없는 파일만 바뀌었는지
only_papers() {
	local files
	files=$(git -C "$next" -c core.quotePath=false diff --name-only --no-renames "$from" "$to") || fail '바뀐 파일을 읽지 못했다'
	! printf '%s\n' "$files" | grep -qvE '^(docs|tests|\.github)/|^[^/]+\.md$'
}

# C.next 에서 pnpm 을 돌린다. pnpm 과 빌드 도구는 PATH 의 node 로 돈다
in_next() { (cd "$next" && PATH="$(dirname "$node"):$PATH" "${low[@]}" "$pnpm" "$@"); }

# C.next 를 새 커밋에 맞춰 빌드하고 따로 띄워 본다. 이미 마친 커밋이면 그대로 쓴다
build_next() {
	local reason
	[ "$(cat "$built" 2>/dev/null || true)" != "$to" ] || return 0
	rm -f "$built"
	# 물러난 폴더에는 앞 판의 .gitignore 가 가리던 산출물이 남아 있을 수 있다
	if ! { quiet_git -C "$next" checkout -q -f --no-track -B main "$to" && quiet_git -C "$next" clean -q -ffd &&
		git -C "$next" config branch.main.remote origin && git -C "$next" config branch.main.merge refs/heads/main; }; then
		rm -rf "${next:?}"
		fail "새 판의 파일을 꺼내지 못했다. 다음 회차에 폴더를 새로 만든다: $next"
	fi
	echo "새 판을 빌드한다: $(short "$from") → $(short "$to")"
	# 내려받지 못한 것은 커밋의 잘못이 아니므로 적어 두지 않고 다음 회차에 다시 해 본다
	in_next install --frozen-lockfile --config.confirm-modules-purge=false > "$work/build.log" 2>&1 ||
		fail "의존성을 설치하지 못했다($work/build.log). 다음 회차에 다시 한다. $(tail -n 5 "$work/build.log")"
	in_next build >> "$work/build.log" 2>&1 || give_up "빌드하지 못했다($work/build.log). $(tail -n 20 "$work/build.log")"
	rm -rf "${work:?}/try"
	mkdir "$work/try"
	reason=$("${low[@]}" "$node" "$here/try-build.mjs" "$next" "$work/try" 2>&1) || give_up "따로 띄워 보니 쓸 수 없다. $reason"
	rm -rf "${work:?}/try"
	flush "$next"
	printf '%s\n' "$to" > "$built"
}

# 누가 고치는 중일 수 있으면 미룬다. 마지막 커밋이 2분 안이면 그렇게 본다. 여섯 번 미뤘으면 더 기다리지 않는다
editing() {
	local last count
	if [ "$content" = "$checkout/examples/content" ] || [ "$content" = "$checkout" ]; then return 1; fi
	last=$(git -C "$content" for-each-ref --sort=-committerdate --count=1 --format='%(committerdate:unix)' refs/heads 2>/dev/null || true)
	[ -n "$last" ] && [ $(($(date +%s) - last)) -lt 120 ] || return 1
	count=$(cat "$work/deferred" 2>/dev/null || true)
	[ "${count:-0}" -lt 6 ] || return 1
	echo $((${count:-0} + 1)) > "$work/deferred"
}

# ---------- 차례 ----------

mkdir -p "$work"
recover
auto_update_ready
from=$(head_of "$checkout")
to=$(git -C "$checkout" ls-remote origin refs/heads/main | cut -f 1)
[ -n "$to" ] || fail '원격 origin 의 main 을 읽지 못했다'
[ "$to" != "$from" ] || exit 0
[ "$to" != "$(failed_commit)" ] || fail "$(short "$to") 은 지난번에 쓰지 못해 다시 시도하지 않는다. main 이 더 나아가면 다시 본다. 까닭: $work/failed"
fetch_next
git -C "$next" merge-base --is-ancestor "$from" "$to" ||
	fail "체크아웃의 $(short "$from") 이 원격 main 의 이력에 없다. 손으로 원격에 맞춘 뒤 다시 설치한다: $checkout"
if only_papers; then exit 0; fi
want="v$(git -C "$next" show "$to:.node-version" | tr -d '[:space:]')"
have=$("$node" --version)
[ "$have" = "$want" ] ||
	fail "새 판은 Node $want 로 돈다(지금은 $have). 그 판을 깔고 체크아웃에서 git pull 한 뒤, 그 경로를 HUB_NODE 에 주고 다시 설치한다"
# 사람이 내려 둔 허브를 띄우지 않는다. 뜨다가 죽기를 되풀이하는 허브는 여기 들지 않는다
if unit_is_down "$(unit_of "$name")"; then
	echo '서비스가 내려가 있어 바꾸지 않는다'
	exit 0
fi
build_next
# 항목이 사라졌으면 더하지 않는다. 내린 뒤에 알면 허브만 멈추므로 먼저 본다
status=$(serve_status "$tailscale")
use=$(printf '%s\n' "$status" | serve_use "$node" "$https_port")
[ "$use" = "proxy $target" ] || fail "Serve 의 HTTPS 포트 $https_port 가 이 허브로 이어지지 않는다($use). 업데이트는 Serve 를 바꾸지 않는다. install.sh 를 손으로 다시 돌린다"
if editing; then
	echo '내용이 방금 바뀌었다. 고치는 중일 수 있어 다음 회차로 미룬다'
	exit 0
fi

# 여기서부터 새 판이 뜰 때까지 허브를 쓸 수 없다. 어디서 끊겨도 다음 회차의 recover 가 잇거나 되돌린다
curl -fs --max-time 60 "$target/decks.json" > "$work/decks.before" || : > "$work/decks.before"
printf '%s %s\n' "$from" "$to" > "$work/pending"
: > "$checkout/.git/$UPDATE_MARK"
flush "$work"
service_pause
if ! move "$checkout" "$previous" || ! move "$next" "$checkout"; then roll_back '폴더의 이름을 바꾸지 못했다'; fi
finish
