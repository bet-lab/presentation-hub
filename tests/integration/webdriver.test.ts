import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../helpers/build.ts';
import {
	COMMAND_LIMIT_MS,
	SESSION_LIMIT_MS,
	WebDriver,
	claimAutomationSafari,
	commandLimit,
	fileLock,
	keyValue,
	parseProcessList,
	refuseToStart,
	type DriverProcess,
	type Host,
	type ProcessInfo
} from '../safari/webdriver.ts';

// 실제 Safari 시험의 WebDriver 도움 함수. Safari 없이 모의 프로세스 목록과 모의 HTTP 로 실제 start()·quit() 를 돌린다.
// 모의 신호는 운영체제로 보내지 않고 적기만 한다.

// vitest.config.ts 의 safari 프로젝트가 시험과 훅에 주는 시간(ms)
const SAFARI_TEST_TIMEOUT_MS = 300_000;

describe('명령 하나의 제한 시간', () => {
	it('세션을 여는 POST /session 은 다른 명령보다 길고, Safari 시험의 제한 시간보다 짧다', () => {
		expect(commandLimit('POST', '/session')).toBe(SESSION_LIMIT_MS);
		expect(SESSION_LIMIT_MS).toBeGreaterThan(COMMAND_LIMIT_MS);
		expect(SESSION_LIMIT_MS).toBeLessThan(SAFARI_TEST_TIMEOUT_MS);
	});

	it.each([
		['POST', '/session/abc/url'],
		['POST', '/session/abc/execute/sync'],
		['DELETE', '/session/abc'],
		['GET', '/status']
	])('%s %s 는 60 초다', (method, path) => {
		expect(commandLimit(method, path)).toBe(COMMAND_LIMIT_MS);
		expect(COMMAND_LIMIT_MS).toBe(60_000);
	});
});

describe('키 값', () => {
	it('글자 키는 소문자, 특수 키는 W3C 키 표의 값이다', () => {
		expect(keyValue('KeyP')).toBe('p');
		expect(keyValue('ArrowRight')).toBe('');
		expect(keyValue('ArrowLeft')).toBe('');
		expect(keyValue('Space')).toBe('');
		expect(() => keyValue('F13')).toThrow(/F13/);
	});
});

const SAFARI = '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari';
const T1 = 'Sun Dec 13 11:00:00 2026';
const T2 = 'Sun Dec 13 11:05:00 2026';

const proc = (pid: number, exe: string, args = exe, startedAt = T1): ProcessInfo => ({ pid, startedAt, exe, args });
const everyday = (pid: number, at = T1) => proc(pid, SAFARI, `${SAFARI} -psn_0_1`, at);
const automation = (pid: number, at = T1) =>
	proc(pid, SAFARI, `${SAFARI} -ApplePersistenceIgnoreStateQuietly YES --automation`, at);
const driverProc = (pid: number) => proc(pid, '/usr/bin/safaridriver', `/usr/bin/safaridriver --port 4444`);

