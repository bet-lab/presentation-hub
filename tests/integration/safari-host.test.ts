import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmod, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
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

describe('실제 호스트의 프로세스 목록', () => {
	it('환경의 로캘이 한국어여도 ps 를 C 로캘로 읽어 자기 pid 가 든 목록을 돌려준다', async () => {
		const old = process.env.LC_ALL;
		process.env.LC_ALL = 'ko_KR.UTF-8';
		cleanups.push(() => {
			if (old === undefined) delete process.env.LC_ALL;
			else process.env.LC_ALL = old;
		});
		expect((await systemHost.processes()).some((p) => p.pid === process.pid)).toBe(true);
		expect(systemHost.processesSync().some((p) => p.pid === process.pid)).toBe(true);
	});

	it('ps 가 답하지 않으면 준 시간 안에 끊고 조회 실패로 던진다(동기·비동기)', async () => {
		const bin = await tempDir('ph-slow-ps-');
		cleanups.push(bin.cleanup);
		await writeFile(join(bin.dir, 'ps'), '#!/bin/sh\nexec /bin/sleep 5\n');
		await chmod(join(bin.dir, 'ps'), 0o755);
		const old = process.env.PATH;
		process.env.PATH = bin.dir;
		cleanups.push(() => (process.env.PATH = old));

		const started = Date.now();
		await expect(systemHost.processes(300)).rejects.toThrow();
		expect(Date.now() - started).toBeLessThan(3_000);
		const syncStarted = Date.now();
		expect(() => systemHost.processesSync(300)).toThrow();
		expect(Date.now() - syncStarted).toBeLessThan(3_000);
	});
});

