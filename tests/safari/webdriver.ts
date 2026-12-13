import { execFile, execFileSync, spawn } from 'node:child_process';
import type { EventEmitter } from 'node:events';
import { writeSync } from 'node:fs';
import { basename } from 'node:path';
import type { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { freePort } from '../helpers/hub.ts';
import { SAFARI_LOCK_PORT, portLock, type Lock } from './port-lock.ts';

// safaridriver 를 띄우고 W3C WebDriver 의 HTTP 창구만으로 실제 Safari 를 움직인다.
// Safari 는 한 번에 자동화 세션 하나만 연다. 시험은 세션 하나를 열고 끝에 quit() 로 세션과 드라이버를 함께 닫는다.
//
// 세션은 자동화 전용 Safari(--automation 으로 뜬 것)에서 돌고, 이 Safari 는 세션을 닫아도 남는다. 그 Safari 의 부모는
// launchd 라 부모로는 가리지 못한다. 그래서 규칙은 하나다. 이 실행의 것임을 증명한 Safari 에만 신호를 보낸다.
// - 실행 사이의 잠금(port-lock.ts)을 잡은 뒤 떠 있는 Safari 와 safaridriver 를 본다. 하나라도 있으면 멈춘다.
// - 증명은 세션 만들기가 성공하고 답의 꼴이 맞을 때만 한다. 요청 바로 앞과 성공 바로 뒤에 읽은 두 목록이 모두 읽혔고,
//   그 사이 새로 생긴 자동화 Safari 가 정확히 하나이고, 이 실행의 드라이버 밖에 safaridriver 가 없으면 그 하나가 이 실행의 것이다.
// - 그 밖의 길(요청 전의 실패, 거절되거나 시간이 다 되거나 꼴이 다른 세션 답, 읽지 못한 목록, 증명 전의 프로세스 끝)은
//   어떤 Safari 에도 신호를 보내지 않는다. 떠 있는 자동화 Safari 의 pid 를 "이 실행의 것으로 확인되지 않았다"고 알리고 실패한다.
// - 신호를 보내기 전마다 pid·시작 시각·실행 파일·자동화 표시가 그대로인지 다시 본다. 그대로인지 확인하지 못하면 보내지 않는다.
//   마지막 신호 뒤에는 내려갔는지 본다. ps 는 정리의 남은 시간 안에서만 기다린다. 잠금은 맨 마지막에 놓는다.
// - 프로세스가 끝나는 중(exit 훅)에도 같은 규칙을 동기로 따르고, 남긴 것과 실패를 표준 오류에 적고 종료 코드를 1 로 둔다.
// 이 실행이 띄운 safaridriver 는 자식 프로세스 핸들로 내린다. 그 신호가 실패하면 정리의 실패로 알린다.

// W3C 의 요소 식별자 키
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const START_LIMIT_MS = 15_000;
/** SIGTERM 뒤 내려가기를 기다리는 시간 */
export const QUIT_LIMIT_MS = 5_000;
/** SIGKILL 뒤 내려가기를 기다리는 시간 */
export const KILL_LIMIT_MS = 2_000;
/** ps 한 번을 기다리는 시간 */
const PS_LIMIT_MS = 5_000;
/** 기한이 거의 다 되어도 마지막 확인의 ps 에 주는 시간 */
const PS_FLOOR_MS = 1_000;
const POLL_MS = 100;
// WebDriver 명령 하나에 답을 기다리는 시간. 명령 하나가 기다리는 가장 긴 일은 navigate 의 페이지 불러오기로, 보통
// 몇 초다. 시험이 기다리는 더 긴 것(연결을 기다리기, 색을 기다리기)은 짧은 명령을 되풀이하는 것이지 명령 하나가 아니다.
// 이 시간이 지나도 답이 없으면 Safari 나 드라이버가 멈춘 것으로 보고 실패한다.
export const COMMAND_LIMIT_MS = 60_000;
// 세션을 여는 POST /session 만 따로 둔다. 처음 자동화할 때 macOS 가 원격 자동화를 허락할지 묻는 창을 띄우고, 사람이
// 답할 때까지 이 요청이 돌아오지 않는다. vitest.config.ts 의 safari 프로젝트가 주는 5 분보다 짧게 3 분을 준다.
export const SESSION_LIMIT_MS = 180_000;

/** 명령 하나에 답을 기다리는 시간 */
export function commandLimit(method: string, path: string): number {
	return method === 'POST' && path === '/session' ? SESSION_LIMIT_MS : COMMAND_LIMIT_MS;
}

// KeyboardEvent.code 이름을 WebDriver 의 키 값으로 바꾼다. 글자 키(KeyA–KeyZ)는 소문자 글자다.
// 특수 키의 값은 W3C WebDriver 키 표의 사용자 영역 문자(U+E000–)다. 보이지 않는 글자라 \u 로 적는다.
const SPECIAL_KEYS: Readonly<Record<string, string>> = {
	ArrowLeft: '\uE012',
	ArrowUp: '\uE013',
	ArrowRight: '\uE014',
	ArrowDown: '\uE015',
	Space: '\uE00D'
};

/** KeyboardEvent.code 이름 하나의 WebDriver 키 값 */
export function keyValue(code: string): string {
	const special = SPECIAL_KEYS[code];
	if (special !== undefined) return special;
	const letter = /^Key([A-Z])$/.exec(code);
	if (letter?.[1] !== undefined) return letter[1].toLowerCase();
	throw new Error(`보낼 수 없는 키다: ${code}`);
}

// ---------- 프로세스 ----------

/** 프로세스 하나. exe 는 실행 파일(ps 의 comm), startedAt 은 시작 시각(ps 의 lstart, 초 단위), args 는 명령줄 전체다 */
export type ProcessInfo = { pid: number; startedAt: string; exe: string; args: string };

const SAFARI_BINARY = '/Safari.app/Contents/MacOS/Safari';
const LSTART = String.raw`[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4}`;
/** 앱 경로 없이 짧은 이름 Safari 만 보이는 명령줄(인자를 읽지 못한 꼴 `(Safari)` 포함) */
const BARE_SAFARI_ARGS = /^\(?Safari\)?(\s|$)/;

/** Safari 본체의 실행 파일인가. 다른 프로그램의 인자에 든 Safari 경로는 보지 않는다 */
const isSafari = (p: ProcessInfo): boolean => p.exe.endsWith(SAFARI_BINARY);
const isAutomationSafari = (p: ProcessInfo): boolean => isSafari(p) && p.args.split(/\s+/).includes('--automation');
const isDriver = (p: ProcessInfo): boolean => basename(p.exe) === 'safaridriver';
const sameProcess = (a: ProcessInfo, b: ProcessInfo): boolean =>
	a.pid === b.pid && a.startedAt === b.startedAt && a.exe === b.exe;

/** `ps -axww -o pid=,lstart=,comm=` 와 `ps -axww -o pid=,args=` 의 출력을 pid 로 묶는다. 한쪽에만 있는 pid 는 버린다 */
export function parseProcessList(comm: string, args: string): ProcessInfo[] {
	const argsOf = new Map<number, string>();
	for (const line of args.split('\n')) {
		const m = /^\s*(\d+) (.*)$/.exec(line);
		if (m?.[1] !== undefined && m[2] !== undefined) argsOf.set(Number(m[1]), m[2].trim());
	}
	const out: ProcessInfo[] = [];
	const row = new RegExp(String.raw`^\s*(\d+)\s+(${LSTART})\s+(.+)$`);
	for (const line of comm.split('\n')) {
		const m = row.exec(line);
		if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) continue;
		const pid = Number(m[1]);
		const a = argsOf.get(pid);
		if (a !== undefined) out.push({ pid, startedAt: m[2], exe: m[3].trimEnd(), args: a });
	}
	return out;
}

