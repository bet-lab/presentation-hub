#!/usr/bin/env bash
# 허브를 macOS 사용자 LaunchAgent 로 띄우고, 테일넷 전용 HTTPS 주소(Tailscale Serve)에 잇는다.
#
#   ops/macos/install.sh --name <이름> --port <포트> --https-port <포트> [--checkout <경로>] [--content <경로>]
#     [--sync-remote <원격 이름> [--media-store <경로>]] [--dry-run]
#
# 하는 일: 체크아웃의 Node 판 확인 → Serve 의 HTTPS 포트가 비었는지 확인 → pnpm install·build → plist 를 쓰고
# launchctl bootstrap → 그 HTTPS 포트 하나만 Serve 에 더함 → 프로세스와 HTTPS 응답을 확인하고 주소를 낸다.
# 같은 이름으로 다시 돌리면 서비스를 새 빌드로 다시 띄운다. 기존 Serve 설정은 지우거나 초기화하지 않는다.
# --dry-run 은 확인만 하고, 바꿀 일을 'would:' 줄로, 훅 진단값을 뺀 plist 를 그 뒤에 낸다. 아무것도 바꾸지 않는다.
# 바꿔 끼우기(시험): HUB_NODE(서비스가 실행할 node), HUB_PNPM, HUB_TAILSCALE. pnpm 이 스크립트를 돌릴 때 NODE 에 자기 실행 파일을 넣으므로 이름에 HUB_ 를 붙인다.
set +ax
set -eu

# 관리자가 별도로 확인한 값이다. 빌드, 시스템 명령, 셸 추적에는 넘기지 않는다.
unset writer_hook_proof
writer_hook_proof=${HUB_WRITER_HOOK_PROOF-}
unset HUB_WRITER_HOOK_PROOF

here=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source-path=SCRIPTDIR source=common.sh
. "$here/common.sh"

name=''
port=''
https_port=''
checkout=''
content=''
sync=0
sync_remote=''
media_store=''
media_folder=0
dry_run=0
# 다음 인자가 옵션이면 값을 빠뜨린 것이다. 그대로 받으면 그 뒤의 값을 모르는 인자라고 알리게 된다
value() {
	case "${2---}" in --*) fail "$1 의 값이 빠졌다" ;; esac
}
while [ $# -gt 0 ]; do
	case "$1" in
	--name) value "$@"; name=$2; shift 2 ;;
	--port) value "$@"; port=$2; shift 2 ;;
	--https-port) value "$@"; https_port=$2; shift 2 ;;
	--checkout) value "$@"; checkout=$2; shift 2 ;;
	--content) value "$@"; content=$2; shift 2 ;;
	--sync-remote) value "$@"; sync=1; sync_remote=$2; shift 2 ;;
	--media-store) value "$@"; sync=1; media_folder=1; media_store=$2; shift 2 ;;
	--dry-run) dry_run=1; shift ;;
	*) fail "모르는 인자: $1 (--name, --port, --https-port, --checkout, --content, --sync-remote, --media-store, --dry-run)" ;;
	esac
done
[ -n "$name" ] || fail '--name 이 필요하다'
check_name "$name"
check_port --port "$port"
check_port --https-port "$https_port"

[ -n "$checkout" ] || checkout="$here/../.."
[ -d "$checkout" ] || fail "체크아웃이 폴더가 아니다: $checkout"
[ -f "$checkout/.node-version" ] || fail "체크아웃에 .node-version 이 없다: $checkout"
[ -n "$content" ] || content="$checkout/examples/content"
[ -d "$content" ] || fail "내용 폴더가 아니다: $content"

# 매체 폴더를 주지 않으면 그림·영상도 커밋과 같은 원격으로 주고받는다. 빈 셸 변수를 넘긴 설치가 조용히 그쪽으로 가지 않게 한다
if [ "$sync" = 1 ]; then
	[ -n "$sync_remote" ] || fail '동기화하려면 --sync-remote 에 내용 저장소의 원격 이름을 준다'
