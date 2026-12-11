import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { promisify } from 'node:util';

// safaridriver 를 띄우고 W3C WebDriver 의 HTTP 창구만으로 실제 Safari 를 움직인다.
// Safari 는 한 번에 자동화 세션 하나만 연다. 시험은 세션 하나를 열고 끝에 quit() 로 세션과 드라이버를 함께 닫는다.
//
// 세션은 자동화 전용 Safari(--automation 으로 뜬 것)에서 돈다. 이 Safari 는 세션을 닫아도 내려가지 않고 남아, 다음 세션이
// 새로 띄우는 대신 그것을 다시 쓰기도 한다. 그래서 세션이 어느 자동화 Safari 에서 돌았는지 가릴 수 없다. 다른 세션이 없을
// 때만 시작하고(다른 safaridriver 가 돌면 시작하지 않는다), 끝낼 때 드라이버와 함께 자동화 Safari 를 모두 내린다.
// 사용자가 띄운 Safari(--automation 이 없는 것)는 건드리지 않는다.

// W3C 의 요소 식별자 키
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const START_LIMIT_MS = 15_000;
const QUIT_LIMIT_MS = 5_000;
// WebDriver 명령 하나에 답을 기다리는 시간. 명령 하나가 기다리는 가장 긴 일은 세션을 열 때 Safari 를 띄우는 것과
// navigate 의 페이지 불러오기로, 보통 몇 초다. 시험의 스크립트는 모두 바로 값을 돌려주고(execute/sync), 시험이 기다리는
// 가장 긴 것(발표자 연결을 30 초 동안 보기, 문서가 뜨기를 15 초까지 기다리기)은 짧은 명령을 되풀이하는 것이지 명령 하나가
// 아니다. 그래서 그보다 넉넉히 60 초로 둔다. 이 시간이 지나도 답이 없으면 Safari 나 드라이버가 멈춘 것으로 보고 실패한다.
export const COMMAND_LIMIT_MS = 60_000;
// 세션을 여는 POST /session 만 따로 둔다. 이 Mac 에서 처음 자동화할 때 macOS 가 원격 자동화를 허락할지 묻는 창을 띄우고,
// 사람이 답할 때까지 이 요청이 돌아오지 않는다. 그래서 60 초보다 길게 3 분을 준다. vitest.config.ts 의 safari
// 프로젝트가 시험에 주는 5 분보다는 짧아, 끝내 답이 없으면 시험의 시간 초과가 아니라 이 요청의 실패로 알린다.
export const SESSION_LIMIT_MS = 180_000;

// 명령 하나에 답을 기다리는 시간
export function commandLimit(method: string, path: string): number {
	return method === 'POST' && path === '/session' ? SESSION_LIMIT_MS : COMMAND_LIMIT_MS;
}
// 자동화 전용 Safari 의 명령줄(pgrep -f 의 정규식)
const AUTOMATION_SAFARI = String.raw`Safari\.app/Contents/MacOS/Safari .*--automation`;

const execFileP = promisify(execFile);

// KeyboardEvent.code 이름을 WebDriver 의 키 값으로 바꾼다. 글자 키(KeyA–KeyZ)는 소문자 글자다.
// 특수 키의 값은 W3C WebDriver 키 표의 사용자 영역 문자(U+E000–)다. 보이지 않는 글자라 \u 로 적는다.
const SPECIAL_KEYS: Readonly<Record<string, string>> = {
	ArrowLeft: '\uE012',
	ArrowUp: '\uE013',
	ArrowRight: '\uE014',
	ArrowDown: '\uE015',
	Home: '\uE011',
	End: '\uE010',
	PageUp: '\uE00E',
	PageDown: '\uE00F',
	Space: '\uE00D'
};

function keyValue(code: string): string {
	const special = SPECIAL_KEYS[code];
	if (special) return special;
	const letter = /^Key([A-Z])$/.exec(code);
	if (letter) return letter[1]!.toLowerCase();
	throw new Error(`보낼 수 없는 키다: ${code}`);
}

type W3CError = { error: string; message: string };

function isW3CError(x: unknown): x is W3CError {
	return typeof x === 'object' && x !== null && typeof (x as W3CError).error === 'string';
}

