# shellcheck shell=bash
# 두 운영체제의 install.sh 가 함께 쓰는 설치 차례. 따로 돌리지 않는다(source 한다). 쓰는 법은 ops/README.md 에 있다.
#
# 하는 일: 체크아웃의 Node 판 확인 → 두 포트를 다른 프로그램이 쓰지 않는지 확인 → pnpm install·build → 서비스 정의를 쓰고
# 띄움 → 그 HTTPS 포트 하나만 Serve 에 더함 → 프로세스와 HTTPS 응답을 확인하고 주소를 낸다.
# 같은 이름으로 다시 돌리면 서비스를 새 빌드로 다시 띄운다. 기존 Serve 설정은 지우거나 초기화하지 않는다.
# --dry-run 은 확인만 하고, 바꿀 일을 'would:' 줄로, 훅 진단값을 뺀 서비스 정의를 그 뒤에 낸다. 아무것도 바꾸지 않는다.
# --built 는 갱신 스크립트(linux/update.sh, macos/auto-update.mjs)가 준다. 이미 한 빌드를 그대로 쓰고 Serve 에 항목을 더하지 않는다.
# --check 를 더 주면 도는 허브를 내리기 전에 이 설치가 될지 끝까지 보기만 한다. 앞 판의 갱신 스크립트가 새 판의 이 스크립트를 부르므로, 갱신 스크립트가 주는 인자와 환경
# 변수(HUB_LOCK_OWNER)의 뜻을 바꾸면 이미 켜 둔 허브가 새 판으로 넘어가지 못한다.
# 바꿔 끼우기(시험): HUB_NODE(서비스가 실행할 node), HUB_PNPM, HUB_TAILSCALE. pnpm 이 스크립트를 돌릴 때 NODE 에 자기
# 실행 파일을 넣으므로 이름에 HUB_ 를 붙인다.
#
# 부르는 스크립트가 먼저 정하는 것: here(그 운영체제의 폴더), writer_hook_proof, platform.sh 의 이름들.

shared=$(cd "$here/../shared" && pwd -P)
# shellcheck source-path=SCRIPTDIR source=common.sh
. "$shared/common.sh"

name=''
port=''
https_port=''
checkout=''
content=''
sync=0
sync_remote=''
media_store=''
media_folder=0
serve_sudo=0
auto_update=0
built=0
check=0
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
	--serve-sudo) serve_sudo=1; shift ;;
	--auto-update) auto_update=1; shift ;;
	--built) built=1; shift ;;
	--check) check=1; dry_run=1; shift ;;
	--dry-run) dry_run=1; shift ;;
	*) fail "모르는 인자: $1 (--name, --port, --https-port, --checkout, --content, --sync-remote, --media-store, --serve-sudo, --auto-update, --dry-run)" ;;
	esac
done
[ -n "$name" ] || fail '--name 이 필요하다'
check_name "$name"
check_port --port "$port"
check_port --https-port "$https_port"
if [ "$auto_update" = 1 ]; then
	auto_update_supported
	# 진단값은 훅과 Git 을 확인한 사람이 설치할 때마다 준다. 기록해 두고 다시 쓰지 않으므로 혼자서는 다시 설치하지 못한다
	[ -z "$writer_hook_proof" ] || fail '훅 진단값(HUB_WRITER_HOOK_PROOF)을 받는 서비스는 스스로 업데이트하지 못한다. --auto-update 를 빼고 설치한다'
fi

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

# 서비스가 실행할 Node 는 .node-version 과 같은 판이어야 한다. 링크를 푼 실제 경로를 서비스 정의에 적어, 패키지 관리자가
# node 링크를 다른 판으로 옮겨도 서비스가 조용히 다른 판으로 돌지 않게 한다
node_cmd=${HUB_NODE:-$(command -v node || true)}
[ -n "$node_cmd" ] || fail 'node 를 찾지 못했다. HUB_NODE 에 그 경로를 준다'
want="v$(tr -d '[:space:]' < "$checkout/.node-version")"
have=$("$node_cmd" --version)
[ "$have" = "$want" ] || fail "Node 판이 다르다: $node_cmd 는 $have, 체크아웃의 .node-version 은 $want 다. 맞는 판을 HUB_NODE 에 주고 다시 돌린다"
node_real=$("$node_cmd" -p 'require("node:fs").realpathSync.native(process.execPath)')

