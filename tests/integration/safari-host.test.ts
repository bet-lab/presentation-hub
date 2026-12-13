import { spawn, type ChildProcess } from 'node:child_process';
import { connect, createServer } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../helpers/build.ts';
import { freePort } from '../helpers/hub.ts';
import { portLock } from '../safari/port-lock.ts';
import { systemHost } from '../safari/webdriver.ts';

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
		const reply = await new Promise<string>((done, fail) => {
			let data = '';
			const socket = connect({ port, host: '127.0.0.1' });
			socket.setEncoding('utf8').on('data', (s: string) => (data += s));
			socket.once('end', () => done(data));
			socket.once('error', fail);
		});
		expect(reply).toBe('other');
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
