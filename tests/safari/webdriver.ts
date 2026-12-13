import { execFile, spawn } from 'node:child_process';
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
// - 프로세스는 `ps -o pid=,lstart=,args=` 한 번으로 읽고, 신원은 명령줄의 첫 낱말과 따로 선 --automation 낱말로 가린다.
// - 증명은 세션 만들기가 성공하고 답의 꼴이 맞을 때만 한다. 요청 바로 앞과 성공 바로 뒤에 읽은 두 목록이 모두 읽혔고,
//   그 사이 새로 보인 Safari 후보(앱 경로의 Safari 와 명령줄을 읽을 수 없는 Safari 같은 줄)가 정확히 하나이고, 그것이
//   자동화 Safari 이고, 이 실행의 드라이버가 그대로 돌고, 그 밖에 safaridriver 가 없으면 그 하나가 후보다.
//   이 실행의 드라이버는 요청 앞 목록에서 읽은 pid·시작 시각·명령줄이다. 그 줄이 없었거나, 핸들이 이미 끝났거나, 세션 뒤
//   목록에 셋이 함께 맞는 줄이 없으면 후보로 삼지 않는다. pid 만 같은 드라이버는 다른 드라이버다.
//   프로세스 목록만으로는 후보가 이 세션의 Safari 인지 모른다(세션 답을 읽기 전에 이 세션의 Safari 가 끝나고 다른 도구의
//   자동화 Safari 가 떴을 수 있다). 그래서 후보를 고른 뒤 이 세션으로 창을 물어 빈 글이 아닌 창 식별자를 받아야 증명한다.
//   그 답을 받은 때 이 실행의 드라이버가 아직 돌아야 하고(그 사이 포트를 다른 프로그램이 받지 못했다), 정리를 시작하기
//   전이어야 한다. 세션이 살아 있으면 그 Safari 는 세션 뒤 목록을 읽을 때도 떠 있었고, 그때 새로 보인 하나뿐인 후보가
//   그것이다. WebDriver 의 답은 value 를 실어야 하고, 없으면 실패다.
// - 그 밖의 길은 어떤 Safari 에도 신호를 보내지 않는다. 떠 있는 자동화 Safari 의 pid 를 "이 실행의 것으로 확인되지
//   않았다"고 알리고 실패한다. Safari 를 남기는 것은 괜찮고, 이 실행의 것이 아닌 Safari 에 신호를 보내는 것은 안 된다.
// - 신호를 보내기 전마다 새로 ps 를 읽어 pid 와 시작 시각으로 자동화 Safari 그대로인지 보고, 그 답을 받은 자리에서
//   바로 보낸다. 보이지 못하면 보내지 않는다. 신호 뒤 기다리며 본 것은 내려갔는지만 알려 주고 다음 신호의 근거가 아니다.
//   ps 는 읽을 때마다 부른 때의 기한을 갖고, 기한을 넘겨 온 답은 쓰지 않는다. 잠금은 맨 마지막에 놓는다.
// - 정리가 끝나기 전에 프로세스가 끝나면(exit 훅) 알리기만 한다. Safari 에 신호를 보내지 않고 ps 도 읽지 않는다.
// 이 실행이 띄운 safaridriver 는 자식 프로세스 핸들로 내린다. 그 신호가 실패하면 정리의 실패로 알린다.
//
// 운영체제가 정한 한계. 없애지 않고 여기와 docs/checks/safari-manual.md 의 「자동 시험이 가릴 수 없는 것」에 적어 둔다.
// 1. ps 로 본 때와 kill() 사이에 pid 의 주인이 바뀔 수 있다. macOS 에는 핸들로 신호를 보내는 길(Linux 의 pidfd)이 없다.
//    신호마다 새 확인의 답을 받은 동기 흐름에서 보내 틈을 좁힌다. 틈은 ps 한 번이 그 줄을 읽은 때부터 신호까지, ps 한 번
//    길이(수십 밀리초)만큼 남는다. 그 사이 확인한 Safari 가 끝나고 다른 프로세스가 그 pid 를 받으면, 새 프로세스의 시작
//    시각이 무엇이든 신호는 그 프로세스로 간다.
// 2. 같은 프로세스인지는 pid, 시작 시각(초), 자동화 낱말로만 가린다. 셋이 모두 같은 다른 프로세스는 가려내지 못한다.
// 3. 꼴이 맞지 않는 ps 줄은 건너뛴다(시작 시각 가운데에서 잘린 줄 등). 그런 줄은 "내려갔다" 로 읽힐 수 있다.
// 4. 잠금 포트의 좁은 한계(port-lock.ts 머리의 주석).
// 5. 드라이버가 끝났다는 것을 Node 가 알리기 전(exit 이벤트 전)의 짧은 틈에 다른 프로그램이 그 포트를 받아, 이 세션 id 의
//    창 조회에 빈 글이 아닌 창 식별자를 W3C 꼴로 답하면 그 답으로 후보를 증명한다.

// W3C 의 요소 식별자 키
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const START_LIMIT_MS = 15_000;
/** SIGTERM 뒤 내려가기를 기다리는 시간 */
export const QUIT_LIMIT_MS = 5_000;
/** SIGKILL 뒤 내려가기를 기다리는 시간 */
export const KILL_LIMIT_MS = 2_000;
/** ps 한 번을 기다리는 시간(정리 밖의 읽기와, 신호 앞의 첫 확인) */
export const PS_LIMIT_MS = 5_000;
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

/** 프로세스 하나. startedAt 은 시작 시각(C 로캘 ps 의 lstart, 초 단위), args 는 명령줄 전체다 */
export type ProcessInfo = { pid: number; startedAt: string; args: string };

