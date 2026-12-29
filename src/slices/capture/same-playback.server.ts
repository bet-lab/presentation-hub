import type { Page } from 'playwright';
import { mediaProblems, repaintInPage, watchPage, type WithPage } from '../../platform/capture-browser.server.ts';
import { takeStops } from './stops.server.ts';

/**
 * 같은 값을 두 가지 장면 코드로 그린 문서를 나란히 넘기며 모든 화면이 화소 하나까지 같은지 본다. 처음으로 다른 화면에서 멈춘다.
 *
 * 멈춘 화면만 보면 움직이는 도중의 연출이 다른 것을 놓친다. 그래서 캡처 문서로 멈춤점의 화면을 본 뒤, 발표 문서를 실제로 넘기며 들어오는
 * 동안과 멈춤점 사이, 멈춘 뒤 흐르는 동안을 찍는다. 두 문서의 시계는 Playwright 의 것으로 바꿔, 찍는 데 걸린 시간과 상관없이 같은 때의
 * 화면을 견준다.
 *
 * 발표자가 누르면 달라지는 장면은 넘겨 보기만 해서는 알 수 없다. 어디를 몇 번 눌러야 하는지도 모르므로 눌러 보지 않는다. 화면을 찍을 때마다
 * 장면의 포인터 처리기가 아무 일도 하지 않는지를 Chrome 에 묻고, 그렇다고 단정할 수 없으면 같다고 하지 않는다.
 */
export type SamePlaybackInput = {
	canvas: { w: number; h: number };
	/** 견줄 두 모습의 문서 주소. 덱은 모두 앞 장, 견줄 구간, 뒤 장의 차례이고 앞 장과 뒤 장의 정지 자리는 하나씩이다 */
	looks: readonly [{ capture: string; present: string }, { capture: string; present: string }];
	/** 앞 장을 떠난 뒤 차례로 넘기는 이동의 시간(ms). 첫째가 구간으로 들어오는 전환이고 마지막이 뒤 장으로 가는 전환이다 */
	moves: readonly number[];
};

/** 한 번에 흐르게 하는 시간(ms). 도착 연출은 시각이 끊기지 않고 이어질 때만 흐르기도 한다. 도착한 지 오래면 크게 건너뛴다 */
const STEP = 500;
const STRIDE = 900;
const SETTLED = 4000;
/** 움직이는 동안 찍는 간격(ms)과, 이동 하나에서 찍는 수의 범위 */
const EVERY = 450;
const SHOTS = { least: 2, most: 8 };
/** 멈춘 뒤 찍는 때(ms). 구간에 들어온 뒤에는 도착 연출이 흐르므로 촘촘히, 마지막 멈춤점에서는 되풀이하는 연출까지 오래 본다 */
const ARRIVED = [60, 350, 800, 1500, 2500, 4000];
const BETWEEN = [100, 700];
const LONG = [100, 900, 2400, 6000, 12_000];
/** 받는 중인 그림을 기다리는 한도(ms) */
const LOADING = 15_000;

/**
 * 문서가 열리기 전에 문서 안에서 돈다. 장면이 단 포인터 처리기를 모아 두고, 모두 한 번씩 불러 보는 __press 를 놓는다. 이벤트 대신 무엇을 읽든
 * 흔적을 남기는 것을 건넨다. 플레이어의 파일에서 단 것만 무대의 것으로 보고 뺀다. 떼어 낸 처리기도 목록에 둔다. 틀려도 앞 모습이 하나 더 남는다
 */
const collectPointersInPage = (): void => {
	const { addEventListener: add } = EventTarget.prototype;
	const heard: { target: EventTarget; listener: EventListenerOrEventListenerObject }[] = [];
	EventTarget.prototype.addEventListener = function (this: EventTarget | undefined, type, listener, options) {
		const target = this ?? window;
		// 첫 줄은 오류의 이름, 둘째 줄은 이 함수, 셋째 줄이 처리기를 단 곳이다
		const from = new Error().stack?.split('\n')[2] ?? '';
		if (listener !== null && /^(?:click|pointer|mouse)/.test(type) && !from.includes('/assets/_player-')) heard.push({ target, listener });
		add.call(target, type, listener, options);
	};
	const touch = (): boolean => Reflect.set(window, '__touched', true);
	const event = new Proxy(new Event('press'), {
		get: touch, has: touch, set: touch,
		getPrototypeOf: () => {
			touch();
			return null;
		}
	});
	// 인자 대신 전역의 event 를 읽는 처리기
	Object.defineProperty(window, 'event', { configurable: true, get: touch });
	Reflect.set(window, '__press', () => {
		for (const { target, listener } of heard) {
			const answer: unknown = typeof listener === 'function' ? listener.call(target, event) : listener.handleEvent(event);
			if (answer !== undefined) touch();
		}
	});
};

/** 문서 안에서 돈다. 주소에 적힌 지금 자리와, 그림을 모두 받았는지 */
const standingInPage = (): { at: number | null; loaded: boolean } => {
	const at = new URLSearchParams(location.hash.slice(1)).get('at');
	return { at: at === null ? null : Number(at), loaded: [...document.images].every((image) => image.complete) };
};

type Player = {
	page: Page;
	problems: string[];
	/** 화면을 글로 옮긴 것. 같은 화소는 같은 글이다 */
	shot(): Promise<string>;
	/** 지금 눌러도 아무 일이 없는지. Chrome 은 부수 효과가 없다고 단정할 수 없는 일을 하려는 순간 끊으므로 문서는 그대로다 */
	still(): Promise<boolean>;
	/** 문서의 시계를 step 씩 앞으로 보낸다 */
	ahead(ms: number, step?: number): Promise<void>;
	/** 그림을 모두 받을 때까지 기다리고, 청중이 보는 자리를 준다 */
	standing(): Promise<number | null>;
};