describe('프로세스 읽기', () => {
	it('ps 의 comm·lstart 줄과 args 줄을 pid 로 묶는다. 경로에 빈칸이 있어도 실행 파일을 그대로 읽는다', () => {
		const comm = [
			`  874 Sat Dec 12 15:00:12 2026     ${SAFARI.replace('MacOS/Safari', 'Extensions/W.appex/Contents/MacOS/W')}`,
			` 5100 Sun Dec  3 09:01:02 2026     ${SAFARI}`,
			' 6100 Sun Dec 13 11:00:00 2026     safaridriver',
			' 7100 Sun Dec 13 11:00:00 2026     /Applications/My Tools/printf',
			''
		].join('\n');
		const args = [
			'  874 W -LaunchArguments x',
			` 5100 ${SAFARI} -ApplePersistenceIgnoreStateQuietly YES --automation`,
			' 6100 safaridriver --port 4444',
			` 7100 /Applications/My Tools/printf ${SAFARI} --automation`,
			' 8100 only-in-args'
		].join('\n');
		expect(parseProcessList(comm, args)).toEqual([
			{
				pid: 874,
				startedAt: 'Sat Dec 12 15:00:12 2026',
				exe: SAFARI.replace('MacOS/Safari', 'Extensions/W.appex/Contents/MacOS/W'),
				args: 'W -LaunchArguments x'
			},
			{ pid: 5100, startedAt: 'Sun Dec  3 09:01:02 2026', exe: SAFARI, args: `${SAFARI} -ApplePersistenceIgnoreStateQuietly YES --automation` },
			{ pid: 6100, startedAt: T1, exe: 'safaridriver', args: 'safaridriver --port 4444' },
			{ pid: 7100, startedAt: T1, exe: '/Applications/My Tools/printf', args: `/Applications/My Tools/printf ${SAFARI} --automation` }
		]);
	});

	it('Safari 도 드라이버도 없으면 시작한다. 다른 프로그램의 인자에 든 Safari 경로는 Safari 가 아니다', () => {
		expect(refuseToStart([])).toBeNull();
		expect(refuseToStart([proc(4400, '/usr/bin/printf', `/usr/bin/printf ${SAFARI} --automation`)])).toBeNull();
	});

	it('쓰던 Safari, 남은 자동화 Safari, 다른 safaridriver 가 있으면 까닭을 적어 멈춘다', () => {
		expect(refuseToStart([everyday(4100)])).toMatch(/쓰던 Safari.*4100/);
		expect(refuseToStart([automation(5100)])).toMatch(/자동화 Safari.*5100/);
		expect(refuseToStart([driverProc(6100)])).toMatch(/safaridriver.*6100/);
	});

	it('세션을 여는 동안 새로 생긴 자동화 Safari 가 하나이고 다른 드라이버가 없을 때만 이 실행의 것으로 본다', () => {
		const before = [everyday(4300)];
		const mine = automation(5100, T2);
		expect(claimAutomationSafari(before, [...before, mine, driverProc(6000)], 6000)).toEqual({ owned: mine, unclear: null });
		// 아무것도 생기지 않았다
		expect(claimAutomationSafari(before, before, 6000)).toEqual({ owned: null, unclear: null });
		// pid 가 같아도 시작 시각이 다르면 새 프로세스다
		const reused = automation(4300, T2);
		expect(claimAutomationSafari(before, [reused], 6000).owned).toEqual(reused);
	});

	it('새 자동화 Safari 가 둘 이상이거나 다른 safaridriver 가 함께 돌면 아무것도 갖지 않고 까닭을 적는다', () => {
		const two = claimAutomationSafari([], [automation(5100), automation(5200)], 6000);
		expect(two.owned).toBeNull();
		expect(two.unclear).toMatch(/5100.*5200/);
		const foreignDriver = claimAutomationSafari([], [automation(5100), driverProc(6100)], 6000);
		expect(foreignDriver.owned).toBeNull();
		expect(foreignDriver.unclear).toMatch(/6100/);
	});
});

// ---------- 실제 start()·quit() 를 모의 호스트로 ----------

type Mode =
	| 'normal'
	| 'everyday'
	| 'missing'
	| 'disabled'
	| 'failed-session'
	| 'failed-delete'
	| 'concurrent'
	| 'foreign-during'
	| 'hang'
	| 'replaced';

const DRIVER_PID = 4000000;
const MINE = 4100001;
const OTHER = 4200002;
const EVERYDAY = 4300003;
const OTHER_DRIVER = 4500004;

type Fake = {
	host: Host;
	signals: [number, string][];
	timeouts: number[];
	commands: string[];
	exitHooks(): number;
	processes(): ProcessInfo[];
	lockHeld(): boolean;
};