export class WebDriver {
	readonly #base: string;
	readonly #driver: ChildProcess;
	readonly #session: string;
	readonly #caps: Record<string, unknown>;
	readonly #killOnExit: () => void;

	private constructor(
		base: string,
		driver: ChildProcess,
		session: string,
		caps: Record<string, unknown>,
		killOnExit: () => void
	) {
		this.#base = base;
		this.#driver = driver;
		this.#session = session;
		this.#caps = caps;
		this.#killOnExit = killOnExit;
	}

	// safaridriver 를 port(없으면 빈 포트)에 띄우고 새 세션을 연다. 다른 safaridriver 가 돌고 있으면 시작하지 않는다.
	// 세션을 열지 못하면 드라이버와 자동화 Safari 를 내리고 W3C 오류를 던진다.
	static async start(port?: number): Promise<WebDriver> {
		const others = await pgrep('-x', 'safaridriver');
		if (others.length > 0) throw new Error(`다른 safaridriver 가 돌고 있다(pid ${others.join(', ')}). 세션은 한 번에 하나다`);
		const p = port ?? (await freePort());
		const driver = spawn('safaridriver', ['--port', String(p)], { stdio: ['ignore', 'ignore', 'pipe'] });
		let stderr = '';
		driver.stderr?.setEncoding('utf8').on('data', (s: string) => (stderr += s));
		// 띄우지 못한 것(명령이 없는 기기 등)은 오류 글로 남긴다
		driver.once('error', (e) => (stderr += `${e.message}\n`));
		// 시험이 도중에 죽어도 드라이버와 자동화 Safari 가 남지 않게 한다
		const killOnExit = () => {
			driver.kill('SIGKILL');
			for (const pid of pgrepSync('-f', AUTOMATION_SAFARI)) signal(pid, 'SIGTERM');
		};
		process.once('exit', killOnExit);

		const base = `http://127.0.0.1:${p}`;
		try {
			await waitReady(base, driver, () => stderr);
			const res = await call(base, 'POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
			const value = res as { sessionId: string; capabilities: Record<string, unknown> };
			return new WebDriver(base, driver, value.sessionId, value.capabilities, killOnExit);
		} catch (e) {
			await stopAll(driver, killOnExit);
			throw e;
		}
	}

	capabilities(): Record<string, unknown> {
		return this.#caps;
	}

	async navigate(url: string): Promise<void> {
		await this.#cmd('POST', '/url', { url });
	}

	// fn 은 함수 본문이다(arguments[0]… 로 args 를 읽는다). 약속을 돌려주면 W3C 대로 그 값을 기다린다.
	async execute<T>(fn: string, ...args: unknown[]): Promise<T> {
		return (await this.#cmd('POST', '/execute/sync', { script: fn, args })) as T;
	}

	// 키마다 누르고 떼는 동작을 Actions API 로 차례로 보낸다. codes 는 KeyboardEvent.code 이름이다.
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

	// selector 가 '/' 로 시작하면 XPath, 아니면 CSS 선택자다. 요소의 가운데를 누른다(W3C Element Click).
	async click(selector: string): Promise<void> {
		const using = selector.startsWith('/') ? 'xpath' : 'css selector';
		const found = (await this.#cmd('POST', '/element', { using, value: selector })) as Record<string, string>;
		const id = found[ELEMENT];
		if (!id) throw new Error(`요소 식별자가 없다: ${selector}`);
		await this.#cmd('POST', `/element/${id}/click`, {});
	}

	// 지금 창의 보이는 영역을 PNG 로 찍는다. 픽셀 크기는 기기 배율을 따른다.
	async screenshot(): Promise<Buffer> {
		return Buffer.from((await this.#cmd('GET', '/screenshot')) as string, 'base64');
	}

	async handles(): Promise<string[]> {
		return (await this.#cmd('GET', '/window/handles')) as string[];
	}

	async handle(): Promise<string> {
		return (await this.#cmd('GET', '/window')) as string;
	}

	async switchTo(handle: string): Promise<void> {
		await this.#cmd('POST', '/window', { handle });
	}

	// 지금 창(탭)을 닫는다. 그 뒤에는 남은 창으로 switchTo 해야 한다.
	async closeWindow(): Promise<void> {
		await this.#cmd('DELETE', '/window');
	}

	async refresh(): Promise<void> {
		await this.#cmd('POST', '/refresh', {});
	}

	// 세션을 닫고 드라이버와 자동화 Safari 를 내린다. 세션 닫기가 실패해도 둘 다 내린다.
	async quit(): Promise<void> {
		try {
			await this.#cmd('DELETE', '');
		} finally {
			await stopAll(this.#driver, this.#killOnExit);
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
	let parsed: { value?: unknown };
	try {
		parsed = JSON.parse(text) as { value?: unknown };
	} catch {
		throw new Error(`${method} ${path}: JSON 이 아닌 답(${res.status}) ${text.slice(0, 200)}`);
	}
	if (!res.ok || isW3CError(parsed.value)) {
		const v = parsed.value;
		throw new Error(isW3CError(v) ? `${v.error}: ${v.message}` : `${method} ${path}: HTTP ${res.status}`);
	}
	return parsed.value ?? null;
}

// 드라이버가 /status 에 답할 때까지 기다린다. 그 전에 프로세스가 끝나면 stderr 를 실어 던진다.
async function waitReady(base: string, driver: ChildProcess, stderr: () => string): Promise<void> {
	const until = Date.now() + START_LIMIT_MS;
	while (Date.now() < until) {
		await new Promise((r) => setTimeout(r, 100));
		if (driver.exitCode !== null || driver.signalCode !== null || driver.pid === undefined)
			throw new Error(`safaridriver 가 돌지 않는다(${driver.exitCode ?? driver.signalCode ?? '띄우지 못함'}): ${stderr().trim()}`);
		try {
			// 물음 하나도 시작을 기다리는 남은 시간을 넘기지 않는다.
			const res = await fetch(`${base}/status`, { signal: AbortSignal.timeout(Math.max(until - Date.now(), 1)) });
			if (res.ok) return;
		} catch {
			// 아직 듣지 않는다
		}
	}
	throw new Error(`safaridriver 가 ${START_LIMIT_MS}ms 안에 답하지 않았다: ${stderr().trim()}`);
}

// 드라이버를 내린 뒤 자동화 Safari 를 내리고, 끝나면 종료 때의 정리를 뗀다
async function stopAll(driver: ChildProcess, killOnExit: () => void): Promise<void> {
	try {
		await stopDriver(driver);
	} finally {
		await stopAutomationSafari();
		process.off('exit', killOnExit);
	}
}

// 자동화 Safari 를 모두 SIGTERM 으로 내리고, 시간 안에 내려가지 않은 것은 SIGKILL 한다
async function stopAutomationSafari(): Promise<void> {
	const pids = await pgrep('-f', AUTOMATION_SAFARI);
	for (const pid of pids) signal(pid, 'SIGTERM');
	let left = pids;
	const until = Date.now() + QUIT_LIMIT_MS;
	while (left.length > 0 && Date.now() < until) {
		await new Promise((r) => setTimeout(r, 100));
		const now = await pgrep('-f', AUTOMATION_SAFARI);
		left = left.filter((pid) => now.includes(pid));
	}
	for (const pid of left) signal(pid, 'SIGKILL');
}

function signal(pid: number, sig: NodeJS.Signals): void {
	try {
		process.kill(pid, sig);
	} catch {
		// 이미 내려갔다
	}
}

// pgrep 이 찾은 pid. 없으면(종료 코드 1) 빈 목록이다.
async function pgrep(...args: string[]): Promise<number[]> {
	try {
		return pids((await execFileP('pgrep', args)).stdout);
	} catch (e) {
		if ((e as { code?: unknown }).code === 1) return [];
		throw e;
	}
}

function pgrepSync(...args: string[]): number[] {
	try {
		return pids(execFileSync('pgrep', args, { encoding: 'utf8' }));
	} catch {
		return [];
	}
}

function pids(stdout: string): number[] {
	return stdout
		.split('\n')
		.filter((l) => l.trim() !== '')
		.map(Number);
}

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

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			const port = typeof address === 'object' && address ? address.port : 0;
			server.close(() => (port ? resolve(port) : reject(new Error('빈 포트를 얻지 못했다'))));
		});
	});
}
