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
# 타이머로 도는 회차는 확인한 때와 결과, 정해 둔 까닭을 서비스의 데이터 폴더에도 적는다(shared/update-status.mjs). 허브의 화면이 읽는다.
# 상태 폴더의 update/ 에 남기는 것: failed(쓰지 못한 커밋과 까닭), tries(시작하고 끝내지 못한 커밋과 횟수), deferred(미룬 횟수),
# pending(바꾸는 중인 두 커밋), unit(바꾸기 전의 서비스 정의), 마지막 빌드와 설치의 기록.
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

# 설치할 때의 값. 값마다 한 줄이고, 빈 값이 끝에 와도 줄 수가 맞게 마지막에 한 줄을 더 낸다. bash 는 <<< 에 임시 파일을 쓰기도 해,
# 디스크가 차도 되돌릴 수 있게 파이프로 읽는다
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
} < <(printf '%s\n' "$values")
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

# 이 회차의 결과. 단계마다 그 단계에서 멈추면 남길 것을 먼저 적고, 끝날 때 한 번만 기록한다. 강제로 끝나면 앞 회차의 기록이 남는다
to=''
outcome=(failed checkout)
save_outcome() {
	local root
	# 손으로만 부르는 허브에 남기면 하루 뒤부터 확인이 멈췄다고 보인다
	[ "$auto" = 1 ] || return 0
	root=$("$node" "$here/../shared/storage-root.mjs" plan "$state" "$(legacy_plist_of "$name")" "$(label_of "$name")" "$checkout" "$content" 2>/dev/null) &&
		"$node" "$here/../shared/update-status.mjs" "$root/data" "${outcome[0]}" "${outcome[1]-}" "$to" || true
}

failed_commit() { head -n 1 "$work/failed" 2>/dev/null || true; }
note_failure() { printf '%s\n%s\n' "$to" "$1" > "$work/failed"; }
# 새 판이 쓸 만하지 않다. 도는 허브는 아직 건드리지 않았다
give_up() {
	outcome=(failed build)
	note_failure "$1"
	rm -f "$work/tries"
	fail "새 판 $(short "$to") 으로 바꾸지 않는다. 도는 허브는 그대로다. $1"
}

# 강제로 끝나면 까닭을 적지 못한다. 그래서 오래 걸리거나 허브를 내리는 일은 시작할 때 세어 두고, 세 번 시작해도 끝내지 못한 커밋은
# 쓰지 못한 것으로 본다
tries() {
	local commit='' count=0
	read -r commit count 2>/dev/null < "$work/tries" || true
	if [ "$commit" = "$to" ]; then echo "${count:-0}"; else echo 0; fi
}
exhausted() { [ "$(tries)" -ge 3 ]; }
begin() {
	! exhausted || give_up '세 번 시작했지만 끝내지 못했다. 강제로 끝났거나 메모리, 디스크, 시간이 모자랐다'
	printf '%s %s\n' "$to" $(($(tries) + 1)) > "$work/tries"
}
# 새 판의 잘못인지 알 수 없는 까닭으로 멈췄다. 세 번째가 아니면 다음 회차에 다시 해 본다
try_later() {
	! exhausted || give_up "세 번 해 봤지만 끝내지 못했다. $1"
	outcome=(waiting retry)
	fail "이번에는 끝내지 못했다. 도는 허브는 그대로이고, 다음 회차에 다시 해 본다. $1"
}
# 기록 $1 로 보아 의존성을 내려받지 못해 멈췄는지. 원격이 답하지 않은 것이라 커밋의 잘못이 아니다
offline() {
	grep -qE 'ERR_PNPM_(META_)?FETCH_(FAIL|408|429|5)|ENOTFOUND|EAI_AGAIN|ECONN(REFUSED|RESET|ABORTED)|E(NET|HOST)UNREACH|ETIMEDOUT|ERR_SOCKET|socket hang up' "$1"
}
# 종료 코드 $1 과 기록 $2 로 보아 디스크나 메모리가 모자라 멈췄는지
starved() {
	[ "$1" -gt 128 ] || grep -qE 'exit code 137|SIGKILL|out of memory|ENOMEM|ENOSPC|No space left|EDQUOT|quota exceeded' "$2"
}

