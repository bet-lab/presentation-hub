import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { freePort } from '../helpers/hub.ts';

// safaridriver 를 띄우고 W3C WebDriver 의 HTTP 창구만으로 실제 Safari 를 움직인다.
// Safari 는 한 번에 자동화 세션 하나만 연다. 시험은 세션 하나를 열고 끝에 quit() 로 세션과 드라이버를 함께 닫는다.
//
// 세션은 자동화 전용 Safari(--automation 으로 뜬 것)에서 돈다. 이 Safari 는 세션을 닫아도 내려가지 않고 남는다.
// 그래서 시작하기 전에 떠 있는 Safari 와 safaridriver 를 보고, 하나라도 있으면 건드리지 않고 까닭을 적어 멈춘다.
// 쓰던 Safari 는 끄고 돌린다. 끝낼 때(실패해도) 이 시험이 띄운 safaridriver 와, 시작한 뒤에 새로 생긴 자동화 Safari 만
// pid 로 내린다.

// W3C 의 요소 식별자 키
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const START_LIMIT_MS = 15_000;
const QUIT_LIMIT_MS = 5_000;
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
	ArrowLeft: '',
	ArrowUp: '',
	ArrowRight: '',
	ArrowDown: '',
	Space: ''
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

export type SafariProcess = { pid: number; automation: boolean };
export type Processes = { safari: SafariProcess[]; drivers: number[] };

// Safari 본체의 실행 파일. 확장(…/Extensions/…/MacOS/…)과 도움 프로세스는 다른 경로다
const SAFARI_BINARY = /\/Safari\.app\/Contents\/MacOS\/Safari(?:\s|$)/;
const DRIVER_BINARY = /(?:^|\/)safaridriver(?:\s|$)/;

/** `ps -axww -o pid=,args=` 의 출력에서 Safari 본체와 safaridriver 를 고른다 */
export function parseProcesses(ps: string): Processes {
	const out: Processes = { safari: [], drivers: [] };
	for (const line of ps.split('\n')) {
		const m = /^\s*(\d+)\s+(.*)$/.exec(line);
		if (m?.[1] === undefined || m[2] === undefined) continue;
		const pid = Number(m[1]);
		const args = m[2];
		if (SAFARI_BINARY.test(args)) out.safari.push({ pid, automation: /\s--automation(?:\s|$)/.test(args) });
		else if (DRIVER_BINARY.test(args.split(/\s/, 1)[0] ?? '')) out.drivers.push(pid);
	}
	return out;
}

/** 시작하면 안 되는 까닭. 없으면 null 이다. 이 시험이 띄우지 않은 Safari 와 드라이버는 건드리지 않는다 */
export function refuseToStart(p: Processes): string | null {
	const everyday = p.safari.filter((s) => !s.automation).map((s) => s.pid);
	if (everyday.length > 0)
		return `쓰던 Safari 가 떠 있다(pid ${everyday.join(', ')}). 이 시험은 그 Safari 를 건드리지 않는다. Safari 를 끄고 다시 돌린다`;
	const leftover = p.safari.filter((s) => s.automation).map((s) => s.pid);
	if (leftover.length > 0)
		return `이 시험이 띄우지 않은 자동화 Safari 가 떠 있다(pid ${leftover.join(', ')}). 그 Safari 를 끄고 다시 돌린다`;
	if (p.drivers.length > 0)
		return `다른 safaridriver 가 돌고 있다(pid ${p.drivers.join(', ')}). 자동화 세션은 한 번에 하나다`;
	return null;
}

/** 시작한 뒤에 새로 생긴 자동화 Safari. before 는 시작하기 전에 떠 있던 Safari 의 pid 다 */
export function ownedAutomationSafari(before: readonly number[], after: Processes): number[] {
	return after.safari.filter((s) => s.automation && !before.includes(s.pid)).map((s) => s.pid);
}

const execFileP = promisify(execFile);
const PS_ARGS = ['-axww', '-o', 'pid=,args='];

async function processes(): Promise<Processes> {
	return parseProcesses((await execFileP('ps', PS_ARGS, { maxBuffer: 16 * 1024 * 1024 })).stdout);
}

