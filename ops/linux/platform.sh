# shellcheck shell=bash
# 여기서 정한 값은 ops/shared 의 스크립트가 쓰고, name·label·definition 은 그 스크립트가 정한다
# shellcheck disable=SC2034,SC2154
# systemd 사용자 서비스로 띄우고 내리는 법. ops/shared 의 설치·걷기 차례가 이 이름들을 부른다. 따로 돌리지 않는다.
# 이 파일에는 기기의 경로·호스트 이름·포트를 적지 않는다.

DEFINITION_FORMAT=unit
DEFINITION_TEMPLATE=presentation-hub.service.template
DEFINITION_REJECTED='systemd 가 서비스 정의를 받지 않는다. Node 의 경로에 따옴표나 역슬래시가 있으면 다른 자리의 Node 를 HUB_NODE 에 준다'
SYSTEM_DIRS=(/usr/local/bin /usr/bin /bin /usr/sbin /sbin)

unit_of() { printf '%s.service' "$(label_of "$1")"; }
definition_of() { printf '%s/.config/systemd/user/%s' "$HOME" "$(unit_of "$1")"; }
state_of() { printf '%s/.local/state/presentation-hub/%s' "$HOME" "$1"; }
# 로그는 journald 가 받는다. 용량 한도와 오래된 기록 정리를 journald 가 맡으므로 파일로 따로 쌓지 않는다
log_of() { :; }
# 경로 기록이 없던 이전 판은 macOS 에만 있었다
legacy_plist_of() { :; }

log_hint() { printf '로그: journalctl --user -u %s' "$(unit_of "$name")"; }

# systemd 가 그 이름의 정의를 읽은 자리. 읽은 것이 없으면 빈 값이다. 파일을 지운 뒤에도 읽은 자리를 기억한다
unit_source() { systemctl --user show "$(unit_of "$name")" -p FragmentPath --value; }
# 그 자리 $1 이 이 스크립트가 쓰는 정의인지
own_unit() { [ "$1" = "$definition" ] || [ "$1" -ef "$definition" ]; }

# 사용자 systemd 에 닿는지, 같은 이름의 다른 서비스가 없는지 본다. sudo 나 su 로 바꾼 셸은 그 계정의 systemd 에 닿지 못한다
manager_ready() {
	local command source
	for command in systemctl systemd-analyze loginctl ss; do
		command -v "$command" >/dev/null || fail "$command 를 찾지 못했다. systemd 와 iproute2 가 있는 Linux 에서 돌린다"
	done
	systemctl --user show-environment >/dev/null 2>&1 ||
		fail "이 계정의 systemd 에 닿지 못했다(systemctl --user). sudo 나 su 로 바꾼 셸이면 그 계정으로 직접 로그인(ssh 포함)해 다시 돌린다"
	source=$(unit_source)
	[ -z "$source" ] || own_unit "$source" ||
		fail "systemd 가 같은 이름의 서비스를 다른 자리에서 읽는다($source). 다른 --name 을 쓰거나 그 서비스를 먼저 걷는다. 아무것도 바꾸지 않았다"
}

# 이 기기에 설치할 수 있는지 본다. 아니면 까닭을 내고 멈춘다
platform_ready() {
	[ "$(uname -s)" = Linux ] || fail '설치는 Linux 에서만 한다(--dry-run 은 어디서나 돈다)'
	manager_ready
	# linger 가 꺼져 있으면 그 계정이 모두 로그아웃할 때 서비스도 꺼지고, 재부팅한 뒤에는 누가 로그인할 때까지 뜨지 않는다
	[ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null || true)" = yes ] ||
		fail "로그아웃하거나 재부팅하면 허브가 꺼진다. 이 명령을 한 번 실행하고 다시 돌린다: sudo loginctl enable-linger $(id -un)"
}

check_definition() { systemd-analyze --user --man=no verify "$1"; }

service_start_plan() { printf 'would: systemctl --user enable %s && systemctl --user restart %s\n' "$(unit_of "$name")" "$(unit_of "$name")"; }

# systemd 가 새 정의를 읽게 하고, 읽은 것이 그 정의인지 본다
service_register() {
	systemctl --user daemon-reload
	{ [ "$(systemctl --user show "$(unit_of "$name")" -p LoadState --value)" = loaded ] && own_unit "$(unit_source)"; } ||
		fail "systemd 가 $definition 을 읽지 않는다. 이 계정의 systemd 가 다른 설정 폴더를 쓰는지 본다(XDG_CONFIG_HOME)"
}

# 부팅할 때 뜨게 걸고 새 정의로 띄운다. 이미 떠 있으면 내렸다가 띄운다
service_start() {
	local unit
	unit=$(unit_of "$name")
	systemctl --user enable "$unit" >/dev/null 2>&1 || fail "부팅할 때 뜨게 걸지 못했다: systemctl --user enable $unit"
	systemctl --user restart "$unit" || fail '서비스를 띄우지 못했다'
}

# 지금 서비스의 pid. 없으면 빈 값이다(systemd 는 0 으로 답한다). 읽지 못하면 실패한다
service_pid() {
	local pid
	pid=$(systemctl --user show "$(unit_of "$name")" -p MainPID --value 2>/dev/null) || return 1
	if [ "$pid" != 0 ]; then printf '%s' "$pid"; fi
}

# 그 포트를 듣는 주소를 한 줄에 하나씩 낸다. 다른 계정의 프로그램도 보인다. 모든 주소면 0.0.0.0 이나 * 다.
# 장치 하나에 묶은 주소에서는 %장치를, IPv6 소켓으로 묶은 IPv4 주소에서는 [::ffff:…] 를 벗겨 같은 주소로 본다
listening_addresses() {
	local out
	out=$(ss -ltnH "sport = :$1") || return 1
	printf '%s\n' "$out" | awk 'NF {
		sub(/:[0-9]+$/, "", $4); sub(/%[^\]]*/, "", $4)
		if ($4 ~ /^\[::ffff:[0-9.]+\]$/) $4 = substr($4, 9, length($4) - 9)
		print $4
	}'
}

# 127.0.0.1 의 그 포트를 듣는 프로세스의 pid 를 한 줄에 하나씩 낸다. 다른 계정의 프로세스는 pid 가 보이지 않는다. 읽지 못하면
# 실패한다
listening_pids() {
	local out
	out=$(ss -ltnpH "src 127.0.0.1 and sport = :$1" 2>/dev/null) || return 1
	printf '%s\n' "$out" | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u
}

service_stop_plan() { printf 'would: systemctl --user disable --now %s\n' "$(unit_of "$name")"; }

# 내리고 부팅할 때 뜨지 않게 한다. 정의 파일이 먼저 사라졌어도 도는 프로세스는 내린다
service_stop() {
	local unit
	unit=$(unit_of "$name")
	systemctl --user disable --now "$unit" >/dev/null 2>&1 || systemctl --user stop "$unit" >/dev/null 2>&1 || true
	case "$(systemctl --user show "$unit" -p ActiveState --value)" in
	inactive | failed) ;;
	*) fail "서비스를 내리지 못했다: systemctl --user stop $unit" ;;
	esac
}

# 정의를 지운 뒤 서비스 관리자가 그 이름을 잊게 한다
service_forget() {
	systemctl --user daemon-reload
	systemctl --user reset-failed "$(unit_of "$name")" 2>/dev/null || true
}