/** ps 의 한 줄에서 pid 와 나머지 */
const rowsOf = (text: string): [number, string][] =>
	text.split('\n').flatMap((line) => {
		const m = /^\s*(\d+)\s+(.*)$/.exec(line);
		return m?.[1] === undefined || m[2] === undefined ? [] : [[Number(m[1]), m[2].trimEnd()] as [number, string]];
	});
const relevantComm = (rest: string): boolean =>
	rest.endsWith(SAFARI_BINARY) || /(^|\/|\s)safaridriver$/.test(rest) || /(^|\s)Safari$/.test(rest);
const relevantArgs = (rest: string): boolean =>
	rest.includes(SAFARI_BINARY) || /(^|\/)safaridriver(\s|$)/.test(rest) || BARE_SAFARI_ARGS.test(rest);

/**
 * 두 ps 출력을 읽어 목록을 만든다. 다음은 빈 목록이 아니라 조회 실패다. 자기 pid 가 없다(줄을 못 읽었거나 꼴이 다르다).
 * Safari 나 safaridriver 로 보이는 줄이 두 출력 가운데 한쪽에만 있다. Safari 가 앱 경로 없이 짧은 이름으로만 보인다.
 */
export function readProcessList(comm: string, args: string, self: number): ProcessInfo[] {
	const list = parseProcessList(comm, args);
	if (!list.some((p) => p.pid === self))
		throw new Error(`프로세스 목록을 읽지 못했다. 자기 pid(${self}) 가 목록에 없다(ps 의 출력 꼴이 다르다)`);
	const read = new Set(list.map((p) => p.pid));
	const oneSided = [
		...rowsOf(comm).filter(([pid, rest]) => !read.has(pid) && relevantComm(rest)),
		...rowsOf(args).filter(([pid, rest]) => !read.has(pid) && relevantArgs(rest))
	].map(([pid]) => pid);
	if (oneSided.length > 0)
		throw new Error(
			`프로세스 목록을 읽지 못했다. Safari 나 safaridriver(pid ${[...new Set(oneSided)].join(', ')}) 가 두 ps 읽기 가운데 한쪽에만 있다`
		);
	const bare = list.filter((p) => p.exe === 'Safari' || BARE_SAFARI_ARGS.test(p.args)).map((p) => p.pid);
	if (bare.length > 0)
		throw new Error(`프로세스 목록을 읽지 못했다. 앱 경로 없이 짧은 이름으로만 보이는 Safari(pid ${bare.join(', ')}) 가 있다`);
	return list;
}