# pwd -P는 같은 폴더라도 입력한 대소문자나 문자 조합을 남긴다. 허브가 쓰는 실제 경로를 서비스 정의와 소유 기록에 함께 쓴다.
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
	"$node_real" "$shared/../../scripts/verify-sync-settings.ts" "$content" "$checkout" "$sync_remote" ${media_store:+"$media_store"} || exit 1
fi

pnpm_cmd=${HUB_PNPM:-$(command -v pnpm || true)}
[ -n "$pnpm_cmd" ] || fail 'pnpm 을 찾지 못했다. HUB_PNPM 에 그 경로를 준다'
git_cmd=$(command -v git || true)
ts=$(find_tailscale)

label=$(label_of "$name")
definition=$(definition_of "$name")
state=$(state_of "$name")
[ ! -L "$state" ] || fail '상태 폴더가 심볼릭 링크다. 다른 이름을 고른다'
record="$state/service.json"
# update.sh 는 바꾸기 전에 이미 보았다. 앞 판으로 되돌리는 설치를 여기서 막지 않는다
if [ "$auto_update" = 1 ] && [ "$built" = 0 ]; then auto_update_ready; fi

# 실제로 설치할 때는 같은 이름의 설치·걷기·업데이트와 겹치지 않게 잠근다(--dry-run 은 아무것도 쓰지 않으므로 잠그지 않는다)
if [ "$dry_run" = 0 ]; then take_lock "$state"; fi

# 앞선 설치의 기록. 같은 이름을 다른 포트로 다시 설치하면 앞선 Serve 항목의 기록을 잃으므로 멈춘다
prev_port=''
prev_https=''
prev_owned=false
if [ -f "$record" ]; then
	read -r prev_port prev_https prev_owned < <(read_record "$node_real" "$record")
	if [ "$prev_port" != "$port" ] || [ "$prev_https" != "$https_port" ]; then
		fail "서비스 $name 은 --port $prev_port --https-port $prev_https 로 설치돼 있다. 포트를 바꾸려면 먼저 uninstall.sh --name $name 으로 걷는다"
	fi
	if [ "$prev_owned" = unknown ]; then
		echo "설치 기록에 serveOwned 가 없다(이전 판의 기록). 이미 있는 Serve 항목은 누가 만들었는지 모르는 채로 두고, 기록도 그대로 serveOwned 없이 남긴다. 이 설치가 만든 것이면 기록의 serveOwned 를 true 로 고친다" >&2
	fi
fi