const SAFARI_BINARY = '/Safari.app/Contents/MacOS/Safari';
const LSTART = String.raw`[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4}`;
const ROW = new RegExp(String.raw`^\s*(\d+)\s+(${LSTART})\s+(.*)$`);

/** `ps -axww -o pid=,lstart=,args=` 의 출력을 줄마다 읽는다. 꼴이 다른 줄은 건너뛴다 */
export function parseProcessList(text: string): ProcessInfo[] {
	return text.split('\n').flatMap((line) => {
		const m = ROW.exec(line);
		if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return [];
		return [{ pid: Number(m[1]), startedAt: m[2], args: m[3].trim() }];
	});
}

/** ps 출력을 읽는다. 자기 pid 가 없으면(줄을 못 읽었거나 꼴이 다르면) 빈 목록이 아니라 조회 실패다 */
export function readProcessList(text: string, self: number): ProcessInfo[] {
	const list = parseProcessList(text);
	if (!list.some((p) => p.pid === self))
		throw new Error(`프로세스 목록을 읽지 못했다. 자기 pid(${self}) 가 목록에 없다(ps 의 출력 꼴이 다르다)`);
	return list;
}

// 신원은 명령줄의 첫 낱말로 가린다. 다른 프로그램의 인자에 든 Safari 경로나 표시는 보지 않는다
const words = (p: ProcessInfo): string[] => p.args.split(/\s+/);
const command = (p: ProcessInfo): string => words(p)[0] ?? '';
const isSafari = (p: ProcessInfo): boolean => command(p).endsWith(SAFARI_BINARY);
/** 자동화 Safari. 따로 선 낱말 --automation 이 있어야 한다(잘린 --automat 이나 x--automation 은 아니다) */
const isAutomationSafari = (p: ProcessInfo): boolean => isSafari(p) && words(p).slice(1).includes('--automation');
const isDriver = (p: ProcessInfo): boolean => basename(command(p)) === 'safaridriver';
/**
 * 명령줄을 읽을 수 없는 Safari 같은 줄. ps 는 인자를 읽지 못하면(끝나는 중 등) 그 프로세스의 짧은 이름을 괄호에 넣어
 * 보인다. Safari 본체와 드라이버의 짧은 이름은 Safari·safaridriver 다. 다른 이름의 괄호 줄(끝나는 다른 프로그램)은 보지 않는다.
 * 경로 없는 첫 낱말 Safari 도 여기에 든다. 괄호 없는 safaridriver 는 보통 드라이버 줄이다(spawn('safaridriver', …) 가 그렇게 보인다)
 */
const UNREADABLE = /^\((Safari|safaridriver)\)$/;
const isUnreadable = (p: ProcessInfo): boolean => UNREADABLE.test(p.args) || command(p) === 'Safari';
const sameProcess = (a: ProcessInfo, b: ProcessInfo): boolean => a.pid === b.pid && a.startedAt === b.startedAt;
const pidsOf = (list: readonly ProcessInfo[]): string => list.map((p) => p.pid).join(', ');
/** 목록이 비면 그 말을 넣지 않는다(빈 pid 목록을 쓰지 않는다) */
const clause = (list: readonly ProcessInfo[], say: (pids: string) => string): string[] => (list.length > 0 ? [say(pidsOf(list))] : []);

const MANUAL = 'docs/checks/safari-manual.md 의 「자동 시험이 남길 수 있는 것」';

/** 시작하면 안 되는 까닭. 없으면 null 이다. 이 시험이 띄우지 않은 Safari 와 드라이버는 건드리지 않는다 */
export function refuseToStart(list: readonly ProcessInfo[]): string | null {
	// 앱 경로는 있는데 따로 선 --automation 이 없다. 쓰던 Safari 이거나, 명령줄이 잘려 보이는 자동화 Safari 다
	const plain = list.filter((p) => isSafari(p) && !isAutomationSafari(p));
	if (plain.length > 0)
		return `쓰던 Safari 이거나 명령줄이 잘려 보이는 자동화 Safari 일 수 있는 Safari(pid ${pidsOf(plain)}) 가 떠 있다. 이 시험은 그것을 건드리지 않는다. 쓰던 Safari 이면 직접 끄고(Safari > Safari 종료) 다시 돌린다. 아니면 ${MANUAL}대로 확인한다`;
	const running = [
		...list.filter(isAutomationSafari).map((p) => `자동화 Safari(pid ${p.pid})`),
		...list.filter(isDriver).map((p) => `safaridriver(pid ${p.pid})`)
	];
	if (running.length > 0)
		return `이 실행 전부터 ${running.join(', ')} 가 떠 있다. 다른 Safari 시험이나 다른 프로그램이 쓰고 있을 수 있다. ${MANUAL}대로 무엇이 쓰는지 확인하고, 그것이 끝나기를 기다렸다가 다시 돌린다. 아무것도 쓰지 않는다고 확실할 때만 끈다`;
	const unreadable = list.filter(isUnreadable);
	if (unreadable.length > 0)
		return `명령줄을 읽을 수 없는 Safari 나 safaridriver 로 보이는 프로세스가 있다(pid ${pidsOf(unreadable)}). 잠시 기다렸다가 다시 돌린다. 남아 있으면 ps -p <pid> -o lstart=,args= 로 확인한다`;
	return null;
}

export type Claim = { owned: ProcessInfo | null; unclear: string | null };

/** 이 실행의 드라이버. pid 는 자식 핸들의 pid, exited 는 증명하는 때에 그 핸들이 이미 끝났는지다 */
export type OwnDriver = { pid: number | undefined; exited: boolean };