/** 시작하면 안 되는 까닭. 없으면 null 이다. 이 시험이 띄우지 않은 Safari 와 드라이버는 건드리지 않는다 */
export function refuseToStart(list: readonly ProcessInfo[]): string | null {
	const everyday = list.filter((p) => isSafari(p) && !isAutomationSafari(p)).map((p) => p.pid);
	if (everyday.length > 0)
		return `쓰던 Safari 가 떠 있다(pid ${everyday.join(', ')}). 이 시험은 그 Safari 를 건드리지 않는다. Safari 를 끄고 다시 돌린다`;
	const leftover = list.filter(isAutomationSafari).map((p) => p.pid);
	if (leftover.length > 0)
		return `이 시험이 띄우지 않은 자동화 Safari 가 떠 있다(pid ${leftover.join(', ')}). 그 Safari 를 끄고 다시 돌린다`;
	const drivers = list.filter(isDriver).map((p) => p.pid);
	if (drivers.length > 0)
		return `다른 safaridriver 가 돌고 있다(pid ${drivers.join(', ')}). 자동화 세션은 한 번에 하나다`;
	return null;
}

export type Claim = { owned: ProcessInfo | null; unclear: string | null };

/**
 * 세션 요청 바로 앞(before)과 성공 바로 뒤(after)의 목록에서, 새로 생긴 자동화 Safari 가 이 실행의 것인지 가린다.
 * 새것이 하나이고 이 실행의 드라이버 밖에 safaridriver 가 없을 때만 갖는다.
 */
export function claimAutomationSafari(
	before: readonly ProcessInfo[],
	after: readonly ProcessInfo[],
	ownDriver: number | undefined
): Claim {
	const fresh = after.filter((p) => isAutomationSafari(p) && !before.some((b) => sameProcess(b, p)));
	if (fresh.length === 0) return { owned: null, unclear: null };
	const pids = fresh.map((p) => p.pid).join(', ');
	const others = after.filter((p) => isDriver(p) && p.pid !== ownDriver).map((p) => p.pid);
	if (others.length > 0)
		return {
			owned: null,
			unclear: `다른 safaridriver(pid ${others.join(', ')}) 가 함께 돌아 자동화 Safari(pid ${pids}) 가 이 실행의 것인지 알 수 없다`
		};
	if (fresh.length > 1)
		return { owned: null, unclear: `세션을 여는 동안 자동화 Safari 가 여럿 떴다(pid ${pids}). 어느 것이 이 실행의 것인지 알 수 없다` };
	return { owned: fresh[0] ?? null, unclear: null };
}

/**
 * 증명한 자동화 Safari 가 목록에 그대로 있는가.
 * - gone: 그 pid 가 없거나, 시작 시각·실행 파일이 다르거나, 앱 경로가 보이는 명령줄에 자동화 표시가 없다(다른 프로세스가 pid 를 받았다)
 * - same: pid·시작 시각·실행 파일·자동화 표시가 모두 그대로다
 * - unknown: pid·시작 시각·실행 파일은 같은데 명령줄로 자동화 표시를 확인하지 못한다
 */
export function presence(list: readonly ProcessInfo[], owned: ProcessInfo): 'gone' | 'same' | 'unknown' {
	const p = list.find((x) => x.pid === owned.pid);
	if (p === undefined || !sameProcess(p, owned)) return 'gone';
	if (isAutomationSafari(p)) return 'same';
	return p.args.startsWith(p.exe) ? 'gone' : 'unknown';
}

// ---------- 호스트: 프로세스·HTTP·시계·잠금. 시험은 모의 호스트를 준다 ----------

/** 이 실행이 띄운 safaridriver */
export type DriverProcess = {
	readonly pid: number | undefined;
	/** 떴거나 띄우지 못했을 때 끝난다. 띄우지 못한 까닭은 그 뒤에 output() 에 있다 */
	spawned(): Promise<void>;
	exited(): boolean;
	/** 표준 오류와 띄우지 못한 까닭 */
	output(): string;
	/** 신호를 보낸다. 보내지 못하면(EPERM 등) 던진다. 이미 끝났으면 아무것도 하지 않는다 */
	kill(sig: NodeJS.Signals): void;
};

export type Host = {
	/** 프로세스 목록. 읽지 못하거나 limitMs 안에 끝나지 않으면 던진다(빈 목록을 돌려주지 않는다) */
	processes(limitMs?: number): Promise<ProcessInfo[]>;
	processesSync(limitMs?: number): ProcessInfo[];
	spawnDriver(port: number): DriverProcess;
	/** 신호를 보낸다. 이미 없는 프로세스(ESRCH)는 조용히 넘기고, 권한 오류(EPERM)와 다른 오류는 던진다 */
	signal(pid: number, sig: NodeJS.Signals): void;
	fetch(url: string, init: RequestInit): Promise<Response>;
	/** ms 뒤에 울리는 취소 신호 */
	timeout(ms: number): AbortSignal;
	freePort(): Promise<number>;
	now(): number;
	sleep(ms: number): Promise<void>;
	/** 프로세스가 끝나는 중(exit 훅)에 쓰는 동기 기다림 */
	sleepSync(ms: number): void;
	/** 프로세스가 끝나는 중에 남긴 것과 정리의 실패를 동기로 알리고, 프로세스가 0 이 아닌 코드로 끝나게 한다 */
	exitFailure(lines: readonly string[]): void;
	lock: Lock;
	onExit(fn: () => void): void;
	offExit(fn: () => void): void;
};