target="http://127.0.0.1:$port"
# Serve 에서 마지막으로 읽은 것. use 는 그 HTTPS 포트의 쓰임(serve_use), open 과 others 는 --port 로 이어지는 자리다. open 은
# 인터넷에 열린 것, others 는 테일넷에만 열린 다른 것이다
use=''
open=''
others=''
# 그것을 새로 읽는다. 읽지 못하면 앞서 읽은 것을 그대로 두고 실패한다
serve_read() {
	local status now links
	status=$(serve_status "$ts") || return 1
	if ! now=$(printf '%s\n' "$status" | serve_use "$node_real" "$https_port") ||
		! links=$(printf '%s\n' "$status" | serve_links "$node_real" "$https_port" "$port"); then
		echo 'Serve 상태를 알아보지 못했다' >&2
		return 1
	fi
	use=$now
	open=$(link_names "$links" funnel)
	others=$(link_names "$links" tailnet)
	# 전에 만든 항목은 이미 사라졌다. 이 뒤에 같은 항목이 보이면 다른 사람이 만든 것이다. 설치가 어디서 멈추든 남게 바로 적는다
	if [ "$use" = free ]; then
		entry_known=0
		prev_owned=false
		if [ "$recorded" = true ] && [ "$dry_run" = 0 ]; then write_record false; fi
	fi
}
# 허브로 이어지는 자리가 인터넷에 열려 있으면 멈춘다. 이미 띄운 허브는 settle 이 내린다
serve_closed() {
	if [ "$use" = "funnel $target" ]; then
		fail "HTTPS 포트 $https_port 가 Funnel 로 인터넷에 열려 있다. 먼저 끈다: tailscale funnel --https=$https_port off"
	fi
	[ -z "$open" ] || fail "127.0.0.1:$port 로 이어지는, 인터넷에 열린 Serve 항목이 있다($open). 그 항목을 걷거나 다른 --port 를 고른다"
}
# Serve 에서 그 HTTPS 포트를 다른 대상이 쓰면 멈춘다. 이 허브의 대상(http://127.0.0.1:<포트>)이 이미 있으면 그대로 둔다.
# 다른 항목이 이미 --port 로 이어지면(예: 끈 프로그램의 항목이 남았다) 허브가 그 주소로도 열리므로 멈춘다. 설치한 뒤에 더해진
# 것은 이 허브를 겨눈 것이므로 알리기만 한다
serve_plan() {
	serve_read || exit 1
	serve_closed
	case "$use" in
	free)
		[ "$built" = 0 ] || fail "Serve 의 HTTPS 포트 $https_port 에 이 허브의 항목이 없다. 업데이트는 항목을 더하지 않는다. install.sh 를 손으로 다시 돌린다"
		add_serve=1
		;;
	"proxy $target") add_serve=0 ;;
	*) fail "Serve 의 HTTPS 포트 $https_port 를 이미 다른 대상이 쓴다($use). 다른 --https-port 를 고른다. 기존 항목은 건드리지 않았다" ;;
	esac
	if [ -n "$others" ] && [ "$others" != "$told" ]; then
		[ -n "$prev_port" ] || fail "127.0.0.1:$port 로 이어지는 Serve 항목이 이미 있다($others). 다른 --port 를 고른다"
		told=$others
		echo "이 허브로 이어지는 Serve 항목이 더 있다($others). 이 설치가 만든 것이 아니어서 그대로 둔다" >&2
	fi
}
# serve_links 의 답 $1 에서 $2(tailnet, funnel) 인 자리를 쉼표로 잇는다
link_names() { printf '%s\n' "$1" | sed -n "s/^$2 //p" | paste -sd, - | sed 's/,/, /g'; }

# 상태 폴더에 설치 값을 남긴다. uninstall.sh 가 이 설치가 만든 Serve 항목만 걷을 때, update.sh 가 같은 설정으로 다시 설치할 때 읽는다.
# $1 은 그 항목을 이 설치가 만들었는지다. unknown 이면(이전 판의 기록을 이어받을 때) serveOwned 를 적지 않아 걷기가 계속 모른다고
# 알리게 한다. 나머지는 지금 있는 서비스 정의의 값이어야 하므로, 정의를 바꾸기 전에는 앞선 기록의 값을 그대로 둔다.
# 훅 진단값은 적지 않는다. 받았는지만 적는다
defined=0
write_record() {
	"$node_real" -e '
		const { readFileSync, writeFileSync } = require("node:fs");
		const [file, owned, defined, name, port, httpsPort, ...rest] = process.argv.slice(1);
		const keys = ["checkout", "content", "syncRemote", "mediaStore", "node", "pnpm", "git", "tailscale", "hookProof"];
		const old = defined === "1" ? null : (() => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; } })();
		const values = keys.map((key, i) => [key, old ? old[key] : key === "hookProof" ? rest[i] === "1" : rest[i]]);
		writeFileSync(file + ".tmp", JSON.stringify({
			name, port: Number(port), httpsPort: Number(httpsPort), ...(owned === "unknown" ? {} : { serveOwned: owned === "true" }),
			...Object.fromEntries(values)
		}) + "\n");
	' -- "$record" "$1" "$defined" "$name" "$port" "$https_port" \
		"$checkout" "$content" "$sync_remote" "$media_store" "$node_real" "$pnpm_cmd" "$git_cmd" "$ts" "${writer_hook_proof:+1}" &&
		mv "$record.tmp" "$record" && recorded=$1
}
# 지금 기록에 적힌 그 값
recorded=$prev_owned

