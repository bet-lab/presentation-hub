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

# 이 기기에 설치할 수 있는지 본다. 아니면 까닭을 내고 멈춘다
platform_ready() {
	[ "$(uname -s)" = Darwin ] || fail '설치는 macOS 에서만 한다(--dry-run 은 어디서나 돈다)'
	mkdir -p "$(dirname "$(log_of "$name")")"
}

check_definition() { plutil -lint "$1"; }

service_start_plan() { printf 'would: launchctl bootstrap %s %s\n' "$domain" "$definition"; }

# 이미 올라간 서비스가 있으면 내렸다가 새 정의로 올린다
service_start() {
	if launchctl print "$domain/$label" >/dev/null 2>&1; then
		launchctl bootout "$domain/$label" || true
		for _ in $(seq 1 50); do
			launchctl print "$domain/$label" >/dev/null 2>&1 || break
			sleep 0.2
		done
	fi
	launchctl bootstrap "$domain" "$definition" || fail "서비스를 띄우지 못했다. uninstall.sh --name $name 으로 걷는다. $(log_hint)"
}

# 지금 서비스의 pid. 없으면 빈 값이다
service_pid() {
	launchctl print "$domain/$label" 2>/dev/null | awk '$1 == "pid" && $2 == "=" { print $3; exit }'
}

# 그 포트를 듣는 주소를 한 줄에 하나씩 낸다. lsof 와 달리 다른 계정의 프로그램도 보인다. 모든 주소면 * 다
listening_addresses() {
	local out
	out=$(netstat -an -p tcp) || return 1
	printf '%s\n' "$out" | awk -v port="$1" '$NF == "LISTEN" && sub("\\." port "$", "", $4) { print $4 }'
}

# 127.0.0.1 의 그 포트를 듣는 프로세스의 pid 를 한 줄에 하나씩 낸다
listening_pids() { lsof -nP -a -iTCP@127.0.0.1:"$1" -sTCP:LISTEN -t 2>/dev/null || true; }

service_stop_plan() { printf 'would: launchctl bootout %s/%s\n' "$domain" "$label"; }

service_stop() {
	if launchctl print "$domain/$label" >/dev/null 2>&1; then
		launchctl bootout "$domain/$label"
	fi
}

# 정의를 지운 뒤 서비스 관리자가 그 이름을 잊게 한다. launchd 는 내릴 때 이미 잊었다
service_forget() { :; }