/**
 * 세션 요청 바로 앞(before)과 성공 바로 뒤(after)의 목록에서, 새로 생긴 자동화 Safari 가운데 이 실행의 후보를 고른다.
 * 후보는 아직 증명이 아니다. 그 세션으로 창 식별자를 받아야 증명한다(Run.sessionAnswered).
 * 살필 것은 새로 보인 줄 가운데 앱 경로의 Safari(표시가 없거나 잘렸어도)와 명령줄을 읽을 수 없는 Safari 같은 줄 모두다.
 * 이 실행의 드라이버는 before 에서 그 pid 로 찾은 드라이버 줄의 pid·시작 시각·명령줄이다. after 의 드라이버 줄은 그 셋이
 * 함께 맞을 때만 이 실행의 것이고, 나머지는 다른 드라이버다(끝난 드라이버의 pid 를 받은 드라이버도 그렇다).
 * 살필 줄이 정확히 하나이고, 그것이 자동화 Safari 이고, 이 실행의 드라이버가 before 에 보였고, 핸들이 끝나지 않았고,
 * after 에 셋이 함께 맞게 보이고, 다른 드라이버가 없을 때만 그 하나를 후보로 돌려준다(owned).
 */
export function claimAutomationSafari(before: readonly ProcessInfo[], after: readonly ProcessInfo[], own: OwnDriver): Claim {
	const fresh = (p: ProcessInfo): boolean => !before.some((b) => sameProcess(b, p));
	const candidates = after.filter((p) => (isSafari(p) || isUnreadable(p)) && fresh(p));
	if (candidates.length === 0) return { owned: null, unclear: null };
	const seen = own.pid === undefined ? undefined : before.find((p) => p.pid === own.pid && isDriver(p));
	// pid·시작 시각에 명령줄(포트)까지 요청 앞과 같아야 이 실행의 드라이버다
	const isOwn = (p: ProcessInfo): boolean => seen !== undefined && sameProcess(p, seen) && p.args === seen.args;
	const others = after.filter((p) => isDriver(p) && !isOwn(p));
	const ownPid = String(own.pid ?? '없음');
	const driverDoubts = [
		...(seen === undefined ? [`이 실행의 safaridriver(pid ${ownPid}) 가 요청 앞 목록에 보이지 않아 그 시작 시각을 모른다`] : []),
		...(own.exited ? [`이 실행의 safaridriver(pid ${ownPid}) 가 이미 끝났다`] : []),
		...(seen !== undefined && !own.exited && !after.some(isOwn)
			? [`이 실행의 safaridriver(pid ${ownPid}, 시작 ${seen.startedAt}) 가 세션 뒤 목록에 보이지 않는다`]
			: [])
	];
	const [only] = candidates;
	if (candidates.length === 1 && only !== undefined && isAutomationSafari(only) && driverDoubts.length === 0 && others.length === 0)
		return { owned: only, unclear: null };
	const why = [
		...(candidates.length > 1 ? [`후보가 ${candidates.length} 개다`] : []),
		...clause(candidates.filter(isUnreadable), (pids) => `명령줄을 읽을 수 없는 줄(pid ${pids}) 이 있다`),
		...clause(
			candidates.filter((p) => isSafari(p) && !isAutomationSafari(p)),
			(pids) => `--automation 이 온전히 보이지 않는 줄(pid ${pids}) 이 있다`
		),
		...driverDoubts,
		...clause(others, (pids) => `다른 safaridriver(pid ${pids}) 가 함께 돈다`)
	];
	return {
		owned: null,
		unclear: `세션을 여는 동안 새로 보인 Safari 후보(pid ${pidsOf(candidates)}) 가 이 실행의 것인지 알 수 없다: ${why.join(', ')}`
	};
}

/**
 * 증명한 자동화 Safari 를 목록에서 pid 와 시작 시각으로 다시 찾는다.
 * - gone: 그 pid 가 없거나 시작 시각이 다르다(내려갔거나 다른 프로세스가 pid 를 받았다)
 * - same: 같은 시작 시각이고 자동화 Safari 다
 * - unknown: 같은 시작 시각인데 자동화 Safari 임을 보이지 못한다(읽을 수 없는 줄, 잘린 표시, 다른 명령줄). 신호를 보내지 않는다
 */
export function presence(list: readonly ProcessInfo[], owned: ProcessInfo): 'gone' | 'same' | 'unknown' {
	const p = list.find((x) => x.pid === owned.pid);
	if (p === undefined || p.startedAt !== owned.startedAt) return 'gone';
	return isAutomationSafari(p) ? 'same' : 'unknown';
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
	/** 뜬 뒤 신호 밖에서 난 오류. 정리 때 알린다 */
	faults(): readonly Error[];
	/** 신호를 보낸다. 보내지 못하면(EPERM 등) 던진다. 이미 끝났으면 아무것도 하지 않는다 */
	kill(sig: NodeJS.Signals): void;
};

export type Host = {
	/** 프로세스 목록. 읽지 못하거나 limitMs 안에 답하지 않으면 던진다(빈 목록을 돌려주지 않는다) */
	processes(limitMs?: number): Promise<ProcessInfo[]>;
	spawnDriver(port: number): DriverProcess;
	/** 신호를 보낸다. 이미 없는 프로세스(ESRCH)는 조용히 넘기고, 권한 오류(EPERM)와 다른 오류는 던진다 */
	signal(pid: number, sig: NodeJS.Signals): void;
	fetch(url: string, init: RequestInit): Promise<Response>;
	/** ms 뒤에 울리는 취소 신호 */
	timeout(ms: number): AbortSignal;
	freePort(): Promise<number>;
	now(): number;
	sleep(ms: number): Promise<void>;
	/** 프로세스가 끝나는 중에 남긴 것과 실패를 동기로 알리고, 프로세스가 0 이 아닌 코드로 끝나게 한다 */
	exitFailure(lines: readonly string[]): void;
	lock: Lock;
	onExit(fn: () => void): void;
	offExit(fn: () => void): void;
};