# 지금 HTTPS 포트에 있는 항목을 앞선 설치 때 이미 알렸는지. 사라진 뒤 다시 생긴 항목은 처음 보는 것이다
entry_known=0
if [ -n "$prev_port" ]; then entry_known=1; fi
add_serve=''
told=''
serve_plan
# 관리자 권한은 --serve-sudo 를 주었을 때 항목 하나를 더하고, 더한 것을 되돌리는 이 두 명령에만 쓴다. Serve 를 읽는 일은 늘 지금
# 계정으로 한다. 마지막 확인과 변경 사이에 암호를 기다리지 않게 -n 으로 부른다. 암호는 serve_sudo_ready 가 그 확인보다 먼저 묻는다
serve_cmd=("$ts" serve --bg "--https=$https_port" "$target")
serve_off=("$ts" serve "--https=$https_port" off)
if [ "$serve_sudo" = 1 ]; then
	serve_cmd=(sudo -n "${serve_cmd[@]}")
	serve_off=(sudo -n "${serve_off[@]}")
fi

# 걷을 때 지우는 서비스 기록과 별도로 첫 설치의 경로 쌍을 기억한다. 빌드 뒤에도 잠금 안에서 다시 확인한다.
storage_root() {
	"$node_real" "$shared/storage-root.mjs" "$1" "$state" "$(legacy_plist_of "$name")" "$label" "$checkout" "$content"
}
root=$(storage_root plan)
cache="$root/cache"
data="$root/data"

# 서비스의 PATH. 서비스 관리자가 주는 기본 PATH 에는 빌더가 띄우는 pnpm 과 git 이 없을 수 있다. 그 폴더들과 시스템 폴더만 넣는다
service_path=''
for dir in "$(dirname "$node_real")" "$(dirname "$pnpm_cmd")" ${git_cmd:+"$(dirname "$git_cmd")"} "${SYSTEM_DIRS[@]}"; do
	case ":$service_path:" in
	*":$dir:"*) ;;
	*) service_path=${service_path:+$service_path:}$dir ;;
	esac
done

# 틀($1. 없으면 서비스 정의의 틀)의 @@이름@@ 자리를 그 형식에 맞게 옮긴 값으로 채운다. 채우지 못한 자리가 남으면 멈춘다
render_definition() {
	local template=${1:-$DEFINITION_TEMPLATE}
	printf '%s' "$writer_hook_proof" |
	NAME="$name" LABEL="$label" NODE_BIN="$node_real" CHECKOUT="$checkout" PORT="$port" CONTENT="$content" CACHE="$cache" DATA="$data" \
		SERVICE_PATH="$service_path" LOG="$(log_of "$name")" SYNC_REMOTE="$sync_remote" MEDIA_STORE="$media_store" \
		"$node_real" "$shared/render-definition.mjs" "$DEFINITION_FORMAT" "$here/$template"
}

