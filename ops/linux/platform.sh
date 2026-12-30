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
	systemctl --user daemon-reload || fail 'systemd 가 새 정의를 읽지 못했다: systemctl --user daemon-reload'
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
	systemctl --user disable --now "$(unit_of "$name")" >/dev/null 2>&1 || true
	service_pause
}

# 내리기만 한다. 정의와 부팅할 때 뜨는 설정은 그대로 둔다
service_pause() {
	unit_down "$(unit_of "$name")" || fail "서비스를 내리지 못했다: systemctl --user stop $(unit_of "$name")"
}

# 유닛 $1 을 내린다. 이미 내려가 있으면 그대로 둔다. 내려간 것을 보지 못하면 실패한다
unit_down() {
	unit_is_down "$1" || systemctl --user stop "$1" >/dev/null 2>&1 || true
	unit_is_down "$1"
}
unit_is_down() {
	case "$(systemctl --user show "$1" -p ActiveState --value)" in inactive | failed) return 0 ;; esac
	return 1
}
# 유닛 $1 이 돌거나 systemd 가 다시 띄우는 중인지. 상태를 읽지 못하면 아니라고 본다
unit_is_up() {
	case "$(systemctl --user show "$1" -p ActiveState --value)" in active | activating | reloading) return 0 ;; esac
	return 1
}

# 정의를 지운 뒤 서비스 관리자가 그 이름을 잊게 한다
service_forget() {
	systemctl --user daemon-reload
	systemctl --user reset-failed "$(unit_of "$name")" 2>/dev/null || true
}

# ---------- 스스로 하는 업데이트 ----------

# 타이머가 때마다 서비스를 띄우고, 그 서비스가 update.sh 를 돌린다. $2 는 service 나 timer 다
update_unit_of() { printf '%s.update.%s' "$(label_of "$1")" "$2"; }
update_definition_of() { printf '%s/.config/systemd/user/%s' "$HOME" "$(update_unit_of "$1" "$2")"; }

auto_update_supported() { :; }

# 이번 설치가 업데이트를 켜는지. 켜 두면 회차마다 결과를 남긴다
auto_update_records() { [ "$auto_update" = 1 ]; }

# 이 이름의 업데이트가 걸려 있는지
auto_update_set() { [ -e "$(update_definition_of "$name" timer)" ] || [ -e "$(update_definition_of "$name" service)" ]; }

# 업데이트는 체크아웃 폴더를 통째로 바꾼다. 그래도 되는 체크아웃인지 보고, 아니면 까닭을 내고 멈춘다. checkout 과 content 는
# 링크를 푼 경로다. 체크아웃에는 아무것도 쓰지 않는다
auto_update_ready() {
	local branch changed kept other
	[ -d "$checkout/.git" ] ||
		fail "업데이트는 따로 받은 체크아웃(git clone)에서만 한다. 연결 워크트리와 Git 이력이 없는 폴더는 바꾸지 않는다: $checkout"
	[ -z "$(ls -A "$checkout/.git/worktrees" 2>/dev/null)" ] ||
		fail "이 체크아웃에 딸린 워크트리가 있다(git worktree list). 폴더를 바꾸면 그 워크트리가 끊긴다: $checkout"
	branch=$(git -C "$checkout" symbolic-ref -q --short HEAD || true)
	[ "$branch" = main ] || fail "체크아웃이 main 이 아니다(${branch:-브랜치 없음}): $checkout"
	git -C "$checkout" config --get remote.origin.url >/dev/null || fail "체크아웃에 원격 origin 이 없다: $checkout"
	changed=$(git --no-optional-locks -C "$checkout" status --porcelain --untracked-files=normal) || fail "체크아웃의 상태를 읽지 못했다: $checkout"
	[ -z "$changed" ] ||
		fail "체크아웃에 커밋하지 않은 파일이 있다($(printf '%s\n' "$changed" | head -n 1)). 되돌리거나 치운 뒤에 업데이트한다: $checkout"
	# 폴더를 바꾸면 이 체크아웃의 다른 브랜치와 stash 는 물러난 폴더로 가고, 다음 업데이트에서 지워질 수 있다. main 은 update.sh 가 원격과 견준다
	kept=$(git -C "$checkout" log -1 --format=%S --exclude=main --branches --not HEAD --remotes) || fail "체크아웃의 브랜치를 읽지 못했다: $checkout"
	[ -z "$kept" ] || fail "원격에 없는 커밋이 든 브랜치가 있다($kept). 올리거나 지운 뒤에 업데이트한다: $checkout"
	! git -C "$checkout" rev-parse -q --verify refs/stash >/dev/null ||
		fail "체크아웃에 stash 가 남아 있다. 꺼내거나 지운 뒤에 업데이트한다: $checkout"
	case "$content/" in
	"$checkout/" | "$checkout/examples/content/") ;;
	"$checkout/"*) fail "내용 폴더가 체크아웃 안에 있어 업데이트할 때 함께 옮겨진다. 밖으로 옮긴다: $content" ;;
	esac
	for other in "$HOME/.config/systemd/user/$LABEL_PREFIX".*.service; do
		[ "$other" != "$definition" ] || continue
		! grep -qxF -e "WorkingDirectory=${checkout//%/%%}" -e "WorkingDirectory=${checkout//%/%%}.next" \
			-e "WorkingDirectory=${checkout//%/%%}.previous" "$other" 2>/dev/null ||
			fail "다른 서비스($(basename "$other"))도 이 체크아웃이나 업데이트가 쓸 옆 폴더(.next, .previous)로 돈다. 바꾸면 그 서비스가 깨지므로 체크아웃을 따로 준다: $checkout"
	done
	[ -w "$(dirname "$checkout")" ] || fail "체크아웃 옆에 새 판을 빌드할 폴더를 만들 수 없다: $(dirname "$checkout")"
}