# ---------- 바꾸고 되돌리기 ----------

# 체크아웃 $1 의 install.sh 를 설치할 때의 값으로 부른다. 까닭은 표준 오류의 끝에 있다
run_install() {
	local script="$1/ops/linux/install.sh"
	shift
	HUB_LOCK_OWNER=$$ HUB_NODE="$node" HUB_PNPM="$pnpm" HUB_TAILSCALE="$tailscale" bash "$script" "${install_args[@]}" --built "$@"
}
# 까닭을 고친 사람이 할 명령
install_command() {
	printf '  HUB_NODE=%q HUB_PNPM=%q HUB_TAILSCALE=%q' "$node" "$pnpm" "$tailscale"
	printf ' %q' "$checkout/ops/linux/install.sh" "${install_args[@]}"
	printf '\n'
}

# 지금 C 에 있는 판을 띄운다. install.sh 가 서비스와 Serve, HTTPS 응답까지 확인한다. 실패한 까닭은 install.log 의 끝에 있다
bring_up() {
	run_install "$checkout" > "$work/install.log" 2>&1 || return 1
	cat "$work/install.log"
}

# 이 서비스가 127.0.0.1 에서 답하는지. 다른 프로그램이 낸 답은 세지 않는다
answering() {
	local pid
	pid=$(service_pid) && [ -n "$pid" ] && listening_pids "$port" | grep -qx "$pid" &&
		curl -fs -o /dev/null --max-time 5 "$target/"
}

# 바꾸기 전에 읽히던 덱이 새 판에서도 읽히는지 본다. 아니면 까닭을 내고 실패한다. 화면은 장면을 하나도 빌드하지 못해도 200 이므로
# 장면이 빌드됐는지와, 덱마다 그리지 못하는 구간(장면이 없거나, 장면의 판이 구간보다 낮다)이 늘지 않았는지도 견준다
decks_kept() {
	curl -fs --max-time 300 "$target/decks.json" > "$work/decks.after" || { echo "새 판이 덱 목록을 내지 않는다($target/decks.json)"; return 1; }
	"$node" -e '
		const { existsSync, readFileSync } = require("node:fs");
		const { join } = require("node:path");
		const [beforeFile, afterFile, content] = process.argv.slice(1);
		const read = (file) => JSON.parse(readFileSync(file, "utf8"));
		const stop = (reason) => { console.log(reason); process.exit(1); };
		const undrawn = (deck) => (deck.warnings ?? []).filter(({ rule }) => rule === "unknown-scene" || rule === "scene-version-newer").length;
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
			if (next ? undrawn(next) > undrawn(deck) : unreadable.has(deck.id) || existsSync(join(content, "decks", deck.id, "deck.json"))) lost.push(deck.id);
		}
		if (lost.length > 0) stop("새 판에서 열리지 않는 덱이 있다: " + lost.join(", "));
	' -- "$work/decks.before" "$work/decks.after" "$content" || return 1
}

# C 에 새 판이 들어간 뒤의 일. 잘 뜨면 끝내고 아니면 앞 판으로 되돌린다
finish() {
	local reason
	if ! bring_up; then roll_back "$(tail -n 5 "$work/install.log")"; fi
	if ! reason=$(decks_kept); then roll_back "$reason"; fi
	rm -f "$work/pending" "$work/failed" "$work/tries"
	outcome=(updated)
	echo "새 판으로 바꿨다: $(short "$from") → $(short "$to")"
}

