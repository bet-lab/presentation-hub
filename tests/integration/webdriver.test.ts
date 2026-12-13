import { describe, expect, it } from 'vitest';
import {
	COMMAND_LIMIT_MS,
	QUIT_LIMIT_MS,
	SESSION_LIMIT_MS,
	WebDriver,
	claimAutomationSafari,
	commandLimit,
	keyValue,
	parseProcessList,
	readProcessList,
	refuseToStart,
	signalWith,
	type DriverProcess,
	type Host,
	type ProcessInfo
} from '../safari/webdriver.ts';

// 실제 Safari 시험의 WebDriver 도움 함수. Safari 없이 모의 프로세스 목록과 모의 HTTP 로 실제 start()·quit() 를 돌린다.
// 모의 신호는 운영체제로 보내지 않고 적기만 한다. 규칙은 하나다. 이 실행의 것임을 증명한 Safari 에만 신호를 보낸다.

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

	const SELF = 777;
	const selfComm = ` ${SELF} Sun Dec 13 11:00:00 2026     /usr/local/bin/node`;
	const selfArgs = ` ${SELF} node vitest`;

	it('자기 pid 가 든 목록만 읽은 것으로 본다', () => {
		expect(readProcessList(selfComm, selfArgs, SELF).map((p) => p.pid)).toEqual([SELF]);
		expect(() => readProcessList('', '', SELF)).toThrow(/프로세스 목록을 읽지 못했다/);
		expect(() => readProcessList(selfComm, selfArgs, SELF + 1)).toThrow(/프로세스 목록을 읽지 못했다/);
	});

	it('한국어 로캘의 ps 출력은 빈 목록이 아니라 조회 실패다', () => {
		const comm = [
			` ${SELF} 2026년 12월 13일 일요일 12시 27분 52초     /usr/local/bin/node`,
			` 5100 2026년 12월 13일 일요일 12시 20분 01초     ${SAFARI}`
		].join('\n');
		const args = [selfArgs, ` 5100 ${SAFARI} -psn_0_1`].join('\n');
		expect(() => readProcessList(comm, args, SELF)).toThrow(/프로세스 목록을 읽지 못했다/);
	});

	it('Safari 나 safaridriver 가 두 ps 가운데 한쪽에만 있으면 조회 실패다', () => {
		const safariOnlyInComm = `${selfComm}\n 5100 Sun Dec 13 11:00:00 2026     ${SAFARI}`;
		expect(() => readProcessList(safariOnlyInComm, selfArgs, SELF)).toThrow(/5100/);
		const driverOnlyInArgs = `${selfArgs}\n 6100 /usr/bin/safaridriver --port 4444`;
		expect(() => readProcessList(selfComm, driverOnlyInArgs, SELF)).toThrow(/6100/);
		// 상관없는 프로세스가 두 읽기 사이에 생기거나 끝난 것은 넘긴다
		expect(readProcessList(selfComm, `${selfArgs}\n 8100 only-in-args`, SELF)).toHaveLength(1);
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

	it('세션 전후 목록에서 새로 생긴 자동화 Safari 가 하나이고 다른 드라이버가 없을 때만 이 실행의 것으로 본다', () => {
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

describe('신호 보내기', () => {
	const failWith = (code: string) => () => {
		throw Object.assign(new Error(`kill ${code}`), { code });
	};

	it('이미 없는 프로세스(ESRCH)는 내려간 것으로 보고, 권한 오류(EPERM)와 다른 오류는 던진다', () => {
		expect(() => signalWith(failWith('ESRCH'))(4100001, 'SIGTERM')).not.toThrow();
		expect(() => signalWith(failWith('EPERM'))(4100001, 'SIGTERM')).toThrow(/EPERM/);
		expect(() => signalWith(failWith('EINVAL'))(4100001, 'SIGTERM')).toThrow(/EINVAL/);
		const sent: [number, string][] = [];
		signalWith((pid, sig) => void sent.push([pid, String(sig)]))(4100001, 'SIGTERM');
		expect(sent).toEqual([[4100001, 'SIGTERM']]);
	});
});

// ---------- 실제 start()·quit() 를 모의 호스트로 ----------

type Mode =
	| 'normal'
	| 'everyday'
	| 'missing'
	| 'disabled'
	| 'failed-late'
	| 'failed-after-session'
	| 'failed-delete'
	| 'concurrent'
	| 'lone-foreign-failed'
	| 'claim-read-failed'
	| 'after-read-failed'
	| 'pre-post'
	| 'exit-pre-post'
	| 'foreign-during'
	| 'missed'
	| 'replaced'
	| 'hang'
	| 'stubborn'
	| 'stubborn-replaced'
	| 'driver-stuck'
	| 'eperm'
	| 'relookup-failed';

const DRIVER_PID = 4000000;
const MINE = 4100001;
const OTHER = 4200002;
const EVERYDAY = 4300003;
const OTHER_DRIVER = 4500004;

type Request = { command: string; signal: AbortSignal | null | undefined };
type Timeout = { ms: number; signal: AbortSignal };

type Fake = {
	host: Host;
	signals: [number, string][];
	timeouts: Timeout[];
	requests: Request[];
	commands(): string[];
	hooks: Set<() => void>;
	processes(): ProcessInfo[];
	lockHeld(): boolean;
};

function fakeHost(mode: Mode): Fake {
	let list: ProcessInfo[] = mode === 'everyday' ? [everyday(EVERYDAY)] : [];
	const signals: [number, string][] = [];
	const timeouts: Timeout[] = [];
	const requests: Request[] = [];
	const hooks = new Set<() => void>();
	let locked = false;
	let now = 1_000_000;
	let posted = false;
	let deleted = false;
	let failedReads = 0;
	let mineTermAt: number | null = null;
	const remove = (pid: number) => (list = list.filter((p) => p.pid !== pid));
	const replace = (pid: number, by: ProcessInfo) => (list = list.map((p) => (p.pid === pid ? by : p)));

	let driverExited = mode === 'missing';
	const spawnDriver = (): DriverProcess => {
		let output = '';
		if (!driverExited) list.push(proc(DRIVER_PID, 'safaridriver', 'safaridriver --port 4444'));
		return {
			pid: mode === 'missing' ? undefined : DRIVER_PID,
			// 띄우지 못한 까닭은 실제처럼 다음 차례에야 온다
			spawned: async () => {
				await Promise.resolve();
				if (mode === 'missing') output = 'spawn safaridriver ENOENT';
			},
			exited: () => driverExited,
			output: () => output,
			kill(sig) {
				signals.push([DRIVER_PID, sig]);
				if (mode === 'driver-stuck') return;
				driverExited = true;
				remove(DRIVER_PID);
			}
		};
	};

	const respond = async (url: string, init: RequestInit): Promise<Response> => {
		const path = new URL(url).pathname;
		const method = init.method ?? 'GET';
		requests.push({ command: `${method} ${path}`, signal: init.signal });
		if (path === '/status') {
			if (mode === 'pre-post' || mode === 'exit-pre-post') {
				// 세션을 요청하기 전에 다른 실행의 자동화 Safari 가 뜨고 내 드라이버가 끝났다
				list.push(automation(OTHER, T2));
				if (mode === 'exit-pre-post') for (const hook of hooks) hook();
				driverExited = true;
				remove(DRIVER_PID);
				throw new Error('driver unavailable');
			}
			return Response.json({ value: { ready: true } });
		}
		if (method === 'POST' && path === '/session') {
			posted = true;
			if (mode === 'hang')
				return new Promise((_, reject) => {
					init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				});
			if (mode === 'disabled')
				return Response.json({ value: { error: 'session not created', message: 'Remote Automation is off' } }, { status: 500 });
			if (mode === 'concurrent' || mode === 'claim-read-failed') {
				// 다른 실행이 같은 사이에 세션을 얻었다
				list.push(automation(OTHER, T2), driverProc(OTHER_DRIVER));
				return Response.json({ value: { error: 'session not created', message: 'busy' } }, { status: 500 });
			}
			if (mode === 'lone-foreign-failed') {
				list.push(automation(OTHER, T2));
				return Response.json({ value: { error: 'session not created', message: 'busy' } }, { status: 500 });
			}
			if (mode !== 'missed') list.push(automation(MINE, T2));
			if (mode === 'failed-late')
				return Response.json({ value: { error: 'session not created', message: 'late error' } }, { status: 500 });
			if (mode === 'foreign-during') list.push(automation(OTHER, T2), everyday(EVERYDAY, T2));
			return Response.json({ value: { sessionId: 'mock', capabilities: { browserName: 'Safari' } } });
		}
		if (method === 'GET' && path === '/session/mock/window') {
			// 세션을 연 뒤에 뜬 내 Safari(missed: 세션 뒤 목록이 그것을 놓쳤다)
			if (mode === 'missed') list.push(automation(MINE, T2));
			if (mode === 'failed-after-session')
				return Response.json({ value: { error: 'no such window', message: 'window failed' } }, { status: 404 });
		}
		if (method === 'DELETE' && path === '/session/mock') {
			deleted = true;
			if (mode === 'replaced') replace(MINE, proc(MINE, '/usr/bin/other', '/usr/bin/other', T2));
			if (mode === 'failed-delete')
				return Response.json({ value: { error: 'unknown error', message: 'delete failed' } }, { status: 500 });
		}
		return Response.json({ value: 'ok' });
	};

	const read = (): ProcessInfo[] => {
		if (mode === 'claim-read-failed' && posted) throw new Error('ps unavailable');
		if (mode === 'after-read-failed' && posted && failedReads++ === 0) throw new Error('ps unavailable');
		if (mode === 'relookup-failed' && deleted) throw new Error('ps unavailable');
		// SIGTERM 을 견딘 내 Safari 가 기다림이 끝날 즈음 내려가고, 같은 pid·실행 파일·시작 시각의 자동화가 아닌 Safari 가 그 pid 를 받았다
		if (mode === 'stubborn-replaced' && mineTermAt !== null && now - mineTermAt >= QUIT_LIMIT_MS)
			replace(MINE, proc(MINE, SAFARI, `${SAFARI} -psn_0_1`, T2));
		return list.map((p) => ({ ...p }));
	};

	const host: Host = {
		processes: async () => read(),
		processesSync: () => read(),
		spawnDriver,
		signal(pid, sig) {
			signals.push([pid, sig]);
			if (pid !== MINE) return void remove(pid);
			if (mode === 'eperm') throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
			if (mode === 'stubborn') return;
			if (mode === 'stubborn-replaced') {
				mineTermAt ??= now;
				return;
			}
			remove(pid);
		},
		fetch: respond,
		timeout(ms) {
			// 응답하지 않는 요청은 이 신호로 끝난다. 시험을 오래 붙들지 않게 바로 울린다
			const signal = mode === 'hang' && ms === SESSION_LIMIT_MS ? AbortSignal.timeout(10) : new AbortController().signal;
			timeouts.push({ ms, signal });
			return signal;
		},
		freePort: async () => 4444,
		now: () => now,
		sleep: async (ms) => {
			now += ms;
		},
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
		requests,
		commands: () => requests.map((r) => r.command),
		hooks,
		processes: () => list,
		lockHeld: () => locked
	};
}

const message = (e: unknown): string =>
	e instanceof Error ? `${e.message} ${e.cause instanceof Error ? e.cause.message : ''}` : String(e);

/** 시험처럼 돈다. 시작하고 창을 묻고, 시작했으면 끝에 quit 한다. 실패는 모두 모은다 */
async function run(mode: Mode): Promise<Fake & { error: string }> {
	const fake = fakeHost(mode);
	const errors: string[] = [];
	let d: WebDriver | null = null;
	try {
		d = await WebDriver.start(fake.host);
		await d.handle();
	} catch (e) {
		errors.push(message(e));
	}
	if (d !== null) await d.quit().catch((e: unknown) => errors.push(message(e)));
	return { ...fake, error: errors.join(' | ') };
}

const signalled = (f: Fake): number[] => f.signals.map(([pid]) => pid);
const safariSignals = (f: Fake): [number, string][] => f.signals.filter(([pid]) => pid !== DRIVER_PID);

describe('WebDriver.start()·quit() 의 정리', () => {
	it('보통은 세션을 닫고 이 실행의 드라이버와 자동화 Safari 만 내린다. 쓰던 Safari 는 건드리지 않는다', async () => {
		const r = await run('normal');
		expect(r.error).toBe('');
		expect(r.commands()).toEqual(['GET /status', 'POST /session', 'GET /session/mock/window', 'DELETE /session/mock']);
		expect(r.signals).toEqual([
			[DRIVER_PID, 'SIGTERM'],
			[MINE, 'SIGTERM']
		]);
		expect(r.processes()).toEqual([]);
		expect(r.hooks.size).toBe(0);
		expect(r.lockHeld()).toBe(false);
	});

	it('쓰던 Safari 가 있으면 드라이버를 띄우지 않고 아무 신호도 보내지 않는다', async () => {
		const r = await run('everyday');
		expect(r.error).toMatch(/쓰던 Safari.*4300003/);
		expect(r.commands()).toEqual([]);
		expect(r.signals).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('safaridriver 가 없으면 띄우지 못한 까닭(ENOENT)을 적어 실패한다', async () => {
		const r = await run('missing');
		expect(r.error).toMatch(/safaridriver 가 돌지 않는다.*ENOENT/);
		expect(r.signals).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('자동화가 꺼져 있으면 켜는 법을 적어 실패하고 드라이버만 내린다', async () => {
		const r = await run('disabled');
		expect(r.error).toMatch(/safaridriver --enable.*Remote Automation is off/);
		expect(r.signals).toEqual([[DRIVER_PID, 'SIGTERM']]);
		expect(r.processes()).toEqual([]);
		expect(r.hooks.size).toBe(0);
	});

	it('세션을 연 뒤의 실패는 소유가 증명되어 이 실행의 자동화 Safari 를 내린다', async () => {
		const r = await run('failed-after-session');
		expect(r.error).toMatch(/window failed/);
		expect(signalled(r)).toEqual([DRIVER_PID, MINE]);
		expect(r.processes()).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션 만들기가 늦게 실패하면 그 사이에 뜬 자동화 Safari 는 증명이 없어 pid 와 끄는 법을 알리고 남긴다', async () => {
		const r = await run('failed-late');
		expect(r.error).toMatch(/late error/);
		expect(r.error).toMatch(/4100001.*신호를 보내지 않았다.*끈다/);
		expect(safariSignals(r)).toEqual([]);
		expect(r.processes().map((p) => p.pid)).toEqual([MINE]);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션 닫기가 실패해도 드라이버와 자동화 Safari 를 내리고 그 실패를 알린다', async () => {
		const r = await run('failed-delete');
		expect(r.error).toMatch(/delete failed/);
		expect(signalled(r)).toEqual([DRIVER_PID, MINE]);
		expect(r.processes()).toEqual([]);
		expect(r.hooks.size).toBe(0);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션을 얻지 못한 사이에 다른 실행의 자동화 Safari 가 뜨면 그것에 신호를 보내지 않고 pid 를 알린다', async () => {
		const r = await run('concurrent');
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.error).toMatch(/busy.*4200002.*신호를 보내지 않았다/);
		expect(r.processes().map((p) => p.pid)).toEqual([OTHER, OTHER_DRIVER]);
	});

	it('세션이 거절되면 홀로 뜬 다른 자동화 Safari 에도 신호를 보내지 않는다(lone-foreign-failed)', async () => {
		const r = await run('lone-foreign-failed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/busy.*4200002.*신호를 보내지 않았다/);
		expect(r.processes().map((p) => p.pid)).toEqual([OTHER]);
	});

	it('세션 거절과 목록 조회 실패가 겹치면 신호 없이 두 까닭을 모두 남긴다(claim-read-failed)', async () => {
		const r = await run('claim-read-failed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/busy/);
		expect(r.error).toMatch(/ps unavailable/);
	});

	it('세션을 연 뒤 목록을 읽지 못하면 소유를 정하지 않고, 남은 자동화 Safari 의 pid 를 알린다', async () => {
		const r = await run('after-read-failed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/ps unavailable.*4100001.*신호를 보내지 않았다/);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션을 요청하기 전에 실패하면 그 사이에 뜬 자동화 Safari 를 갖지 않는다(pre-post)', async () => {
		const r = await run('pre-post');
		expect(r.commands()).toEqual(['GET /status']);
		expect(r.error).toMatch(/safaridriver 가 돌지 않는다/);
		expect(safariSignals(r)).toEqual([]);
		expect(r.processes().map((p) => p.pid)).toEqual([OTHER]);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션을 요청하기 전에 프로세스가 끝나도 끝날 때의 정리가 Safari 를 갖지 않는다(exit-pre-post)', async () => {
		const r = await run('exit-pre-post');
		expect(safariSignals(r)).toEqual([]);
		expect(r.signals).toEqual([[DRIVER_PID, 'SIGKILL']]);
		expect(r.processes().map((p) => p.pid)).toEqual([OTHER]);
	});

	it('세션을 여는 동안 자동화 Safari 가 둘 뜨면 어느 것에도 신호를 보내지 않고 까닭을 알린다', async () => {
		const r = await run('foreign-during');
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.error).toMatch(/4100001.*4200002.*신호를 보내지 않았다/);
		expect(r.processes().map((p) => p.pid)).toEqual([MINE, OTHER, EVERYDAY]);
	});

	it('세션을 연 뒤의 목록에서 새 자동화 Safari 를 찾지 못하면 성공으로 끝내지 않고 남은 pid 를 알린다', async () => {
		const r = await run('missed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/찾지 못했다.*4100001.*신호를 보내지 않았다/);
	});

	it('내린 Safari 의 pid 를 다른 프로세스가 받았으면 그 pid 에 신호를 보내지 않는다', async () => {
		const r = await run('replaced');
		expect(r.error).toBe('');
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.processes().map((p) => p.exe)).toEqual(['/usr/bin/other']);
	});

	it('SIGTERM 을 견딘 Safari 는 다시 확인한 뒤 SIGKILL 하고, 그래도 남으면 pid 를 알린다', async () => {
		const r = await run('stubborn');
		expect(safariSignals(r)).toEqual([
			[MINE, 'SIGTERM'],
			[MINE, 'SIGKILL']
		]);
		expect(r.error).toMatch(/4100001.*내려가지 않았다/);
		expect(r.lockHeld()).toBe(false);
	});

	it('SIGTERM 뒤 SIGKILL 전에 그 pid 를 자동화가 아닌 Safari 가 받았으면 SIGKILL 을 보내지 않는다', async () => {
		const r = await run('stubborn-replaced');
		expect(r.error).toBe('');
		expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
	});

	it('드라이버가 내려가지 않아도 Safari 정리를 끝까지 하고, 둘을 모아 알린 뒤 잠금을 놓는다', async () => {
		const r = await run('driver-stuck');
		expect(r.signals).toEqual([
			[DRIVER_PID, 'SIGTERM'],
			[DRIVER_PID, 'SIGKILL'],
			[MINE, 'SIGTERM']
		]);
		expect(r.error).toMatch(/safaridriver\(pid 4000000\).*내려가지 않았다/);
		expect(r.hooks.size).toBe(0);
		expect(r.lockHeld()).toBe(false);
	});

	it('권한 오류(EPERM)는 내려간 것으로 보지 않고 실패로 알린다', async () => {
		const r = await run('eperm');
		expect(r.error).toMatch(/4100001.*EPERM/);
		expect(r.processes().map((p) => p.pid)).toEqual([MINE]);
		expect(r.lockHeld()).toBe(false);
	});

	it('신호를 보내기 전에 신원을 다시 확인하지 못하면 신호를 보내지 않고 알린다', async () => {
		const r = await run('relookup-failed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/4100001.*다시 확인하지 못해/);
		expect(r.lockHeld()).toBe(false);
	});

	it('답하지 않는 세션 요청은 그 명령의 제한 시간 신호로 끝나고, 드라이버를 내린다', async () => {
		const r = await run('hang');
		expect(r.timeouts.map((t) => t.ms)).toContain(SESSION_LIMIT_MS);
		expect(r.error).toMatch(/세션을 열지 못했다/);
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.processes()).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('요청마다 그 요청의 제한 시간 신호를 건다', async () => {
		const r = await run('normal');
		// /status 는 시작을 기다리는 남은 시간, 나머지는 commandLimit 이다
		expect(r.timeouts.map((t) => t.ms).slice(1)).toEqual([SESSION_LIMIT_MS, COMMAND_LIMIT_MS, COMMAND_LIMIT_MS]);
		expect(r.timeouts[0]?.ms).toBeGreaterThan(0);
		expect(r.requests).toHaveLength(r.timeouts.length);
		r.requests.forEach((request, i) => {
			expect(request.signal, request.command).toBe(r.timeouts[i]?.signal);
		});
	});

	it('프로세스가 끝날 때의 정리도 증명된 Safari 에만 신호를 보낸다', async () => {
		const foreign = fakeHost('foreign-during');
		await WebDriver.start(foreign.host);
		for (const hook of [...foreign.hooks]) hook();
		expect(signalled(foreign)).toEqual([DRIVER_PID]);
		expect(foreign.lockHeld()).toBe(false);

		const mine = fakeHost('normal');
		await WebDriver.start(mine.host);
		for (const hook of [...mine.hooks]) hook();
		expect(signalled(mine)).toEqual([DRIVER_PID, MINE]);
		expect(mine.lockHeld()).toBe(false);

		// 끝나기 전에 내 Safari 가 내려가고 같은 pid 를 다른 프로세스가 받았으면 그 pid 에 신호를 보내지 않는다
		const reused = fakeHost('normal');
		await WebDriver.start(reused.host);
		const list = reused.processes();
		list.splice(
			list.findIndex((p) => p.pid === MINE),
			1,
			proc(MINE, '/usr/bin/other', '/usr/bin/other', T2)
		);
		for (const hook of [...reused.hooks]) hook();
		expect(signalled(reused)).toEqual([DRIVER_PID]);
	});
});
