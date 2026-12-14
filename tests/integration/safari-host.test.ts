import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { access, chmod, readFile, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from '../helpers/build.ts';
import { freePort } from '../helpers/hub.ts';
import { portLock } from '../safari/port-lock.ts';
import { driverFromChild, systemHost } from '../safari/webdriver.ts';

// 실제 Safari 시험이 운영체제에 닿는 부분(프로세스 목록, 드라이버 띄우기, 실행 사이의 잠금)을 Safari 없이 본다.
// safaridriver 와 Safari 는 띄우지 않는다.

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

/** check 가 참이 될 때까지 기다린다. 가짜 시계를 쓰는 시험에서도 돌도록 진짜 시계로 쉰다 */
async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
	const end = Date.now() + 10_000;
	while (!(await check())) {
		if (Date.now() > end) throw new Error(`${what} 를 기다리다 그쳤다`);
		await delay(20);
	}
}

describe('실제 호스트의 프로세스 목록', () => {
	it('환경의 로캘이 한국어여도 ps 를 C 로캘로 읽어 자기 pid 가 든 목록을 돌려준다', async () => {
		const old = process.env.LC_ALL;
		process.env.LC_ALL = 'ko_KR.UTF-8';
		cleanups.push(() => {
			if (old === undefined) delete process.env.LC_ALL;
			else process.env.LC_ALL = old;
		});
		const list = await systemHost.processes();
		const self = list.find((p) => p.pid === process.pid);
		expect(self?.startedAt).toMatch(/^[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4}$/);
		expect(self?.args).toContain('node');
	});

	/** PATH 의 첫 자리에 모의 ps 를 둔다 */
	async function fakePs(script: string): Promise<string> {
		const bin = await tempDir('ph-fake-ps-');
		cleanups.push(bin.cleanup);
		await writeFile(join(bin.dir, 'ps'), script);
		await chmod(join(bin.dir, 'ps'), 0o755);
		const old = process.env.PATH;
		process.env.PATH = bin.dir;
		cleanups.push(() => (process.env.PATH = old));
		return bin.dir;
	}

	/**
	 * 이 시험이 PATH 에 둔 모의 ps 를 띄운 자식 핸들을 띄운 그 자리에서 받는다(부모가 받은 pid 와 끝난 신호를 본다).
	 * 모의 ps 가 늦게 시작해 스스로 아무것도 적지 못해도 부모 쪽에서 확인할 수 있다. onSpawn 은 띄운 직후 동기로 불린다
	 */
	function catchFakePs(dir: string, onSpawn: (child: ChildProcess) => void = () => undefined): Promise<ChildProcess> {
		const original: unknown = Reflect.get(ChildProcess.prototype, 'spawn');
		if (typeof original !== 'function') throw new Error('ChildProcess.prototype.spawn 이 없다');
		let caught: (child: ChildProcess) => void = () => undefined;
		const child = new Promise<ChildProcess>((done) => (caught = done));
		Reflect.set(ChildProcess.prototype, 'spawn', function (this: ChildProcess, options: unknown) {
			const result: unknown = Reflect.apply(original, this, [options]);
			const env: unknown = typeof options === 'object' && options !== null ? Reflect.get(options, 'envPairs') : undefined;
			if (Reflect.get(Object(options), 'file') === 'ps' && Array.isArray(env) && env.includes(`PATH=${dir}`)) {
				onSpawn(this);
				caught(this);
			}
			return result;
		});
		cleanups.push(() => Reflect.set(ChildProcess.prototype, 'spawn', original));
		return child;
	}

	/** 자식이 끝날 때까지 기다려 끝낸 신호를 돌려준다 */
	const exitSignal = async (child: ChildProcess): Promise<string | null> => {
		if (child.exitCode === null && child.signalCode === null) await once(child, 'exit');
		return child.signalCode;
	};

	it('SIGTERM 을 무시하는 ps 도 끊어 실패로 돌려주고, 그 ps 를 SIGKILL 로 내린다', async () => {
		// 모의 ps 가 아무것도 적지 않고 SIGTERM 을 무시한 채 30 초를 버틴다. 내렸는지는 부모가 받은 자식 핸들로 본다.
		// 모의 ps 가 늦게 시작해도(셸이 아무 줄도 돌기 전에 끊겨도) 같은 것을 본다. 걸린 시간은 재지 않는다. ps 를 기다려
		// 돌려주었다면 그 ps 는 30 초 뒤 스스로 끝나 신호가 없고, 그 전에 시험의 제한 시간이 지난다
		const dir = await fakePs("#!/bin/sh\ntrap '' TERM\nexec /bin/sleep 30\n");
		const ps = catchFakePs(dir);
		await expect(systemHost.processes(1_000)).rejects.toThrow();
		expect(await exitSignal(await ps)).toBe('SIGKILL');
	});

	it('ps 를 끊을 때 출력을 붙든 손자가 떠 있어도, 기한에 맞춘 시계로 끝낸다', async () => {
		// 모의 ps 가 손자 sleep 에 표준 출력을 물려 두고 그 pid 를 표식으로 적는다. 손자가 뜬 것을 확인한 뒤에 두 제한
		// (execFile 의 강제 종료와 기한 시계)이 지나게 한다. execFile 의 시간 넘김은 Node 안의 시계라 바꿔 끼울 수 없으므로,
		// 그것이 부른 ps 끊기를 시험이 쥐었다가 표식을 본 뒤에 보낸다. 기한 시계는 가짜 시계로 같은 때에 진행시킨다.
		// 그래서 셸이 손자를 띄우는 것이 400ms 보다 늦어도 보려던 차례(손자가 뜸 → ps 를 끊음 → 기한)를 본다.
		// Node 26.5 의 execFile 은 시간 넘김에 출력을 먼저 닫으므로 ps 가 끝나면 읽기도 끝난다. 이 사례가 지키는 것은
		// 그 읽기가 끝나기를 기다리지 않고 기한 시계로 돌려준다는 것이다(기한 시계를 빼면 실패한다)
		const dir = await fakePs(
			'#!/bin/sh\n/bin/sleep 30 &\necho $! > "${0%/*}/holder.tmp" && /bin/mv "${0%/*}/holder.tmp" "${0%/*}/holder"\nexec /bin/sleep 30\n'
		);
		let stopAsked: NodeJS.Signals | number | undefined;
		let spawned: ChildProcess | null = null;
		const ps = catchFakePs(dir, (child) => {
			spawned = child;
			child.kill = (signal) => {
				stopAsked = signal;
				return true;
			};
		});
		let holder = 0;
		cleanups.push(() => {
			if (holder > 0) process.kill(holder, 'SIGKILL');
			// 시험이 끊기를 보내기 전에 실패했으면 쥐고 있던 ps 를 여기서 끊는다
			const child: ChildProcess | null = spawned;
			if (child !== null && child.exitCode === null && child.signalCode === null) ChildProcess.prototype.kill.call(child, 'SIGKILL');
		});
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		cleanups.push(() => vi.useRealTimers());
		const reading = systemHost.processes(400);
		reading.catch(() => undefined);
		await until(async () => stopAsked !== undefined && (await readFile(join(dir, 'holder'), 'utf8').catch(() => '')) !== '', 'ps 끊기 요청과 손자의 표식');
		holder = Number(await readFile(join(dir, 'holder'), 'utf8'));
		expect(holder).toBeGreaterThan(0);
		// 같은 때에 ps 를 끊고 기한 시계를 지나게 한다. 실제로도 두 제한은 같은 때에 울린다
		const child = await ps;
		ChildProcess.prototype.kill.call(child, stopAsked);
		vi.advanceTimersByTime(400);
		await expect(reading).rejects.toThrow(/400ms 안에 답하지 않았다/);
		// 기한에 끝냈을 때 출력을 붙든 손자는 아직 살아 있었다(손자를 기다려 끝낸 것이 아니다)
		expect(() => process.kill(holder, 0)).not.toThrow();
		expect(await exitSignal(child)).toBe('SIGKILL');
	});

	it('남은 시간이 없으면 ps 를 띄우지 않고 실패한다', async () => {
		const dir = await fakePs('#!/bin/sh\n: > "${0%/*}/ran"\n');
		await expect(systemHost.processes(0)).rejects.toThrow(/남지 않았다/);
		await expect(access(join(dir, 'ran'))).rejects.toThrow();
	});
});