const codeOf = (error: unknown): unknown => (error instanceof Error && 'code' in error ? error.code : undefined);
const describe = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** process.kill 을 감싼다. ESRCH(이미 없다)만 내려간 것으로 보고 나머지 오류는 그대로 던진다 */
export function signalWith(kill: (pid: number, sig: NodeJS.Signals) => unknown): Host['signal'] {
	return (pid, sig) => {
		try {
			kill(pid, sig);
		} catch (error) {
			if (codeOf(error) !== 'ESRCH') throw error;
		}
	};
}

/** driverFromChild 가 쓰는 자식 프로세스의 모양. node:child_process 의 ChildProcess 가 이 모양이다 */
export type ChildLike = EventEmitter & {
	readonly pid?: number | undefined;
	readonly exitCode: number | null;
	readonly signalCode: string | null;
	readonly stderr: Readable | null;
	kill(sig?: NodeJS.Signals | number): boolean;
};

/**
 * 자식 프로세스를 드라이버로 감싼다. 뜨기 전의 error 는 띄우지 못한 것이고, 뜬 뒤의 error 는 신호 오류다.
 * ChildProcess.kill 은 신호를 보내지 못하면(EPERM 등) error 를 바로 내고 false 를 돌려준다. 그것을 던진다.
 * 이미 끝난 프로세스(ESRCH)에는 error 없이 false 를 돌려준다. 그때는 끝나기를 기다리면 된다.
 */
export function driverFromChild(child: ChildLike): DriverProcess {
	let output = '';
	let startFailed = false;
	let signalError: Error | null = null;
	child.stderr?.setEncoding('utf8').on('data', (s: string) => (output += s));
	const spawned = new Promise<void>((done) => {
		const onStartError = (e: Error): void => {
			startFailed = true;
			output += `${e.message}\n`;
			done();
		};
		child.once('error', onStartError);
		child.once('spawn', () => {
			child.off('error', onStartError);
			child.on('error', (e: Error) => (signalError = e));
			done();
		});
	});
	const exited = (): boolean => startFailed || child.exitCode !== null || child.signalCode !== null;
	const pid = child.pid;
	return {
		pid,
		spawned: () => spawned,
		exited,
		output: () => output,
		kill(sig) {
			// 끝난 자식에는 신호를 보내지 않는다(Node 가 그 pid 를 다시 쓰지 않는다)
			if (exited()) return;
			signalError = null;
			let error: unknown = null;
			try {
				child.kill(sig);
			} catch (thrown) {
				error = thrown;
			}
			error ??= signalError;
			if (error !== null)
				throw new Error(`safaridriver(pid ${String(pid)}) 에 ${sig} 를 보내지 못했다: ${describe(error)}`, { cause: error });
		}
	};
}

const execFileP = promisify(execFile);
const PS_COMM = ['-axww', '-o', 'pid=,lstart=,comm='];
const PS_ARGS = ['-axww', '-o', 'pid=,args='];
// lstart 의 꼴은 로캘을 따른다. C 로캘로 고정해 영어 요일·달로 읽는다. 답하지 않는 ps 는 limitMs 에 끊는다
const psOptions = (limitMs: number) => ({
	maxBuffer: 16 * 1024 * 1024,
	timeout: limitMs,
	env: { ...process.env, LC_ALL: 'C' }
});

export const systemHost: Host = {
	async processes(limitMs = PS_LIMIT_MS) {
		const [comm, args] = await Promise.all([
			execFileP('ps', PS_COMM, psOptions(limitMs)),
			execFileP('ps', PS_ARGS, psOptions(limitMs))
		]);
		return readProcessList(comm.stdout, args.stdout, process.pid);
	},
	processesSync(limitMs = PS_LIMIT_MS) {
		return readProcessList(
			execFileSync('ps', PS_COMM, { ...psOptions(limitMs), encoding: 'utf8' }),
			execFileSync('ps', PS_ARGS, { ...psOptions(limitMs), encoding: 'utf8' }),
			process.pid
		);
	},
	spawnDriver: (port) => driverFromChild(spawn('safaridriver', ['--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'] })),
	signal: signalWith((pid, sig) => process.kill(pid, sig)),
	fetch: (url, init) => fetch(url, init),
	timeout: (ms) => AbortSignal.timeout(ms),
	freePort,
	now: () => Date.now(),
	sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
	sleepSync: (ms) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
	exitFailure(lines) {
		writeSync(2, `Safari 시험이 끝나는 중에 정리하지 못한 것이 있다:\n${lines.map((l) => `- ${l}`).join('\n')}\n`);
		// exit 훅 안에서 바꾼 종료 코드를 Node 가 따른다(process.exit(0) 으로 끝나는 중이어도)
		process.exitCode = 1;
	},
	lock: portLock(SAFARI_LOCK_PORT),
	onExit: (fn) => void process.once('exit', fn),
	offExit: (fn) => void process.off('exit', fn)
};

// ---------- 소유와 정리 ----------

/** 이 실행이 띄운 자동화 Safari 를 아는 정도 */
type Ownership =
	/** 세션을 아직 요청하지 않았다. 이 실행 때문에 뜬 Safari 는 없다 */
	| { state: 'not-requested' }
	/** 세션을 요청했고 아직 결과가 없다 */
	| { state: 'requesting' }
	/** 이 실행의 것임을 증명했다 */
	| { state: 'confirmed'; safari: ProcessInfo }
	/** 증명하지 못했다. reason 은 세션이 열렸는데도 증명하지 못한 까닭이고, 세션이 실패했으면 null 이다 */
	| { state: 'unconfirmed'; reason: string | null };

