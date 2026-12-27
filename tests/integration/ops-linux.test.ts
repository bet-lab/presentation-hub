import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { fakeCheckout, fakeCommands, fakeEnv, fakeTailscale, runScript, serving, stateDir, writeRecord, type Run } from '../helpers/ops.ts';

// Linux 의 서비스 틀과 설치 스크립트를 systemd·Tailscale 없이 본다(--dry-run 과 가짜 시스템 명령). 두 운영체제가 함께 쓰는
// 차례(ops/shared)의 나머지 규칙은 ops.test.ts 가 본다. 실제 systemd 에서 뜨고 다시 뜨는 것은 docs/checks/hub-service.md 의
// 절차로 본다.

const UNIT = 'dev.presentation-hub.probe.service';
const TARGET = 'http://127.0.0.1:18001';
const FREE = {};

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
 * 홈의 loaded·enabled·running 파일이 그 상태다. 상태를 바꾸는 명령은 journal 에 한 줄씩 적는다.
 */
const SYSTEMCTL = `${DURING}
[ "$1" = --user ] || { echo "시스템 서비스를 건드렸다: $*" >&2; exit 1; }
shift
file="$HOME/.config/systemd/user/${UNIT}"
case "$1" in show | show-environment) ;; *) printf '%s\\n' "$*" >> "$HOME/journal" ;; esac
case "$*" in
show-environment) [ "\${MANAGER-1}" = 1 ] ;;
daemon-reload) if [ -f "$file" ] && [ "\${READS_CONFIG-1}" = 1 ]; then cp "$file" "$HOME/loaded"; else rm -f "$HOME/loaded"; fi ;;
"enable ${UNIT}") test -f "$HOME/loaded" && touch "$HOME/enabled" ;;
"restart ${UNIT}") test -f "$HOME/loaded" && cp "$HOME/loaded" "$HOME/running"; during start ;;
"disable --now ${UNIT}") rm -f "$HOME/enabled"; [ "\${STOPS-1}" = 1 ] && rm -f "$HOME/running" ;;
"stop ${UNIT}") [ "\${STOPS-1}" = 1 ] && rm -f "$HOME/running" ;;
"reset-failed ${UNIT}") ;;
"show ${UNIT} -p LoadState --value") if [ -f "$HOME/loaded" ]; then echo loaded; else echo not-found; fi ;;
"show ${UNIT} -p FragmentPath --value") if [ -f "$HOME/loaded" ]; then echo "\${FRAGMENT-$file}"; fi ;;
"show ${UNIT} -p ActiveState --value") if [ -f "$HOME/running" ]; then echo active; else echo inactive; fi ;;
"show ${UNIT} -p MainPID --value") [ "\${SHOW_PID-1}" = 1 ] || exit 1; if [ -f "$HOME/running" ]; then echo 123; else echo 0; fi ;;
*) echo "예상 밖의 systemctl 인자: $*" >&2; exit 2 ;;
esac`;