fi
if [ "$media_folder" = 1 ]; then
	[ -n "$media_store" ] || fail '--media-store 의 값이 비었다. 그림·영상을 Git 원격으로 주고받으려면 이 인자를 뺀다'
	[ -d "$media_store" ] || fail "매체 폴더가 없다. 서버는 이 폴더를 만들지 않으므로 먼저 만들거나 연결한다: $media_store"
fi

# 서비스가 실행할 Node 는 .node-version 과 같은 판이어야 한다. 링크를 푼 실제 경로를 plist 에 적어, 패키지 관리자가
# node 링크를 다른 판으로 옮겨도 서비스가 조용히 다른 판으로 돌지 않게 한다
node_cmd=${HUB_NODE:-$(command -v node || true)}
[ -n "$node_cmd" ] || fail 'node 를 찾지 못했다. HUB_NODE 에 그 경로를 준다'
want="v$(tr -d '[:space:]' < "$checkout/.node-version")"
have=$("$node_cmd" --version)
[ "$have" = "$want" ] || fail "Node 판이 다르다: $node_cmd 는 $have, 체크아웃의 .node-version 은 $want 다. 맞는 판을 HUB_NODE 에 주고 다시 돌린다"
node_real=$("$node_cmd" -p 'require("node:fs").realpathSync.native(process.execPath)')

# pwd -P는 같은 폴더라도 입력한 대소문자나 문자 조합을 남긴다. 허브가 쓰는 실제 경로를 plist와 소유 기록에 함께 쓴다.
physical_dir() {
	"$node_real" -p 'require("node:fs").realpathSync.native(process.argv[1])' -- "$1"
}
checkout_arg=$checkout
content_arg=$content
checkout=$(physical_dir "$checkout_arg")
content=$(physical_dir "$content_arg")
example=0
if [ "$content" -ef "$checkout/examples/content" ] || [ "$content" -ef "$checkout" ]; then example=1; fi
if [ "$dry_run" = 1 ] || [ "$example" = 1 ]; then writer_hook_proof=''; fi
if [ "$sync" = 1 ]; then
	[ "$example" = 0 ] || fail '예제 내용은 동기화하지 않는다. --content 에 따로 둔 내용 저장소를 준다'
	# 서버는 링크를 거친 폴더를 거절한다
	if [ "$media_folder" = 1 ]; then media_store=$(physical_dir "$media_store"); fi
	# 서버가 받지 않을 설정이면 회차마다 멈추는 서비스를 띄우지 않고 여기서 까닭을 낸다
	"$node_real" "$here/../../scripts/verify-sync-settings.ts" "$content" "$checkout" "$sync_remote" ${media_store:+"$media_store"} || exit 1
fi

pnpm_cmd=${HUB_PNPM:-$(command -v pnpm || true)}
[ -n "$pnpm_cmd" ] || fail 'pnpm 을 찾지 못했다. HUB_PNPM 에 그 경로를 준다'
git_cmd=$(command -v git || true)
ts=$(find_tailscale)

label=$(label_of "$name")
plist=$(plist_of "$name")
log=$(log_of "$name")
state=$(state_of "$name")
[ ! -L "$state" ] || fail '상태 폴더가 심볼릭 링크다. 다른 이름을 고른다'
record="$state/service.json"

# 실제로 설치할 때는 같은 이름의 설치·걷기와 겹치지 않게 잠근다(--dry-run 은 아무것도 쓰지 않으므로 잠그지 않는다)
if [ "$dry_run" = 0 ]; then take_lock "$state"; fi