function fakeHost(mode: Mode): Fake {
	let list: ProcessInfo[] = mode === 'everyday' ? [everyday(EVERYDAY)] : [];
	const signals: [number, string][] = [];
	const timeouts: number[] = [];
	const commands: string[] = [];
	const hooks = new Set<() => void>();
	let locked = false;
	const remove = (pid: number) => (list = list.filter((p) => p.pid !== pid));

	const spawnDriver = (): DriverProcess => {
		let exited = mode === 'missing';
		if (!exited) list.push(proc(DRIVER_PID, 'safaridriver', 'safaridriver --port 4444'));
		return {
			pid: mode === 'missing' ? undefined : DRIVER_PID,
			exited: () => exited,
			output: () => (mode === 'missing' ? 'spawn safaridriver ENOENT' : ''),
			kill(sig) {
				signals.push([DRIVER_PID, sig]);
				exited = true;
				remove(DRIVER_PID);
			},
			async waitExit() {}
		};
	};

	const respond = async (url: string, init: RequestInit): Promise<Response> => {
		const path = new URL(url).pathname;
		const method = init.method ?? 'GET';
		commands.push(`${method} ${path}`);
		if (path === '/status') return Response.json({ value: { ready: true } });
		if (method === 'POST' && path === '/session') {
			if (mode === 'hang')
				return new Promise((_, reject) => {
					init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				});
			if (mode === 'disabled')
				return Response.json({ value: { error: 'session not created', message: 'Remote Automation is off' } }, { status: 500 });
			if (mode === 'concurrent') {
				// 다른 실행이 같은 사이에 세션을 얻었다
				list.push(automation(OTHER, T2), driverProc(OTHER_DRIVER));
				return Response.json({ value: { error: 'session not created', message: 'busy' } }, { status: 500 });
			}
			list.push(automation(MINE, T2));
			if (mode === 'failed-session')
				return Response.json({ value: { error: 'session not created', message: 'late error' } }, { status: 500 });
			if (mode === 'foreign-during') list.push(automation(OTHER, T2), everyday(EVERYDAY, T2));
			return Response.json({ value: { sessionId: 'mock', capabilities: { browserName: 'Safari' } } });
		}
		if (method === 'DELETE' && path === '/session/mock') {
			if (mode === 'replaced') {
				// 내 Safari 가 끝나고 같은 pid 를 다른 프로세스가 받았다
				remove(MINE);
				list.push(proc(MINE, '/usr/bin/other', '/usr/bin/other', T2));
			}
			if (mode === 'failed-delete')
				return Response.json({ value: { error: 'unknown error', message: 'delete failed' } }, { status: 500 });
		}
		return Response.json({ value: 'ok' });
	};

	const host: Host = {
		processes: async () => list.map((p) => ({ ...p })),
		processesSync: () => list.map((p) => ({ ...p })),
		spawnDriver,
		signal(pid, sig) {
			signals.push([pid, sig]);
			remove(pid);
		},
		fetch: respond,
		timeout(ms) {
			timeouts.push(ms);
			// 응답하지 않는 요청은 이 신호로 끝난다. 시험을 오래 붙들지 않게 바로 울린다
			return mode === 'hang' && ms === SESSION_LIMIT_MS ? AbortSignal.timeout(10) : new AbortController().signal;
		},
		freePort: async () => 4444,
		sleep: async () => {},
		lock: {
			async acquire() {
				if (locked) throw new Error('잠김');
				locked = true;
			},
			release() {
				locked = false;
			}
		},
		onExit: (fn) => hooks.add(fn),
		offExit: (fn) => hooks.delete(fn)
	};
	return {
		host,
		signals,
		timeouts,
		commands,
		exitHooks: () => hooks.size,
		processes: () => list,
		lockHeld: () => locked
	};
}

async function run(mode: Mode): Promise<Fake & { error: string }> {
	const fake = fakeHost(mode);
	let error = '';
	try {
		const d = await WebDriver.start(fake.host);
		await d.handle();
		await d.quit();
	} catch (e) {
		error = e instanceof Error ? `${e.message} ${e.cause instanceof Error ? e.cause.message : ''}` : String(e);
	}
	return { ...fake, error };
}

const signalled = (f: Fake): number[] => f.signals.map(([pid]) => pid);