/** 빈 홈과 가짜 명령으로 설치와 걷기를 끝까지 돌린다. sudo 로 부른 명령은 홈의 sudo 에 적힌다 */
async function installation(status: unknown = FREE) {
	const ts = await fakeTailscale(status);
	const bin = dirname(ts.bin);
	await fakeCommands(bin, {
		uname: 'echo Linux',
		systemctl: SYSTEMCTL,
		loginctl: 'echo "${LINGER-yes}"',
		'systemd-analyze': `case "$*" in "--user --man=no verify "*/${UNIT}) ;; *) echo "예상 밖의 인자: $*" >&2; exit 2 ;; esac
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
	const during = (moment: 'build' | 'start' | 'prompt', script: string): Promise<void> =>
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
const settings = (unit: string, key: string): string[] =>
	unit.split('\n').filter((line) => line.startsWith(key + '=')).map((line) => line.slice(key.length + 1));

describe('Linux 서비스 틀과 설치 스크립트', () => {
	it('틀을 채우면 127.0.0.1 에만 묶는 프로덕션 빌드를 띄우고, 부팅할 때 켜지고, 비정상 종료 뒤 다시 켜지는 서비스가 된다', async () => {
		const { ts, state, unit, hub, install, lines } = await installation();
		const r = install('--dry-run');
		expect(r.status, r.stderr).toBe(0);
		const text = r.stdout.slice(r.stdout.indexOf(`--- ${unit}\n`));
		const environment = Object.fromEntries(settings(text, 'Environment').map((entry) => {
			const [, name = '', value = ''] = /^"([A-Z_]+)=(.*)"$/.exec(entry) ?? [];
			return [name, value];
		}));
		const { PATH = '', ...rest } = environment;
		expect(rest).toEqual({
			HOST: '127.0.0.1',
			PORT: '18001',
			PRESENTATION_CONTENT: join(hub, 'examples/content'),
			HUB_CACHE_DIR: join(state, 'cache'),
			HUB_DATA_DIR: join(state, 'data'),
			BODY_SIZE_LIMIT: '2105344',
			FONTCONFIG_FILE: join(hub, 'ops/linux/fonts.conf')
		});
		// 빌더가 띄우는 pnpm 과 git 을 서비스의 PATH 에서 찾는다
		expect(PATH.split(':')).toEqual(expect.arrayContaining([dirname(realpathSync(process.execPath)), dirname(ts.bin), '/usr/bin']));
		expect(settings(text, 'ExecStart')).toEqual([`":${realpathSync(process.execPath)}" build/index.js`]);
		expect(settings(text, 'WorkingDirectory')).toEqual([hub]);
		expect(settings(text, 'Restart')).toEqual(['always']);
		// 잇달아 실패해도 그만두지 않는다. 0 이 아니면 systemd 는 10초에 다섯 번 실패한 서비스를 내린 채로 둔다
		expect(settings(text, 'StartLimitIntervalSec')).toEqual(['0']);
		// 내릴 때 하던 저장을 서버가 마칠 수 있게 SIGTERM 은 서버에만 간다
		expect(settings(text, 'KillMode')).toEqual(['mixed']);
		expect(settings(text, 'WantedBy')).toEqual(['default.target']);
		expect(text).not.toContain('@@');
		// 받지 않은 설정이 사용자 systemd 의 환경에서 들어와 동기화나 저장을 켜지 않는다
		expect(settings(text, 'UnsetEnvironment')).toEqual(['HUB_SYNC_REMOTE', 'HUB_MEDIA_STORE', 'HUB_WRITER_HOOK_PROOF']);
		// 바꿀 일만 냈다. Serve 는 읽기만 했다
		expect(r.stdout.split('\n').filter((line) => line.startsWith('would:'))).toEqual([
			`would: cd ${hub} && ${join(dirname(ts.bin), 'pnpm')} install --frozen-lockfile && ${join(dirname(ts.bin), 'pnpm')} build`,
			`would: write ${unit}`,
			`would: systemctl --user enable ${UNIT} && systemctl --user restart ${UNIT}`,
			`would: ${ts.bin} serve --bg --https=18002 ${TARGET}`
		]);
		expect(await ts.calls()).toEqual(['serve status --json']);
		expect(await lines('journal')).toEqual([]);
		expect(await readdir(ts.home)).toEqual([]);
	});

	it('경로의 따옴표·역슬래시·%·$ 와 훅 진단값을 systemd 가 원래 글자로 읽는 꼴로 적는다', async () => {
		const { ts, env, install, unit, lines } = await installation();
		const name = '발표 "a&b" 100% $HOME \\n';
		const hub = await fakeCheckout(dirname(ts.bin), name);
		const content = join(ts.home, name);
		await mkdir(content);
		env.HUB_WRITER_HOOK_PROOF = 'opaque-sample[50% "a" \\ $& @@PORT@@]';
		const r = install('--checkout', hub, '--content', content);
		expect(r.status, r.stderr).toBe(0);
		expect(r.stdout + r.stderr).not.toContain('opaque-sample');
		const text = await readFile(unit, 'utf8');
		// WorkingDirectory 는 따옴표를 풀지 않으므로 % 만 두 번 적는다
		expect(settings(text, 'WorkingDirectory')).toEqual([join(dirname(hub), '발표 "a&b" 100%% $HOME \\n')]);
		expect(settings(text, 'Environment')).toEqual(expect.arrayContaining([
			`"PRESENTATION_CONTENT=${join(ts.home, '발표 \\"a&b\\" 100%% $HOME \\\\n')}"`,
			`"FONTCONFIG_FILE=${join(dirname(hub), '발표 \\"a&b\\" 100%% $HOME \\\\n')}/ops/linux/fonts.conf"`,
			'"HUB_WRITER_HOOK_PROOF=opaque-sample[50%% \\"a\\" \\\\ $& @@PORT@@]"'
		]));
		// UnsetEnvironment 는 유닛이 적은 값도 지우므로, 받은 설정은 넣지 않는다
		expect(settings(text, 'UnsetEnvironment')).toEqual(['HUB_SYNC_REMOTE', 'HUB_MEDIA_STORE']);
		// 진단값이 든 정의는 소유자만 읽고, 다른 명령에는 넘기지 않는다
		expect((await stat(unit)).mode & 0o777).toBe(0o600);
		expect(await lines('exposed')).toEqual([]);

		// systemd 가 받지 않으면 내용을 보이지 않고 쓰던 정의를 그대로 둔다
		env.REJECT_UNIT = '1';
		const rejected = install('--content', content);
		expect(rejected.status).toBe(1);
		expect(rejected.stderr).toContain('systemd 가 서비스 정의를 받지 않는다');
		expect(rejected.stdout + rejected.stderr).not.toContain('opaque-sample');
		expect(await readFile(unit, 'utf8')).toBe(text);
		expect(await readdir(dirname(unit))).toEqual([UNIT]);
	});

	it('줄바꿈이 든 경로는 다른 설정으로 읽히지 않게 거절한다', async () => {
		const { ts, install, unit } = await installation();
		const content = join(ts.home, 'a\nExecStartPre=touch b');
		await mkdir(content);
		const r = install('--content', content);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('제어 문자');
		await expect(stat(unit)).rejects.toMatchObject({ code: 'ENOENT' });
	});

	it('설치하면 새 정의로 서비스를 걸고 띄운 뒤 Serve 에 그 항목 하나를 더하고, 다시 설치하면 새 정의로 다시 띄운다', async () => {
		const { ts, state, unit, hub, install, lines } = await installation();
		const r = install();
		expect(r.status, r.stderr).toBe(0);
		expect(r.stdout).toContain('주소: https://hub.example.test:18002/');
		expect(r.stdout).toContain(`로그: journalctl --user -u ${UNIT}`);
		expect(await lines('journal')).toEqual(['daemon-reload', `enable ${UNIT}`, `restart ${UNIT}`]);
		expect((await ts.calls()).filter((call) => call !== 'serve status --json')).toEqual([`serve --bg --https=18002 ${TARGET}`]);
		expect(await lines('sudo')).toEqual([]);
		// 의존성 설치와 빌드가 PATH 의 다른 Node 가 아니라 서비스가 실행할 Node 로 돈다
		expect(await lines('built')).toEqual(Array(2).fill(realpathSync(process.execPath)));
		expect(JSON.parse(await readFile(join(state, 'service.json'), 'utf8')))
			.toEqual({ name: 'probe', port: 18001, httpsPort: 18002, serveOwned: true });

		// 다른 내용으로 다시 설치하면 도는 서비스가 새 정의를 쓰고, 캐시와 데이터는 앞의 것과 섞이지 않는다
		const content = join(ts.home, 'content');
		await mkdir(content);
		expect(install('--content', content).status).toBe(0);
		const running = await readFile(join(ts.home, 'running'), 'utf8');
		expect(running).toBe(await readFile(unit, 'utf8'));
		const root = join(state, 'roots', createHash('sha256').update(JSON.stringify([hub, content])).digest('hex'));
		expect(settings(running, 'Environment')).toEqual(expect.arrayContaining([
			`"PRESENTATION_CONTENT=${content}"`, `"HUB_DATA_DIR=${join(root, 'data')}"`
		]));
	});

	it.each([
		['macOS 이면', {}, '설치는 Linux 에서만 한다'],
		['사용자 systemd 에 닿지 못하면', { MANAGER: '0' }, '그 계정으로 직접 로그인'],
		['로그아웃할 때 꺼지는 계정이면', { LINGER: 'no' }, 'sudo loginctl enable-linger '],
		['--serve-sudo 를 주었는데 sudo 를 쓸 수 없으면', { SUDO: '0' }, 'sudo 로 Serve 를 바꿀 수 없다']
	])('%s 빌드하지 않고 까닭을 내며 멈춘다', async (scenario, changes, message) => {
		const { ts, env, install, lines, unit } = await installation();
		if (scenario === 'macOS 이면') await fakeCommands(dirname(ts.bin), { uname: 'echo Darwin' });
		Object.assign(env, changes);
		const r = install('--serve-sudo');
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(message);
		expect(await lines('built')).toEqual([]);
		expect(await lines('journal')).toEqual([]);
		await expect(stat(unit)).rejects.toMatchObject({ code: 'ENOENT' });
		expect(await ts.calls()).toEqual(['serve status --json']);
	});

	it('systemd 가 다른 설정 폴더를 읽으면 띄우지 않고 까닭을 낸다', async () => {
		// 새 정의를 읽지 않거나, 그 폴더에 있던 같은 이름의 정의를 읽는다
		for (const elsewhere of [{ READS_CONFIG: '0' }, { FRAGMENT: '/elsewhere/systemd/user/' + UNIT }]) {
			const { ts, env, install } = await installation();
			Object.assign(env, elsewhere);
			const r = install();
			expect(r.status).toBe(1);
			expect(r.stderr).toContain('XDG_CONFIG_HOME');
			expect(await readdir(ts.home)).not.toContain('running');
		}
	});

	it('systemd 가 같은 이름의 서비스를 다른 자리에서 읽었으면 그 서비스를 다시 띄우거나 내리지 않는다', async () => {
		const { ts, env, install, uninstall, lines, changes } = await installation(serving(18002, TARGET));
		await writeRecord('linux', ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		for (const state of ['loaded', 'enabled', 'running']) await writeFile(join(ts.home, state), '');
		env.FRAGMENT = '/elsewhere/systemd/user/' + UNIT;
		for (const r of [install(), uninstall()]) {
			expect(r.status).toBe(1);
			expect(r.stderr).toContain('같은 이름의 서비스를 다른 자리에서 읽는다(' + env.FRAGMENT + ')');
		}
		expect(await lines('built')).toEqual([]);
		expect(await lines('journal')).toEqual([]);
		expect(await changes()).toEqual([]);
	});

	// 다른 계정의 프로세스는 ss 가 pid 를 보이지 않는다
	const others = [
		['내 다른 프로그램이 127.0.0.1 에서', '127.0.0.1:18001 users:(("python3",pid=77,fd=3))'],
		['다른 계정이 127.0.0.1 에서', '127.0.0.1:18001'],
		['다른 계정이 모든 주소에서', '0.0.0.0:18001'],
		['다른 계정이 IPv6 까지 모든 주소에서', '*:18001'],
		['다른 계정이 IPv6 소켓으로 127.0.0.1 에서', '[::ffff:127.0.0.1]:18001'],
		['다른 계정이 한 장치의 모든 주소에서', '0.0.0.0%lo:18001']
	] as const;

	it.each(others)('%s 듣는 --port 이면 빌드하지 않고 멈춘다', async (_who, listener) => {
		const { install, occupy, lines, changes, unit } = await installation();
		await occupy(listener);
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001');
		expect(await lines('built')).toEqual([]);
		expect(await lines('journal')).toEqual([]);
		await expect(stat(unit)).rejects.toMatchObject({ code: 'ENOENT' });
		expect(await changes()).toEqual([]);
	});

	it('빌드하는 사이에 다른 프로그램이 --port 를 쓰기 시작하면 서비스를 걸지 않는다', async () => {
		const { install, during, lines, changes, unit } = await installation();
		await during('build', 'echo 0.0.0.0:18001 > "$HOME/ports"');
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001');
		expect(await lines('journal')).toEqual([]);
		await expect(stat(unit)).rejects.toMatchObject({ code: 'ENOENT' });
		expect(await changes()).toEqual([]);
	});

	// 그대로 두면 2초마다 다시 뜨다가 그 프로그램이 잠깐 꺼진 사이에, 또는 다음 부팅 때 포트를 차지한다
	it.each([
		...others.map(([who, listener]) => [who, listener, '1'] as const),
		['HTTP 로 답하지 않는 프로그램이 모든 주소에서', '0.0.0.0:18001', '0'] as const
	])('띄우는 사이에 %s 그 포트를 차지하면 서비스를 내리고 Serve 에 잇지 않는다', async (_who, listener, answers) => {
		const { ts, env, install, during, changes, unit } = await installation();
		await during('start', `echo '${listener}' > "$HOME/ports"`);
		env.CURL = answers;
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001');
		expect(r.stderr).toContain('서비스를 내렸다. 다른 --port 를 고른다');
		// 정의를 남기면 macOS 는 다음에 로그인할 때 다시 띄운다
		expect((await readdir(ts.home)).filter((entry) => ['loaded', 'enabled', 'running'].includes(entry))).toEqual([]);
		await expect(stat(unit)).rejects.toMatchObject({ code: 'ENOENT' });
		expect(await changes()).toEqual([]);
	});

	it('다른 프로그램에 포트를 뺏겨 다시 뜨기를 기다리는 사이라 pid 가 없어도 서비스를 내린다', async () => {
		const { ts, install, during, changes } = await installation();
		await during('start', 'echo 0.0.0.0:18001 > "$HOME/ports"');
		await fakeCommands(dirname(ts.bin), { curl: 'rm -f "$HOME/running"; echo 200' });
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('서비스를 내렸다');
		expect(await readdir(ts.home)).not.toContain('enabled');
		expect(await changes()).toEqual([]);
	});

	it('서비스가 떴는데 답하지 않으면 남은 것과 걷는 법을 알리고 Serve 에 잇지 않는다', async () => {
		const { env, install, changes } = await installation();
		env.CURL = '0';
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`${TARGET} 에서 답하지 않는다`);
		expect(r.stderr).toContain('서비스는 올라가 있다. 걷으려면 uninstall.sh --name probe');
		expect(await changes()).toEqual([]);
	});

	it('다시 설치할 때 다른 프로그램이 --port 를 쓰면, 남은 Serve 항목이 그 프로그램을 테일넷에 연다고 알린다', async () => {
		for (const moment of ['before', 'start'] as const) {
			const { ts, install, occupy, during, lines, changes } = await installation(serving(18002, TARGET));
			await writeRecord('linux', ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
			if (moment === 'before') await occupy('0.0.0.0:18001');
			else await during(moment, 'echo 0.0.0.0:18001 > "$HOME/ports"');
			const r = install();
			expect(r.status, moment).toBe(1);
			expect(r.stderr).toContain('다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001');
			expect(r.stderr).toContain('HTTPS 포트 18002 로 그 프로그램이 테일넷에 열려 있다');
			// 설치한 이름의 포트는 그대로 바꿀 수 없으므로 먼저 걷게 한다
			expect(r.stderr).toContain('uninstall.sh --name probe 로 걷고 다른 --port 로 설치한다');
			// 빌드 전에 멈출 때는 도는 서비스를 내리지 않는다
			const journal = await lines('journal');
			if (moment === 'before') expect(journal).toEqual([]);
			else expect(journal).toContain(`disable --now ${UNIT}`);
			expect(await changes()).toEqual([]);
		}
	});

	it('한 번 잘못 읽은 것으로 서비스를 내리지 않는다', async () => {
		const { ts, install, during, lines } = await installation();
		// 띄운 직후 한 번은 다른 프로그램이 듣는 것으로 보이고, 1초 뒤에는 사라진다
		await during('start', 'echo 0.0.0.0:18001 > "$HOME/ports"');
		await fakeCommands(dirname(ts.bin), { sleep: '[ "$1" = 1 ] && rm -f "$HOME/ports"' });
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('서비스는 올라가 있다');
		expect(await lines('journal')).toEqual(['daemon-reload', `enable ${UNIT}`, `restart ${UNIT}`]);
	});

	it.each([
		['다른 계정이 모든 주소에서', '0.0.0.0:18002'],
		['다른 계정이 IPv6 까지 모든 주소에서', '*:18002'],
		['다른 계정이 IPv6 의 모든 주소에서만', '[::]:18002'],
		// 백그라운드로 걸지 않은 tailscale serve 는 상태의 TCP·Web 이 아니라 Foreground 에 있지만 듣는 곳은 보인다
		['tailscale 이 이 기기의 테일넷 주소에서', '100.64.0.1:18002'],
		['tailscale 이 이 기기의 테일넷 IPv6 주소에서', '[fd7a:115c:a1e0::1]:18002']
	])('%s 듣는 --https-port 이면 그 연결을 가로채지 않게 멈춘다', async (_who, listener) => {
		for (const moment of ['before', 'build'] as const) {
			const { install, occupy, during, lines, changes } = await installation();
			if (moment === 'before') await occupy(listener);
			else await during(moment, `echo '${listener}' > "$HOME/ports"`);
			const r = install();
			expect(r.status, moment).toBe(1);
			expect(r.stderr).toContain('HTTPS 포트 18002 에서 다른 프로그램이 이미 듣는다');
			expect((await lines('built')).length).toBe(moment === 'before' ? 0 : 2);
			// 띄운 뒤에 멈추면 걷는 법을 알린다
			if (moment === 'build') expect(r.stderr).toContain('uninstall.sh --name probe');
			expect(await changes()).toEqual([]);
		}
	});

	it('다른 기기에서 닿지 않는 곳에서만 듣는 프로그램은 --https-port 를 막지 않고, 이미 이은 항목을 듣는 tailscale 은 남으로 보지 않는다', async () => {
		const local = await installation();
		await local.occupy('127.0.0.1:18002', '[::1]:18002', '[::1]%lo:18002', '127.0.0.53%lo:18002', '[::ffff:127.0.0.1]:18002', '100.64.0.1:18001');
		const r = local.install();
		expect(r.status, r.stderr).toBe(0);
		expect(await local.changes()).toEqual([`serve --bg --https=18002 ${TARGET}`]);

		const again = await installation(serving(18002, TARGET));
		await again.occupy('100.64.0.1:18002');
		const reinstalled = again.install();
		expect(reinstalled.status, reinstalled.stderr).toBe(0);
		expect(await again.changes()).toEqual([]);
	});

	it('듣는 포트를 읽지 못하면 비었다고 보지 않고 멈춘다', async () => {
		const { env, install, lines } = await installation();
		env.SS = '0';
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('듣는 포트를 읽지 못했다');
		expect(await lines('built')).toEqual([]);
	});

	it.each([
		['빌드하는', 'build', []],
		['서비스를 띄우는', 'start', []],
		['빌드 뒤에 sudo 가 암호를 다시 묻는', 'prompt', ['--serve-sudo']]
	] as const)('%s 사이에 다른 사람이 그 HTTPS 포트를 이으면 덮어쓰지 않는다', async (_when, moment, args) => {
		const { install, during, duringSecondPrompt, reservation, changes, lines } = await installation();
		const change = await reservation(serving(18002, 'http://127.0.0.1:3000'));
		await (moment === 'prompt' ? duringSecondPrompt(change) : during(moment, change));
		const r = install(...args);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('HTTPS 포트 18002 를 이미 다른 대상이 쓴다');
		// 띄운 뒤에 멈추면 걷는 법을 알리고, 띄우기 전에 알면 띄우지 않는다
		if (moment === 'build') expect(await lines('journal')).toEqual([]);
		else expect(r.stderr).toContain('uninstall.sh --name probe');
		expect(await changes()).toEqual([]);
		expect(await lines('sudo')).toEqual([]);
	});

	it.each([
		['--port 를', '0.0.0.0:18001', '다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001'],
		['--https-port 를', '0.0.0.0:18002', 'HTTPS 포트 18002 에서 다른 프로그램이 이미 듣는다']
	])('sudo 가 암호를 다시 묻는 사이에 다른 프로그램이 %s 차지하면 Serve 에 잇지 않는다', async (_port, listener, message) => {
		const { install, duringSecondPrompt, changes, lines } = await installation();
		await duringSecondPrompt(`echo ${listener} > "$HOME/ports"`);
		const r = install('--serve-sudo');
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(message);
		expect(await changes()).toEqual([]);
		expect(await lines('sudo')).toEqual([]);
	});

	it('이 서비스가 답하는 것을 본 뒤 다른 프로그램이 --port 를 차지해도, 더하기 직전에 다시 보고 Serve 에 잇지 않는다', async () => {
		const { ts, install, changes } = await installation();
		// 띄운 뒤 마지막으로 Serve 를 읽는 순간에 포트의 주인이 바뀐다
		await writeFile(ts.bin, (await readFile(ts.bin, 'utf8')) +
			'if [ "$1 $2 $3" = "serve status --json" ] && [ -f "$HOME/running" ]; then echo 0.0.0.0:18001 > "$HOME/ports"; fi\n');
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001');
		expect(await readdir(ts.home)).not.toContain('running');
		expect(await changes()).toEqual([]);
	});

	// 셋째 칸은 서비스를 띄운 순간에, 넷째 칸은 그 뒤 Serve 를 읽는 순간에 일어나는 일이다
	it.each([
		['sudo 를 쓸 수 없게 되어', 'sudo 로 Serve 를 바꿀 수 없다', 'touch "$HOME/sudo-denied"; echo 0.0.0.0:18001 > "$HOME/ports"', ''],
		['Serve 상태를 읽지 못해', 'Serve 상태를 읽지 못했다', '', 'exit 1'],
		['Serve 상태를 알아보지 못해', 'Serve 상태를 알아보지 못했다', '', 'echo "{"'],
		['다른 사람이 HTTPS 포트를 이어', 'HTTPS 포트 18002 를 이미 다른 대상이 쓴다', 'cp "$HOME/taken.json" "$STATUS"', ''],
		['HTTPS 포트를 듣는 곳을 읽지 못해', '듣는 포트를 읽지 못했다. 18002', 'touch "$HOME/ss-fails"', '']
	])('띄운 뒤 %s 멈출 때도, 그사이 다른 프로그램이 --port 를 차지했으면 서비스를 내린다', async (_why, message, atStart, atRead) => {
		const { ts, env, install, during, changes } = await installation();
		env.STATUS = join(dirname(ts.bin), 'status.json');
		await writeFile(join(ts.home, 'taken.json'), JSON.stringify(serving(18002, 'http://127.0.0.1:3000')));
		await writeFile(ts.bin, (await readFile(ts.bin, 'utf8')) +
			`if [ "$1 $2 $3" = "serve status --json" ] && [ -f "$HOME/running" ]; then echo 0.0.0.0:18001 > "$HOME/ports"; ${atRead}\nfi\n`);
		await during('start', atStart);
		const r = install('--serve-sudo');
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(message);
		expect(r.stderr).toContain('다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001. 그 포트를 두고 겨루지 않게 서비스를 내렸다');
		expect((await readdir(ts.home)).filter((entry) => ['loaded', 'enabled', 'running'].includes(entry))).toEqual([]);
		expect(await changes()).toEqual([]);
	});

	const EXPOSED = '서비스를 내렸다. 지금 HTTPS 포트 18002 로 그 프로그램이 테일넷에 열려 있다. uninstall.sh --name probe 로 걷고';
	it('Serve 에 이은 뒤 다른 프로그램이 --port 를 차지하면 방금 더한 항목을 걷어, 그 프로그램을 테일넷에 열어 두지 않는다', async () => {
		const { ts, state, install, changes } = await installation();
		await fakeCommands(dirname(ts.bin), { curl: 'case "$*" in *https://*) echo 0.0.0.0:18001 > "$HOME/ports" ;; esac; echo 200' });
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('서비스를 내렸다. 다른 --port 를 고른다');
		expect(await readdir(ts.home)).not.toContain('running');
		expect(await changes()).toEqual([`serve --bg --https=18002 ${TARGET}`, 'serve --https=18002 off']);
		expect(await readdir(state)).not.toContain('service.json');
	});

	it.each([
		['방금 더한 항목을 걷지 못하면', FREE, 'touch "$HOME/serve-denied"', [`serve --bg --https=18002 ${TARGET}`, 'serve --https=18002 off']],
		['설치하기 전부터 있던 항목이면', serving(18002, TARGET), ':', []]
	])('Serve 에 이은 뒤 다른 프로그램이 --port 를 차지했는데 %s 그 프로그램이 테일넷에 열려 있다고 알린다', async (_why, status, event, expected) => {
		const { ts, state, install, changes } = await installation(status);
		await fakeCommands(dirname(ts.bin), { curl: `case "$*" in *https://*) echo 0.0.0.0:18001 > "$HOME/ports"; ${event} ;; esac; echo 200` });
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(EXPOSED);
		expect(await readdir(ts.home)).not.toContain('running');
		expect(await changes()).toEqual(expected);
		expect(await readdir(state)).toContain('service.json');
	});

	it('다른 프로그램이 --port 를 쓰는데 서비스의 pid 를 읽지 못하면, 이 서비스의 것인지 모르므로 빌드하기 전에 멈춘다', async () => {
		const { env, install, occupy, lines, changes } = await installation();
		await occupy('0.0.0.0:18001');
		env.SHOW_PID = '0';
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('127.0.0.1:18001 에서 듣는 프로그램이 이 서비스인지 확인하지 못했다. 아무것도 바꾸지 않았다');
		expect(await lines('built')).toEqual([]);
		expect(await lines('journal')).toEqual([]);
		expect(await changes()).toEqual([]);
	});

	it('내린 서비스의 정의를 지우지 못하면 다음에 다시 뜰 수 있으므로 그 파일을 알린다', async () => {
		const { ts, unit, install } = await installation();
		await writeFile(ts.bin, (await readFile(ts.bin, 'utf8')) +
			'if [ "$1 $2 $3" = "serve status --json" ] && [ -f "$HOME/running" ]; then echo 0.0.0.0:18001 > "$HOME/ports"; fi\n');
		await fakeCommands(dirname(ts.bin), { rm: `case "$*" in *${UNIT}) exit 1 ;; esac; exec /bin/rm "$@"` });
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`서비스는 내렸지만 정의를 지우지 못했다: ${unit}`);
		expect(r.stderr).not.toContain('겨루지 않게 서비스를 내렸다');
	});

	it.each([
		['듣는 프로세스를', { SS_PIDS: '0' }],
		['서비스의 pid 를', { SHOW_PID: '0' }]
	])('%s 읽지 못한 것만으로는 다른 프로그램이 포트를 차지했다고 보지 않고, 서비스를 내리지 않는다', async (_what, broken) => {
		const { ts, env, install, changes } = await installation();
		Object.assign(env, broken);
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('서비스는 올라가 있다');
		expect(r.stderr).not.toContain('다른 프로그램이 이미 쓰는 포트다');
		expect(await readdir(ts.home)).toContain('running');
		expect(await changes()).toEqual([]);
	});

	/** 두 Serve 상태를 합친다 */
	const both = (a: unknown, b: unknown): unknown => {
		const [x, y] = [a, b] as { TCP: object; Web: object }[];
		return { TCP: { ...x?.TCP, ...y?.TCP }, Web: { ...x?.Web, ...y?.Web } };
	};
	const elsewhere = serving(8443, 'http://localhost:18001');
	it.each([
		['다른 HTTPS 포트에', elsewhere, 'HTTPS 포트 8443'],
		['경로 하나에', { TCP: { 443: { HTTPS: true } }, Web: { 'hub.example.test:443': { Handlers: {
			'/': { Proxy: 'http://127.0.0.1:3000' }, '/old': { Proxy: 'https+insecure://127.0.0.1:18001/old' }
		} } } }, 'HTTPS 포트 443'],
		['TCP 로', { TCP: { 2222: { TCPForward: '127.0.0.1:18001' } } }, 'TCP 포트 2222'],
		['IPv6 로 적은 127.0.0.1 로', serving(8443, 'http://[::ffff:127.0.0.1]:18001'), 'HTTPS 포트 8443'],
		['포트 뒤에 물음표가 붙은 주소로', serving(8443, 'http://127.0.0.1:18001?x=1'), 'HTTPS 포트 8443'],
		['백그라운드로 걸지 않은 serve 에', { Foreground: { session: elsewhere } }, 'HTTPS 포트 8443'],
		['테일넷의 서비스에', { Services: { 'svc:docs': elsewhere } }, 'HTTPS 포트 8443']
	])('그 --port 로 이어지는 Serve 항목이 %s 이미 있으면, 허브가 뜻하지 않은 주소로 열리지 않게 멈춘다', async (_where, status, named) => {
		const { install, lines, changes } = await installation(status);
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`127.0.0.1:18001 로 이어지는 Serve 항목이 이미 있다(${named}). 다른 --port 를 고른다`);
		expect(await lines('built')).toEqual([]);
		expect(await changes()).toEqual([]);
	});

	it('이미 설치한 허브에 누가 항목을 더 이어 두었으면 다시 설치하며 알리기만 하고, 인터넷에 열렸으면 멈춘다', async () => {
		const extra = both(serving(18002, TARGET), elsewhere) as object;
		const noted = await installation({ ...extra, AllowFunnel: { 'hub.example.test:8443': false } });
		await writeRecord('linux', noted.ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		const r = noted.install();
		expect(r.status, r.stderr).toBe(0);
		expect(r.stderr).toContain('이 허브로 이어지는 Serve 항목이 더 있다(HTTPS 포트 8443)');

		const open = await installation({ ...extra, AllowFunnel: { 'hub.example.test:8443': true } });
		await writeRecord('linux', open.ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		const refused = open.install();
		expect(refused.status).toBe(1);
		expect(refused.stderr).toContain('인터넷에 열린 Serve 항목이 있다(HTTPS 포트 8443)');
		expect(await open.lines('built')).toEqual([]);
	});

	it.each([
		['이 허브의 항목이', serving(18002, TARGET), 18002],
		['같은 HTTPS 포트에서 localhost 로 적은 항목이', serving(18002, 'http://localhost:18001'), 18002],
		['다른 HTTPS 포트의 항목이', elsewhere, 8443]
	])('띄우는 사이에 %s 인터넷에 열리면 서비스를 내리고 남의 항목은 그대로 둔다', async (_entry, status, port) => {
		const { ts, install, during, reservation, changes, unit } = await installation();
		await during('start', await reservation({ ...status as object, AllowFunnel: { ['hub.example.test:' + port]: true } }));
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`허브가 인터넷에 열려 있어(HTTPS 포트 ${port}) 서비스를 내렸다`);
		expect((await readdir(ts.home)).filter((entry) => ['loaded', 'enabled', 'running'].includes(entry))).toEqual([]);
		await expect(stat(unit)).rejects.toMatchObject({ code: 'ENOENT' });
		expect(await changes()).toEqual([]);
	});

	it('인터넷에 열린 것을 본 뒤 Serve 를 다시 읽지 못해도, 앞서 본 대로 서비스를 내린다', async () => {
		const { ts, install, during, reservation, changes } = await installation();
		await during('start', await reservation({ ...elsewhere as object, AllowFunnel: { 'hub.example.test:8443': true } }));
		await writeFile(ts.bin, (await readFile(ts.bin, 'utf8')) +
			'if [ "$1 $2" = "serve status" ] && [ -f "$HOME/running" ]; then [ ! -f "$HOME/seen" ] || exit 1; touch "$HOME/seen"; fi\n');
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('허브가 인터넷에 열려 있어(HTTPS 포트 8443) 서비스를 내렸다');
		expect(await readdir(ts.home)).not.toContain('running');
		expect(await changes()).toEqual([]);
	});

	const ADDED = `serve --bg --https=18002 ${TARGET}`;
	it.each([
		['이 허브의 항목이', serving(18002, TARGET), 18002, [ADDED]],
		['다른 HTTPS 포트의 항목이', both(serving(18002, TARGET), elsewhere), 8443, [ADDED, 'serve --https=18002 off']]
	])('HTTPS 주소를 확인하는 사이에 %s 인터넷에 열려도 성공으로 끝내지 않고 서비스를 내린다', async (_entry, status, port, expected) => {
		const { ts, install, reservation, changes } = await installation();
		const open = await reservation({ ...status as object, AllowFunnel: { ['hub.example.test:' + port]: true } });
		await fakeCommands(dirname(ts.bin), { curl: `case "$*" in *https://*) ${open} ;; esac; echo 200` });
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stdout).not.toMatch(/^주소: /m);
		expect(r.stderr).toContain(`허브가 인터넷에 열려 있어(HTTPS 포트 ${port}) 서비스를 내렸다`);
		expect((await readdir(ts.home)).filter((entry) => ['loaded', 'enabled', 'running'].includes(entry))).toEqual([]);
		expect(await changes()).toEqual(expected);
	});

	it.each([
		['sudo 를 쓸 수 없게 되어', 'touch "$HOME/sudo-denied"', '1', 'sudo 로 Serve 를 바꿀 수 없다'],
		['서비스가 답하지 않아', ':', '0', `서비스가 ${TARGET} 에서 답하지 않는다`]
	])('띄운 뒤 %s 멈출 때도, 그사이 인터넷에 열렸으면 서비스를 내린다', async (_why, event, answers, message) => {
		const { ts, env, install, during, reservation, changes } = await installation();
		env.CURL = answers;
		await during('start', event + '; ' + await reservation({ ...elsewhere as object, AllowFunnel: { 'hub.example.test:8443': true } }));
		const r = install('--serve-sudo');
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(message);
		expect(r.stderr).toContain('허브가 인터넷에 열려 있어(HTTPS 포트 8443) 서비스를 내렸다');
		expect((await readdir(ts.home)).filter((entry) => ['loaded', 'enabled', 'running'].includes(entry))).toEqual([]);
		expect(await changes()).toEqual([]);
	});

	it.each([
		['HTTPS', serving(8443, 'http://127.0.0.1:80')],
		['TCP', { TCP: { 8443: { TCPForward: '127.0.0.1:80' } } }]
	])('주소에서 줄여 쓰는 80번 포트로 이어지는 항목도 알아본다(%s)', async (kind, status) => {
		const { install, changes } = await installation(status);
		const r = install('--port', '80');
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`127.0.0.1:80 로 이어지는 Serve 항목이 이미 있다(${kind} 포트 8443)`);
		expect(await changes()).toEqual([]);
	});

	it('다시 설치하는 사이에 누가 이 허브로 항목을 더 이으면 그것도 한 번 알린다', async () => {
		const { ts, install, during, reservation } = await installation(serving(18002, TARGET));
		await writeRecord('linux', ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		await during('build', await reservation(both(serving(18002, TARGET), elsewhere)));
		const r = install();
		expect(r.status, r.stderr).toBe(0);
		expect(r.stderr.match(/이 허브로 이어지는 Serve 항목이 더 있다\(HTTPS 포트 8443\)/g)).toHaveLength(1);
	});

	it('다른 기기의 같은 포트로 이어지는 항목은 막지 않는다', async () => {
		const { install, changes } = await installation(serving(8443, 'http://192.0.2.7:18001'));
		const r = install();
		expect(r.status, r.stderr).toBe(0);
		expect(await changes()).toEqual([`serve --bg --https=18002 ${TARGET}`]);
	});

	it('설치하기 전부터 있던 항목을 쓰면 걷을 때도 남는다고 알린다', async () => {
		const { install } = await installation(serving(18002, TARGET));
		const r = install();
		expect(r.status, r.stderr).toBe(0);
		expect(r.stderr).toContain('이 설치가 만든 항목이 아니어서 걷을 때도 그대로 둔다');
	});

	it('전에 만든 항목이 사라진 뒤 다른 사람이 같은 자리에 이은 항목은 걷지 않는다', async () => {
		const { ts, install, uninstall, during, reservation, changes } = await installation();
		await writeRecord('linux', ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		await during('build', await reservation(serving(18002, TARGET)));
		const r = install();
		expect(r.status, r.stderr).toBe(0);
		expect(r.stderr).toContain('이 설치가 만든 항목이 아니어서 걷을 때도 그대로 둔다');
		expect(uninstall().status).toBe(0);
		expect(await changes()).toEqual([]);

		// 다시 설치가 중간에 실패해 기록을 끝까지 쓰지 못했어도 같다. 모의 실행은 기록을 바꾸지 않는다
		const broken = await installation();
		await writeRecord('linux', broken.ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		expect(broken.install('--dry-run').status).toBe(0);
		expect(JSON.parse(await readFile(join(broken.state, 'service.json'), 'utf8'))).toMatchObject({ serveOwned: true });
		await broken.during('build', await broken.reservation(serving(18002, TARGET)));
		broken.env.CURL = '0';
		expect(broken.install().status).toBe(1);
		expect(broken.uninstall().status).toBe(0);
		expect(await broken.changes()).toEqual([]);
	});

	it('전에 만든 항목이 사라진 것을 보고 다른 까닭으로 멈춰도, 뒤에 다른 사람이 같은 자리에 이은 항목은 걷지 않는다', async () => {
		// 빌드하기 전에 인터넷에 열린 다른 항목을 보고 멈춘다
		const early = await installation({ ...elsewhere as object, AllowFunnel: { 'hub.example.test:8443': true } });
		await writeRecord('linux', early.ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		expect(early.install().status).toBe(1);
		// HTTPS 주소를 확인하는 사이에 사라져 멈춘다
		const late = await installation(serving(18002, TARGET));
		await writeRecord('linux', late.ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		await fakeCommands(dirname(late.ts.bin), { curl: `case "$*" in *https://*) ${await late.reservation(FREE)}; exit 7 ;; esac` });
		expect(late.install().status).toBe(1);

		for (const { ts, uninstall, changes } of [early, late]) {
			await writeFile(join(dirname(ts.bin), 'status.json'), JSON.stringify(serving(18002, TARGET)));
			const r = uninstall();
			expect(r.status, r.stderr).toBe(0);
			expect(r.stdout).toContain('설치가 만든 항목이 아니라 그대로 둔다');
			expect(await changes()).toEqual([]);
		}
	});

	it('HTTPS 주소가 답한 뒤 Serve 항목이 바뀌어 있으면 성공으로 끝내지 않는다', async () => {
		const { ts, install, reservation } = await installation();
		const change = await reservation(serving(18002, 'http://127.0.0.1:3000'));
		await fakeCommands(dirname(ts.bin), { curl: `case "$*" in *https://*) ${change} ;; esac; echo 200` });
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stdout).not.toMatch(/^주소: /m);
		expect(r.stderr).toContain('확인하는 사이에 Serve 의 HTTPS 포트 18002 가 바뀌었다');
		expect(await readdir(ts.home)).toContain('running');
	});

	it('Serve 에 더한 직후 설치가 끊겨도, 다시 설치하고 걷을 때 그 항목을 제 것으로 안다', async () => {
		const { ts, state, install, uninstall, changes } = await installation();
		const status = join(dirname(ts.bin), 'status.json');
		const added = join(ts.home, 'added.json');
		await writeFile(added, JSON.stringify(serving(18002, TARGET)));
		const steady = await readFile(ts.bin, 'utf8');
		await writeFile(ts.bin, steady + `if [ "$1 $2" = "serve --bg" ]; then cp '${added}' '${status}'; kill -9 "$PPID"; fi\n`);
		expect(install().status).toBe(null);
		await writeFile(ts.bin, steady);
		await rmdir(join(state, '.lock'));

		const r = install();
		expect(r.status, r.stderr).toBe(0);
		expect(uninstall().status).toBe(0);
		expect(await changes()).toEqual([`serve --bg --https=18002 ${TARGET}`, 'serve --https=18002 off']);
	});

	it('HTTPS 주소가 답하지 않으면 남은 것과 걷는 법을 알리고, tailscale 이 낸 안내를 감추지 않는다', async () => {
		const { ts, install } = await installation();
		await writeFile(ts.bin, (await readFile(ts.bin, 'utf8')) + 'if [ "$1 $2" = "serve --bg" ]; then echo "Serve 를 켜는 주소"; fi\n');
		await fakeCommands(dirname(ts.bin), { curl: 'case "$*" in *https://*) exit 7 ;; esac' });
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('Serve 를 켜는 주소');
		expect(r.stderr).toContain('서비스는 올라가 있다. HTTPS 포트 18002 의 Serve 항목도 남아 있다. 걷으려면 uninstall.sh --name probe');
	});

	it('다른 대상이 쓰는 HTTPS 포트와 다른 포트로 설치된 이름에서는 아무것도 바꾸지 않고 멈춘다', async () => {
		// 이 허브로 이어져도 Funnel 로 인터넷에 열린 항목은 테일넷 전용이 아니다
		const funnel = { ...serving(18002, TARGET) as object, AllowFunnel: { 'hub.example.test:18002': true } };
		for (const [status, message] of [
			[serving(18002, 'http://127.0.0.1:3000'), 'HTTPS 포트 18002 를 이미 다른 대상이 쓴다'],
			// 웹이 아닌 항목과, 대상은 같아도 HTTPS 가 아닌 항목
			[{ TCP: { 18002: { TCPForward: '127.0.0.1:5432' } } }, 'HTTPS 포트 18002 를 이미 다른 대상이 쓴다'],
			[{ ...serving(18002, TARGET) as object, TCP: { 18002: { HTTP: true } } }, 'HTTPS 포트 18002 를 이미 다른 대상이 쓴다'],
			[funnel, 'HTTPS 포트 18002 가 Funnel 로 인터넷에 열려 있다. 먼저 끈다: tailscale funnel --https=18002 off']
		] as const) {
			const taken = await installation(status);
			const refused = taken.install();
			expect(refused.status).toBe(1);
			expect(refused.stderr).toContain(message);
			expect(await taken.ts.calls()).toEqual(['serve status --json']);
			expect(await taken.lines('journal')).toEqual([]);
		}

		const moved = await installation();
		await writeRecord('linux', moved.ts.home, { port: 18001, httpsPort: 18003, serveOwned: true });
		const other = moved.install();
		expect(other.status).toBe(1);
		expect(other.stderr).toContain('--port 18001 --https-port 18003 로 설치돼 있다');
		expect(await moved.ts.calls()).toEqual([]);
	});

	it('--serve-sudo 를 주면 Serve 를 바꾸는 명령만 sudo 로 부르고, 주지 않았는데 막히면 그 옵션을 알린다', async () => {
		const { ts, state, install, uninstall, lines } = await installation();
		// 이 계정으로는 Serve 를 바꾸지 못하는 기기다
		const denied = `#!/bin/sh
here=$(dirname "$0")
case "$*" in
"serve status --json") cat "$here/status.json" ;;
"status --json") echo '{"Self":{"DNSName":"hub.example.test."}}' ;;
*) echo "Access denied: serve config denied" >&2; exit 1 ;;
esac
`;
		const allowed = await readFile(ts.bin, 'utf8');
		await writeFile(ts.bin, denied);
		const blocked = install();
		expect(blocked.status).toBe(1);
		expect(blocked.stderr).toContain('--serve-sudo 를 붙여 다시 돌린다');
		expect(blocked.stderr).toContain('uninstall.sh --name probe');
		expect(JSON.parse(await readFile(join(state, 'service.json'), 'utf8'))).toMatchObject({ serveOwned: false });

		await writeFile(ts.bin, allowed);
		const r = install('--serve-sudo');
		expect(r.status, r.stderr).toBe(0);
		expect(await lines('sudo')).toEqual([`${ts.bin} serve --bg --https=18002 ${TARGET}`]);

		await writeFile(join(dirname(ts.bin), 'status.json'), JSON.stringify(serving(18002, TARGET)));
		await unlink(join(ts.home, 'sudo'));
		const removed = uninstall('--serve-sudo');
		expect(removed.status, removed.stderr).toBe(0);
		expect(await lines('sudo')).toEqual([`${ts.bin} serve --https=18002 off`]);
	});

	it('걷으면 제가 더한 Serve 항목과 서비스만 없애고 캐시와 데이터는 남긴다', async () => {
		const { ts, state, unit, install, uninstall, lines } = await installation();
		expect(install().status).toBe(0);
		await writeFile(join(state, 'data/keep'), 'A');
		await writeFile(join(dirname(unit), 'other.service'), '다른 서비스');
		await writeFile(join(dirname(ts.bin), 'status.json'), JSON.stringify(serving(18002, TARGET)));
		const before = await ts.calls();

		const preview = uninstall('--dry-run');
		expect(preview.status, preview.stderr).toBe(0);
		expect(preview.stdout.split('\n').filter((line) => line !== '')).toEqual([
			`would: ${ts.bin} serve --https=18002 off`,
			`would: systemctl --user disable --now ${UNIT}`,
			`would: rm ${unit}`,
			`would: rm ${join(state, 'service.json')}`
		]);
		expect(await readdir(ts.home)).toContain('running');

		const r = uninstall();
		expect(r.status, r.stderr).toBe(0);
		expect((await ts.calls()).slice(before.length).filter((call) => call !== 'serve status --json')).toEqual(['serve --https=18002 off']);
		expect((await readdir(ts.home)).filter((entry) => ['loaded', 'enabled', 'running'].includes(entry))).toEqual([]);
		expect(await readdir(dirname(unit))).toEqual(['other.service']);
		expect(await readFile(join(state, 'data/keep'), 'utf8')).toBe('A');
		expect(await readdir(state)).not.toContain('service.json');
		expect((await lines('journal')).at(-1)).toBe(`reset-failed ${UNIT}`);
	});

	it('걷을 때 sudo 가 암호를 묻는 사이에 다른 사람이 그 HTTPS 포트를 이으면 그 항목을 걷지 않는다', async () => {
		const { ts, install, uninstall, during, reservation, changes, lines } = await installation(serving(18002, TARGET));
		await writeRecord('linux', ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		expect(install().status).toBe(0);
		await during('prompt', await reservation(serving(18002, 'http://127.0.0.1:3000')));
		const r = uninstall('--serve-sudo');
		expect(r.status, r.stderr).toBe(0);
		expect(r.stdout).toContain('HTTPS 포트 18002 는 이 서비스의 대상이 아니라 그대로 둔다');
		expect(await changes()).toEqual([]);
		expect(await lines('sudo')).toEqual([]);
	});

	it('걷는 서비스가 Funnel 로 인터넷에 열려 있으면 항목이 남아 있다고 알린다', async () => {
		const { ts, uninstall, changes } = await installation({
			...serving(18002, TARGET) as object, AllowFunnel: { 'hub.example.test:18002': true }
		});
		await writeRecord('linux', ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		const r = uninstall();
		expect(r.status, r.stderr).toBe(0);
		expect(r.stdout).toContain('HTTPS 포트 18002 가 Funnel 로 인터넷에 열려 있다. 끈다: tailscale funnel --https=18002 off');
		expect(await changes()).toEqual([]);
	});

	it('띄우지 못했거나 띄운 뒤에 멈추면 걷는 법을 알리고, 아무것도 바꾸지 않았다고 하지 않는다', async () => {
		const restart = await installation();
		await fakeCommands(dirname(restart.ts.bin), { systemctl: SYSTEMCTL.replace('during start ;;', 'exit 1 ;;') });
		const failed = restart.install();
		expect(failed.status).toBe(1);
		expect(failed.stderr).toContain('서비스를 띄우지 못했다');
		expect(failed.stderr).not.toContain('서비스는 올라가 있다');
		expect(failed.stderr).toContain('uninstall.sh --name probe');

		const unread = await installation();
		await unread.during('start', `rm -f '${join(dirname(unread.ts.bin), 'status.json')}'`);
		await writeFile(unread.ts.bin, (await readFile(unread.ts.bin, 'utf8')) + '[ -f "$here/status.json" ]\n');
		const r = unread.install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('Serve 상태를 읽지 못했다');
		expect(r.stderr).toContain('uninstall.sh --name probe');
		expect(r.stderr).not.toContain('아무것도 바꾸지 않았다');
	});

	it('서비스를 내리지 못했거나 사용자 systemd 에 닿지 못하면 정의와 기록을 남기고 멈춘다', async () => {
		const { env, state, unit, install, uninstall } = await installation(serving(18002, TARGET));
		expect(install().status).toBe(0);
		for (const [changes, message] of [
			[{ STOPS: '0' }, '서비스를 내리지 못했다'],
			[{ MANAGER: '0' }, '이 계정의 systemd 에 닿지 못했다']
		] as const) {
			const r = runScript('linux', 'uninstall.sh', ['--name', 'probe'], { ...env, ...changes });
			expect(r.status).toBe(1);
			expect(r.stderr).toContain(message);
			expect((await stat(unit)).isFile()).toBe(true);
			expect(await readdir(state)).toContain('service.json');
		}
		// 설치 전부터 있던 항목이라 걷을 때도 그대로 둔다
		const r = uninstall();
		expect(r.status, r.stderr).toBe(0);
		expect(r.stdout).toContain('설치가 만든 항목이 아니라 그대로 둔다');
	});

	// 사용자 systemd 없이도 도는 문법 검사다. 실제 systemd 가 있는 CI 의 Linux 러너에서 돈다
	it.skipIf(process.platform !== 'linux' || spawnSync('systemd-analyze', ['--version']).status !== 0)(
		'실제 systemd 가 특수 문자가 든 정의를 받고 모르는 설정이 없다고 본다', async () => {
			const { ts, install } = await installation();
			const hub = await fakeCheckout(dirname(ts.bin), '발표 "a&b" 100% $HOME \\n');
			const r = install('--checkout', hub, '--dry-run');
			expect(r.status, r.stderr).toBe(0);
			const file = join(ts.home, UNIT);
			await writeFile(file, r.stdout.slice(r.stdout.indexOf('[Unit]')));
			const verified = spawnSync('systemd-analyze', ['--user', '--man=no', 'verify', file], {
				encoding: 'utf8', env: { ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? ts.home }
			});
			expect(verified.status, verified.stderr).toBe(0);
			expect(verified.stderr).not.toContain(UNIT);
		}
	);

	// 글꼴 설정이 틀리면 Fontconfig 는 경고만 하고 기본값으로 돈다. 그러면 오프라인 파일의 자동 검사만 조용히 실패한다
	it.skipIf(process.platform !== 'linux' || spawnSync('fc-match', ['--version']).status !== 0)(
		'서비스의 글꼴 설정은 기기에 있는 글꼴을 그대로 찾고 화소에 맞춘 다듬기만 끈다', () => {
			const match = (config?: string) => {
				const r = spawnSync('fc-match', ['-f', '%{hinting} %{hintstyle} %{file}', 'sans'], {
					encoding: 'utf8', env: { ...process.env, FONTCONFIG_FILE: config }
				});
				expect(r.status, r.stderr).toBe(0);
				expect(r.stderr).toBe('');
				return r.stdout;
			};
			const file = match().replace(/^\S+ \S+ /, '');
			expect(file).not.toBe('');
			expect(match(join(HUB, 'ops/linux/fonts.conf'))).toBe('False 0 ' + file);
		}
	);

	it('설치와 걷기의 들머리는 실행할 수 있고, 두 운영체제가 같은 차례를 부른다', async () => {
		for (const platform of ['macos', 'linux']) {
			for (const script of ['install.sh', 'uninstall.sh']) {
				const file = join(HUB, 'ops', platform, script);
				expect((await stat(file)).mode & 0o111, file).not.toBe(0);
				expect(await readFile(file, 'utf8'), file).toContain(`. "$here/../shared/${script}"`);
			}
		}
	});
});