const codeOf = (error: unknown): unknown => (error instanceof Error && 'code' in error ? error.code : undefined);
const describe = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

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
 * 자식 프로세스를 드라이버로 감싼다. 자식의 error 는 듣기 하나가 자리에 따라 나눈다.
 * - kill() 하는 중: 그 신호의 실패다. ChildProcess.kill 은 EPERM 등이면 error 를 바로 내고 false 를 돌려준다
 * - 뜨기 전(spawn 이벤트 전)이고 kill() 밖: 띄우지 못한 것이다
 * - 뜬 뒤이고 kill() 밖: 적어 두었다가 정리 때 알린다
 * kill() 이 오류 없이 false 를 돌려주면 Node 가 ESRCH 를 받은 것이다. 이미 내려갔고 exit 이벤트만 남았다.
 */
export function driverFromChild(child: ChildLike): DriverProcess {
	let output = '';
	let started = false;
	let startFailed = false;
	let down = false;
	let killing = false;
	let killError: Error | null = null;
	const faults: Error[] = [];
	let markSpawned = (): void => undefined;
	const spawned = new Promise<void>((done) => (markSpawned = done));
	child.stderr?.setEncoding('utf8').on('data', (s: string) => (output += s));
	child.on('error', (e: Error) => {
		if (killing) killError = e;
		else if (!started) {
			startFailed = true;
			output += `${e.message}\n`;
			markSpawned();
		} else faults.push(e);
	});
	child.once('spawn', () => {
		started = true;
		markSpawned();
	});
	const exited = (): boolean => startFailed || down || child.exitCode !== null || child.signalCode !== null;
	const pid = child.pid;
	return {
		pid,
		spawned: () => spawned,
		exited,
		output: () => output,
		faults: () => faults,
		kill(sig) {
			// 끝난 자식에는 신호를 보내지 않는다(Node 가 그 pid 를 다시 쓰지 않는다)
			if (exited()) return;
			killing = true;
			killError = null;
			let sent = false;
			let error: unknown = null;
			try {
				sent = child.kill(sig);
			} catch (thrown) {
				error = thrown;
			} finally {
				killing = false;
			}
			error ??= killError;
			if (error !== null)
				throw new Error(`safaridriver(pid ${String(pid)}) 에 ${sig} 을 보내지 못했다: ${describe(error)}`, { cause: error });
			if (!sent) down = true;
		}
	};
}

const execFileP = promisify(execFile);
const PS_ARGS = ['-axww', '-o', 'pid=,lstart=,args='];

export const systemHost: Host = {
	/**
	 * ps 를 한 번 읽는다. lstart 의 꼴은 로캘을 따르므로 C 로캘로 고정한다. 남은 시간이 없으면 띄우지 않는다.
	 * limitMs 에 SIGKILL 로 끊고(SIGTERM 을 무시해도 끝난다), 같은 때에 울리는 시계와 겨뤄 그 때 실패로 끝낸다
	 * (끊긴 ps 의 출력을 다른 프로세스가 붙들어 execFile 이 돌아오지 않아도).
	 */
	async processes(limitMs = PS_LIMIT_MS) {
		if (!(limitMs > 0)) throw new Error('ps 를 기다릴 시간이 남지 않았다');
		const reading = execFileP('ps', PS_ARGS, {
			maxBuffer: 16 * 1024 * 1024,
			timeout: limitMs,
			killSignal: 'SIGKILL',
			env: { ...process.env, LC_ALL: 'C' }
		});
		// 시계가 이기면 읽기의 늦은 실패는 버린다
		reading.catch(() => undefined);
		let timer: NodeJS.Timeout | undefined;
		const late = new Promise<never>((_, fail) => {
			timer = setTimeout(() => fail(new Error(`ps 가 ${limitMs}ms 안에 답하지 않았다`)), limitMs);
		});
		try {
			const { stdout } = await Promise.race([reading, late]);
			return readProcessList(stdout, process.pid);
		} finally {
			clearTimeout(timer);
		}
	},
	spawnDriver: (port) => driverFromChild(spawn('safaridriver', ['--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'] })),
	signal: signalWith((pid, sig) => process.kill(pid, sig)),
	fetch: (url, init) => fetch(url, init),
	timeout: (ms) => AbortSignal.timeout(ms),
	freePort,
	now: () => Date.now(),
	sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
	exitFailure(lines) {
		writeSync(2, `Safari 시험이 정리를 끝내기 전에 끝났다:\n${lines.map((l) => `- ${l}`).join('\n')}\n`);
		// exit 듣기 안에서 바꾼 종료 코드를 Node 가 따른다(process.exit(0) 으로 끝나는 중이어도)
		process.exitCode = 1;
	},
	lock: portLock(SAFARI_LOCK_PORT),
	onExit: (fn) => void process.once('exit', fn),
	offExit: (fn) => void process.off('exit', fn)
};

/**
 * ps 를 한 번 읽는다. 부른 때에 기한(지금 + limitMs)을 정하고, ps 가 그 기한을 넘겨 답하면 그 답을 쓰지 않고 던진다.
 * ps 를 띄우는 데 걸린 시간과 호출자가 멈춰 있던 시간도 기한에 든다. 프로세스 목록은 언제나 이것으로 읽는다.
 */
export async function readWithin(host: Host, limitMs: number = PS_LIMIT_MS): Promise<ProcessInfo[]> {
	const deadline = host.now() + limitMs;
	const list = await host.processes(limitMs);
	if (host.now() > deadline) throw new Error(`ps 가 ${limitMs}ms 기한을 넘겨 답했다`);
	return list;
}

// ---------- 소유와 정리 ----------