/** 문서가 부르는 것을 듣는다. 이 기기의 촬영 서버 밖으로 나가는 요청이 있으면 언제 무엇을 받을지 모르므로 견주지 않는다 */
async function player(page: Page, home: string): Promise<Player> {
	const problems: string[] = [];
	const waiting = new Set<object>();
	watchPage(page, problems);
	page.on('request', (request) => {
		waiting.add(request);
		if (/^(?:https?|wss?):/.test(request.url()) && !request.url().startsWith(home)) problems.push('촬영 서버 밖으로 나가는 요청이 있다');
	});
	page.on('requestfinished', (request) => waiting.delete(request));
	page.on('requestfailed', (request) => waiting.delete(request));
	const session = await page.context().newCDPSession(page);
	return {
		page, problems,
		shot: async () => (await session.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })).data,
		still: async () => (await session.send('Runtime.evaluate', { expression: '__press()', throwOnSideEffect: true })).exceptionDetails === undefined,
		ahead: async (ms, step = STEP) => {
			for (let left = ms; left > 0; left -= step) await page.clock.fastForward(Math.min(left, step));
		},
		standing: async () => {
			for (const until = performance.now() + LOADING; performance.now() < until;) {
				const { at, loaded } = await page.evaluate(standingInPage);
				if (loaded && waiting.size === 0) return at;
				await new Promise((done) => setTimeout(done, 20));
			}
			throw new Error('그림을 시간 안에 받지 못했다');
		}
	};
}

type Both = readonly [Player, Player];
const each = async <T>([a, b]: Both, run: (player: Player, side: 0 | 1) => Promise<T>): Promise<[T, T]> => Promise.all([run(a, 0), run(b, 1)]);

/** 멈춤점마다의 기준 화면. 썸네일과 PDF, 발표에서 건너뛰어 간 자리가 이 화면이다 */
async function sameStops(both: Both, { looks, moves }: SamePlaybackInput): Promise<boolean> {
	const indices = moves.slice(1).map((_, index) => index + 1);
	const [a, b] = await each(both, ({ page, shot }, side) =>
		takeStops(page, looks[side].capture, { stops: moves.length + 1, indices }, async () => {
			await page.evaluate(repaintInPage);
			return shot();
		}));
	for (const taken of [a, b]) if (!taken.ok) throw new Error(taken.message);
	return a.ok && b.ok && a.shots.every((shot, index) => shot === b.shots[index]);
}

/** 발표 문서를 열어 앞 장에 세우고 시계를 멈춘다. 화면의 단추는 숨긴다 */
async function open({ page }: Player, url: string): Promise<void> {
	await page.addInitScript(collectPointersInPage);
	await page.clock.install({ time: 0 });
	await page.goto(url, { waitUntil: 'domcontentloaded' });
	await page.evaluate(() => {
		const deck: { ready(): Promise<void> } = Reflect.get(window, '__deck');
		return deck.ready();
	});
	const [broken] = await mediaProblems(page);
	if (broken !== undefined) throw new Error(broken);
	await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
	await page.keyboard.press('h');
}

async function samePlay(both: Both, { looks, moves }: SamePlaybackInput): Promise<boolean> {
	await each(both, (player, side) => open(player, looks[side].present));
	/** 이 자리에 섰는지 보고 찍어 견준다. 움직이는 동안에는 자리를 보지 않는다 */
	const same = async (at: number | null): Promise<boolean> => {
		const shots = await each(both, async ({ standing, still, shot }) => {
			if (at !== null && await standing() !== at) throw new Error(`정지 자리 ${at} 에 서지 않았다`);
			return await still() ? shot() : null;
		});
		return shots[0] !== null && shots[0] === shots[1];
	};
	const last = moves.length - 1;
	for (const [index, move] of moves.entries()) {
		await each(both, ({ page }) => page.keyboard.press('ArrowRight'));
		const count = move === 0 ? 0 : Math.min(SHOTS.most, Math.max(SHOTS.least, Math.ceil(move / EVERY)));
		let now = 0;
		const until = async (ms: number) => {
			await each(both, ({ ahead }) => ahead(ms - now, now < move + SETTLED ? STEP : STRIDE));
			now = ms;
		};
		// 넘긴 것을 무대가 받아 움직임을 시작하는 프레임
		await each(both, ({ ahead }) => ahead(16));
		for (let shot = 1; shot <= count; shot += 1) {
			await until(Math.round((move * shot) / (count + 0.5)));
			if (!await same(null)) return false;
		}
		// 뒤 장에 닿은 뒤에는 견줄 것이 없다
		if (index === last) break;
		const stood = [...(index === 0 ? ARRIVED : BETWEEN), ...(index === last - 1 ? LONG : [])].sort((a, b) => a - b);
		for (const after of new Set(stood)) {
			await until(move + after);
			if (!await same(index + 1)) return false;
		}
	}
	return true;
}

/** 두 문서의 화면이 모두 같으면 true 다. 누르면 무슨 일이든 하는 장면은 false 다. 끝까지 그려 보지 못했으면 까닭을 던진다 */
export function samePlayback(o: SamePlaybackInput, withPage: WithPage): Promise<boolean> {
	return withPage(o.canvas, (first) => withPage(o.canvas, async (second) => {
		const home = new URL(o.looks[0].present).origin + '/';
		const both: Both = [await player(first, home), await player(second, home)];
		const same = await sameStops(both, o) && await samePlay(both, o);
		const problem = both.flatMap(({ problems }) => problems)[0];
		if (same && problem !== undefined) throw new Error(problem);
		return same;
	}));
}