function processesSync(): Processes {
	try {
		return parseProcesses(execFileSync('ps', PS_ARGS, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
	} catch {
		return { safari: [], drivers: [] };
	}
}

function signal(pid: number, sig: NodeJS.Signals): void {
	try {
		process.kill(pid, sig);
	} catch {
		// 이미 내려갔다
	}
}

// ---------- WebDriver ----------

type W3CError = { error: string; message: string };

function isW3CError(x: unknown): x is W3CError {
	return typeof x === 'object' && x !== null && 'error' in x && typeof x.error === 'string' && 'message' in x;
}

export type WindowRect = { x: number; y: number; width: number; height: number };

export class WebDriver {
	readonly #base: string;
	readonly #session: string;
	readonly #caps: Record<string, unknown>;
	readonly #stop: () => Promise<void>;

	private constructor(base: string, session: string, caps: Record<string, unknown>, stop: () => Promise<void>) {
		this.#base = base;
		this.#session = session;
		this.#caps = caps;
		this.#stop = stop;
	}

	/**
	 * safaridriver 를 빈 포트에 띄우고 새 세션을 연다. 떠 있는 Safari 나 다른 safaridriver 가 있으면 시작하지 않는다.
	 * 세션을 열지 못하면 띄운 드라이버와 새로 생긴 자동화 Safari 를 내리고 까닭을 적어 던진다.
	 */
	static async start(): Promise<WebDriver> {
		const now = await processes();
		const reason = refuseToStart(now);
		if (reason !== null) throw new Error(reason);
		const before = now.safari.map((s) => s.pid);

		const port = await freePort();
		const driver = spawn('safaridriver', ['--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
		let stderr = '';
		driver.stderr?.setEncoding('utf8').on('data', (s: string) => (stderr += s));
		// 띄우지 못한 것(명령이 없는 기기 등)은 오류 글로 남긴다
		driver.once('error', (e) => (stderr += `${e.message}\n`));

		// 시험 프로세스가 도중에 끝나도 이 시험이 띄운 것이 남지 않게 한다
		const killOnExit = (): void => {
			if (driver.pid !== undefined) signal(driver.pid, 'SIGKILL');
			for (const pid of ownedAutomationSafari(before, processesSync())) signal(pid, 'SIGTERM');
		};
		process.once('exit', killOnExit);
		let stopped: Promise<void> | null = null;
		const stop = (): Promise<void> =>
			(stopped ??= (async () => {
				try {
					await stopDriver(driver);
				} finally {
					await stopAutomationSafari(before);
					process.off('exit', killOnExit);
				}
			})());

		const base = `http://127.0.0.1:${port}`;
		try {
			await waitReady(base, driver, () => stderr);
			let value: unknown;
			try {
				value = await call(base, 'POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
			} catch (e) {
				throw new Error(
					`Safari 자동화 세션을 열지 못했다. 원격 자동화가 꺼져 있으면 'sudo safaridriver --enable' 을 한 번 돌린다: ${String(e)}`,
					{ cause: e }
				);
			}
			if (
				typeof value !== 'object' ||
				value === null ||
				!('sessionId' in value) ||
				typeof value.sessionId !== 'string' ||
				!('capabilities' in value) ||
				typeof value.capabilities !== 'object' ||
				value.capabilities === null
			)
				throw new Error(`세션 답의 꼴이 다르다: ${JSON.stringify(value)}`);
			return new WebDriver(base, value.sessionId, { ...value.capabilities }, stop);
		} catch (e) {
			await stop();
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

	/** 세션을 닫고 드라이버와 이 시험이 띄운 자동화 Safari 를 내린다. 세션 닫기가 실패해도 둘 다 내린다 */
	async quit(): Promise<void> {
		try {
			await this.#cmd('DELETE', '');
		} finally {
			await this.#stop();
		}
	}

	#cmd(method: string, path: string, body?: unknown): Promise<unknown> {
		return call(this.#base, method, `/session/${this.#session}${path}`, body);
	}
}

async function call(base: string, method: string, path: string, body?: unknown): Promise<unknown> {
	const res = await fetch(base + path, {
		method,
		headers: body === undefined ? undefined : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(commandLimit(method, path))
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

/** 드라이버가 /status 에 답할 때까지 기다린다. 그 전에 프로세스가 끝나면 stderr 를 실어 던진다 */
async function waitReady(base: string, driver: ChildProcess, stderr: () => string): Promise<void> {
	const until = Date.now() + START_LIMIT_MS;
	while (Date.now() < until) {
		await new Promise((r) => setTimeout(r, 100));
		if (driver.exitCode !== null || driver.signalCode !== null || driver.pid === undefined)
			throw new Error(
				`safaridriver 가 돌지 않는다(${driver.exitCode ?? driver.signalCode ?? '띄우지 못함'}): ${stderr().trim()}`
			);
		try {
			const res = await fetch(`${base}/status`, { signal: AbortSignal.timeout(Math.max(until - Date.now(), 1)) });
			if (res.ok) return;
		} catch {
			// 아직 듣지 않는다
		}
	}
	throw new Error(`safaridriver 가 ${START_LIMIT_MS}ms 안에 답하지 않았다: ${stderr().trim()}`);
}

/** 이 시험이 띄운 드라이버를 내린다. 시간 안에 내려가지 않으면 SIGKILL 한다 */
async function stopDriver(driver: ChildProcess): Promise<void> {
	if (driver.exitCode !== null || driver.signalCode !== null || driver.pid === undefined) return;
	const exited = once(driver, 'exit');
	driver.kill('SIGTERM');
	const timer = setTimeout(() => driver.kill('SIGKILL'), QUIT_LIMIT_MS);
	try {
		await exited;
	} finally {
		clearTimeout(timer);
	}
}

/** 시작한 뒤에 새로 생긴 자동화 Safari 를 SIGTERM 으로 내리고, 시간 안에 내려가지 않은 것은 SIGKILL 한다 */
async function stopAutomationSafari(before: readonly number[]): Promise<void> {
	const pids = ownedAutomationSafari(before, await processes());
	for (const pid of pids) signal(pid, 'SIGTERM');
	let left = pids;
	const until = Date.now() + QUIT_LIMIT_MS;
	while (left.length > 0 && Date.now() < until) {
		await new Promise((r) => setTimeout(r, 100));
		const alive = (await processes()).safari.map((s) => s.pid);
		left = left.filter((pid) => alive.includes(pid));
	}
	for (const pid of left) signal(pid, 'SIGKILL');
}