describe('드라이버 자식 프로세스', () => {
	class FakeChild extends EventEmitter {
		readonly pid = 4000000;
		exitCode: number | null = null;
		signalCode: string | null = null;
		readonly stderr = null;
		readonly sent: string[] = [];
		/** kill 이 할 일. eperm: Node 처럼 error 를 바로 내고 false. gone: error 없이 false(ESRCH). ok: true */
		answer: 'eperm' | 'gone' | 'ok' = 'eperm';
		kill(sig?: NodeJS.Signals | number): boolean {
			this.sent.push(String(sig));
			if (this.answer === 'ok') return true;
			if (this.answer === 'eperm') this.emit('error', Object.assign(new Error('kill EPERM'), { code: 'EPERM' }));
			return false;
		}
	}

	it('뜬 뒤의 신호 오류(EPERM)는 끝난 것으로 보지 않고 던진다', async () => {
		const child = new FakeChild();
		const driver = driverFromChild(child);
		child.emit('spawn');
		await driver.spawned();
		expect(() => driver.kill('SIGTERM')).toThrow(/safaridriver\(pid 4000000\).*SIGTERM.*EPERM/);
		expect(driver.exited()).toBe(false);
		expect(child.sent).toEqual(['SIGTERM']);
	});

	it('뜨기 전(spawn 이벤트 전)에 보낸 신호의 오류도 그 신호의 실패다. 띄우지 못한 것이 아니다', () => {
		const child = new FakeChild();
		const driver = driverFromChild(child);
		expect(() => driver.kill('SIGTERM')).toThrow(/safaridriver\(pid 4000000\).*SIGTERM.*EPERM/);
		expect(driver.exited()).toBe(false);
		expect(driver.output()).toBe('');
	});

	it('오류 없이 false 면(ESRCH) 이미 내려간 것으로 보고 던지지 않는다', () => {
		const child = new FakeChild();
		child.answer = 'gone';
		const driver = driverFromChild(child);
		child.emit('spawn');
		expect(() => driver.kill('SIGTERM')).not.toThrow();
		expect(driver.exited()).toBe(true);
		expect(driver.output()).toBe('');
		expect(driver.faults()).toEqual([]);
	});

	it('뜨기 전의 다른 오류는 띄우지 못한 것이다', async () => {
		const child = new FakeChild();
		const driver = driverFromChild(child);
		child.emit('error', Object.assign(new Error('spawn safaridriver ENOENT'), { code: 'ENOENT' }));
		await driver.spawned();
		expect(driver.exited()).toBe(true);
		expect(driver.output()).toMatch(/ENOENT/);
	});

	it('뜬 뒤 신호 밖에서 난 오류는 적어 두었다가 정리 때 알린다', () => {
		const child = new FakeChild();
		const driver = driverFromChild(child);
		child.emit('spawn');
		child.emit('error', new Error('read ECONNRESET'));
		expect(driver.exited()).toBe(false);
		expect(driver.faults().map((e) => e.message)).toEqual(['read ECONNRESET']);
	});

	it('실제 자식 프로세스에서도 spawn 이벤트 전의 EPERM 을 신호 실패로 알린다(따로 된 프로세스)', () => {
		const r = spawnSync(process.execPath, ['--input-type=module', '-e', EARLY_CHILD], { encoding: 'utf8', timeout: 20_000 });
		expect(r.status, r.stderr).toBe(0);
		const result: unknown = JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '{}');
		expect(result).toMatchObject({ exitedBefore: false, exitedAfter: false, output: '' });
		expect(Reflect.get(result as object, 'thrown')).toMatch(/safaridriver\(pid \d+\) 에 SIGTERM 을 보내지 못했다.*EPERM/);
	});
});