roll_back() {
	outcome=(failed rolled-back)
	# 되돌리다 끊겨도 다음 회차가 이 커밋을 다시 띄우지 않게 먼저 적는다. 디스크가 차서 적지 못해도 되돌리기는 한다
	note_failure "$1" || true
	echo "새 판 $(short "$to") 이 제대로 뜨지 않아 앞 판으로 되돌린다. $1" >&2
	restore
	[ "$(failed_commit)" = "$to" ] || outcome=(waiting retry)
	[ "$(failed_commit)" = "$to" ] ||
		fail "앞 판 $(short "$from") 으로 되돌렸다. 앞 판도 설치의 확인을 지나지 못해 새 판의 잘못으로 적지 않는다. 다음 회차에 다시 해 본다"
	rm -f "$work/tries"
	fail "앞 판 $(short "$from") 으로 되돌렸다. $(short "$to") 은 다시 시도하지 않는다. 까닭: $work/failed"
}

# 앞 판을 다시 돌게 한다. 되면 pending 을 지운다. 그래야 다음 회차가 도는 허브를 다시 띄우거나 사람이 내린 허브를 띄우지 않는다
unchecked=0
restore() {
	put_back || by_hand
	# 허브를 내리기 전에 끊겼으면 앞 판이 그대로 돌고 있다
	if ! answering && ! bring_up; then
		unchecked=1
		exhausted || rm -f "$work/failed"
		service_only || by_hand
	fi
	rm -f "$work/pending"
}

# 물러난 폴더가 있으면 C 로, 서비스 정의를 바꾸기 전의 것으로 되돌린다. install.sh 가 스스로 내리고 지운 정의는 되살리지 않는다.
# 디스크가 차서 베끼지 못하면 적어 둔 것을 옮긴다. 그것도 안 되면 앞 판을 새 판의 정의로 띄우지 않고 멈춘다
put_back() {
	update_owned "$previous" || return 0
	(service_pause) || return 1
	if [ -f "$definition" ] && [ -f "$work/unit" ] && ! cmp -s "$work/unit" "$definition"; then
		{ cp -p "$work/unit" "$definition.$$" && mv "$definition.$$" "$definition"; } ||
			{ rm -f "$definition.$$" && mv "$work/unit" "$definition"; } || return 1
	fi
	if [ -e "$checkout" ]; then move "$checkout" "$next" || return 1; fi
	move "$previous" "$checkout"
}

# 앞 판의 install.sh 가 멈췄어도 서비스는 돌게 한다. install.sh 는 매체 폴더나 HTTPS 주소처럼 허브가 뜨는 데 없어도 되는 것까지 보고,
# 하나라도 어긋나면 멈춘다. 띄웠는데 답하지 않아도 된 것으로 본다. systemd 가 계속 다시 띄우므로 다음 회차가 할 일이 없다
service_only() {
	# install.sh 가 스스로 내린 서비스에는 정의가 없다. 사람이 까닭을 고칠 때까지 띄우지 않는다
	[ -f "$definition" ] || return 1
	if unit_is_down "$(unit_of "$name")"; then
		! unsafe_to_start || return 1
		(service_register) || return 1
		(service_start) || return 1
	fi
	# 상태를 읽지 못했으면 띄우지 못한 것으로 보고 pending 을 남긴다. 지우면 다음 회차가 사람이 내린 허브로 안다
	unit_is_up "$(unit_of "$name")" || return 1
	{
		tail -n 5 "$work/install.log" || true
		echo '앞 판의 설치가 위의 까닭으로 멈춰 서비스만 띄웠다. 까닭을 고친 뒤 이 명령으로 설치를 마친다'
		install_command
	} >&2
	for _ in $(seq 1 60); do
		if answering; then return 0; fi
		sleep 1
	done
	echo "앞 판이 $target 에서 답하지 않는다. $(log_hint)" >&2
}