if [ "$dry_run" = 1 ] && [ "$check" = 0 ]; then
	if [ "$built" = 0 ]; then
		printf 'would: %s\n' "cd $checkout && $pnpm_cmd install --frozen-lockfile && $pnpm_cmd build"
	fi
	printf 'would: write %s\n' "$definition"
	service_start_plan
	if [ "$add_serve" = 1 ]; then
		printf 'would: %s\n' "${serve_cmd[*]}"
	else
		printf 'keep: Serve 의 HTTPS 포트 %s 는 이미 %s 로 이어진다\n' "$https_port" "$target"
	fi
	if [ "$auto_update" = 1 ]; then
		auto_update_on_plan
	elif auto_update_set; then
		auto_update_off_plan
	fi
	printf -- '--- %s\n' "$definition"
	render_definition
	exit 0
fi

# 그 포트를 듣는 주소를 읽는다. 읽지 못하면 비었는지 모르는 것이므로 멈춘다
addresses_of() {
	listening_addresses "$1" || fail "듣는 포트를 읽지 못했다. $1 번이 비었는지 몰라 멈춘다"
}

# 127.0.0.1:$port 로 온 연결을 이 서비스가 아닌 프로그램이 받는지 본다. 받으면 0, 아니면 1, 서비스의 pid 나 듣는 프로세스를 읽지
# 못해 모르면 2 다. 모르는 것을 다른 프로그램이라고 하면 멀쩡한 서비스를 내리게 된다
port_taken() {
	local addresses pid pids
	addresses=$(addresses_of "$port") || exit 1
	printf '%s\n' "$addresses" | grep -qxF -e 127.0.0.1 -e 0.0.0.0 -e '*' || return 1
	pid=$(service_pid) || return 2
	[ -n "$pid" ] || return 0
	pids=$(listening_pids "$port") || return 2
	! printf '%s\n' "$pids" | grep -qx "$pid"
}
# 그때 할 일. 기록이 남은 이름의 포트는 바꿀 수 없으므로 먼저 걷게 한다. 남은 Serve 항목이 그 프로그램을 여는 것도 알린다
port_advice() {
	if [ ! -f "$record" ]; then
		printf '다른 --port 를 고른다'
	else
		if [ "$use" = "proxy $target" ]; then printf '지금 HTTPS 포트 %s 로 그 프로그램이 테일넷에 열려 있다. ' "$https_port"; fi
		printf 'uninstall.sh --name %s 로 걷고 다른 --port 로 설치한다' "$name"
	fi
}
taken="다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:$port"
port_ready() {
	local code=0
	port_taken || code=$?
	case "$code" in
	0) fail "$taken. $(port_advice). 서비스와 Serve 는 건드리지 않았다" ;;
	1) ;;
	*) fail "127.0.0.1:$port 에서 듣는 프로그램이 이 서비스인지 확인하지 못했다. 아무것도 바꾸지 않았다" ;;
	esac
}

# Serve 에 새로 걸 HTTPS 포트를 다른 기기에서 닿는 주소에서 이미 듣는 프로그램이 있으면 멈춘다. Tailscale 은 Serve 에 걸린
# 포트로 온 테일넷 연결을 모두 가로채므로, 그 프로그램에 테일넷으로 닿던 사람이 허브를 보게 된다
https_port_ready() {
	local addresses
	addresses=$(addresses_of "$https_port") || exit 1
	addresses=$(printf '%s\n' "$addresses" | awk 'NF && !/^127\./ && !/^\[?::1\]?$/ && !/^\[?::ffff:127\./' | sort -u | tr '\n' ' ')
	[ -z "$addresses" ] ||
		fail "HTTPS 포트 $https_port 에서 다른 프로그램이 이미 듣는다(${addresses% }). 다른 --https-port 를 고른다. 기존 것은 건드리지 않았다"
}

# 암호가 필요하면 묻고, sudo 로 그 명령을 부를 수 있는지 본다. sudo -l 은 암호를 묻지 않을 때가 있어 sudo -v 로 따로 묻는다
serve_sudo_ready() {
	[ "$serve_sudo" = 1 ] || return 0
	{ sudo -v && sudo -l "${serve_cmd[@]:2}" >/dev/null; } ||
		fail "sudo 로 Serve 를 바꿀 수 없다(${serve_cmd[*]}). 기존 것은 건드리지 않았다"
}

