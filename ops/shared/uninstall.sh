# shellcheck shell=bash
# 두 운영체제의 uninstall.sh 가 함께 쓰는 걷기 차례. 따로 돌리지 않는다(source 한다).
#
# 그 서비스를 내리고 서비스 정의를 지운다. Serve 에서는 설치가 그 항목을 만들었다고 기록했고(serveOwned),
# 적어 둔 HTTPS 포트가 지금도 이 서비스의 대상(http://127.0.0.1:<포트>)으로만 이어질 때 그 항목 하나만 걷는다.
# 그 밖에는 건드리지 않고 알린다. 다 걷으면 설치 기록을 지우고, 로그와 상태 폴더(세대 캐시)는 남긴다.
# 바꿔 끼우기(시험): HUB_NODE(이 스크립트가 쓸 node), HUB_TAILSCALE.
#
# 부르는 스크립트가 먼저 정하는 것: here(그 운영체제의 폴더), platform.sh 의 이름들.

# shellcheck source-path=SCRIPTDIR source=common.sh
. "$here/../shared/common.sh"

name=''
serve_sudo=0
dry_run=0
while [ $# -gt 0 ]; do
	case "$1" in
	--name) name=${2-}; shift 2 ;;
	--serve-sudo) serve_sudo=1; shift ;;
	--dry-run) dry_run=1; shift ;;
	*) fail "모르는 인자: $1 (--name, --serve-sudo, --dry-run)" ;;
	esac
done
[ -n "$name" ] || fail '--name 이 필요하다'
check_name "$name"

node_cmd=${HUB_NODE:-$(command -v node || true)}
[ -n "$node_cmd" ] || fail 'node 를 찾지 못했다. HUB_NODE 에 그 경로를 준다'
label=$(label_of "$name")
definition=$(definition_of "$name")
state=$(state_of "$name")

run() {
	if [ "$dry_run" = 1 ]; then
		printf 'would: %s\n' "$*"
	else
		"$@"
	fi
}

# 실제로 걷을 때는 같은 이름의 설치·걷기·업데이트와 겹치지 않게 잠근다. 상태 폴더가 아직 없어도 잠근다. 막 시작한 첫 설치와
# 겹치지 않게 하기 위해서다
if [ "$dry_run" = 0 ]; then
	manager_ready
	take_lock "$state"
fi

# 걷는 사이에 서비스를 다시 띄우지 않게 업데이트부터 걷는다
updating=0
if auto_update_set; then
	updating=1
	if [ "$dry_run" = 1 ]; then auto_update_off_plan; else auto_update_off; fi
fi

# 설치 때 적어 둔 포트
record="$state/service.json"
port=''
https_port=''
owned=false
if [ -f "$record" ]; then
	read -r port https_port owned < <(read_record "$node_cmd" "$record")
fi

if [ -n "$https_port" ] && [ -n "$port" ]; then
	check_port --port "$port"
	check_port --https-port "$https_port"
	ts=$(find_tailscale)
	# 암호를 기다리는 사이에 그 포트의 주인이 바뀔 수 있으므로 먼저 묻고, 읽은 뒤에는 묻지 않게 -n 으로 부른다
	if [ "$serve_sudo" = 1 ] && [ "$owned" = true ] && [ "$dry_run" = 0 ]; then
		sudo -v || fail 'sudo 를 쓸 수 없다. 아무것도 바꾸지 않았다'
	fi
	status=$(serve_status "$ts")
	use=$(printf '%s\n' "$status" | serve_use "$node_cmd" "$https_port")
	case "$use" in
	"funnel http://127.0.0.1:$port")
		echo "HTTPS 포트 $https_port 가 Funnel 로 인터넷에 열려 있다. 끈다: tailscale funnel --https=$https_port off"
		;;
	"proxy http://127.0.0.1:$port")
		if [ "$owned" = true ]; then
			serve_off=("$ts" serve "--https=$https_port" off)
			if [ "$serve_sudo" = 1 ]; then serve_off=(sudo -n "${serve_off[@]}"); fi
			run "${serve_off[@]}" ||
				fail "Serve 의 항목을 걷지 못해 멈췄다(${serve_off[*]}). $(serve_denied_hint)서비스는 그대로 두었다"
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
	service_stop_plan
	printf 'would: rm %s\n' "$definition"
	[ -f "$record" ] && printf 'would: rm %s\n' "$record"
	exit 0
fi
service_stop
rm -f "${definition:?}"
service_forget
if [ "$updating" = 1 ]; then auto_update_left "$(record_value "$node_cmd" "$record" checkout)"; fi
rm -f "${record:?}"
rm -rf "${state:?}/update"
echo "걷었다: $label. 로그와 상태 폴더는 남겼다: $state"
