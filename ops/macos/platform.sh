# shellcheck shell=bash
# 여기서 정한 값은 ops/shared 의 스크립트가 쓰고, name·label·definition 은 그 스크립트가 정한다
# shellcheck disable=SC2034,SC2154
# macOS 사용자 LaunchAgent 로 띄우고 내리는 법. ops/shared 의 설치·걷기 차례가 이 이름들을 부른다. 따로 돌리지 않는다.
# 이 파일에는 기기의 경로·호스트 이름·포트를 적지 않는다.

DEFINITION_FORMAT=plist
DEFINITION_TEMPLATE=presentation-hub.plist.template
DEFINITION_REJECTED='plist 가 올바르지 않다'
SYSTEM_DIRS=(/usr/bin /bin /usr/sbin /sbin)

definition_of() { printf '%s/Library/LaunchAgents/%s.plist' "$HOME" "$(label_of "$1")"; }
state_of() { printf '%s/Library/Application Support/presentation-hub/%s' "$HOME" "$1"; }
log_of() { printf '%s/Library/Logs/presentation-hub/%s.log' "$HOME" "$1"; }
# 저장 폴더에 경로 기록이 없던 이전 판의 plist. storage-root.mjs 가 그때의 허브와 내용 폴더를 여기서 읽는다
legacy_plist_of() { definition_of "$1"; }

domain="gui/$(id -u)"
log_hint() { printf '로그: %s' "$(log_of "$name")"; }

# 서비스 관리자에 닿는지 본다. launchd 는 늘 있다
manager_ready() { :; }

# macOS 의 허브는 발표하는 기기에서 돈다. 때마다 바꾸는 이 방식 대신, 아무도 쓰지 않을 때를 기다리는 auto-update.mjs 를 따로 켠다
auto_update_supported() {
	fail '--auto-update 는 Linux 에서만 받는다. macOS 의 허브는 발표하는 기기에서 돌아, 발표 도중에 스스로 다시 뜨면 안 된다. 쓰지 않을 때만 새 판을 받게 하려면 설치한 뒤 node ops/macos/auto-update.mjs on 을 돌린다'
}
auto_update_set() { return 1; }
# 이 체크아웃의 auto-update.mjs 를 켜 두었는지. 켜 두었으면 회차마다 결과를 남긴다. 다른 체크아웃의 것은 이 허브를 올리지 않는다
auto_update_records() {
	local updater="$HOME/Library/LaunchAgents/dev.presentation-hub-update.plist"
	[ "$(plutil -extract ProgramArguments.1 raw -o - "$updater" 2>/dev/null)" = "$checkout/ops/macos/auto-update.mjs" ]
}

# 이 기기에 설치할 수 있는지 본다. 아니면 까닭을 내고 멈춘다
platform_ready() {
	[ "$(uname -s)" = Darwin ] || fail '설치는 macOS 에서만 한다(--dry-run 은 어디서나 돈다)'
	mkdir -p "$(dirname "$(log_of "$name")")"
}

check_definition() { plutil -lint "$1"; }

service_start_plan() { printf 'would: launchctl bootstrap %s %s\n' "$domain" "$definition"; }

# launchd 가 아는 이 서비스의 상태를 낸다. 올라가 있지 않으면 빈 값이다. launchctl 의 종료 코드 113 은 그 서비스가 없다는 뜻이고,
# 112 는 그 계정이 화면에 로그인해 있지 않아 서비스를 올릴 자리(gui/<uid>)도 없다는 뜻이다. 그 밖의 까닭으로 읽지 못하면 실패한다
service_state() {
	local out code=0
	out=$(launchctl print "$domain/$label" 2>/dev/null) || code=$?
	case "$code" in
	0) printf '%s\n' "${out:-올라가 있다}" ;;
	112 | 113) ;;
	*) return 1 ;;
	esac
}

# 올라간 서비스를 내리고 launchd 가 잊을 때까지 기다린다. 잊은 것을 보지 못하면 실패한다
service_unload() {
	local state
	if state=$(service_state) && [ -z "$state" ]; then return 0; fi
	launchctl bootout "$domain/$label" || true
	for _ in $(seq 1 150); do
		if state=$(service_state) && [ -z "$state" ]; then return 0; fi
		sleep 0.2
	done
	return 1
}

# launchd 는 올릴 때 정의를 읽는다
service_register() { :; }

# 이미 올라간 서비스가 있으면 내렸다가 새 정의로 올린다
service_start() {
	service_unload || true
	launchctl bootstrap "$domain" "$definition" || fail '서비스를 띄우지 못했다'
}

# 지금 서비스의 pid. 없으면 빈 값이다. 읽지 못하면 실패한다
service_pid() {
	local state
	state=$(service_state) || return 1
	printf '%s\n' "$state" | awk '$1 == "pid" && $2 == "=" { print $3; exit }'
}

# 그 포트를 듣는 주소를 한 줄에 하나씩 낸다. lsof 와 달리 다른 계정의 프로그램도 보인다. 모든 주소면 * 다
listening_addresses() {
	local out
	out=$(netstat -an -p tcp) || return 1
	printf '%s\n' "$out" | awk -v port="$1" '$NF == "LISTEN" && sub("\\." port "$", "", $4) { print $4 }'
}

# 127.0.0.1 의 그 포트를 듣는 프로세스의 pid 를 한 줄에 하나씩 낸다. 읽지 못하면 실패한다. lsof 는 찾은 것이 없을 때도 1 로 끝나므로,
# 이 셸을 찾아 보고 가린다
listening_pids() {
	lsof -nP -a -iTCP@127.0.0.1:"$1" -sTCP:LISTEN -t 2>/dev/null || lsof -a -p $$ -d cwd -t >/dev/null 2>&1
}

service_stop_plan() { printf 'would: launchctl bootout %s/%s\n' "$domain" "$label"; }

service_stop() { service_unload || fail "서비스를 내리지 못했다: launchctl bootout $domain/$label"; }

# 정의를 지운 뒤 서비스 관리자가 그 이름을 잊게 한다. launchd 는 내릴 때 이미 잊었다
service_forget() { :; }