# 앞선 설치의 기록. 같은 이름을 다른 포트로 다시 설치하면 앞선 Serve 항목의 기록을 잃으므로 멈춘다
prev_port=''
prev_https=''
prev_owned=false
if [ -f "$record" ]; then
	read -r prev_port prev_https prev_owned < <("$node_real" -e '
		const s = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
		console.log(String(s.port ?? "-"), String(s.httpsPort ?? "-"), typeof s.serveOwned === "boolean" ? String(s.serveOwned) : "unknown");
	' "$record")
	if [ "$prev_port" != "$port" ] || [ "$prev_https" != "$https_port" ]; then
		fail "서비스 $name 은 --port $prev_port --https-port $prev_https 로 설치돼 있다. 포트를 바꾸려면 먼저 uninstall.sh --name $name 으로 걷는다"
	fi
	if [ "$prev_owned" = unknown ]; then
		echo "설치 기록에 serveOwned 가 없다(이전 판의 기록). 이미 있는 Serve 항목은 누가 만들었는지 모르는 채로 두고, 기록도 그대로 serveOwned 없이 남긴다. 이 설치가 만든 것이면 기록의 serveOwned 를 true 로 고친다" >&2
	fi
fi

# Serve 에서 그 HTTPS 포트를 다른 대상이 쓰면 멈춘다. 이 허브의 대상(http://127.0.0.1:<포트>)이 이미 있으면 그대로 둔다.
# 그 항목을 이 설치가 만들었는지(serveOwned)를 기록에 남겨, uninstall.sh 가 남이 만든 항목을 걷지 않게 한다
target="http://127.0.0.1:$port"
serve_plan() {
	local status use
	status=$(serve_status "$ts")
	use=$(printf '%s\n' "$status" | serve_use "$node_real" "$https_port")
	case "$use" in
	free) add_serve=1 ;;
	"proxy $target") add_serve=0 ;;
	*) fail "Serve 의 HTTPS 포트 $https_port 를 이미 다른 대상이 쓴다($use). 다른 --https-port 를 고른다. 기존 항목은 건드리지 않았다" ;;
	esac
}
add_serve=''
serve_plan

# 걷을 때 지우는 서비스 기록과 별도로 첫 설치의 경로 쌍을 기억한다. 빌드 뒤에도 잠금 안에서 다시 확인한다.
storage_root() {
	"$node_real" "$here/storage-root.mjs" "$1" "$state" "$plist" "$label" "$checkout" "$content"
}
root=$(storage_root plan)
cache="$root/cache"
data="$root/data"

# 서비스의 PATH. launchd 의 기본 PATH 에는 빌더가 띄우는 pnpm 과 git 이 없다. 그 폴더들과 시스템 폴더만 넣는다
service_path=''
for dir in "$(dirname "$node_real")" "$(dirname "$pnpm_cmd")" ${git_cmd:+"$(dirname "$git_cmd")"} /usr/bin /bin /usr/sbin /sbin; do
	case ":$service_path:" in
	*":$dir:"*) ;;
	*) service_path=${service_path:+$service_path:}$dir ;;
	esac
done

# 틀의 @@이름@@ 자리를 XML 로 옮긴 값으로 채운다. 채우지 못한 자리가 남으면 멈춘다
render_plist() {
	printf '%s' "$writer_hook_proof" |
	LABEL="$label" NODE_BIN="$node_real" CHECKOUT="$checkout" PORT="$port" CONTENT="$content" CACHE="$cache" DATA="$data" \
		SERVICE_PATH="$service_path" LOG="$log" SYNC_REMOTE="$sync_remote" MEDIA_STORE="$media_store" "$node_real" -e '
		const { readFileSync } = require("node:fs");
		const proof = readFileSync(0, "utf8");
		const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
		// 받지 않은 설정은 빈 값으로도 적지 않는다
		const optional = (name, value) => value ? "\n\t\t<key>" + name + "</key>\n\t\t<string>" + xml(value) + "</string>" : "";
		const values = { LABEL: "LABEL", NODE: "NODE_BIN", CHECKOUT: "CHECKOUT", PORT: "PORT", CONTENT: "CONTENT", CACHE: "CACHE", DATA: "DATA", PATH: "SERVICE_PATH", LOG: "LOG" };
		const out = readFileSync(process.argv[1], "utf8").replace(/@@([A-Z]+)@@/g, (whole, key) => {
			if (key === "SYNC") return optional("HUB_SYNC_REMOTE", process.env.SYNC_REMOTE) + optional("HUB_MEDIA_STORE", process.env.MEDIA_STORE);
			if (key === "HOOKPROOF") return optional("HUB_WRITER_HOOK_PROOF", proof);
			if (!(key in values)) throw new Error("틀에 모르는 자리가 있다: " + whole);
			return xml(process.env[values[key]] ?? "");
		});
		process.stdout.write(out);
	' "$here/presentation-hub.plist.template"
}