/** 이 실행이 띄운 자동화 Safari 를 아는 정도 */
type Ownership =
	/** 세션을 아직 요청하지 않았다. 이 실행 때문에 뜬 Safari 는 없다 */
	| { state: 'not-requested' }
	/** 세션을 요청했고 아직 결과가 없다 */
	| { state: 'requesting' }
	/**
	 * 세션 뒤 목록에서 새로 보인 하나뿐인 자동화 Safari. 아직 증명하지 않았다. 프로세스 목록만으로는 그것이 이 세션의
	 * Safari 인지 알 수 없다(세션 답을 읽기 전에 이 세션의 Safari 가 끝나고 다른 도구의 것이 떴을 수 있다)
	 */
	| { state: 'candidate'; safari: ProcessInfo }
	/**
	 * 이 실행의 것임을 증명했다. 후보를 고른 뒤, 이 실행의 드라이버가 도는 동안 정리를 시작하기 전에 이 세션의 창 식별자를
	 * 받았다. 세션이 살아 있으니 그 Safari 는 세션 뒤 목록을 읽을 때도 떠 있었고, 그때 새로 보인 하나뿐인 후보가 그것이다
	 */
	| { state: 'confirmed'; safari: ProcessInfo }
	/** 증명하지 못했다. reason 은 세션이 열렸는데도 증명하지 못한 까닭이고, 세션이 실패했으면 null 이다 */
	| { state: 'unconfirmed'; reason: string | null };

/** 후보를 고른 뒤, 정리 전에 드라이버가 도는 동안 창 식별자를 받지 못해 증명하지 못한 까닭 */
const unanswered = (s: ProcessInfo): string =>
	`정리를 시작하기 전에, 이 실행의 드라이버가 도는 동안 이 세션의 창 식별자를 받지 못해, 세션을 연 뒤 새로 보인 자동화 Safari(pid ${s.pid}) 가 이 세션의 것인지 확인하지 못했다`;

/** pid 마다 다시 보는 명령 */
const checkHow = (list: readonly ProcessInfo[]): string => list.map((p) => `ps -p ${p.pid} -o lstart=,args=`).join(', ');
/** 증명하지 못한 자동화 Safari 를 알리는 말. 이 실행의 것이라고 하지 않고, 끄라고 하지 않는다 */
const notShown = (list: readonly ProcessInfo[]): string =>
	`자동화 Safari(pid ${pidsOf(list)}) 는 이 실행의 것으로 확인되지 않아 신호를 보내지 않았다. 다른 실행이나 다른 프로그램의 Safari 일 수 있다. ${checkHow(list)} 로 언제 떴는지 보고 ${MANUAL}대로 확인한다. 확실하지 않으면 그대로 둔다`;
/** 명령줄을 읽을 수 없어 무엇인지 가리지 못한 Safari 같은 줄을 알리는 말 */
const notReadable = (list: readonly ProcessInfo[]): string =>
	`Safari 나 safaridriver 로 보이는 프로세스(pid ${pidsOf(list)}) 는 명령줄을 읽을 수 없어 확인하지 못했고, 신호를 보내지 않았다. ${checkHow(list)} 로 다시 보고 ${MANUAL}대로 확인한다. 확실하지 않으면 그대로 둔다`;
/** 앱 경로는 보이지만 따로 선 --automation 이 없는 Safari 를 알리는 말. 쓰던 Safari 일 수도, 잘려 보이는 자동화 Safari 일 수도 있다 */
const notMarked = (list: readonly ProcessInfo[]): string =>
	`Safari(pid ${pidsOf(list)}) 는 쓰던 Safari 이거나 명령줄이 잘려 보이는 자동화 Safari 일 수 있어 신호를 보내지 않았다. ${checkHow(list)} 로 다시 보고 ${MANUAL}대로 확인한다. 확실하지 않으면 그대로 둔다`;
const cannotList = (error: unknown): string =>
	`떠 있는 자동화 Safari 를 확인하지 못했다(${describe(error)}). 신호를 보내지 않았다. ${MANUAL}대로 자동화 Safari 를 찾아 확인하고, 확실하지 않으면 그대로 둔다`;
/** 증명한 Safari 에만 쓰는 말 */
const ownLabel = (s: ProcessInfo): string => `이 실행이 띄운 자동화 Safari(pid ${s.pid}, 시작 ${s.startedAt})`;
/** 끄기 전에 손으로 볼 셋. 시험이 신원을 가리는 법과 같다: 첫 낱말의 실행 파일, 따로 선 --automation 낱말, 시작 시각 */
const identityCheck = (s: ProcessInfo): string =>
	`ps -p ${s.pid} -o lstart=,args= 로 보아 첫 낱말이 ${SAFARI_BINARY} 로 끝나고, --automation 이 따로 선 낱말로 있고, 시작 시각이 ${s.startedAt}`;
/** 증명한 Safari 가 남았을 때 끄는 법 */
const quitHint = (s: ProcessInfo): string =>
	`그 창에서 ⌘Q 로 끄거나, ${identityCheck(s)} 인지 본 뒤 kill ${s.pid} 로 끈다. 셋 가운데 하나라도 아니면 그대로 둔다`;
/** 증명했지만 지금은 신원을 확인하지 못했을 때. 확인되면 끄고 아니면 둔다 */
const recheckHint = (s: ProcessInfo): string => `${identityCheck(s)} 이면 끄고(⌘Q 또는 kill ${s.pid}), 아니면 그대로 둔다`;

/** 증명한 Safari 를 다시 본 결과. 확인하지 못했으면 알릴 까닭(Error) */
type Look = 'gone' | 'same' | Error;

/** 신원을 확인하지 못했을 때의 말. sent 는 이미 보낸 신호(없으면 null) */
function unconfirmed(safari: ProcessInfo, sent: NodeJS.Signals | null, why: string): Error {
	const did =
		sent === null
			? '신호를 보내지 않았다'
			: sent === 'SIGTERM'
				? 'SIGTERM 을 보냈고, 그 뒤 다음 신호를 보내지 않았다'
				: `${sent} 을 보낸 뒤 더 보내지 않았다`;
	return new Error(`${ownLabel(safari)} 의 신원을 확인하지 못해(${why}) ${did}. ${recheckHint(safari)}`);
}