const WEBDRIVER_MODULE = pathToFileURL(resolve(import.meta.dirname, '../safari/webdriver.ts')).href;

// 실제 systemHost.spawnDriver 를 쓰되 띄울 것을 /bin/sleep 으로 바꾸고, 그 자식 핸들의 신호가 EPERM 을 돌려주게 한다.
// spawn 이벤트가 오기 전에 SIGTERM 을 보낸다. 끝에 그 자식(이 프로세스의 것)을 pid 로 내린다.
const EARLY_CHILD = `import { ChildProcess } from 'node:child_process';
import { constants } from 'node:os';
import { systemHost } from ${JSON.stringify(WEBDRIVER_MODULE)};
const original = ChildProcess.prototype.spawn;
let child;
ChildProcess.prototype.spawn = function (options) {
	const rc = original.call(this, { ...options, file: '/bin/sleep', args: ['/bin/sleep', '5'] });
	child = this;
	this._handle.kill = () => -constants.errno.EPERM;
	return rc;
};
const driver = systemHost.spawnDriver(4444);
let thrown = '';
try {
	driver.kill('SIGTERM');
} catch (error) {
	thrown = error.message;
}
const exitedBefore = driver.exited();
await driver.spawned();
const result = { thrown, exitedBefore, exitedAfter: driver.exited(), output: driver.output() };
process.kill(child.pid, 'SIGKILL');
console.log(JSON.stringify(result));`;

