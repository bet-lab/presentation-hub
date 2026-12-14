#!/usr/bin/env bash
# install.sh 로 띄운 허브 서비스 하나를 걷는다.
#
#   ops/macos/uninstall.sh --name <이름> [--dry-run]
#
# 그 서비스(LaunchAgent)를 내리고 plist 를 지운다. Serve 에서는 설치가 그 항목을 만들었다고 기록했고(serveOwned),
# 적어 둔 HTTPS 포트가 지금도 이 서비스의 대상(http://127.0.0.1:<포트>)으로만 이어질 때 그 항목 하나만 걷는다.
# 그 밖에는 건드리지 않고 알린다. 다 걷으면 설치 기록을 지우고, 로그와 상태 폴더(세대 캐시)는 남긴다. 바꿔 끼우기(시험): HUB_TAILSCALE.
set -eu

here=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source-path=SCRIPTDIR source=common.sh
. "$here/common.sh"

name=''
dry_run=0
while [ $# -gt 0 ]; do
	case "$1" in
	--name) name=${2-}; shift 2 ;;
	--dry-run) dry_run=1; shift ;;
	*) fail "모르는 인자: $1 (--name, --dry-run)" ;;
	esac
done
[ -n "$name" ] || fail '--name 이 필요하다'
check_name "$name"

node_cmd=$(command -v node || true)
[ -n "$node_cmd" ] || fail 'node 를 찾지 못했다'
label=$(label_of "$name")
plist=$(plist_of "$name")
state=$(state_of "$name")
domain="gui/$(id -u)"

run() {
	if [ "$dry_run" = 1 ]; then
		printf 'would: %s\n' "$*"
	else
		"$@"
	fi
}

# 실제로 걷을 때는 같은 이름의 설치·걷기와 겹치지 않게 잠근다. 상태 폴더가 아직 없어도 잠근다. 막 시작한 첫 설치와
# 겹치지 않게 하기 위해서다
if [ "$dry_run" = 0 ]; then take_lock "$state"; fi

# 설치 때 적어 둔 포트
record="$state/service.json"
port=''
https_port=''
owned=false
if [ -f "$record" ]; then
	read -r port https_port owned < <("$node_cmd" -e '
		const s = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
		console.log(String(s.port ?? "-"), String(s.httpsPort ?? "-"), typeof s.serveOwned === "boolean" ? String(s.serveOwned) : "unknown");
	' "$record")
fi

if [ -n "$https_port" ] && [ -n "$port" ]; then
	check_port --port "$port"
	check_port --https-port "$https_port"
	ts=$(find_tailscale)
	status=$(serve_status "$ts")
	use=$(printf '%s\n' "$status" | serve_use "$node_cmd" "$https_port")
	case "$use" in
	"proxy http://127.0.0.1:$port")
		if [ "$owned" = true ]; then
			run "$ts" serve "--https=$https_port" off
		elif [ "$owned" = unknown ]; then
			echo "Serve 의 HTTPS 포트 $https_port 는 이 서비스로 이어지지만, 설치 기록에 serveOwned 가 없어(이전 판의 기록) 누가 만들었는지 몰라 그대로 둔다. 이 설치가 만든 것이면 tailscale serve --https=$https_port off 로 걷는다"
		else
			echo "Serve 의 HTTPS 포트 $https_port 는 이 서비스로 이어지지만 설치가 만든 항목이 아니라 그대로 둔다"
		fi
		;;
	free) echo "Serve 의 HTTPS 포트 $https_port 에는 이미 항목이 없다" ;;
	*) echo "Serve 의 HTTPS 포트 $https_port 는 이 서비스의 대상이 아니라 그대로 둔다($use)" ;;
	esac
else
	echo "설치 기록($state/service.json)이 없어 Serve 는 건드리지 않는다"
fi

if [ "$dry_run" = 1 ]; then
	printf 'would: launchctl bootout %s/%s\n' "$domain" "$label"
	printf 'would: rm %s\n' "$plist"
	[ -f "$record" ] && printf 'would: rm %s\n' "$record"
	exit 0
fi
if launchctl print "$domain/$label" >/dev/null 2>&1; then
	launchctl bootout "$domain/$label"
fi
rm -f "${plist:?}"
rm -f "${record:?}"
echo "걷었다: $label. 로그와 상태 폴더는 남겼다: $state"