serve_cmd=("$ts" serve --bg "--https=$https_port" "$target")

if [ "$dry_run" = 1 ]; then
	printf 'would: %s\n' "cd $checkout && $pnpm_cmd install --frozen-lockfile && $pnpm_cmd build"
	printf 'would: write %s\n' "$plist"
	printf 'would: launchctl bootstrap gui/%s %s\n' "$(id -u)" "$plist"
	if [ "$add_serve" = 1 ]; then
		printf 'would: %s\n' "${serve_cmd[*]}"
	else
		printf 'keep: Serve 의 HTTPS 포트 %s 는 이미 %s 로 이어진다\n' "$https_port" "$target"
	fi
	printf -- '--- %s\n' "$plist"
	render_plist
	exit 0
fi

[ "$(uname -s)" = Darwin ] || fail '설치는 macOS 에서만 한다(--dry-run 은 어디서나 돈다)'

# 빌드 사이에 링크가 옮겨지거나 같은 자리에 다른 폴더가 들어오면 처음 고른 저장 폴더를 넘겨주지 않는다.
source_identity() {
	"$node_real" -e '
		const { realpathSync, statSync } = require("node:fs");
		for (const [arg, dir] of [[process.argv[1], process.argv[2]], [process.argv[3], process.argv[4]]]) {
			const info = statSync(dir, { bigint: true });
			if (!info.isDirectory() || realpathSync.native(arg) !== dir) process.exit(1);
			console.log(info.dev, info.ino, info.birthtimeNs);
		}
	' -- "$checkout_arg" "$checkout" "$content_arg" "$content"
}
before=$(source_identity) || fail '설치할 허브나 내용 폴더가 바뀌었다'
echo "빌드: $checkout"
(cd "$checkout" && "$pnpm_cmd" install --frozen-lockfile && "$pnpm_cmd" build)
[ -f "$checkout/build/index.js" ] || fail "빌드 산출물이 없다: $checkout/build/index.js"

after=$(source_identity) || fail '빌드 중 허브나 내용 폴더가 바뀌었다'
[ "$before" = "$after" ] || fail '빌드 중 허브나 내용 폴더가 바뀌었다'
storage_root "$root"
mkdir -p "$(dirname "$plist")" "$(dirname "$log")" "$cache" "$data"
# 같은 폴더의 새 0600 파일에만 쓰고 검사에 실패해도 내용은 표시하지 않는다.
(
	umask 077
	tmp=$(mktemp "$plist.XXXXXXXX")
	trap 'unlink "$tmp" 2>/dev/null || true' EXIT
	render_plist > "$tmp"
	plutil -lint "$tmp" >/dev/null 2>&1 || fail 'plist 가 올바르지 않다'
	mv "$tmp" "$plist"
	trap - EXIT
)

# 다시 설치할 때 이미 올라간 서비스를 내리고 올린다
domain="gui/$(id -u)"
if launchctl print "$domain/$label" >/dev/null 2>&1; then
	launchctl bootout "$domain/$label" || true
	for _ in $(seq 1 50); do
		launchctl print "$domain/$label" >/dev/null 2>&1 || break
		sleep 0.2
	done
fi
launchctl bootstrap "$domain" "$plist"

pid=''
for _ in $(seq 1 60); do
	pid=$(launchctl print "$domain/$label" 2>/dev/null | awk '$1 == "pid" && $2 == "=" { print $3; exit }')
	[ -n "$pid" ] && break
	sleep 0.5
done
[ -n "$pid" ] || fail "서비스가 뜨지 않았다. 로그: $log"

ok=0
for _ in $(seq 1 120); do
	if curl -fs -o /dev/null --max-time 5 "$target/"; then ok=1; break; fi
	sleep 0.5
