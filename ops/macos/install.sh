#!/usr/bin/env bash
# 허브를 macOS 사용자 LaunchAgent 로 띄우고, 테일넷 전용 HTTPS 주소(Tailscale Serve)에 잇는다.
#
#   ops/macos/install.sh --name <이름> --port <포트> --https-port <포트> [--checkout <경로>] [--content <경로>] [--dry-run]
#
# 하는 일: 체크아웃의 Node 판 확인 → Serve 의 HTTPS 포트가 비었는지 확인 → pnpm install·build → plist 를 쓰고
# launchctl bootstrap → 그 HTTPS 포트 하나만 Serve 에 더함 → 프로세스와 HTTPS 응답을 확인하고 주소를 낸다.
# 같은 이름으로 다시 돌리면 서비스를 새 빌드로 다시 띄운다. 기존 Serve 설정은 지우거나 초기화하지 않는다.
# --dry-run 은 확인만 하고, 바꿀 일을 'would:' 줄로, 쓸 plist 를 그 뒤에 낸다. 아무것도 바꾸지 않는다.
# 바꿔 끼우기(시험): HUB_NODE(서비스가 실행할 node), HUB_PNPM, HUB_TAILSCALE. pnpm 이 스크립트를 돌릴 때 NODE 에 자기 실행 파일을 넣으므로 이름에 HUB_ 를 붙인다.
set -eu

here=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source-path=SCRIPTDIR source=common.sh
. "$here/common.sh"

name=''
port=''
https_port=''
checkout=''
content=''
dry_run=0
while [ $# -gt 0 ]; do
	case "$1" in
	--name) name=${2-}; shift 2 ;;
	--port) port=${2-}; shift 2 ;;
	--https-port) https_port=${2-}; shift 2 ;;
	--checkout) checkout=${2-}; shift 2 ;;
	--content) content=${2-}; shift 2 ;;
	--dry-run) dry_run=1; shift ;;
	*) fail "모르는 인자: $1 (--name, --port, --https-port, --checkout, --content, --dry-run)" ;;
	esac
done
[ -n "$name" ] || fail '--name 이 필요하다'
check_name "$name"
check_port --port "$port"
check_port --https-port "$https_port"

[ -n "$checkout" ] || checkout="$here/../.."
[ -d "$checkout" ] || fail "체크아웃이 폴더가 아니다: $checkout"
checkout=$(cd "$checkout" && pwd -P)
[ -f "$checkout/.node-version" ] || fail "체크아웃에 .node-version 이 없다: $checkout"
if [ -n "$content" ]; then
	[ -d "$content" ] || fail "내용 폴더가 아니다: $content"
	content=$(cd "$content" && pwd -P)
fi

# 서비스가 실행할 Node 는 .node-version 과 같은 판이어야 한다. 링크를 푼 실제 경로를 plist 에 적어, 패키지 관리자가
# node 링크를 다른 판으로 옮겨도 서비스가 조용히 다른 판으로 돌지 않게 한다
node_cmd=${HUB_NODE:-$(command -v node || true)}
[ -n "$node_cmd" ] || fail 'node 를 찾지 못했다. HUB_NODE 에 그 경로를 준다'
want="v$(tr -d '[:space:]' < "$checkout/.node-version")"
have=$("$node_cmd" --version)
[ "$have" = "$want" ] || fail "Node 판이 다르다: $node_cmd 는 $have, 체크아웃의 .node-version 은 $want 다. 맞는 판을 HUB_NODE 에 주고 다시 돌린다"
node_real=$("$node_cmd" -p 'require("node:fs").realpathSync(process.execPath)')

pnpm_cmd=${HUB_PNPM:-$(command -v pnpm || true)}
[ -n "$pnpm_cmd" ] || fail 'pnpm 을 찾지 못했다. HUB_PNPM 에 그 경로를 준다'
git_cmd=$(command -v git || true)
ts=$(find_tailscale)

# Serve 에서 그 HTTPS 포트를 다른 대상이 쓰면 멈춘다. 이 허브의 대상(http://127.0.0.1:<포트>)이 이미 있으면 그대로 둔다
target="http://127.0.0.1:$port"
use=$("$ts" serve status --json | serve_use "$node_real" "$https_port")
case "$use" in
free) add_serve=1 ;;
"proxy $target") add_serve=0 ;;
*) fail "Serve 의 HTTPS 포트 $https_port 를 이미 다른 대상이 쓴다($use). 다른 --https-port 를 고른다. 기존 항목은 건드리지 않았다" ;;
esac

label=$(label_of "$name")
plist=$(plist_of "$name")
log=$(log_of "$name")
state=$(state_of "$name")
cache="$state/cache"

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
	LABEL="$label" NODE_BIN="$node_real" CHECKOUT="$checkout" PORT="$port" CONTENT="$content" CACHE="$cache" \
		SERVICE_PATH="$service_path" LOG="$log" "$node_real" -e '
		const { readFileSync } = require("node:fs");
		const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
		const values = { LABEL: "LABEL", NODE: "NODE_BIN", CHECKOUT: "CHECKOUT", PORT: "PORT", CONTENT: "CONTENT", CACHE: "CACHE", PATH: "SERVICE_PATH", LOG: "LOG" };
		const out = readFileSync(process.argv[1], "utf8").replace(/@@([A-Z]+)@@/g, (whole, key) => {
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

echo "빌드: $checkout"
(cd "$checkout" && "$pnpm_cmd" install --frozen-lockfile && "$pnpm_cmd" build)
[ -f "$checkout/build/index.js" ] || fail "빌드 산출물이 없다: $checkout/build/index.js"

mkdir -p "$(dirname "$plist")" "$(dirname "$log")" "$cache"
rendered=$(render_plist)
printf '%s\n' "$rendered" > "$plist.tmp"
plutil -lint "$plist.tmp" >/dev/null || fail "plist 가 올바르지 않다: $plist.tmp"
mv "$plist.tmp" "$plist"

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

# 상태 폴더에 설치 값을 남긴다. uninstall.sh 가 이 서비스의 Serve 항목만 걷을 때 읽는다
printf '{"name":"%s","port":%s,"httpsPort":%s}\n' "$name" "$port" "$https_port" > "$state/service.json"

pid=''
for _ in $(seq 1 60); do
	pid=$(launchctl print "$domain/$label" 2>/dev/null | awk '$1 == "pid" && $2 == "=" { print $3; exit }')
	[ -n "$pid" ] && break
	sleep 0.5
done
[ -n "$pid" ] || fail "서비스가 뜨지 않았다. 로그: $log"

ok=0
for _ in $(seq 1 120); do
	if curl -fsS -o /dev/null --max-time 5 "$target/"; then ok=1; break; fi
	sleep 0.5
done
[ "$ok" = 1 ] || fail "서비스가 $target 에서 답하지 않는다. 로그: $log"

if [ "$add_serve" = 1 ]; then "${serve_cmd[@]}" >/dev/null; fi

dns=$("$ts" status --json | "$node_real" -e '
	let t = ""; process.stdin.on("data", (s) => (t += s)).on("end", () => console.log(String(JSON.parse(t).Self?.DNSName ?? "").replace(/\.$/, "")));
')
[ -n "$dns" ] || fail '이 기기의 테일넷 이름을 읽지 못했다(tailscale status --json 의 Self.DNSName)'
url="https://$dns:$https_port/"
code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 "$url" || true)
[ "$code" = 200 ] || fail "HTTPS 주소가 200 으로 답하지 않는다($code): $url"

echo "서비스: $label (pid $pid), 로그: $log"
echo "주소: $url"