# 새 정의를 쓴다. 같은 폴더의 새 0600 파일에만 쓰고 검사에 실패해도 내용은 표시하지 않는다. 검사하는 도구가 파일 이름의 꼴을 보므로 새
# 폴더 안에 제 이름으로 쓴다. --check 에서는 검사까지만 하고 쓰던 정의를 그대로 둔다
write_definition() (
	umask 077
	drafts=$(mktemp -d "$(dirname "$definition")/.presentation-hub.XXXXXXXX")
	draft="$drafts/$(basename "$definition")"
	trap 'unlink "$draft" 2>/dev/null || true; rmdir "$drafts" 2>/dev/null || true' EXIT
	render_definition > "$draft"
	check_definition "$draft" >/dev/null 2>&1 || fail "$DEFINITION_REJECTED"
	[ "$check" = 1 ] || mv "$draft" "$definition"
)

# 설치의 확인이라고 알리는 표시. 허브는 이 요청을 사람이 쓰는 것으로 세지 않는다. 세면 확인할 때마다 macOS 의 자동 갱신이 뒤로 밀린다
checking=(-H 'x-hub-check: 1')
# 테일넷 HTTPS 주소(url)가 200 으로 답하는지 본다. 서비스나 tailscaled 가 막 다시 떴으면 잠깐 답하지 않을 수 있어 몇 번 더 묻는다
url=''
https_answers() {
	local dns code pause problem
	for pause in 3 3 3 3 0; do
		problem=''
		dns=$("$ts" status --json | "$node_real" -e '
			let t = ""; process.stdin.on("data", (s) => (t += s)).on("end", () => console.log(String(JSON.parse(t).Self?.DNSName ?? "").replace(/\.$/, "")));
		' 2>/dev/null) || true
		url="https://$dns:$https_port/"
		if [ -z "$dns" ]; then
			problem='이 기기의 테일넷 이름을 읽지 못했다(tailscale status --json 의 Self.DNSName)'
		else
			# 뿌리(/)는 덱 목록으로 보낸다(307). 보냄을 따라가 응답을 끝까지 받은 뒤 최종 상태가 200 인지 본다
			code=$(curl -sSL "${checking[@]}" -o /dev/null -w '%{http_code}' --max-time 15 "$url") ||
				problem="HTTPS 주소의 응답을 끝까지 받지 못했다(curl 종료 코드 $?): $url"
			if [ -z "$problem" ] && [ "$code" != 200 ]; then problem="HTTPS 주소가 200 으로 답하지 않는다($code): $url"; fi
		fi
		[ -n "$problem" ] || return 0
		sleep "$pause"
	done
	fail "$problem"
}

platform_ready
# 몇 분 걸리는 빌드를 마친 뒤에야 멈추지 않게 먼저 본다. 빌드하는 사이에 달라질 수 있으므로 바꾸기 직전에 다시 본다
port_ready
if [ "$add_serve" = 1 ]; then
	https_port_ready
	serve_sudo_ready
fi

if [ "$check" = 1 ]; then
	write_definition
	# 허브는 답하는데 HTTPS 주소만 닿지 않으면 다시 띄운 뒤의 확인도 지나지 못한다. 허브가 이미 답하지 않으면 새 판이 고칠 수 있다
	if curl -fs "${checking[@]}" -o /dev/null --max-time 5 "$target/"; then https_answers; fi
	exit 0
fi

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
if [ "$built" = 0 ]; then
	echo "빌드: $checkout"
	# pnpm 과 빌드 도구는 PATH 의 node 로 돈다. 셸 설정 없이 깐 Node 는 PATH 에 없을 수 있고, 있더라도 판이 다를 수 있다
	(cd "$checkout" && export PATH="$(dirname "$node_real"):$PATH" && "$pnpm_cmd" install --frozen-lockfile && "$pnpm_cmd" build)
fi
[ -f "$checkout/build/index.js" ] || fail "빌드 산출물이 없다: $checkout/build/index.js"

after=$(source_identity) || fail '빌드 중 허브나 내용 폴더가 바뀌었다'
[ "$before" = "$after" ] || fail '빌드 중 허브나 내용 폴더가 바뀌었다'
serve_plan
port_ready
storage_root "$root"
mkdir -p "$(dirname "$definition")" "$cache" "$data"
write_definition
# 다시 설치할 때는 기록도 바로 새 정의에 맞춘다. 첫 설치의 기록은 Serve 를 바꾸기 직전에 쓴다
defined=1
if [ -n "$prev_port" ]; then write_record "$recorded"; fi

# 띄운 뒤에 멈추면 까닭과 관계없이 지나는 곳이다. 서비스를 그대로 두어도 되는지 보고, 안 되면 내리고 정의를 지운다. 정의를
# 남기면 다음에 로그인하거나 부팅할 때 다시 뜬다. 여기서 실패해도 잠금은 푼다
settle() {
	local code=$?
	if [ "$code" != 0 ]; then (leave_safely) || true; fi
	drop_lock
	exit "$code"
}
leave_safely() {
	# 새로 읽지 못하면 앞서 읽은 것으로 정한다
	serve_read || true
	if [ -n "$open" ]; then
		# 허브에는 로그인이 없다. 남이 만든 항목은 그대로 두고 허브를 내린다
		withdraw "허브가 인터넷에 열려 있는데($open)"
		echo "허브가 인터넷에 열려 있어($open) 서비스를 내렸다. 그 항목을 걷은 뒤 다시 설치한다" >&2
	# 그대로 두면 다시 뜨기를 되풀이하다가 그 프로그램이 잠깐 꺼진 사이에 포트를 차지한다. 서비스가 다시 뜨는 순간에 잘못 읽은
	# 것으로 내리지 않게 두 번 본다
	elif (port_taken) && sleep 1 && (port_taken); then
		withdraw "$taken."
		echo "$taken. 그 포트를 두고 겨루지 않게 서비스를 내렸다. $(port_advice)" >&2
	# 업데이트가 부른 설치면 남은 서비스를 그쪽이 되돌린다
	elif [ "$built" = 0 ]; then
		if [ "$use" = "proxy $target" ]; then running="$running. HTTPS 포트 $https_port 의 Serve 항목도 남아 있다"; fi
		echo "$running. 걷으려면 uninstall.sh --name $name 을 돌린다. $(log_hint)" >&2
	fi
}
# 서비스를 내리고 정의를 지운다. 하지 못했으면 $1 뒤에 까닭을 붙여 멈춘다
withdraw() {
	# 타이머를 남기면 다음 업데이트가 내린 서비스를 다시 띄운다
	if auto_update_set; then (auto_update_off) || true; fi
	(service_stop) || fail "$1 서비스를 내리지 못했다. uninstall.sh --name $name 으로 걷는다"
	rm -f "${definition:?}" || fail "$1 서비스는 내렸지만 정의를 지우지 못했다: $definition. 다시 뜨지 않게 그 파일을 지운다"
	service_forget
	# 이번에 더한 항목을 남기면 그 포트를 쓰는 다른 프로그램이 테일넷에 열린다. 지금도 이 대상일 때만 걷는다
	if [ "$added" = 1 ] && serve_read && [ "$use" = "proxy $target" ] && "${serve_off[@]}" >&2; then
		use=free
		rm -f "${record:?}"
	fi
}

added=0
service_register
running='서비스 정의는 남아 있다'
trap settle EXIT
# 다시 설치할 때 이미 올라간 서비스는 내리고 올린다
service_start
running='서비스는 올라가 있다'

pid=''
for _ in $(seq 1 60); do
	pid=$(service_pid || true)
	[ -n "$pid" ] && break
	sleep 0.5
done
[ -n "$pid" ] || fail '서비스가 뜨지 않았다'

ok=0
for _ in $(seq 1 120); do
	if curl -fs -o /dev/null --max-time 5 "$target/"; then ok=1; break; fi
	sleep 0.5
done
[ "$ok" = 1 ] || fail "서비스가 $target 에서 답하지 않는다"

# 답한 것이 이 서비스인지 본다. 다른 프로그램이 그 포트를 이미 쓰면 허브는 묶지 못하고 다시 뜨기를 되풀이하는데,
# 그 프로그램이 답해 테일넷에 열리면 안 된다
# 그 포트를 듣는 프로세스 가운데 지금 서비스의 pid 가 있어야 한다. pid 나 듣는 프로세스를 읽지 못하면 멈춘다
service_answers() {
	pid=$(service_pid || true)
	case "$pid" in
	'' | *[!0-9]*) fail '서비스의 pid 를 읽지 못했다. 다시 뜨기를 되풀이하는지 로그를 본다' ;;
	esac
	listening_pids "$port" | grep -qx "$pid" || fail "127.0.0.1:$port 에서 듣는 프로세스가 이 서비스(pid $pid)인지 확인하지 못했다"
}