done
[ "$ok" = 1 ] || fail "서비스가 $target 에서 답하지 않는다. 로그: $log"

# 답한 것이 이 서비스인지 본다. 다른 프로그램이 그 포트를 이미 쓰면 허브는 묶지 못하고 다시 뜨기를 되풀이하는데,
# 그 프로그램이 답해 테일넷에 열리면 안 된다
# 그 포트를 듣는 프로세스 가운데 지금 서비스의 pid 가 있어야 한다. pid 나 듣는 프로세스를 읽지 못하면 멈춘다
pid=$(launchctl print "$domain/$label" 2>/dev/null | awk '$1 == "pid" && $2 == "=" { print $3; exit }')
listeners=$(lsof -nP -a -iTCP@127.0.0.1:"$port" -sTCP:LISTEN -t 2>/dev/null || true)
case "$pid" in
'' | *[!0-9]*) fail "서비스의 pid 를 읽지 못했다. 다시 뜨기를 되풀이하는지 로그를 본다: $log" ;;
esac
printf '%s\n' "$listeners" | grep -qx "$pid" ||
	fail "127.0.0.1:$port 에서 듣는 프로세스(${listeners:-없음})가 이 서비스(pid $pid)가 아니다. 그 포트를 쓰는 프로그램을 확인하고 다른 --port 를 고른다. 서비스는 올라가 있다: launchctl bootout $domain/$label, 로그: $log"

# 상태 폴더에 설치 값을 남긴다. uninstall.sh 가 이 서비스가 만든 Serve 항목만 걷을 때 읽는다.
# $1 이 unknown 이면(이전 판의 기록을 이어받을 때) serveOwned 를 적지 않아 걷기가 계속 모른다고 알리게 한다
write_record() {
	if [ "$1" = unknown ]; then
		printf '{"name":"%s","port":%s,"httpsPort":%s}\n' "$name" "$port" "$https_port" > "$record.tmp"
	else
		printf '{"name":"%s","port":%s,"httpsPort":%s,"serveOwned":%s}\n' "$name" "$port" "$https_port" "$1" > "$record.tmp"
	fi
	mv "$record.tmp" "$record"
}

# 빌드하는 동안 Serve 가 바뀌었을 수 있으므로 더하기 직전에 다시 읽는다. 더할 때는 기록을 먼저 쓴다. 더한 뒤 끊겨도
# 다시 돌린 설치가 그 항목을 남이 만든 것으로 적지 않게 하기 위해서다(더하지 못했으면 걷기는 빈 포트를 보고 넘어간다)
serve_plan
if [ "$add_serve" = 1 ]; then
	write_record true
	if ! "${serve_cmd[@]}" >/dev/null; then
		write_record "$prev_owned"
		fail "Serve 에 항목을 더하지 못했다(${serve_cmd[*]}). 서비스는 올라가 있다: launchctl bootout $domain/$label, 로그: $log"
	fi
else
	write_record "$prev_owned"
fi

dns=$("$ts" status --json | "$node_real" -e '
	let t = ""; process.stdin.on("data", (s) => (t += s)).on("end", () => console.log(String(JSON.parse(t).Self?.DNSName ?? "").replace(/\.$/, "")));
')
[ -n "$dns" ] || fail '이 기기의 테일넷 이름을 읽지 못했다(tailscale status --json 의 Self.DNSName)'
url="https://$dns:$https_port/"
# 뿌리(/)는 덱 목록으로 보낸다(307). 보냄을 따라가 응답을 끝까지 받은 뒤 최종 상태가 200 인지 본다
code=$(curl -sSL -o /dev/null -w '%{http_code}' --max-time 15 "$url") ||
	fail "HTTPS 주소의 응답을 끝까지 받지 못했다(curl 종료 코드 $?): $url"
[ "$code" = 200 ] || fail "HTTPS 주소가 200 으로 답하지 않는다($code): $url"

echo "서비스: $label (pid $pid), 로그: $log"
echo "주소: $url"