auto_update_on_plan() {
	printf 'would: write %s\n' "$(update_definition_of "$name" service)" "$(update_definition_of "$name" timer)"
	printf 'would: systemctl --user enable --now %s\n' "$(update_unit_of "$name" timer)"
}

# 두 정의를 쓰고 타이머를 켠다. 서비스 정의처럼 새 파일에 쓰고, 검사한 뒤 제자리로 옮긴다
auto_update_on() {
	local timer
	timer=$(update_unit_of "$name" timer)
	(
		umask 077
		drafts=$(mktemp -d "$(dirname "$definition")/.presentation-hub.XXXXXXXX")
		trap 'rm -rf "${drafts:?}"' EXIT
		service="$drafts/$(update_unit_of "$name" service)"
		render_definition presentation-hub.update.service.template > "$service"
		render_definition presentation-hub.update.timer.template > "$drafts/$timer"
		# 타이머는 띄울 서비스가 곁에 있어야 통과한다
		systemd-analyze --user --man=no verify "$service" "$drafts/$timer" >/dev/null 2>&1 || fail 'systemd 가 업데이트의 정의를 받지 않는다'
		mv "$service" "$drafts/$timer" "$(dirname "$definition")"
	)
	systemctl --user daemon-reload
	systemctl --user enable --now "$timer" >/dev/null 2>&1 || fail "업데이트 타이머를 켜지 못했다: systemctl --user enable --now $timer"
	echo "업데이트: 켜져 있다. 로그: journalctl --user -u $(update_unit_of "$name" service)"
}

auto_update_off_plan() {
	printf 'would: systemctl --user disable --now %s\n' "$(update_unit_of "$name" timer)"
	printf 'would: rm %s\n' "$(update_definition_of "$name" service)" "$(update_definition_of "$name" timer)"
}

# 타이머를 끄고 두 정의를 지운다. 업데이트가 부른 설치도 여기를 지날 수 있으므로 도는 업데이트는 끝내지 않는다. 손으로 부른 설치와
# 걷기는 잠금을 쥐고 있어, 그때 도는 다른 업데이트는 없다
auto_update_off() {
	local timer
	timer=$(update_unit_of "$name" timer)
	systemctl --user disable --now "$timer" >/dev/null 2>&1 || true
	unit_down "$timer" || fail "업데이트 타이머를 끄지 못했다: systemctl --user stop $timer"
	rm -f "$(update_definition_of "$name" service)" "$(update_definition_of "$name" timer)"
	systemctl --user daemon-reload
	systemctl --user reset-failed "$timer" "$(update_unit_of "$name" service)" 2>/dev/null || true
}

# 업데이트가 제 것으로 쓰는 폴더의 표시. 같은 이름의 남의 폴더를 덮거나 지우지 않게 본다. 링크는 따라가지 않는다. 링크 끝의 표시는
# 다른 허브의 것일 수 있다
UPDATE_MARK=presentation-hub-update
update_owned() { [ ! -L "$1" ] && [ -f "$1/.git/$UPDATE_MARK" ]; }

# 업데이트를 끈 뒤 체크아웃 $1 옆에 남는 폴더를 알린다
auto_update_left() {
	local folder
	for folder in "$1.next" "$1.previous"; do
		if update_owned "$folder"; then echo "업데이트가 쓰던 폴더가 남아 있다. 더 쓰지 않으면 지운다: $folder"; fi
	done
}