// ---------- 끝날 때 훅: 따로 된 Node 프로세스에서 process.exit 로 끝낸다 ----------

// 모의 프로세스 목록과 HTTP 로 실제 WebDriver.start() 를 돌리다가 정해진 자리에서 process.exit(0) 한다.
// 실제 process.once('exit') 훅과 실제 systemHost.exitFailure(표준 오류에 동기로 쓰고 종료 코드를 바꾼다)를 쓴다.
// 끝나는 동안의 신호와 ps 읽기 수를 표준 출력의 마지막 줄에 JSON 으로 찍는다.
const EXIT_CHILD = `import { writeSync } from 'node:fs';
import { WebDriver, systemHost } from ${JSON.stringify(WEBDRIVER_MODULE)};
const mode = process.argv[1];
const SAFARI = '/Applications/Safari.app/Contents/MacOS/Safari';
const T = 'Sun Dec 13 11:00:00 2026';
const auto = (pid) => ({ pid, startedAt: T, args: SAFARI + ' --automation' });
const DRIVER = { pid: 4000000, startedAt: T, args: 'safaridriver --port 4444' };
let list = [];
let now = 0;
let posted = false;
let stopping = false;
let failedReads = 0;
let exiting = false;
let exitReads = 0;
let driverDown = false;
const exitSignals = [];
// 훅보다 먼저 등록한다. 끝나는 동안의 신호와 읽기를 가른다
process.on('exit', () => {
	exiting = true;
});
const read = () => {
	if (exiting) exitReads++;
	if ((mode === 'exit-during-stop' || mode === 'exit-delete-failed') && stopping) process.exit(0);
	if (mode === 'exit-unconfirmed-read' && posted && failedReads++ === 0) throw new Error('ps unavailable');
	return list.map((p) => ({ ...p }));
};
const host = {
	...systemHost,
	processes: async () => read(),
	spawnDriver: () => {
		list.push(DRIVER);
		return {
			pid: DRIVER.pid,
			spawned: async () => {},
			exited: () => driverDown,
			output: () => '',
			faults: () => (mode === 'exit-fault-gone' ? [new Error('read ECONNRESET')] : []),
			kill(sig) {
				if (exiting) exitSignals.push([DRIVER.pid, sig]);
				else if (mode === 'exit-during-stop') throw new Error('safaridriver(pid 4000000) 에 ' + sig + ' 을 보내지 못했다: kill EPERM');
				else driverDown = true;
			}
		};
	},
	signal(pid, sig) {
		if (exiting) exitSignals.push([pid, sig]);
		list = list.filter((p) => p.pid !== pid);
	},
	fetch: async (url, init) => {
		const path = new URL(url).pathname;
		if (init?.method === 'DELETE' && mode === 'exit-delete-failed')
			return Response.json({ value: { error: 'unknown error', message: 'delete failed' } }, { status: 500 });
		if (path === '/status') {
			if (mode === 'exit-fault-gone') {
				// 드라이버가 오류를 낸 뒤 스스로 끝났다
				driverDown = true;
				process.exit(0);
			}
			if (mode === 'exit-release-failed') {
				// 드라이버가 오류 없이 스스로 끝났고, 끝날 때 잠금을 놓는 일만 실패한다
				driverDown = true;
				process.exit(0);
			}
			if (mode === 'exit-before') {
				list.push(auto(4200002));
				process.exit(0);
			}
			return Response.json({ value: { ready: true } });
		}
		if (path === '/session') {
			posted = true;
			if (mode === 'exit-requesting') {
				list.push(auto(4100001));
				process.exit(0);
			}
			if (mode === 'exit-ambiguous') list.push(auto(4200002));
			list.push(auto(4100001));
			return Response.json({ value: { sessionId: 'mock', capabilities: {} } });
		}
		if (init?.method !== 'DELETE' && path === '/session/mock/window') return Response.json({ value: 'w1' });
		return Response.json({ value: null });
	},
	timeout: () => new AbortController().signal,
	freePort: async () => 4444,
	now: () => now,
	sleep: async (ms) => { now += ms; },
	lock: {
		async acquire() {},
		release() {
			if (mode === 'exit-release-failed') throw new Error('close EBADF');
		}
	},
	onExit: (fn) => {
		systemHost.onExit(fn);
		process.once('exit', () => writeSync(1, JSON.stringify({ exitSignals, exitReads }) + '\\n'));
	}
};
const d = await WebDriver.start(host);
// 세션으로 창을 물어 창 식별자를 받아야 그 Safari 를 증명한다
await d.handle();
if (mode === 'exit-during-stop' || mode === 'exit-delete-failed') {
	stopping = true;
	await d.quit();
}
process.exit(0);`;