# 그사이 Serve 와 듣는 프로그램이 바뀌었을 수 있으므로 더하기 직전에 다시 읽는다. sudo 가 암호를 다시 물으면 기다리는
# 사이에도 바뀔 수 있어 그보다 뒤에 읽는다. 이 서비스가 답하는지는 맨 끝에 본다. 더할 때는 기록을 먼저 쓴다. 더한 뒤 끊겨도
# 다시 돌린 설치가 그 항목을 남이 만든 것으로 적지 않게 하기 위해서다(더하지 못했으면 걷기는 빈 포트를 보고 넘어간다)
if [ "$add_serve" = 1 ]; then serve_sudo_ready; fi
serve_plan
if [ "$add_serve" = 1 ]; then https_port_ready; fi
service_answers
if [ "$add_serve" = 1 ]; then
	write_record true
	# 테일넷에서 Serve 나 HTTPS 인증서를 켜지 않았으면 tailscale 이 켜는 주소를 표준 출력에 낸다
	if ! "${serve_cmd[@]}" >&2; then
		write_record "$prev_owned"
		fail "Serve 에 항목을 더하지 못했다(${serve_cmd[*]}). $(serve_denied_hint)"
	fi
	added=1
	use="proxy $target"
else
	write_record "$prev_owned"
	if [ "$entry_known" = 0 ]; then
		echo "HTTPS 포트 $https_port 는 이미 이 허브로 이어져 있었다. 이 설치가 만든 항목이 아니어서 걷을 때도 그대로 둔다" >&2
	fi
fi

https_answers
# 확인하는 사이에 인터넷에 열렸거나, Serve 나 포트의 주인이 바뀌었으면 그 답은 이 설치가 연 허브의 것이 아니다
serve_read || exit 1
serve_closed
[ "$use" = "proxy $target" ] || fail "확인하는 사이에 Serve 의 HTTPS 포트 $https_port 가 바뀌었다($use)"
service_answers

# 이 뒤로 이 체크아웃이 이 이름의 허브다. 끊긴 업데이트가 남긴 기록이 있어도 이어서 하지 않는다
if [ "$built" = 0 ]; then rm -f "$state/update/pending"; fi
if [ "$auto_update" = 1 ]; then
	auto_update_on
elif auto_update_set; then
	auto_update_off
	auto_update_left "$checkout"
fi
# 스스로 업데이트하지 않는 허브의 화면에 앞 설치의 업데이트 결과가 남지 않게 한다. 걷은 뒤 다시 설치했으면 켜 둔 흔적은 이미 없다
if ! auto_update_records; then rm -f "$data/update.json"; fi

echo "서비스: $label (pid $pid), $(log_hint)"
echo "주소: $url"