describe('WebDriver.start()·quit() 의 정리', () => {
	it('보통은 세션을 닫고 이 실행의 드라이버와 자동화 Safari 만 내린다. 쓰던 Safari 는 건드리지 않는다', async () => {
		const r = await run('normal');
		expect(r.error).toBe('');
		expect(r.commands).toEqual(['GET /status', 'POST /session', 'GET /session/mock/window', 'DELETE /session/mock']);
		expect(r.signals).toEqual([
			[DRIVER_PID, 'SIGTERM'],
			[MINE, 'SIGTERM']
		]);
		expect(r.processes()).toEqual([]);
		expect(r.exitHooks()).toBe(0);
		expect(r.lockHeld()).toBe(false);
	});

	it('쓰던 Safari 가 있으면 드라이버를 띄우지 않고 아무 신호도 보내지 않는다', async () => {
		const r = await run('everyday');
		expect(r.error).toMatch(/쓰던 Safari.*4300003/);
		expect(r.commands).toEqual([]);
		expect(r.signals).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('safaridriver 가 없으면 까닭을 적어 실패한다', async () => {
		const r = await run('missing');
		expect(r.error).toMatch(/safaridriver 가 돌지 않는다.*ENOENT/);
		expect(r.signals).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('자동화가 꺼져 있으면 켜는 법을 적어 실패하고 드라이버를 내린다', async () => {
		const r = await run('disabled');
		expect(r.error).toMatch(/safaridriver --enable.*Remote Automation is off/);
		expect(r.signals).toEqual([[DRIVER_PID, 'SIGTERM']]);
		expect(r.processes()).toEqual([]);
		expect(r.exitHooks()).toBe(0);
	});

	it('세션 만들기가 늦게 실패해도 그 사이에 뜬 이 실행의 자동화 Safari 를 내린다', async () => {
		const r = await run('failed-session');
		expect(r.error).toMatch(/late error/);
		expect(signalled(r)).toEqual([DRIVER_PID, MINE]);
		expect(r.processes()).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션 닫기가 실패해도 드라이버와 자동화 Safari 를 내리고 그 실패를 알린다', async () => {
		const r = await run('failed-delete');
		expect(r.error).toMatch(/delete failed/);
		expect(signalled(r)).toEqual([DRIVER_PID, MINE]);
		expect(r.processes()).toEqual([]);
		expect(r.exitHooks()).toBe(0);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션을 얻지 못한 사이에 다른 실행의 자동화 Safari 가 뜨면 그것에 신호를 보내지 않고 까닭을 알린다', async () => {
		const r = await run('concurrent');
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.error).toMatch(/신호를 보내지 않았다/);
		expect(r.processes().map((p) => p.pid)).toEqual([OTHER, OTHER_DRIVER]);
	});

	it('세션을 여는 동안 자동화 Safari 가 둘 뜨면 어느 것에도 신호를 보내지 않고 까닭을 알린다', async () => {
		const r = await run('foreign-during');
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.error).toMatch(/4100001.*4200002.*신호를 보내지 않았다/);
		expect(r.processes().map((p) => p.pid)).toEqual([MINE, OTHER, EVERYDAY]);
	});

	it('내린 Safari 의 pid 를 다른 프로세스가 받았으면 그 pid 에 신호를 보내지 않는다', async () => {
		const r = await run('replaced');
		expect(r.error).toBe('');
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.processes().map((p) => p.exe)).toEqual(['/usr/bin/other']);
	});

	it('답하지 않는 세션 요청은 그 명령의 제한 시간 신호로 끝나고, 드라이버와 뜬 Safari 를 내린다', async () => {
		const r = await run('hang');
		expect(r.timeouts).toContain(SESSION_LIMIT_MS);
		expect(r.error).toMatch(/세션을 열지 못했다/);
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.processes()).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('명령마다 제한 시간 신호를 건다', async () => {
		const r = await run('normal');
		// /status 는 시작을 기다리는 남은 시간, 나머지는 commandLimit 이다
		expect(r.timeouts.slice(1)).toEqual([SESSION_LIMIT_MS, COMMAND_LIMIT_MS, COMMAND_LIMIT_MS]);
		expect(r.timeouts[0]).toBeGreaterThan(0);
	});

	it('프로세스가 끝날 때의 정리도 같은 규칙을 따른다', async () => {
		const fake = fakeHost('foreign-during');
		const hooks: (() => void)[] = [];
		const host: Host = { ...fake.host, onExit: (fn) => hooks.push(fn), offExit: () => {} };
		await WebDriver.start(host);
		for (const hook of hooks) hook();
		expect(signalled(fake)).toEqual([DRIVER_PID]);

		const mine = fakeHost('normal');
		const mineHooks: (() => void)[] = [];
		await WebDriver.start({ ...mine.host, onExit: (fn) => mineHooks.push(fn), offExit: () => {} });
		for (const hook of mineHooks) hook();
		expect(signalled(mine)).toEqual([DRIVER_PID, MINE]);
		expect(mine.lockHeld()).toBe(false);

		// 끝나기 전에 내 Safari 가 내려가고 같은 pid 를 다른 프로세스가 받았으면 그 pid 에 신호를 보내지 않는다
		const reused = fakeHost('normal');
		const reusedHooks: (() => void)[] = [];
		await WebDriver.start({ ...reused.host, onExit: (fn) => reusedHooks.push(fn), offExit: () => {} });
		const list = reused.processes();
		list.splice(
			list.findIndex((p) => p.pid === MINE),
			1,
			proc(MINE, '/usr/bin/other', '/usr/bin/other', T2)
		);
		for (const hook of reusedHooks) hook();
		expect(signalled(reused)).toEqual([DRIVER_PID]);
	});
});

// ---------- 실행 사이의 잠금 ----------

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

async function deadPid(): Promise<number> {
	const child = execFile(process.execPath, ['-e', '0']);
	await new Promise((resolve) => child.on('exit', resolve));
	if (child.pid === undefined) throw new Error('pid 가 없다');
	return child.pid;
}

describe('fileLock', () => {
	it('한 번에 하나만 잡고, 놓으면 다시 잡을 수 있다', async () => {
		const tmp = await tempDir('ph-lock-');
		cleanups.push(tmp.cleanup);
		const path = join(tmp.dir, 'safari.lock');
		const a = fileLock(path);
		await a.acquire();
		expect(await readFile(path, 'utf8')).toBe(String(process.pid));
		await expect(fileLock(path).acquire()).rejects.toThrow(new RegExp(`잡고 있다.*${process.pid}`));
		a.release();
		await fileLock(path).acquire();
	});

	it('잡은 프로세스가 없으면 오래된 잠금으로 보고 넘겨받는다', async () => {
		const tmp = await tempDir('ph-lock-');
		cleanups.push(tmp.cleanup);
		const path = join(tmp.dir, 'safari.lock');
		await writeFile(path, String(await deadPid()));
		const lock = fileLock(path);
		await lock.acquire();
		expect(await readFile(path, 'utf8')).toBe(String(process.pid));
		lock.release();
	});
});