const MANUAL = 'docs/checks/safari-manual.md 의 「자동 시험이 남길 수 있는 것」';
/** 증명하지 못한 자동화 Safari 를 알리는 말. 이 실행의 것이라고 하지 않는다 */
const notShown = (pids: readonly number[]): string =>
	`자동화 Safari(pid ${pids.join(', ')}) 는 이 실행의 것으로 확인되지 않아 신호를 보내지 않았다. 다른 실행이나 다른 프로그램의 Safari 일 수 있다. ${MANUAL}대로 확인하고, 확실하지 않으면 그대로 둔다`;
const cannotList = (error: unknown): string =>
	`떠 있는 자동화 Safari 를 확인하지 못했다(${describe(error)}). 신호를 보내지 않았다. ${MANUAL}대로 자동화 Safari 를 찾아 확인한다`;
/** 증명한 Safari 에만 쓰는 말 */
const ownLabel = (pid: number): string => `이 실행이 띄운 자동화 Safari(pid ${pid})`;
const OWN_HINT = '그 창에서 Safari > Safari 종료(⌘Q), 또는 kill <pid> 로 끈다';

/** 기한까지 cond 를 본다. 마지막 확인은 기한에 닿은 뒤에 한다. 기한 안에 참이 되면 true */
async function waitUntil(host: Host, cond: () => boolean, ms: number): Promise<boolean> {
	const deadline = host.now() + ms;
	for (;;) {
		if (cond()) return true;
		if (host.now() >= deadline) return false;
		await host.sleep(POLL_MS);
	}
}

/** 이 실행이 띄운 드라이버를 내린다. 신호를 보내지 못하거나 SIGKILL 뒤에도 남으면 던진다 */
async function stopDriver(host: Host, driver: DriverProcess): Promise<void> {
	if (driver.exited()) return;
	driver.kill('SIGTERM');
	if (await waitUntil(host, () => driver.exited(), QUIT_LIMIT_MS)) return;
	driver.kill('SIGKILL');
	if (await waitUntil(host, () => driver.exited(), KILL_LIMIT_MS)) return;
	throw new Error(`safaridriver(pid ${String(driver.pid)}) 가 SIGKILL 뒤에도 내려가지 않았다. 확인한 뒤 끈다`);
}

/** 증명한 Safari 를 다시 본 결과. 다시 보지 못했거나 신원을 확인하지 못했으면 알릴 까닭(Error) */
type Look = 'gone' | 'same' | Error;

function lookAt(list: readonly ProcessInfo[] | Error, safari: ProcessInfo): Look {
	if (list instanceof Error)
		return new Error(`${ownLabel(safari.pid)} 를 다시 확인하지 못해 신호를 더 보내지 않았다: ${list.message}. 남아 있으면 ${OWN_HINT}`, {
			cause: list
		});
	const state = presence(list, safari);
	if (state === 'unknown')
		return new Error(
			`${ownLabel(safari.pid)} 가 그대로인지 확인하지 못해(명령줄에 자동화 표시가 보이지 않는다) 신호를 보내지 않았다. 남아 있으면 ${OWN_HINT}`
		);
	return state;
}

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

function sendTo(host: Host, safari: ProcessInfo, sig: NodeJS.Signals): void {
	try {
		host.signal(safari.pid, sig);
	} catch (error) {
		throw new Error(`${ownLabel(safari.pid)} 에 ${sig} 를 보내지 못했다: ${describe(error)}. ${OWN_HINT}`, { cause: error });
	}
}

/**
 * 신호 뒤 기한까지 다시 본다. ps 에는 기한까지 남은 시간(적어도 PS_FLOOR_MS)을 준다. 끝나는 Safari 는 잠깐 읽히지 않을
 * 수 있어(짧은 이름으로 보인다) 다시 보지 못한 것만으로 멈추지 않는다. 내려갔으면 바로, 아니면 기한에 닿은 뒤의 마지막
 * 결과를 돌려준다. 그 결과가 같은 Safari 일 때만 다음 신호를 보낸다.
 */
async function settle(host: Host, look: (limitMs: number) => Promise<Look>, ms: number): Promise<Look> {
	const deadline = host.now() + ms;
	for (;;) {
		const state = await look(Math.max(deadline - host.now(), PS_FLOOR_MS));
		if (state === 'gone' || host.now() >= deadline) return state;
		await host.sleep(POLL_MS);
	}
}

function settleSync(host: Host, look: (limitMs: number) => Look, ms: number): Look {
	const deadline = host.now() + ms;
	for (;;) {
		const state = look(Math.max(deadline - host.now(), PS_FLOOR_MS));
		if (state === 'gone' || host.now() >= deadline) return state;
		host.sleepSync(POLL_MS);
	}
}

/** 신호를 보낼지. 내려갔으면 false, 같은 Safari 면 true, 확인하지 못했으면 그 까닭을 던진다(보내지 않는다) */
function stillThere(state: Look): boolean {
	if (state instanceof Error) throw state;
	return state === 'same';
}