describe('드라이버 자식 프로세스', () => {
	class FakeChild extends EventEmitter {
		readonly pid = 4000000;
		exitCode: number | null = null;
		signalCode: string | null = null;
		readonly stderr = null;
		readonly sent: string[] = [];
		kill(sig?: NodeJS.Signals | number): boolean {
			this.sent.push(String(sig));
			// Node 의 ChildProcess.kill 은 EPERM 이면 error 를 바로 내고 false 를 돌려준다
			this.emit('error', Object.assign(new Error('kill EPERM'), { code: 'EPERM' }));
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

	it('뜨기 전의 오류는 띄우지 못한 것이다', async () => {
		const child = new FakeChild();
		const driver = driverFromChild(child);
		child.emit('error', Object.assign(new Error('spawn safaridriver ENOENT'), { code: 'ENOENT' }));
		await driver.spawned();
		expect(driver.exited()).toBe(true);
		expect(driver.output()).toMatch(/ENOENT/);
	});
});

// ---------- 끝날 때 훅: 따로 된 Node 프로세스에서 process.exit 로 끝낸다 ----------

const WEBDRIVER_MODULE = pathToFileURL(resolve(import.meta.dirname, '../safari/webdriver.ts')).href;
// 모의 프로세스 목록과 HTTP 로 실제 WebDriver.start() 를 돌리다가 정해진 자리에서 process.exit(0) 한다.
// 실제 process.once('exit') 훅과 실제 systemHost.exitFailure(표준 오류에 동기로 쓰고 종료 코드를 바꾼다)를 쓴다.
// 훅이 돈 뒤의 신호와 남은 pid 를 표준 출력의 마지막 줄에 JSON 으로 찍는다.
const EXIT_CHILD = `import { writeSync } from 'node:fs';
import { WebDriver, systemHost } from ${JSON.stringify(WEBDRIVER_MODULE)};
const mode = process.argv[1];
const SAFARI = '/Applications/Safari.app/Contents/MacOS/Safari';
const T = 'Sun Dec 13 11:00:00 2026';
const auto = (pid) => ({ pid, startedAt: T, exe: SAFARI, args: SAFARI + ' --automation' });
const DRIVER = { pid: 4000000, startedAt: T, exe: '/usr/bin/safaridriver', args: 'safaridriver --port 4444' };
let list = [];
let now = 0;
let posted = false;
let failedReads = 0;
const signals = [];
const read = () => {
	if (mode === 'exit-unconfirmed-read' && posted && failedReads++ === 0) throw new Error('ps unavailable');
	return list.map((p) => ({ ...p }));
};
const host = {
	...systemHost,
	processes: async () => read(),
	processesSync: () => read(),
	spawnDriver: () => {
		list.push(DRIVER);
		let gone = false;
		return {
			pid: DRIVER.pid,
			spawned: async () => {},
			exited: () => gone,
			output: () => '',
			kill(sig) {
				signals.push([DRIVER.pid, sig]);
				gone = true;
				list = list.filter((p) => p.pid !== DRIVER.pid);
			}
		};
	},
	signal(pid, sig) {
		signals.push([pid, sig]);
		if (mode !== 'exit-stubborn') list = list.filter((p) => p.pid !== pid);
	},
	fetch: async (url) => {
		const path = new URL(url).pathname;
		if (path === '/status') {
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
		return Response.json({ value: null });
	},
	timeout: () => new AbortController().signal,
	freePort: async () => 4444,
	now: () => now,
	sleep: async (ms) => { now += ms; },
	sleepSync: (ms) => { now += ms; },
	lock: { async acquire() {}, release() {} },
	onExit: (fn) => {
		systemHost.onExit(fn);
		process.once('exit', () => writeSync(1, JSON.stringify({ signals, left: list.map((p) => p.pid) }) + '\\n'));
	}
};
await WebDriver.start(host);
process.exit(0);`;

type ExitRun = { status: number | null; stderr: string; signals: [number, string][]; left: number[] };

function exitRun(mode: string): ExitRun {
	const r = spawnSync(process.execPath, ['--input-type=module', '-e', EXIT_CHILD, mode], { encoding: 'utf8', timeout: 30_000 });
	const last = r.stdout.trim().split('\n').at(-1) ?? '{}';
	const parsed: unknown = JSON.parse(last);
	const get = (k: string): unknown => (typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, k) : undefined);
	return {
		status: r.status,
		stderr: r.stderr,
		signals: Array.isArray(get('signals')) ? (get('signals') as [number, string][]) : [],
		left: Array.isArray(get('left')) ? (get('left') as number[]) : []
	};
}

const NOT_SHOWN_TEXT = /이 실행의 것으로 확인되지 않아 신호를 보내지 않았다.*확실하지 않으면 그대로 둔다/;
const safariOnly = (r: ExitRun) => r.signals.filter(([pid]) => pid !== 4000000);

describe('끝날 때 훅(따로 된 프로세스)', () => {
	it.each([
		['exit-before', [4200002]],
		['exit-requesting', [4100001]],
		['exit-ambiguous', [4200002, 4100001]],
		['exit-unconfirmed-read', [4100001]]
	] as const)('%s: Safari 에 신호 없이 남은 pid 를 표준 오류에 쓰고 0 이 아닌 코드로 끝난다', (mode, left) => {
		const r = exitRun(mode);
		expect(safariOnly(r)).toEqual([]);
		expect(r.left).toEqual(left);
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(new RegExp(`${left.join(', ')}.*${NOT_SHOWN_TEXT.source}`));
		expect(r.stderr).not.toMatch(/이 실행이 띄운 자동화 Safari/);
	});

	it('증명한 Safari 를 내렸으면 아무것도 쓰지 않고 그대로 끝난다', () => {
		const r = exitRun('exit-confirmed');
		expect(safariOnly(r)).toEqual([[4100001, 'SIGTERM']]);
		expect(r.left).toEqual([]);
		expect(r.stderr).toBe('');
		expect(r.status).toBe(0);
	});

	it('증명한 Safari 가 SIGKILL 뒤에도 남으면 그 pid 를 표준 오류에 쓰고 0 이 아닌 코드로 끝난다', () => {
		const r = exitRun('exit-stubborn');
		expect(safariOnly(r)).toEqual([
			[4100001, 'SIGTERM'],
			[4100001, 'SIGKILL']
		]);
		expect(r.stderr).toMatch(/이 실행이 띄운 자동화 Safari\(pid 4100001\).*내려가지 않았다/);
		expect(r.status).toBe(1);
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
	child.stdout?.setEncoding('utf8').on('data', (s: string) => (output += s));
	child.stderr?.setEncoding('utf8').on('data', (s: string) => (output += s));
	const exit = new Promise<number | null>((done) => child.once('exit', (code) => done(code)));
	cleanups.push(() => {
		if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
		return exit;
	});
	return { child, output: () => output, exit };
}

async function until(check: () => boolean, what: string): Promise<void> {
	const end = Date.now() + 10_000;
	while (!check()) {
		if (Date.now() > end) throw new Error(`${what} 를 기다리다 그쳤다`);
		await new Promise((r) => setTimeout(r, 20));
	}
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