/**
 * 증명한 Safari 를 지금 한 번 본다. 이 확인은 제 기한(PS_LIMIT_MS)을 갖고, 늦은 답은 쓰지 않는다.
 * 신호는 이 결과가 same 일 때만, 이 결과를 받은 바로 그 동기 흐름 안에서 보낸다(사이에 await 가 없다).
 */
async function check(host: Host, safari: ProcessInfo, sent: NodeJS.Signals | null): Promise<Look> {
	let list: ProcessInfo[];
	try {
		list = await readWithin(host);
	} catch (error) {
		return unconfirmed(safari, sent, `다시 확인하지 못했다: ${describe(error)}`);
	}
	const state = presence(list, safari);
	return state === 'unknown' ? unconfirmed(safari, sent, '같은 시작 시각의 그 pid 에 자동화 표시가 보이지 않는다') : state;
}

/**
 * 신호 뒤 기한까지 내려가기를 기다린다. 끝나는 Safari 는 잠깐 읽히지 않을 수 있어 실패나 unknown 에 멈추지 않는다.
 * 기한 안에 제때 온 읽기가 gone 이면 true 다. 그 밖에 본 것은 무엇도 다음 신호의 근거가 되지 않는다.
 * ps 에는 기한까지 남은 시간만 준다.
 */
async function waitGone(host: Host, safari: ProcessInfo, ms: number): Promise<boolean> {
	const deadline = host.now() + ms;
	for (;;) {
		const left = deadline - host.now();
		if (left <= 0) return false;
		const list = await readWithin(host, left).catch(() => null);
		if (list !== null && presence(list, safari) === 'gone') return true;
		const rest = deadline - host.now();
		if (rest <= 0) return false;
		await host.sleep(Math.min(POLL_MS, rest));
	}
}

function sendTo(host: Host, safari: ProcessInfo, sig: NodeJS.Signals): void {
	try {
		host.signal(safari.pid, sig);
	} catch (error) {
		throw new Error(`${ownLabel(safari)} 에 ${sig} 을 보내지 못했다: ${describe(error)}. ${quitHint(safari)}`, { cause: error });
	}
}

/**
 * 증명한 자동화 Safari 를 내린다. 신호마다 바로 앞에서 새로 확인하고, 그 결과가 같은 Safari 일 때만 그 자리에서 보낸다.
 * 내려갔으면(또는 pid 를 다른 프로세스가 받았으면) 더 보내지 않는다. 확인하지 못하거나, 신호가 실패하거나, SIGKILL 뒤에도
 * 남으면 던진다.
 */
async function stopSafari(host: Host, safari: ProcessInfo): Promise<void> {
	const fresh = await check(host, safari, null);
	if (fresh === 'gone') return;
	if (fresh instanceof Error) throw fresh;
	sendTo(host, safari, 'SIGTERM');
	if (await waitGone(host, safari, QUIT_LIMIT_MS)) return;
	const afterTerm = await check(host, safari, 'SIGTERM');
	if (afterTerm === 'gone') return;
	if (afterTerm instanceof Error) throw afterTerm;
	sendTo(host, safari, 'SIGKILL');
	if (await waitGone(host, safari, KILL_LIMIT_MS)) return;
	// 알릴 말을 정하려고만 본다. 이 결과로 신호를 보내지 않는다. 제때 내려간 것을 보았으면 성공이다
	const final = await check(host, safari, 'SIGKILL');
	if (final === 'gone') return;
	if (final instanceof Error) throw final;
	throw new Error(`${ownLabel(safari)} 가 SIGKILL 뒤에도 내려가지 않았다. ${quitHint(safari)}`);
}

/** 기한까지 cond 를 본다. 마지막 확인은 기한에 닿은 뒤에 한다. 기한 안에 참이 되면 true */
async function waitUntil(host: Host, cond: () => boolean, ms: number): Promise<boolean> {
	const deadline = host.now() + ms;
	for (;;) {
		if (cond()) return true;
		if (host.now() >= deadline) return false;
		await host.sleep(POLL_MS);
	}
}

/** 이 실행이 띄운 드라이버. startedAt 은 요청 바로 앞의 목록에서 읽은 시작 시각이고, 읽기 전이면 null 이다 */
type DriverInfo = { pid: string; port: number; startedAt: string | null };

/**
 * 남은 드라이버를 끄기 전에 볼 것. pid 만으로는 그 사이 다른 프로그램이 받았을 수 있어, 명령(포트)과 시작 시각으로
 * 이 실행의 드라이버인지 본 뒤에만 끄게 한다. 시작 시각을 읽지 못했으면 그렇다고 말하고 포트로 본다.
 */
function driverHint(d: DriverInfo): string {
	const look = `ps -p ${d.pid} -o lstart=,args= 로 safaridriver --port ${d.port}`;
	const then = `인지 본 뒤에만 kill ${d.pid} 로 끈다. 확실하지 않으면 그대로 둔다`;
	return d.startedAt === null
		? `이 실행은 그 드라이버의 시작 시각을 읽지 못했다. ${look} ${then}`
		: `${look} 이고 시작 시각이 ${d.startedAt} ${then}`;
}

/** 드라이버에 신호를 보낸다. 보내지 못하면 끄기 전에 볼 것을 붙여 던진다 */
function killDriver(driver: DriverProcess, info: DriverInfo, sig: NodeJS.Signals): void {
	try {
		driver.kill(sig);
	} catch (error) {
		throw new Error(`${describe(error)}. ${driverHint(info)}`, { cause: error });
	}
}