/**
 * 증명한 자동화 Safari 를 내린다. 신호마다 바로 앞에서 같은 프로세스인지 다시 본다. 내려갔으면(또는 pid 를 다른
 * 프로세스가 받았으면) 더 보내지 않는다. 다시 보지 못하거나, 신원을 확인하지 못하거나, 신호가 실패하거나, SIGKILL 뒤에도
 * 남으면 던진다. 기다림의 마지막 확인이 SIGKILL 바로 앞의 다시 보기다.
 */
async function stopSafari(host: Host, safari: ProcessInfo): Promise<void> {
	const look = async (limitMs: number): Promise<Look> => lookAt(await host.processes(limitMs).catch(asError), safari);
	if (!stillThere(await look(PS_LIMIT_MS))) return;
	sendTo(host, safari, 'SIGTERM');
	if (!stillThere(await settle(host, look, QUIT_LIMIT_MS))) return;
	sendTo(host, safari, 'SIGKILL');
	if (!stillThere(await settle(host, look, KILL_LIMIT_MS))) return;
	throw new Error(`${ownLabel(safari.pid)} 가 SIGKILL 뒤에도 내려가지 않았다. ${OWN_HINT}`);
}

/** stopSafari 의 동기판. 프로세스가 끝나는 중(exit 훅)에 쓴다 */
function stopSafariSync(host: Host, safari: ProcessInfo): void {
	const look = (limitMs: number): Look => {
		try {
			return lookAt(host.processesSync(limitMs), safari);
		} catch (error) {
			return lookAt(asError(error), safari);
		}
	};
	if (!stillThere(look(PS_LIMIT_MS))) return;
	sendTo(host, safari, 'SIGTERM');
	if (!stillThere(settleSync(host, look, QUIT_LIMIT_MS))) return;
	sendTo(host, safari, 'SIGKILL');
	if (!stillThere(settleSync(host, look, KILL_LIMIT_MS))) return;
	throw new Error(`${ownLabel(safari.pid)} 가 SIGKILL 뒤에도 내려가지 않았다. ${OWN_HINT}`);
}

/** 증명하지 못했을 때 알릴 말. 지금 떠 있는 자동화 Safari 를 이 실행의 것이라고 하지 않고 알린다. 알릴 것이 없으면 null */
function unprovenReport(reason: string | null, list: readonly ProcessInfo[] | Error): string | null {
	if (list instanceof Error) return [reason, cannotList(list)].filter((p) => p !== null).join('. ');
	const leftover = list.filter(isAutomationSafari).map((p) => p.pid);
	if (leftover.length === 0) return reason === null ? null : `${reason}. 떠 있는 자동화 Safari 는 없다`;
	return [reason, notShown(leftover)].filter((p) => p !== null).join('. ');
}

/** 한 실행이 가진 것(잠금, 드라이버, 소유)과 그것을 놓는 법. 정리는 한 번만 돈다 */
class Run {
	readonly #host: Host;
	#driver: DriverProcess | null = null;
	#own: Ownership = { state: 'not-requested' };
	#stopped: Promise<void> | null = null;
	readonly #onExit = (): void => this.#stopSync();

	constructor(host: Host) {
		this.#host = host;
	}

	attach(driver: DriverProcess): void {
		this.#driver = driver;
		this.#host.onExit(this.#onExit);
	}

	requesting(): void {
		this.#own = { state: 'requesting' };
	}

	sessionFailed(): void {
		this.#own = { state: 'unconfirmed', reason: null };
	}

	/** 세션 만들기가 성공하고 답의 꼴이 맞을 때만 부른다. before 는 요청 바로 앞, after 는 성공 바로 뒤의 목록(읽지 못했으면 그 오류) */
	sessionOpened(before: readonly ProcessInfo[], after: readonly ProcessInfo[] | Error): void {
		if (after instanceof Error) {
			this.#own = { state: 'unconfirmed', reason: `세션을 연 뒤 프로세스 목록을 읽지 못했다: ${after.message}` };
			return;
		}
		const claim = claimAutomationSafari(before, after, this.#driver?.pid);
		if (claim.owned !== null) this.#own = { state: 'confirmed', safari: claim.owned };
		else
			this.#own = {
				state: 'unconfirmed',
				reason: claim.unclear ?? '세션을 열었는데 그 사이 새로 뜬 자동화 Safari 를 찾지 못했다'
			};
	}

