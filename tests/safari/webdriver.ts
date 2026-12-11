import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';

// safaridriver 를 띄우고 W3C WebDriver 의 HTTP 창구만으로 실제 Safari 를 움직인다.
// Safari 는 한 번에 자동화 세션 하나만 연다. 시험은 세션 하나를 열고 끝에 quit() 로 세션과 드라이버를 함께 닫는다.

// W3C 의 요소 식별자 키
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const START_LIMIT_MS = 15_000;
const QUIT_LIMIT_MS = 5_000;

// KeyboardEvent.code 이름을 WebDriver 의 키 값으로 바꾼다. 글자 키(KeyA–KeyZ)는 소문자 글자다.
const SPECIAL_KEYS: Readonly<Record<string, string>> = {
	ArrowLeft: '',
	ArrowUp: '',
	ArrowRight: '',
	ArrowDown: '',
	Home: '',
	End: '',
	PageUp: '',
	PageDown: '',
	Space: ''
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

	private constructor(base: string, driver: ChildProcess, session: string, caps: Record<string, unknown>) {
		this.#base = base;
		this.#driver = driver;
		this.#session = session;
		this.#caps = caps;
	}

	// safaridriver 를 port(없으면 빈 포트)에 띄우고 새 세션을 연다. 세션을 열지 못하면 드라이버를 닫고 W3C 오류를 던진다.
	static async start(port?: number): Promise<WebDriver> {
		const p = port ?? (await freePort());
		const driver = spawn('safaridriver', ['--port', String(p)], { stdio: ['ignore', 'ignore', 'pipe'] });
		let stderr = '';
		driver.stderr?.setEncoding('utf8').on('data', (s: string) => (stderr += s));
		// 띄우지 못한 것(명령이 없는 기기 등)은 오류 글로 남긴다
		driver.once('error', (e) => (stderr += `${e.message}\n`));
		// 시험이 도중에 죽어도 드라이버가 남지 않게 한다
		const killOnExit = () => driver.kill('SIGKILL');
		process.once('exit', killOnExit);
		driver.once('exit', () => process.off('exit', killOnExit));

		const base = `http://127.0.0.1:${p}`;
		try {
			await waitReady(base, driver, () => stderr);
			const res = await call(base, 'POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
			const value = res as { sessionId: string; capabilities: Record<string, unknown> };
			return new WebDriver(base, driver, value.sessionId, value.capabilities);
		} catch (e) {
			await stopDriver(driver);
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

	// 세션을 닫고 드라이버를 내린다. 세션 닫기가 실패해도 드라이버는 내린다.
	async quit(): Promise<void> {
		try {
			await this.#cmd('DELETE', '');
		} finally {
			await stopDriver(this.#driver);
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
		body: body === undefined ? undefined : JSON.stringify(body)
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
			const res = await fetch(`${base}/status`);
			if (res.ok) return;
		} catch {
			// 아직 듣지 않는다
		}
	}
	throw new Error(`safaridriver 가 ${START_LIMIT_MS}ms 안에 답하지 않았다: ${stderr().trim()}`);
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