/** 이 실행이 띄운 드라이버를 내린다. 신호를 보내지 못하거나 SIGKILL 뒤에도 남으면 던진다. 뜬 뒤 낸 오류는 Run 이 따로 모은다 */
async function stopDriver(host: Host, driver: DriverProcess, info: DriverInfo): Promise<void> {
	if (!driver.exited()) {
		killDriver(driver, info, 'SIGTERM');
		if (!(await waitUntil(host, () => driver.exited(), QUIT_LIMIT_MS))) {
			killDriver(driver, info, 'SIGKILL');
			if (!(await waitUntil(host, () => driver.exited(), KILL_LIMIT_MS)))
				throw new Error(`safaridriver(pid ${info.pid}) 가 SIGKILL 뒤에도 내려가지 않았다. ${driverHint(info)}`);
		}
	}
}

/**
 * 증명하지 못했을 때 알릴 말. 지금 떠 있는 자동화 Safari, 명령줄을 읽을 수 없는 Safari 같은 줄, 앱 경로는 보이지만
 * 따로 선 --automation 이 없는 Safari 를 이 실행의 것이라고 하지 않고 pid 와 확인하는 법과 함께 알린다. 셋 다 없을 때만
 * "없다" 고 한다. 알릴 것이 없으면 null
 */
function unprovenReport(reason: string | null, list: readonly ProcessInfo[] | Error): string | null {
	if (list instanceof Error) return [reason, cannotList(list)].filter((p) => p !== null).join('. ');
	const leftover = list.filter(isAutomationSafari);
	const unreadable = list.filter(isUnreadable);
	const unmarked = list.filter((p) => isSafari(p) && !isAutomationSafari(p));
	if (leftover.length === 0 && unreadable.length === 0 && unmarked.length === 0)
		return reason === null ? null : `${reason}. 떠 있는 자동화 Safari 는 없다`;
	const parts = [
		...(reason === null ? [] : [reason]),
		...(leftover.length > 0 ? [notShown(leftover)] : []),
		...(unreadable.length > 0 ? [notReadable(unreadable)] : []),
		...(unmarked.length > 0 ? [notMarked(unmarked)] : [])
	];
	return parts.join('. ');
}

/** 한 실행이 가진 것(잠금, 드라이버, 소유)과 그것을 놓는 법. 정리는 한 번만 돈다 */
class Run {
	readonly #host: Host;
	#driver: DriverProcess | null = null;
	#driverInfo: DriverInfo | null = null;
	#own: Ownership = { state: 'not-requested' };
	#closing = false;
	#stopped: Promise<void> | null = null;
	/**
	 * 이 실행의 실패를 모으는 목록 하나. 실패는 나는 때에 넣는다(드라이버 정리, Safari 정리, 세션 닫기, 잠금 놓기).
	 * stop() 은 이것으로 던지고, 정리가 끝나기 전에 프로세스가 끝나면 훅이 이것을 알린다
	 */
	readonly #errors: unknown[] = [];
	readonly #onExit = (): void => this.#exitReport();

	constructor(host: Host) {
		this.#host = host;
	}

	/** 드라이버를 띄운 뒤에 부른다. 그 전에 프로세스가 끝나면 잠금은 운영체제가 놓는다(잠금 포트는 프로세스와 함께 닫힌다) */
	attach(driver: DriverProcess, port: number): void {
		this.#driver = driver;
		this.#driverInfo = { pid: String(driver.pid), port, startedAt: null };
		this.#host.onExit(this.#onExit);
	}