	/** 드라이버와 증명한 Safari 를 저마다 끝까지 내리고, 마지막에 잠금을 놓는다. 실패는 모아 한 번 던진다 */
	stop(): Promise<void> {
		return (this.#stopped ??= this.#stop());
	}

	async #stop(): Promise<void> {
		const host = this.#host;
		const errors: unknown[] = [];
		const driver = this.#driver;
		if (driver !== null) await stopDriver(host, driver).catch((e: unknown) => errors.push(e));
		await this.#stopSafari().catch((e: unknown) => errors.push(e));
		host.offExit(this.#onExit);
		try {
			host.lock.release();
		} catch (error) {
			errors.push(error);
		}
		if (errors.length === 1) throw errors[0];
		if (errors.length > 1) throw new Error(errors.map(describe).join(' / '), { cause: errors[0] });
	}

	async #stopSafari(): Promise<void> {
		const own = this.#own;
		if (own.state === 'confirmed') return stopSafari(this.#host, own.safari);
		// 드라이버를 띄우기 전에 멈췄으면 이 실행과 이어진 Safari 는 없다
		if (this.#driver === null) return;
		const reason = own.state === 'unconfirmed' ? own.reason : null;
		const report = unprovenReport(reason, await this.#host.processes().catch(asError));
		if (report !== null) throw new Error(report);
	}

	// 프로세스가 끝날 때. 같은 규칙을 동기로 따른다. 남긴 것과 실패는 exitFailure 로 알린다. 잠금은 마지막에 놓는다
	#stopSync(): void {
		const host = this.#host;
		const lines: string[] = [];
		try {
			this.#driver?.kill('SIGKILL');
		} catch (error) {
			lines.push(describe(error));
		}
		const own = this.#own;
		if (own.state === 'confirmed') {
			try {
				stopSafariSync(host, own.safari);
			} catch (error) {
				lines.push(describe(error));
			}
		} else if (this.#driver !== null) {
			let list: ProcessInfo[] | Error;
			try {
				list = host.processesSync();
			} catch (error) {
				list = asError(error);
			}
			const reason =
				own.state === 'requesting' ? '세션을 요청하는 중에 끝났다' : own.state === 'unconfirmed' ? own.reason : null;
			const report = unprovenReport(reason, list);
			if (report !== null) lines.push(report);
		}
		try {
			host.lock.release();
		} catch (error) {
			lines.push(`잠금을 놓지 못했다: ${describe(error)}`);
		}
		if (lines.length > 0) host.exitFailure(lines);
	}
}

// ---------- WebDriver ----------

type W3CError = { error: string; message: string };

function isW3CError(x: unknown): x is W3CError {
	return typeof x === 'object' && x !== null && 'error' in x && typeof x.error === 'string' && 'message' in x;
}

/** 새 세션 답에서 식별자(빈 글이 아닌 글)와 능력(객체)을 꺼낸다. 꼴이 다르면 null */
function sessionOf(value: unknown): { id: string; caps: Record<string, unknown> } | null {
	if (typeof value !== 'object' || value === null) return null;
	const id = 'sessionId' in value ? value.sessionId : undefined;
	const caps = 'capabilities' in value ? value.capabilities : undefined;
	if (typeof id !== 'string' || id === '') return null;
	if (typeof caps !== 'object' || caps === null || Array.isArray(caps)) return null;
	return { id, caps: { ...(caps as Record<string, unknown>) } };
}

export type WindowRect = { x: number; y: number; width: number; height: number };

export class WebDriver {
	readonly #host: Host;
	readonly #base: string;
	readonly #session: string;
	readonly #caps: Record<string, unknown>;
	readonly #run: Run;

	private constructor(host: Host, base: string, session: string, caps: Record<string, unknown>, run: Run) {
		this.#host = host;
		this.#base = base;
		this.#session = session;
		this.#caps = caps;
		this.#run = run;
	}

	/**
	 * 잠금을 잡고, 떠 있는 Safari 와 safaridriver 가 없으면 safaridriver 를 빈 포트에 띄워 새 세션을 연다.
	 * 실패하면 이 실행이 가진 것만 내리고 까닭을 적어 던진다.
	 */
	static async start(host: Host = systemHost): Promise<WebDriver> {
		await host.lock.acquire();
		const run = new Run(host);
		try {
			const reason = refuseToStart(await host.processes());
			if (reason !== null) throw new Error(reason);

			const port = await host.freePort();
			const driver = host.spawnDriver(port);
			run.attach(driver);
			await driver.spawned();
			const base = `http://127.0.0.1:${port}`;
			await waitReady(host, base, driver);

			// 요청 바로 앞의 목록. 그 사이 다른 Safari 나 드라이버가 떴으면 요청하지 않는다
			const before = await host.processes();
			const late = refuseToStart(before.filter((p) => p.pid !== driver.pid));
			if (late !== null) throw new Error(`세션을 요청하기 직전에 멈췄다: ${late}`);
			run.requesting();
			let value: unknown;
			try {
				value = await call(host, base, 'POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
			} catch (e) {
				run.sessionFailed();
				throw new Error(
					`Safari 자동화 세션을 열지 못했다. 원격 자동화가 꺼져 있으면 'sudo safaridriver --enable' 을 한 번 돌린다: ${describe(e)}`,
					{ cause: e }
				);
			}
			// 꼴이 다른 답은 세션을 열지 못한 것이다. 증명하지 않고, 빈 식별자로 닫기를 보내지도 않는다
			const session = sessionOf(value);
			if (session === null) {
				run.sessionFailed();
				throw new Error(`Safari 자동화 세션을 열지 못했다: 세션 답의 꼴이 다르다: ${JSON.stringify(value)}`);
			}
			// 성공 바로 뒤의 목록
			run.sessionOpened(before, await host.processes().catch(asError));
			return new WebDriver(host, base, session.id, session.caps, run);
		} catch (e) {
			let stopError: unknown = null;
			await run.stop().catch((error: unknown) => {
				stopError = error;
			});
			// 처음 까닭을 그대로 두고 정리의 실패를 덧붙인다
			if (stopError !== null) throw new Error(`${describe(e)} / 정리: ${describe(stopError)}`, { cause: e });
			throw e;
		}
	}

	capabilities(): Record<string, unknown> {
		return this.#caps;
	}

	async navigate(url: string): Promise<void> {
		await this.#cmd('POST', '/url', { url });
	}

	/** fn 은 함수 본문이다(arguments[0]… 로 args 를 읽는다). 약속을 돌려주면 W3C 대로 그 값을 기다린다 */
	async execute(fn: string, ...args: unknown[]): Promise<unknown> {
		return this.#cmd('POST', '/execute/sync', { script: fn, args });
	}

	/** 키마다 누르고 떼는 동작을 Actions API 로 차례로 보낸다. codes 는 KeyboardEvent.code 이름이다 */
	async keys(...codes: string[]): Promise<void> {
		const actions = codes.flatMap((code) => {
			const value = keyValue(code);
			return [
				{ type: 'keyDown', value },
				{ type: 'keyUp', value }
			];
		});
		await this.#cmd('POST', '/actions', { actions: [{ type: 'key', id: 'keyboard', actions }] });
		await this.#cmd('DELETE', '/actions');
	}

	/** CSS 선택자로 찾은 요소의 가운데를 누른다(W3C Element Click) */
	async click(selector: string): Promise<void> {
		const found = await this.#cmd('POST', '/element', { using: 'css selector', value: selector });
		const id = typeof found === 'object' && found !== null && ELEMENT in found ? found[ELEMENT] : undefined;
		if (typeof id !== 'string') throw new Error(`요소 식별자가 없다: ${selector}`);
		await this.#cmd('POST', `/element/${id}/click`, {});
	}

	/** 지금 창의 보이는 영역을 PNG 로 찍는다. 픽셀 크기는 기기 배율을, 색은 창이 놓인 화면의 색 공간을 따른다 */
	async screenshot(): Promise<Buffer> {
		const data = await this.#cmd('GET', '/screenshot');
		if (typeof data !== 'string') throw new Error('화면 캡처가 글이 아니다');
		return Buffer.from(data, 'base64');
	}

	async setWindowRect(rect: Partial<WindowRect>): Promise<void> {
		await this.#cmd('POST', '/window/rect', rect);
	}

	async handles(): Promise<string[]> {
		const list = await this.#cmd('GET', '/window/handles');
		return Array.isArray(list) ? list.filter((h): h is string => typeof h === 'string') : [];
	}

	async handle(): Promise<string> {
		const h = await this.#cmd('GET', '/window');
		if (typeof h !== 'string') throw new Error('창 식별자가 글이 아니다');
		return h;
	}

	async switchTo(handle: string): Promise<void> {
		await this.#cmd('POST', '/window', { handle });
	}

	/** 지금 창을 닫는다. 그 뒤에는 남은 창으로 switchTo 해야 한다 */
	async closeWindow(): Promise<void> {
		await this.#cmd('DELETE', '/window');
	}

	async refresh(): Promise<void> {
		await this.#cmd('POST', '/refresh', {});
	}

	/** 세션을 닫고 이 실행이 가진 것을 내린다. 세션 닫기가 실패해도 정리는 끝까지 하고 실패를 모아 알린다 */
	async quit(): Promise<void> {
		const errors: unknown[] = [];
		try {
			await this.#cmd('DELETE', '');
		} catch (e) {
			errors.push(e);
		}
		try {
			await this.#run.stop();
		} catch (e) {
			errors.push(e);
		}
		if (errors.length > 0) throw new Error(errors.map(describe).join(' / '), { cause: errors[0] });
	}

	#cmd(method: string, path: string, body?: unknown): Promise<unknown> {
		return call(this.#host, this.#base, method, `/session/${this.#session}${path}`, body);
	}
}

async function call(host: Host, base: string, method: string, path: string, body?: unknown): Promise<unknown> {
	const res = await host.fetch(base + path, {
		method,
		headers: body === undefined ? undefined : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: host.timeout(commandLimit(method, path))
	});
	const text = await res.text();
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error(`${method} ${path}: JSON 이 아닌 답(${res.status}) ${text.slice(0, 200)}`);
	}
	const value = typeof parsed === 'object' && parsed !== null && 'value' in parsed ? parsed.value : undefined;
	if (!res.ok || isW3CError(value)) {
		throw new Error(isW3CError(value) ? `${value.error}: ${value.message}` : `${method} ${path}: HTTP ${res.status}`);
	}
	return value ?? null;
}

/** 드라이버가 /status 에 답할 때까지 기다린다. 그 전에 프로세스가 끝나면 그 출력을 실어 던진다 */
async function waitReady(host: Host, base: string, driver: DriverProcess): Promise<void> {
	const until = host.now() + START_LIMIT_MS;
	while (host.now() < until) {
		if (driver.exited()) throw new Error(`safaridriver 가 돌지 않는다: ${driver.output().trim() || '띄우지 못함'}`);
		try {
			const res = await host.fetch(`${base}/status`, {
				method: 'GET',
				signal: host.timeout(Math.max(until - host.now(), 1))
			});
			if (res.ok) return;
		} catch {
			// 아직 듣지 않는다
		}
		await host.sleep(POLL_MS);
	}
	throw new Error(`safaridriver 가 ${START_LIMIT_MS}ms 안에 답하지 않았다: ${driver.output().trim()}`);
}
