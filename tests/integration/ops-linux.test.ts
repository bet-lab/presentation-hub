import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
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

/**
 * 사용자 systemd 의 대역. 정의는 daemon-reload 때 읽고, 읽지 않은 서비스는 걸거나 띄우지 못한다.
 * 홈의 loaded·enabled·running 파일이 그 상태다. 상태를 바꾸는 명령은 journal 에 한 줄씩 적는다.
 */
const SYSTEMCTL = `
[ "$1" = --user ] || { echo "시스템 서비스를 건드렸다: $*" >&2; exit 1; }
shift
file="$HOME/.config/systemd/user/${UNIT}"
case "$1" in show | show-environment) ;; *) printf '%s\\n' "$*" >> "$HOME/journal" ;; esac
case "$*" in
show-environment) [ "\${MANAGER-1}" = 1 ] ;;
daemon-reload) if [ -f "$file" ] && [ "\${READS_CONFIG-1}" = 1 ]; then cp "$file" "$HOME/loaded"; else rm -f "$HOME/loaded"; fi ;;
"enable ${UNIT}") test -f "$HOME/loaded" && touch "$HOME/enabled" ;;
"restart ${UNIT}") test -f "$HOME/loaded" && cp "$HOME/loaded" "$HOME/running" ;;
"disable --now ${UNIT}") rm -f "$HOME/enabled"; [ "\${STOPS-1}" = 1 ] && rm -f "$HOME/running" ;;
"stop ${UNIT}") [ "\${STOPS-1}" = 1 ] && rm -f "$HOME/running" ;;
"reset-failed ${UNIT}") ;;
"show ${UNIT} -p LoadState --value") if [ -f "$HOME/loaded" ]; then echo loaded; else echo not-found; fi ;;
"show ${UNIT} -p ActiveState --value") if [ -f "$HOME/running" ]; then echo active; else echo inactive; fi ;;
"show ${UNIT} -p MainPID --value") if [ -f "$HOME/running" ]; then echo 123; else echo 0; fi ;;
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
		ss: `[ "$*" = "-ltnpH src 127.0.0.1 and sport = :18001" ] || exit 2
echo "LISTEN 0 511 127.0.0.1:18001 0.0.0.0:* \${LISTENER-users:((\\"node\\",pid=123,fd=21))}"`,
		sudo: `if [ "$1" = -l ]; then [ "\${SUDO-1}" = 1 ]; exit; fi
printf '%s\\n' "$*" >> "$HOME/sudo"
"$@"`,
		curl: 'echo 200',
		pnpm: 'echo built >> "$HOME/built"'
	});
	const env = fakeEnv(ts);
	const hub = await fakeCheckout(bin, 'hub');
	const install = (...args: string[]): Run =>
		runScript('linux', 'install.sh', ['--name', 'probe', '--port', '18001', '--https-port', '18002', '--checkout', hub, ...args], env);
	const uninstall = (...args: string[]): Run => runScript('linux', 'uninstall.sh', ['--name', 'probe', ...args], env);
	const lines = async (file: string): Promise<string[]> =>
		(await readFile(join(ts.home, file), 'utf8').catch(() => '')).split('\n').filter((line) => line !== '');
	return { ts, env, hub, install, uninstall, lines, state: stateDir('linux', ts.home), unit: join(ts.home, '.config/systemd/user', UNIT) };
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
			BODY_SIZE_LIMIT: '2105344'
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
			'"HUB_WRITER_HOOK_PROOF=opaque-sample[50%% \\"a\\" \\\\ $& @@PORT@@]"'
		]));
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
		const { ts, env, install } = await installation();
		env.READS_CONFIG = '0';
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('XDG_CONFIG_HOME');
		expect(await readdir(ts.home)).not.toContain('running');
	});

	it.each([
		['다른 프로세스', 'users:(("python3",pid=77,fd=3))', '듣는 프로세스(77)'],
		// 다른 계정의 프로세스는 ss 가 pid 를 보이지 않는다
		['다른 계정의 프로세스', '', '듣는 프로세스(없음)']
	])('그 포트에서 답하는 것이 %s 이면 Serve 에 잇지 않고 멈춘다', async (_who, listener, message) => {
		const { ts, env, install } = await installation();
		env.LISTENER = listener;
		const r = install();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`${message}가 이 서비스(pid 123)가 아니다`);
		expect(r.stderr).toContain(`systemctl --user stop ${UNIT}`);
		expect((await ts.calls()).filter((call) => call !== 'serve status --json')).toEqual([]);
	});

	it('다른 대상이 쓰는 HTTPS 포트와 다른 포트로 설치된 이름에서는 아무것도 바꾸지 않고 멈춘다', async () => {
		const taken = await installation(serving(18002, 'http://127.0.0.1:3000'));
		const refused = taken.install();
		expect(refused.status).toBe(1);
		expect(refused.stderr).toContain('HTTPS 포트 18002 를 이미 다른 대상이 쓴다');
		expect(await taken.ts.calls()).toEqual(['serve status --json']);
		expect(await taken.lines('journal')).toEqual([]);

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