	/** 이 실행의 드라이버가 처음 보인 목록(요청 바로 앞)에서 그 시작 시각을 적는다 */
	driverSeen(list: readonly ProcessInfo[]): void {
		const info = this.#driverInfo;
		const row = list.find((p) => String(p.pid) === info?.pid);
		if (info !== null && info.startedAt === null && row !== undefined) info.startedAt = row.startedAt;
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
		// 핸들이 끝났는지는 세션 뒤 목록을 읽은 다음에 본다
		const driver = this.#driver;
		const claim = claimAutomationSafari(before, after, { pid: driver?.pid, exited: driver?.exited() ?? true });
		if (claim.owned !== null) this.#own = { state: 'candidate', safari: claim.owned };
		else
			this.#own = {
				state: 'unconfirmed',
				reason: claim.unclear ?? '세션을 열었는데 그 사이 새로 뜬 자동화 Safari 를 찾지 못했다'
			};
	}

	/**
	 * 이 세션으로 창을 물어 창 식별자를 받았다. 그 답을 받은 때 이 실행의 드라이버가 아직 돌고 정리를 시작하지 않았으면
	 * 후보를 증명한 것으로 둔다. 드라이버가 도는 동안은 그 포트를 다른 프로그램이 받지 못하므로 그 답은 이 세션의 것이다
	 */
	sessionAnswered(): void {
		const own = this.#own;
		const driver = this.#driver;
		if (own.state !== 'candidate' || this.#closing || driver === null || driver.exited()) return;
		this.#own = { state: 'confirmed', safari: own.safari };
	}

	/** 정리를 시작했다. 그 뒤에는 증명하지 않는다 */
	closing(): void {
		this.#closing = true;
	}

	/** 증명하지 못한 까닭. 증명했거나 세션을 아직 요청하지 않았으면 null */
	#unprovenReason(): string | null {
		const own = this.#own;
		if (own.state === 'candidate') return unanswered(own.safari);
		if (own.state === 'unconfirmed') return own.reason;
		return null;
	}

	/** 정리 밖에서 난 실패(세션 닫기 등)를 넣는다 */
	fail(error: unknown): void {
		this.#errors.push(error);
	}

	/** 드라이버가 뜬 뒤 신호 밖에서 낸 오류. 메모리에서 읽기만 한다(ps 를 읽지 않는다). 없으면 null */
	#driverFaults(): Error | null {
		const driver = this.#driver;
		const faults = driver?.faults() ?? [];
		if (driver === null || faults.length === 0) return null;
		return new Error(`safaridriver(pid ${String(driver.pid)}) 에서 오류가 났다: ${faults.map(describe).join(' / ')}`);
	}

	/** 드라이버와 증명한 Safari 를 저마다 끝까지 내리고, 마지막에 잠금을 놓는다. 그때까지 모은 실패를 한 번 던진다 */
	stop(): Promise<void> {
		return (this.#stopped ??= this.#stop());
	}

	async #stop(): Promise<void> {
		const host = this.#host;
		const errors = this.#errors;
		const driver = this.#driver;
		const info = this.#driverInfo;
		if (driver !== null && info !== null) await stopDriver(host, driver, info).catch((e: unknown) => errors.push(e));
		await this.#stopSafari().catch((e: unknown) => errors.push(e));
		// 드라이버 오류는 앞의 정리가 어디서 실패했든 모두 넣는다. 넣은 뒤 같은 동기 흐름에서 훅을 떼어 두 번 알리지 않는다
		const faults = this.#driverFaults();
		if (faults !== null) errors.push(faults);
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
		const report = unprovenReport(this.#unprovenReason(), await readWithin(this.#host).catch(asError));
		if (report !== null) throw new Error(report);
	}

	// 정리가 끝나기 전에 프로세스가 끝날 때만 돈다. 보통은 afterAll 의 quit() 이 정리하고 이 훅을 뗀다.
	// 알리기만 한다. Safari 에 신호를 보내지 않고, ps 를 읽지 않고, 기다리지 않는다. 이 실행의 드라이버에만 자식 핸들로
	// SIGTERM 하나를 보낸다. 알릴 것은 표준 오류에 동기로 쓰고 종료 코드를 1 로 둔다.
	#exitReport(): void {
		const host = this.#host;
		const lines = this.#errors.map(describe);
		const faults = this.#driverFaults();
		if (faults !== null) lines.push(faults.message);
		const driver = this.#driver;
		const info = this.#driverInfo;
		if (driver !== null && info !== null && !driver.exited()) {
			try {
				killDriver(driver, info, 'SIGTERM');
				if (!driver.exited())
					lines.push(`safaridriver(pid ${info.pid}) 에 SIGTERM 을 보냈지만 내려갔는지 확인하지 못했다. ${driverHint(info)}`);
			} catch (error) {
				lines.push(describe(error));
			}
		}
		const own = this.#own;
		if (own.state === 'confirmed') lines.push(`${ownLabel(own.safari)} 를 끄지 않고 끝났다. ${recheckHint(own.safari)}`);
		else if (own.state !== 'not-requested') {
			const why = own.state === 'requesting' ? '세션을 요청하는 중에 끝났다' : (this.#unprovenReason() ?? '세션을 열지 못했다');
			lines.push(
				`${why}. 떠 있는 자동화 Safari 를 보지 않았다. 어떤 Safari 에도 신호를 보내지 않았다. ${MANUAL}대로 자동화 Safari 를 찾아 확인하고, 이 실행의 것인지 알 수 없으면 그대로 둔다`
			);
		}
		// 잠금을 놓는다. 놓지 못하면 알리고 실패로 끝낸다. 프로세스가 끝나면 운영체제가 놓는다
		try {
			host.lock.release();
		} catch (error) {
			lines.push(`잠금을 놓지 못했다(${describe(error)}). 프로세스가 끝나면 운영체제가 놓는다`);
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
	#quitting: Promise<void> | null = null;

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
			const reason = refuseToStart(await readWithin(host));
			if (reason !== null) throw new Error(reason);

			const port = await host.freePort();
			const driver = host.spawnDriver(port);
			run.attach(driver, port);
			await driver.spawned();
			const base = `http://127.0.0.1:${port}`;
			await waitReady(host, base, driver);

			// 요청 바로 앞의 목록. 그 사이 다른 Safari 나 드라이버가 떴으면 요청하지 않는다
			const before = await readWithin(host);
			run.driverSeen(before);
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
			run.sessionOpened(before, await readWithin(host).catch(asError));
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

	/** 지금 창의 식별자. 세션 뒤 처음 받은 창 식별자가 후보 Safari 를 증명한다(Run.sessionAnswered) */
	async handle(): Promise<string> {
		const h = await this.#cmd('GET', '/window');
		if (typeof h !== 'string' || h === '') throw new Error('창 식별자가 빈 글이 아닌 글이 아니다');
		this.#run.sessionAnswered();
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

	/**
	 * 세션을 닫고 이 실행이 가진 것을 내린다. 세션 닫기가 실패해도 정리는 끝까지 하고 실패를 모아 알린다.
	 * 세션 닫기를 포함해 한 번만 돈다. 다시 부르면 처음 부름의 약속을 그대로 돌려준다
	 */
	quit(): Promise<void> {
		return (this.#quitting ??= this.#quit());
	}

	async #quit(): Promise<void> {
		// 정리를 시작하면 그 뒤에 오는 답으로는 증명하지 않는다
		this.#run.closing();
		try {
			await this.#cmd('DELETE', '');
		} catch (e) {
			// 실패는 실행의 목록에 곧바로 넣는다. 정리 도중 프로세스가 끝나도 훅이 알린다
			this.#run.fail(e);
		}
		await this.#run.stop();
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
	// W3C 의 답은 언제나 value 를 싣는다. 없으면 WebDriver 가 아닌 것이 답했다(드라이버가 끝나고 다른 프로그램이 그 포트를 받았다)
	if (value === undefined) throw new Error(`${method} ${path}: WebDriver 의 답이 아니다(value 가 없다) ${text.slice(0, 200)}`);
	return value;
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