type ExitRun = { status: number | null; stderr: string; exitSignals: [number, string][]; exitReads: number };

function exitRun(mode: string): ExitRun {
	const r = spawnSync(process.execPath, ['--input-type=module', '-e', EXIT_CHILD, mode], { encoding: 'utf8', timeout: 30_000 });
	const last = r.stdout.trim().split('\n').at(-1) ?? '{}';
	const parsed: unknown = JSON.parse(last);
	const get = (k: string): unknown => (typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, k) : undefined);
	return {
		status: r.status,
		stderr: r.stderr,
		exitSignals: Array.isArray(get('exitSignals')) ? (get('exitSignals') as [number, string][]) : [],
		exitReads: typeof get('exitReads') === 'number' ? (get('exitReads') as number) : -1
	};
}

const OWN_TEXT = /이 실행이 띄운 자동화 Safari/;
const DRIVER_LINE = /safaridriver\(pid 4000000\) 에 SIGTERM 을 보냈지만 내려갔는지 확인하지 못했다/;

describe('끝날 때 훅(따로 된 프로세스)', () => {
	it.each(['exit-before', 'exit-requesting', 'exit-ambiguous', 'exit-unconfirmed-read', 'exit-confirmed', 'exit-during-stop'])(
		'%s: Safari 에 신호를 보내지 않고, ps 를 읽지 않고, 드라이버에 SIGTERM 하나를 보낸 뒤 표준 오류에 쓰고 1 로 끝난다',
		(mode) => {
			const r = exitRun(mode);
			expect(r.exitSignals).toEqual([[4000000, 'SIGTERM']]);
			expect(r.exitReads).toBe(0);
			expect(r.status).toBe(1);
			expect(r.stderr).toMatch(DRIVER_LINE);
		}
	);

	it('세션을 요청하기 전이면 Safari 에 관해서는 알리지 않는다', () => {
		expect(exitRun('exit-before').stderr).not.toMatch(/자동화 Safari/);
	});

	it.each(['exit-requesting', 'exit-ambiguous', 'exit-unconfirmed-read'])(
		'%s: 증명하지 못했으면 보지 않았다고 하고, 알 수 없으면 두라고 한다',
		(mode) => {
			const r = exitRun(mode);
			expect(r.stderr).toMatch(/떠 있는 자동화 Safari 를 보지 않았다.*신호를 보내지 않았다.*알 수 없으면 그대로 둔다/);
			expect(r.stderr).not.toMatch(OWN_TEXT);
		}
	);

	it('증명한 Safari 는 끄지 않고 pid·시작 시각과 확인하는 법을 알린다', () => {
		const r = exitRun('exit-confirmed');
		expect(r.stderr).toMatch(/이 실행이 띄운 자동화 Safari\(pid 4100001, 시작 Sun Dec 13 11:00:00 2026\) 를 끄지 않고 끝났다/);
		expect(r.stderr).toMatch(
			/ps -p 4100001 -o lstart=,args=.*첫 낱말이 \/Safari\.app\/Contents\/MacOS\/Safari 로 끝나고.*--automation 이 따로 선 낱말로 있고.*시작 시각이 Sun Dec 13 11:00:00 2026.*아니면 그대로 둔다/
		);
		// 남은 드라이버도 시작 시각과 포트로 이 실행의 것인지 본 뒤에만 끄게 한다
		expect(r.stderr).toMatch(/ps -p 4000000 -o lstart=,args= 로 safaridriver --port 4444 이고 시작 시각이 Sun Dec 13 11:00:00 2026 인지 본 뒤에만 kill 4000000/);
	});

	it('드라이버가 오류를 내고 끝난 뒤 세션 전에 끝나도 그 오류를 표준 오류에 쓰고 1 로 끝난다', () => {
		const r = exitRun('exit-fault-gone');
		expect(r.status).toBe(1);
		expect(r.exitSignals).toEqual([]);
		expect(r.exitReads).toBe(0);
		expect(r.stderr).toMatch(/safaridriver\(pid 4000000\) 에서 오류가 났다: read ECONNRESET/);
	});

	it('잠금을 놓지 못한 것만 실패해도 그것을 표준 오류에 쓰고 1 로 끝난다', () => {
		const r = exitRun('exit-release-failed');
		expect(r.status).toBe(1);
		expect(r.exitSignals).toEqual([]);
		expect(r.exitReads).toBe(0);
		expect(r.stderr).toMatch(/잠금을 놓지 못했다\(close EBADF\)\. 프로세스가 끝나면 운영체제가 놓는다/);
	});

	it('정리 도중에 끝나면 먼저 실패한 세션 닫기도 알린다', () => {
		const r = exitRun('exit-delete-failed');
		expect(r.status).toBe(1);
		expect(r.exitReads).toBe(0);
		expect(r.stderr).toMatch(/unknown error: delete failed/);
		expect(r.stderr).toMatch(/이 실행이 띄운 자동화 Safari\(pid 4100001/);
	});

	it('정리 도중에 끝나면 정리가 이미 모은 실패도 알린다', () => {
		const r = exitRun('exit-during-stop');
		expect(r.stderr).toMatch(/safaridriver\(pid 4000000\) 에 SIGTERM 을 보내지 못했다: kill EPERM/);
		expect(r.stderr).toMatch(/이 실행이 띄운 자동화 Safari\(pid 4100001/);
	});
});

describe('실제 호스트의 드라이버 띄우기', () => {
	it('PATH 에 safaridriver 가 없으면 띄우지 못한 까닭(ENOENT)이 남는다', async () => {
		const empty = await tempDir('ph-no-driver-');
		cleanups.push(empty.cleanup);
		const old = process.env.PATH;
		process.env.PATH = empty.dir;
		let driver;
		try {
			driver = systemHost.spawnDriver(1);
		} finally {
			process.env.PATH = old;
		}
		await driver.spawned();
		expect(driver.pid).toBeUndefined();
		expect(driver.exited()).toBe(true);
		expect(driver.output()).toMatch(/ENOENT/);
	});
});

// ---------- 실행 사이의 잠금: 고정 루프백 포트를 혼자 듣는다 ----------

const LOCK_MODULE = pathToFileURL(resolve(import.meta.dirname, '../safari/port-lock.ts')).href;
// 따로 된 Node 프로세스. 잠금을 잡으면 held, 못 잡으면 refused 와 까닭을 찍는다. hold 면 잡은 채 기다린다
const CHILD = `import { portLock } from ${JSON.stringify(LOCK_MODULE)};
const lock = portLock(Number(process.argv[1]));
try {
	await lock.acquire();
} catch (error) {
	console.log('refused ' + error.message);
	process.exit(3);
}
console.log('held');
if (process.argv[2] === 'hold') setInterval(() => {}, 1000);
else lock.release();`;

type Child = { child: ChildProcess; output(): string; exit: Promise<number | null> };

function runChild(port: number, mode: 'hold' | 'once'): Child {
	const child = spawn(process.execPath, ['--input-type=module', '-e', CHILD, String(port), mode], {
		stdio: ['ignore', 'pipe', 'pipe']
	});
	let output = '';
	const { stdout, stderr } = child;
	stdout.setEncoding('utf8').on('data', (s: string) => (output += s));
	stderr.setEncoding('utf8').on('data', (s: string) => (output += s));
	// 종료 코드는 exit 에 오지만, 출력은 읽는 흐름이 끝나야(close) 다 받은 것이다. 출력을 넘기는 쪽이 늦으면 exit 뒤에도 남는다
	const exit = Promise.all([
		new Promise<number | null>((done) => child.once('exit', (code) => done(code))),
		finished(stdout).catch(() => undefined),
		finished(stderr).catch(() => undefined)
	]).then(([code]) => code);
	cleanups.push(() => {
		if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
		return exit;
	});
	return { child, output: () => output, exit };
}

describe('portLock', () => {
	it('한 프로세스가 잡고 있으면 다른 프로세스는 넘겨받지 않고 실패하며, 잡은 프로세스가 죽으면 다음이 잡는다', async () => {
		const port = await freePort();
		const first = runChild(port, 'hold');
		await until(() => first.output().includes('held'), '첫 프로세스의 잠금');

		const second = runChild(port, 'once');
		expect(await second.exit).toBe(3);
		expect(second.output()).toMatch(new RegExp(`refused .*127\\.0\\.0\\.1:${port}.*다른 Safari 시험`));
		// 같은 프로세스 안의 잠금도 넘겨받지 않는다
		await expect(portLock(port).acquire()).rejects.toThrow(/다른 Safari 시험/);

		first.child.kill('SIGKILL');
		await first.exit;
		const third = runChild(port, 'once');
		expect(await third.exit).toBe(0);
		expect(third.output()).toContain('held');
	});

	it('다른 프로그램이 모든 주소(0.0.0.0)에서 듣고 있으면 잡지 않고, 그 프로그램은 루프백 연결을 계속 받는다', async () => {
		const port = await freePort();
		// 잠금의 이어 보기는 받자마자 끊는다. 그 연결에서 나는 ECONNRESET 은 이 프로그램의 일이다
		const other = createServer((socket) => socket.on('error', () => undefined).end('other'));
		await new Promise<void>((done) => other.listen({ port, host: '0.0.0.0' }, () => done()));
		cleanups.push(() => new Promise((done) => other.close(() => done(undefined))));

		await expect(portLock(port).acquire()).rejects.toThrow(/127\.0\.0\.1:\d+.*다른 Safari 시험\(또는 다른 프로그램\)/);
		// 무엇이 듣는지 확인하는 법을 주고, 다른 실행의 Safari 나 드라이버는 끄지 말라고 한다
		await expect(portLock(port).acquire()).rejects.toThrow(
			new RegExp(`lsof -nP -iTCP:${port} -sTCP:LISTEN.*기다렸다가 다시 돌린다.*Safari 나 safaridriver 는 끄지 않는다`)
		);
		const reply = await new Promise<string>((done, fail) => {
			let data = '';
			const socket = connect({ port, host: '127.0.0.1' });
			socket.setEncoding('utf8').on('data', (s: string) => (data += s));
			socket.once('end', () => done(data));
			socket.once('error', fail);
		});
		expect(reply).toBe('other');
	});

	it('이어 볼 때는 비었다가 들으려 할 때 쓰이고 있으면(그 사이 다른 프로그램이 잡았으면) 넘겨받지 않는다', async () => {
		const port = await freePort();
		const other = createServer((socket) => socket.on('error', () => undefined).end('other'));
		await new Promise<void>((done) => other.listen({ port, host: '127.0.0.1' }, () => done()));
		cleanups.push(() => new Promise((done) => other.close(() => done(undefined))));

		await expect(portLock(port, async () => false).acquire()).rejects.toThrow(
			/127\.0\.0\.1:\d+.*다른 Safari 시험\(또는 다른 프로그램\)/
		);
	});

	it('놓으면 같은 프로세스가 다시 잡는다', async () => {
		const port = await freePort();
		const lock = portLock(port);
		await lock.acquire();
		lock.release();
		const again = portLock(port);
		await again.acquire();
		again.release();
	});
});