# 허브로 이어지는 자리가 인터넷에 열려 있거나 다른 프로그램이 그 포트를 듣는지. 서비스가 내려가 있을 때만 부른다. Serve 를 읽지 못하면
# 열리지 않은 것으로 본다. 내리기 직전에 닫힌 것을 보았고, tailscaled 가 멈췄으면 밖에서 닿지도 않는다
unsafe_to_start() {
	(serve_status "$tailscale" | serve_links "$node" "$https_port" "$port") 2>/dev/null | grep -q '^funnel ' ||
		listening_addresses "$port" | grep -qxF -e 127.0.0.1 -e 0.0.0.0 -e '*'
}

# 되돌리지도 못했다. pending 이 남아 있어 다음 회차가 다시 해 본다
by_hand() {
	outcome=(failed install)
	{
		tail -n 5 "$work/install.log" 2>/dev/null || true
		echo '앞 판을 띄우지 못했다. 허브가 내려가 있을 수 있다. 까닭을 고치고 아래 명령으로 다시 띄운다'
		if update_owned "$previous"; then
			printf '  systemctl --user stop %s\n' "$(unit_of "$name")"
			if [ -e "$checkout" ]; then printf '  mv %q %q\n' "$checkout" "$next"; fi
			printf '  mv %q %q\n' "$previous" "$checkout"
		fi
		install_command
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
	if [ -n "$to" ] && [ "$(head_of "$checkout")" = "$to" ] && [ "$(failed_commit)" != "$to" ] && ! exhausted; then
		echo "끊긴 업데이트를 잇는다: $(short "$from") → $(short "$to")"
		begin
		finish
	else
		echo '끊긴 업데이트를 되돌리고 앞 판을 띄운다'
		outcome=(waiting retry)
		restore
	fi
	exit "$unchecked"
}

# ---------- 새 판 준비 ----------

# C.next 를 C 의 이력이 든 저장소로 만든다. 이미 있으면 다시 쓴다. 여기서 실패하면 폴더가 상한 것이다
seed_next() {
	if [ ! -e "$next" ]; then
		mkdir "$next" "$next/.git" && : > "$next/.git/$UPDATE_MARK" &&
			git -c init.defaultBranch=main init -q "$next" &&
			git -C "$next" config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*' || return 1
	fi
	# 만들다 끊겨 Git 이 저장소로 알아보지 못하는 폴더면, Git 은 위쪽 폴더의 저장소를 찾아 거기에 쓴다
	[ "$(git -C "$next" rev-parse --absolute-git-dir 2>/dev/null)" = "$next/.git" ] || return 1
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
	outcome=(waiting offline)
	quiet_git -C "$next" fetch -q --no-tags origin '+refs/heads/main:refs/remotes/origin/main' || fail '원격 origin 의 main 을 받지 못했다'
	outcome=(failed checkout)
	to=$(git -C "$next" rev-parse refs/remotes/origin/main)
}

# 도는 허브와 상관없는 파일만 바뀌었는지
only_papers() {
	local files
	files=$(git -C "$next" -c core.quotePath=false diff --name-only --no-renames "$from" "$to") || fail '바뀐 파일을 읽지 못했다'
	[ "$(printf '%s\n' "$files" | grep -cvE '^(docs|tests|\.github)/|^[^/]+\.md$')" = 0 ]
}

# C.next 에서 pnpm 을 돌린다. pnpm 과 빌드 도구는 PATH 의 node 로 돈다
in_next() { (cd "$next" && PATH="$(dirname "$node"):$PATH" "${low[@]}" "$pnpm" "$@"); }

# C.next 를 새 커밋에 맞춰 빌드하고 따로 띄워 본다. 이미 마친 커밋이면 그대로 쓴다
build_next() {
	local code=0 why
	[ "$(cat "$built" 2>/dev/null || true)" != "$to" ] || return 0
	begin
	rm -f "$built"
	# 물러난 폴더에는 앞 판의 .gitignore 가 가리던 산출물이 남아 있을 수 있다
	if ! { quiet_git -C "$next" checkout -q -f --no-track -B main "$to" && quiet_git -C "$next" clean -q -ffd &&
		git -C "$next" config branch.main.remote origin && git -C "$next" config branch.main.merge refs/heads/main; }; then
		rm -rf "${next:?}"
		try_later "새 판의 파일을 꺼내지 못했다. 폴더를 지웠고 다음에 새로 만든다: $next"
	fi
	echo "새 판을 빌드한다: $(short "$from") → $(short "$to")"
	in_next install --frozen-lockfile --config.confirm-modules-purge=false > "$work/build.log" 2>&1 || code=$?
	if [ "$code" != 0 ]; then
		why="의존성을 설치하지 못했다($work/build.log). $(tail -n 5 "$work/build.log")"
		# 자원이 모자란 것도, 까닭을 알 수 없는 것도 세 번까지만 다시 해 본다
		offline "$work/build.log" || try_later "$why"
		# 내려받지 못한 것은 금방 끝나므로 세지 않는다. 원격이 답하면 이어서 한다
		rm -f "$work/tries"
		outcome=(waiting packages)
		fail "다음 회차에 다시 한다. $why"
	fi
	in_next build >> "$work/build.log" 2>&1 || code=$?
	if [ "$code" != 0 ]; then
		why="빌드하지 못했다($work/build.log). $(tail -n 20 "$work/build.log")"
		if starved "$code" "$work/build.log"; then try_later "$why"; fi
		give_up "$why"
	fi
	rm -rf "${work:?}/try"
	mkdir "$work/try"
	"${low[@]}" "$node" "$here/try-build.mjs" "$next" "$work/try" > "$work/try.log" 2>&1 || code=$?
	rm -rf "${work:?}/try"
	if [ "$code" != 0 ]; then
		why="따로 띄워 보니 쓸 수 없다. $(cat "$work/try.log")"
		if [ "$code" = 2 ] || starved "$code" "$work/try.log"; then try_later "$why"; fi
		give_up "$why"
	fi
	# 바꾸는 도중에 끊기면 다음 회차는 새 판의 이 스크립트로 잇는다. 읽히지 않는 스크립트면 아무도 되돌리지 못한다. 함께 쓰는 나머지는
	# 아래에서 새 판의 install.sh 를 불러 보면 드러난다
	why=$(bash -n "$next/ops/linux/update.sh" 2>&1) || give_up "새 판의 update.sh 를 읽지 못한다. $why"
	flush "$next"
	printf '%s\n' "$to" > "$built"
	rm -f "$work/tries"
}

# 사람이 내려 둔 허브를 띄우지 않는다. 뜨다가 죽기를 되풀이하는 허브는 여기 들지 않는다
leave_stopped() {
	unit_is_down "$(unit_of "$name")" || return 0
	outcome=(waiting stopped)
	echo '서비스가 내려가 있어 바꾸지 않는다'
	exit 0
}

# 앞 판과 새 판의 install.sh 가 지금 이 기기에서 될지 본다. 내린 뒤에 알면 허브만 멈춘다. 여기서 막히는 것은 매체 폴더, 내용의 브랜치,
# linger, Serve, HTTPS 주소, 디스크처럼 사람이 고칠 것이라 커밋의 잘못으로 적지 않는다
installable() {
	local folder
	for folder in "$checkout" "$next"; do
		run_install "$folder" --check > "$work/check.log" 2>&1 ||
			fail "지금은 이 기기에 설치할 수 없어 바꾸지 않는다. 도는 허브는 그대로다. $(tail -n 5 "$work/check.log")"
	done
}

# 까닭 $1 을 내고 화면에는 $2 로 적은 뒤 다음 회차로 미룬다. 여섯 번 미뤘으면 더 기다리지 않고 그냥 돌아온다
postpone() {
	local count
	count=$(cat "$work/deferred" 2>/dev/null || true)
	[ "${count:-0}" -lt 6 ] || return 0
	echo $((${count:-0} + 1)) > "$work/deferred"
	outcome=(waiting "$2")
	echo "$1 다음 회차로 미룬다"
	exit 0
}

# 누가 고치는 중일 수 있는지. 내용의 마지막 커밋이 2분 안이면 그렇게 본다
editing() {
	local last
	if [ "$content" = "$checkout/examples/content" ] || [ "$content" = "$checkout" ]; then return 1; fi
	last=$(git -C "$content" for-each-ref --sort=-committerdate --count=1 --format='%(committerdate:unix)' refs/heads 2>/dev/null || true)
	[ -n "$last" ] && [ $(($(date +%s) - last)) -lt 120 ]
}

# ---------- 차례 ----------

mkdir -p "$work"
trap 'save_outcome; drop_lock' EXIT
recover
auto_update_ready
from=$(head_of "$checkout")
outcome=(waiting offline)
to=$(git -C "$checkout" ls-remote origin refs/heads/main | cut -f 1)
[ -n "$to" ] || fail '원격 origin 의 main 을 읽지 못했다'
if [ "$to" = "$from" ]; then
	outcome=(current)
	exit 0
fi
outcome=(again)
[ "$to" != "$(failed_commit)" ] || fail "$(short "$to") 은 지난번에 쓰지 못해 다시 시도하지 않는다. main 이 더 나아가면 다시 본다. 까닭: $work/failed"
outcome=(failed checkout)
fetch_next
git -C "$next" merge-base --is-ancestor "$from" "$to" ||
	fail "체크아웃의 $(short "$from") 이 원격 main 의 이력에 없다. 손으로 원격에 맞춘 뒤 다시 설치한다: $checkout"
if only_papers; then
	outcome=(current)
	to=$from
	exit 0
fi
outcome=(failed node)
want="v$(git -C "$next" show "$to:.node-version" | tr -d '[:space:]')"
have=$("$node" --version)
[ "$have" = "$want" ] ||
	fail "새 판은 Node $want 로 돈다(지금은 $have). 그 판을 깔고 체크아웃에서 git pull 한 뒤, 그 경로를 HUB_NODE 에 주고 다시 설치한다"
leave_stopped
outcome=(failed build)
build_next
outcome=(failed install)
installable
if editing; then postpone '내용이 방금 바뀌었다. 고치는 중일 수 있어' editing; fi
# 바꾼 뒤에 견줄 덱의 목록. 이미 답하지 않는 허브면 견줄 것이 없다. 답하는데 목록만 받지 못했으면, 견주지 않고 바꾸는 대신 미룬다
if ! curl -fs --max-time 60 "$target/decks.json" > "$work/decks.before"; then
	: > "$work/decks.before"
	if answering; then postpone '도는 허브의 덱 목록을 받지 못해 바꾼 뒤에 견줄 것이 없다.' retry; fi
fi
# 빌드하는 몇 분 사이에 사람이 허브를 내렸거나 체크아웃을 고쳤을 수 있다
leave_stopped
outcome=(failed checkout)
auto_update_ready
outcome=(waiting retry)
[ "$(head_of "$checkout")" = "$from" ] || fail "빌드하는 사이에 체크아웃의 커밋이 바뀌었다. 다음 회차에 다시 본다: $checkout"

# 여기서부터 새 판이 뜰 때까지 허브를 쓸 수 없다. 어디서 끊겨도 다음 회차의 recover 가 잇거나 되돌린다
cp -p "$definition" "$work/unit"
begin
rm -f "$work/deferred"
printf '%s %s\n' "$from" "$to" > "$work/pending"
: > "$checkout/.git/$UPDATE_MARK"
flush "$work"
service_pause
if ! move "$checkout" "$previous" || ! move "$next" "$checkout"; then
	restore
	fail "폴더의 이름을 바꾸지 못해 앞 판 $(short "$from") 을 다시 띄웠다. 다음 회차에 다시 해 본다"
fi
finish
