import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fakeCheckout, fakeCommands, fakeEnv, fakeTailscale, runScript, stateDir, type Run } from './ops.ts';

// Linux 의 설치·걷기·업데이트를 systemd·Tailscale 없이 돌리는 도구. 이름 probe, 포트 18001, HTTPS 포트 18002 로 설치한다

export const UNIT = 'dev.presentation-hub.probe.service';
/** 스스로 하는 업데이트의 서비스와 그것을 때마다 띄우는 타이머 */
export const UPDATER = 'dev.presentation-hub.probe.update.service';
export const TIMER = 'dev.presentation-hub.probe.update.timer';
export const TARGET = 'http://127.0.0.1:18001';
export const FREE = {};

/** 홈의 during-<순간> 을 돌린다. 설치하는 사이에 다른 사람이 하는 일의 대역이다 */
const DURING = 'during() { if [ -f "$HOME/during-$1" ]; then sh "$HOME/during-$1"; fi; }';

/** 127.0.0.1:18001 로 온 연결을 받는 주소. 다른 프로그램이 여기서 들으면 허브는 그 포트를 묶지 못한다 */
const COVERS = '^(127\\.0\\.0\\.1|0\\.0\\.0\\.0(%[a-z0-9]+)?|\\[::ffff:127\\.0\\.0\\.1\\]|\\*):18001( |$)';

/**
 * ss 의 대역. 홈의 ports 에 다른 프로그램이 듣는 곳을 "<주소>:<포트> <프로세스>" 로 한 줄씩 적는다.
 * 서비스가 떠 있고 다른 프로그램이 막지 않으면 이 서비스도 듣는다.
 */
const SS = `
case "$*" in "-ltnH sport = :"* | "-ltnpH src 127.0.0.1 and sport = :"*) ;; *) exit 2 ;; esac
[ "\${SS-1}" = 1 ] || exit 1
case "$*" in
"-ltnH "*18002) [ ! -f "$HOME/ss-fails" ] || exit 1 ;;
"-ltnpH "*) [ "\${SS_PIDS-1}" = 1 ] || exit 1 ;;
esac
{
	cat "$HOME/ports" 2>/dev/null
	if [ -f "$HOME/running" ] && ! grep -qE '${COVERS}' "$HOME/ports" 2>/dev/null; then
		echo '127.0.0.1:18001 users:(("node",pid=123,fd=21))'
	fi
} | while read -r address users; do
	case "$*" in
	"-ltnH sport = :\${address##*:}") echo "LISTEN 0 511 $address 0.0.0.0:*" ;;
	"-ltnpH src 127.0.0.1 and sport = :\${address##*:}")
		case "$address" in 127.0.0.1:*) echo "LISTEN 0 511 $address 0.0.0.0:* $users" ;; esac ;;
	esac
done`;

/**
 * 사용자 systemd 의 대역. 정의는 daemon-reload 때 읽고, 읽지 않은 서비스는 걸거나 띄우지 못한다.
 * 홈의 loaded·enabled·running 파일이 그 상태다. 업데이트 타이머가 켜져 있으면 timer 파일이 있다. 상태를 바꾸는 명령은 journal 에
 * 한 줄씩 적는다. 홈에 state-unread 가 있으면 서비스가 도는지 답하지 못한다.
 */
export const SYSTEMCTL = `${DURING}
[ "$1" = --user ] || { echo "시스템 서비스를 건드렸다: $*" >&2; exit 1; }
shift
units="$HOME/.config/systemd/user"
file="$units/${UNIT}"
case "$1" in show | show-environment) ;; *) printf '%s\\n' "$*" >> "$HOME/journal" ;; esac
case "$*" in
show-environment) [ "\${MANAGER-1}" = 1 ] ;;
daemon-reload) if [ -f "$file" ] && [ "\${READS_CONFIG-1}" = 1 ]; then cp "$file" "$HOME/loaded"; else rm -f "$HOME/loaded"; fi ;;
"enable ${UNIT}") test -f "$HOME/loaded" && touch "$HOME/enabled" ;;
"restart ${UNIT}") test -f "$HOME/loaded" && cp "$HOME/loaded" "$HOME/running"; during start ;;
"disable --now ${UNIT}") rm -f "$HOME/enabled"; [ "\${STOPS-1}" = 1 ] && rm -f "$HOME/running" ;;
"stop ${UNIT}") [ "\${STOPS-1}" = 1 ] && rm -f "$HOME/running"; during stop ;;
"reset-failed ${UNIT}") ;;
"show ${UNIT} -p LoadState --value") if [ -f "$HOME/loaded" ]; then echo loaded; else echo not-found; fi ;;
"show ${UNIT} -p FragmentPath --value") if [ -f "$HOME/loaded" ]; then echo "\${FRAGMENT-$file}"; fi ;;
"show ${UNIT} -p ActiveState --value") [ ! -f "$HOME/state-unread" ] || exit 1; if [ -f "$HOME/running" ]; then echo active; else echo inactive; fi ;;
"show ${UNIT} -p MainPID --value") [ "\${SHOW_PID-1}" = 1 ] || exit 1; if [ -f "$HOME/running" ]; then echo 123; else echo 0; fi ;;
"enable --now ${TIMER}") test -f "$units/${TIMER}" && test -f "$units/${UPDATER}" && touch "$HOME/timer" ;;
"disable --now ${TIMER}") rm -f "$HOME/timer" ;;
"show ${TIMER} -p ActiveState --value") if [ -f "$HOME/timer" ]; then echo active; else echo inactive; fi ;;
"reset-failed ${TIMER} ${UPDATER}") ;;
*) echo "예상 밖의 systemctl 인자: $*" >&2; exit 2 ;;
esac`;

/** 빈 홈과 가짜 명령으로 설치와 걷기를 끝까지 돌린다. sudo 로 부른 명령은 홈의 sudo 에 적힌다 */
export async function installation(status: unknown = FREE) {
	const ts = await fakeTailscale(status);
	const bin = dirname(ts.bin);
	await fakeCommands(bin, {
		uname: 'echo Linux',
		systemctl: SYSTEMCTL,
		loginctl: 'cat "$HOME/linger" 2>/dev/null || echo "${LINGER-yes}"',
		'systemd-analyze': `case "$*" in
"--user --man=no verify "*/${UNIT}) ;;
"--user --man=no verify "*/${UPDATER}" "*/${TIMER}) test -f "$4" && test -f "$5" || exit 1 ;;
*) echo "예상 밖의 인자: $*" >&2; exit 2 ;;
esac
if [ "\${REJECT_UNIT-}" = 1 ]; then cat "$4" >&2; exit 1; fi`,
		ss: SS,
		// 암호를 묻는 사이에 다른 일이 일어날 수 있다. -l 은 암호를 묻지 않고 답하기도 하고(sudoers 의 listpw 기본값), -n 은
		// 암호가 필요하면 묻지 않고 실패한다. 부를 수 있는지 묻는 명령은 실제로 부를 명령과 같아야 한다
		sudo: `${DURING}
ask() { if [ ! -f "$HOME/authenticated" ]; then during prompt; touch "$HOME/authenticated"; fi; }
case "$1" in
-v) ask; exit ;;
-l) [ "\${SUDO-1}" = 1 ] && [ ! -f "$HOME/sudo-denied" ] && [ "$*" = "-l ${ts.bin} serve --bg --https=18002 ${TARGET}" ]; exit ;;
-n) [ -f "$HOME/authenticated" ] || { echo 'sudo: a password is required' >&2; exit 1; } ;;
*) echo "확인과 변경 사이에 암호를 물을 수 있다: $*" >&2; exit 2 ;;
esac
shift
printf '%s\\n' "$*" >> "$HOME/sudo"
"$@"`,
		curl: `[ "\${CURL-1}" = 1 ] || exit 7
echo 200`,
		sleep: '',
		// PATH 에서 먼저 찾히는 다른 판의 Node. 빌드가 이것으로 돌면 안 된다
		node: 'echo v0.0.0',
		// 셸 설정 없이 깐 Node 로는 pnpm 이 제 실행 파일의 "env node" 를 찾지 못한다
		pnpm: `${DURING}
command -v node >> "$HOME/built"; during build`
	});
	const env = fakeEnv(ts);
	const hub = await fakeCheckout(bin, 'hub');
	const install = (...args: string[]): Run =>
		runScript('linux', 'install.sh', ['--name', 'probe', '--port', '18001', '--https-port', '18002', '--checkout', hub, ...args], env);
	const uninstall = (...args: string[]): Run => runScript('linux', 'uninstall.sh', ['--name', 'probe', ...args], env);
	const lines = async (file: string): Promise<string[]> =>
		(await readFile(join(ts.home, file), 'utf8').catch(() => '')).split('\n').filter((line) => line !== '');
	/** 다른 프로그램이 듣는 곳을 적는다 */
	const occupy = (...ports: string[]): Promise<void> => writeFile(join(ts.home, 'ports'), ports.join('\n') + '\n');
	/** 그 순간에 다른 사람이 하는 일을 적는다 */
	const during = (moment: 'build' | 'stop' | 'start' | 'prompt', script: string): Promise<void> =>
		writeFile(join(ts.home, 'during-' + moment), script);
	/** 빌드하는 사이에 sudo 의 확인이 만료되고, 암호를 다시 묻는 사이에 그 일이 일어난다 */
	const duringSecondPrompt = async (script: string): Promise<void> => {
		await writeFile(join(ts.home, 'later'), script);
		await during('build', 'rm -f "$HOME/authenticated"; cp "$HOME/later" "$HOME/during-prompt"');
	};
	/** 다른 사람이 Serve 를 그 상태로 바꾸는 일 */
	const reservation = async (status: unknown): Promise<string> => {
		const next = join(ts.home, 'next.json');
		await writeFile(next, JSON.stringify(status));
		return `cp '${next}' '${join(bin, 'status.json')}'`;
	};
	/** Serve 를 바꾼 명령만 */
	const changes = async (): Promise<string[]> => (await ts.calls()).filter((call) => call !== 'serve status --json');
	return {
		ts, env, hub, install, uninstall, lines, occupy, during, duringSecondPrompt, reservation, changes,
		state: stateDir('linux', ts.home), unit: join(ts.home, '.config/systemd/user', UNIT)
	};
}

/** 유닛에서 그 설정의 값을 모두 읽는다. 적힌 글자 그대로다 */
export const settings = (unit: string, key: string): string[] =>
	unit.split('\n').filter((line) => line.startsWith(key + '=')).map((line) => line.slice(key.length + 1));
