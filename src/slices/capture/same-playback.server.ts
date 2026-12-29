import type { Page } from 'playwright';
import { mediaProblems, repaintInPage, watchPage, type WithPage } from '../../platform/capture-browser.server.ts';
import { QUIET_EVENT } from '../../platform/quiet-events.ts';
import { takeStops } from './stops.server.ts';

/**
 * 같은 값을 두 가지 장면 코드로 그린 문서를 나란히 넘기며 모든 화면이 화소 하나까지 같은지 본다. 처음으로 다른 화면에서 멈춘다.
 *
 * 멈춘 화면만 보면 움직이는 도중의 연출이 다른 것을 놓친다. 그래서 캡처 문서로 멈춤점의 화면을 본 뒤, 발표 문서를 실제로 넘기며 들어오는
 * 동안과 멈춤점 사이, 멈춘 뒤 흐르는 동안을 찍는다. 두 문서의 시계는 Playwright 의 것으로 바꿔, 찍는 데 걸린 시간과 상관없이 같은 때의
 * 화면을 견준다.
 *
 * 발표자가 누르면 달라지는 장면은 넘겨 보기만 해서는 알 수 없다. 어디를 몇 번 눌러야 하는지도 모르므로 눌러 보지 않는다. 화면을 찍을 때마다
 * 장면의 포인터 처리기가 아무 일도 하지 않는지를 Chrome 에 묻는다. 지금만 하지 않는 것일 수도 있으므로 무엇을 보고 그만두는지도 본다.
 * html 에 없는 속성, 곧 꺼진 도구의 표시를 보고 그만두는 것 말고는 같다고 하지 않는다. 아무것도 묻지 않고 그만둔 처리기는 장면이 미리 적어
 * 둔 값에 따른 것이고, 그 값이 언제 바뀔지는 밖에서 알 수 없다.
 */
export type SamePlaybackInput = {
	canvas: { w: number; h: number };
	/** 견줄 두 모습의 문서 주소. 덱은 모두 앞 장, 견줄 구간, 뒤 장의 차례이고 앞 장과 뒤 장의 정지 자리는 하나씩이다 */
	looks: readonly [{ capture: string; present: string }, { capture: string; present: string }];
	/** 앞 장을 떠난 뒤 차례로 넘기는 이동의 시간(ms). 첫째가 구간으로 들어오는 전환이고 마지막이 뒤 장으로 가는 전환이다 */
	moves: readonly number[];
};

/**
 * 장면은 화면의 크기와 배율을 재어 달리 그리기도 한다. 그래서 멈춤점의 기준 화면은 캔버스 크기의 창에서 1배와 DENSE 배로, 발표 문서는 캔버스
 * 크기의 창과 LARGE 배 큰 창에서 찍는다. 1280×720 의 덱이면 큰 창은 1920×1080 이다. 큰 창에서는 찍는 때를 SPARSE 개에 하나로 줄인다
 */
const DENSE = 2;
const LARGE = 1.5;
const SPARSE = 3;
/** 한 번에 흐르게 하는 시간(ms). 도착 연출은 시각이 끊기지 않고 이어질 때만 흐르기도 한다. 도착한 지 오래면 크게 건너뛴다 */
const STEP = 500;
const STRIDE = 900;
const SETTLED = 4000;
/** 바꾼 시계는 시각이 이것(ms)의 배수일 때 프레임을 그린다 */
const FRAME = 16;
/** 움직이는 동안 찍는 간격(ms)과, 이동 하나에서 찍는 수의 범위. 이보다 짧게 나타났다 사라지는 것은 놓친다 */
const EVERY = 100;
const SHOTS = { least: 4, most: 20 };
/** 멈춘 뒤 찍는 때(ms). 구간에 들어온 뒤에는 도착 연출이 흐르므로 촘촘히, 마지막 멈춤점에서는 되풀이하는 연출까지 오래 본다 */
const ARRIVED = [60, 200, 400, 600, 800, 1000, 1300, 1600, 2000, 2500, 3200, 4000];
const BETWEEN = [60, 200, 400, 700];
const LONG = [100, 900, 2400, 6000, 12_000];
/** 받는 중인 그림을 기다리는 한도(ms) */
const LOADING = 15_000;

/**
 * 문서가 열리기 전에 문서 안에서 돈다. 장면이 단 처리기를 모으고 둘을 놓는다. __press 는 포인터 처리기를 모두 한 번씩 불러 보며, 이벤트 대신
 * 무엇을 읽든 흔적을 남기는 것을 건넨다. __off 는 다시 불러 보며, 처리기마다 문서와 브라우저에 물은 것이 꺼진 도구의 표시뿐이고 그것을 정말
 * 물었는지를 답한다. 흔적이 남지 않는다고 확인한 뒤에만 부른다. 포인터도 아니고 저절로 오지도 않는 사건을 듣는 장면이면 __press 가 바로 흔적을 남긴다.
 *
 * 플레이어의 파일에서 단 것은 무대의 것이고, 파일이 아닌 곳에서 단 것은 Playwright 의 것이라 뺀다. 떼어 낸 처리기도 목록에 둔다. 틀려도 앞
 * 모습이 하나 더 남는다
 */
const collectInPage = (quiet: string): void => {
	const { addEventListener: add } = EventTarget.prototype;
	const quietly = new RegExp(quiet);
	const heard: { target: EventTarget; listener: EventListenerOrEventListenerObject }[] = [];
	let others = false;
	EventTarget.prototype.addEventListener = function (this: EventTarget | undefined, type, listener, options) {
		const target = this ?? window;
		// 첫 줄은 오류의 이름, 둘째 줄은 이 함수, 셋째 줄이 처리기를 단 곳이다
		const from = new Error().stack?.split('\n')[2] ?? '';
		if (listener !== null && !quietly.test(type) && /https?:/.test(from) && !from.includes('/assets/_player-')) {
			if (/^(?:click|pointer|mouse)/.test(type)) heard.push({ target, listener });
			else others = true;
		}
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
	const press = ({ target, listener }: typeof heard[number]): void => {
		const answer: unknown = typeof listener === 'function' ? listener.call(target, event) : listener.handleEvent(event);
		if (answer !== undefined) touch();
	};
	Reflect.set(window, '__press', () => {
		if (others) touch();
		for (const one of heard) press(one);
	});

	/** 처리기 하나가 물은 것. off 는 꺼진 도구의 표시, more 는 그 밖의 것이다 */
	let asked = { off: false, more: false };
	/** 물은 것을 적고 그대로 답하는 함수 */
	const noting = (real: (...args: unknown[]) => unknown, note: (self: unknown, args: unknown[]) => void = () => { asked.more = true; }) =>
		function (this: unknown, ...args: unknown[]): unknown {
			note(this, args);
			return Reflect.apply(real, this, args);
		};
	type Swap = { owner: object; key: string; real: PropertyDescriptor; noted: PropertyDescriptor };
	/** 문서와 브라우저에 묻는 길을 모두 찾아 바꿔 둘 것을 만든다. 웹의 것은 열거되고 언어의 내장은 열거되지 않는다 */
	const waysToAsk = (): Swap[] => {
		const { hasAttribute } = Element.prototype;
		const root = document.documentElement;
		// html 에 지금 있는 속성은 무대나 장면이 쓰는 것이지 꺼진 도구의 표시가 아니다
		const mark = (self: unknown, [name]: unknown[]): void => {
			asked[self === root && typeof name === 'string' && !hasAttribute.call(root, name) ? 'off' : 'more'] = true;
		};
		const notes = new Map<unknown, Parameters<typeof noting>[1]>([
			[Reflect.getOwnPropertyDescriptor(Document.prototype, 'documentElement')?.get, () => {}],
			[Element.prototype.getAttribute, mark], [hasAttribute, mark]
		]);
		const swaps: Swap[] = [];
		const swap = (owner: object, key: string, real: PropertyDescriptor): void => {
			if (!real.configurable) return;
			if (real.get) swaps.push({ owner, key, real, noted: { ...real, get: noting(real.get, notes.get(real.get)) } });
			else if (typeof real.value === 'function') swaps.push({ owner, key, real, noted: { ...real, value: noting(real.value, notes.get(real.value)) } });
		};
		const swapAll = (owner: object): void => {
			for (const [key, real] of Object.entries(Object.getOwnPropertyDescriptors(owner))) if (real.enumerable) swap(owner, key, real);
		};
		for (const { value } of Object.values(Object.getOwnPropertyDescriptors(window))) {
			if (typeof value === 'function' && typeof value.prototype === 'object' && value.prototype !== null) swapAll(value.prototype);
		}
		swapAll(window);
		swap(Math, 'random', { ...Object.getOwnPropertyDescriptor(Math, 'random') });
		// Playwright 가 제 시계로 바꿔 둔 것
		for (const key of ['Date', 'performance']) {
			const real = Object.getOwnPropertyDescriptor(window, key);
			if (real?.configurable && !real.get) swaps.push({ owner: window, key, real, noted: { configurable: true, get: noting(() => real.value) } });
		}
		return swaps;
	};
	Reflect.set(window, '__off', (): boolean => {
		if (!heard.length) return true;
		const swapped: Swap[] = [];
		try {
			for (const one of waysToAsk()) {
				Object.defineProperty(one.owner, one.key, one.noted);
				swapped.push(one);
			}
			return heard.every((one) => {
				asked = { off: false, more: false };
				press(one);
				return asked.off && !asked.more;
			});
		} finally {
			for (const { owner, key, real } of swapped) Object.defineProperty(owner, key, real);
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
	/** 창의 크기와 배율을 바꾼다. 장면은 문서를 열 때 재어 두기도 하므로 바꾼 뒤에 문서를 다시 연다 */
	resize(size: { w: number; h: number }, scale: number): Promise<void>;
	/** 발표 문서를 열어 앞 장에 세우고 시계를 멈춘다. 화면의 단추는 숨긴다 */
	start(url: string): Promise<void>;
	/** 화면을 글로 옮긴 것. 같은 화소는 같은 글이다 */
	shot(): Promise<string>;
	/** 문서 전체를 다시 그리게 한 뒤 찍은 화면. 문서의 시계가 서 있어도 된다 */
	redrawn(): Promise<string>;
	/**
	 * 눌러도 아무 일이 없는지. Chrome 은 부수 효과가 없다고 단정할 수 없는 일을 하려는 순간 끊으므로 문서는 그대로다. why 면 그렇게 확인한
	 * 길을 한 번 더 가며 꺼진 도구라서 그만두는 것인지도 본다
	 */
	still(why: boolean): Promise<boolean>;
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
	let started = false;
	const shot = async () => (await session.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })).data;
	return {
		page, problems, shot,
		resize: async ({ w: width, h: height }, scale) => {
			await page.setViewportSize({ width, height });
			await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
		},
		start: async (url) => {
			// 시계는 창마다 하나다. 이 창에서 이미 연 적이 있으면 멈춰 둔 것을 이어 쓴다
			if (started) await page.clock.resume();
			else {
				await page.addInitScript(collectInPage, QUIET_EVENT.source);
				await page.clock.install({ time: 0 });
			}
			started = true;
			await page.goto(url, { waitUntil: 'domcontentloaded' });
			await page.evaluate(() => {
				const deck: { ready(): Promise<void> } = Reflect.get(window, '__deck');
				return deck.ready();
			});
			const [broken] = await mediaProblems(page);
			if (broken !== undefined) throw new Error(broken);
			await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
			await page.keyboard.press('h');
		},
		redrawn: async () => {
			await page.evaluate(() => document.body.style.setProperty('visibility', 'hidden'));
			// 찍으면 감춘 화면이 그려진다. 시계가 선 문서에서는 다음 프레임을 기다릴 수 없다
			await shot();
			await page.evaluate(() => document.body.style.removeProperty('visibility'));
			return shot();
		},
		still: async (why) => {
			const pressed = await session.send('Runtime.evaluate', { expression: '__press()', throwOnSideEffect: true });
			if (pressed.exceptionDetails !== undefined) return false;
			return !why || (await session.send('Runtime.evaluate', { expression: '__off()' })).result.value === true;
		},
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

/**
 * 멈춘 두 시계를 같은 시각에, 막 프레임을 그린 때로 맞춘다. 문서를 여는 데 걸린 시간이 달라 멈춘 시각도 다르다. 그대로 두면 똑같이 보내도 한쪽만
 * 프레임 하나를 더 그려, 같은 연출이 조금 어긋난 때의 화면으로 나온다
 */
async function alignClocks(both: Both): Promise<void> {
	const ticks = await each(both, ({ page }) => page.evaluate(() => performance.now()));
	const at = FRAME * (Math.floor(Math.max(...ticks) / FRAME) + 1);
	await each(both, async ({ page: { clock } }, side) => {
		await clock.fastForward(at - ticks[side]);
		await clock.setSystemTime(at);
	});
}

/** 발표 문서를 처음부터 끝까지 넘긴다. 찍을 때 every 개에 하나를 찍는다 */
async function samePlay(both: Both, { looks, moves }: SamePlaybackInput, every: number): Promise<boolean> {
	await each(both, ({ start }, side) => start(looks[side].present));
	await alignClocks(both);
	/** 이 자리에 섰는지 보고 찍어 견준다. 움직이는 동안에는 자리를 보지 않는다. 처리기가 그만두는 까닭은 오래 걸려 why 일 때만 본다 */
	const same = async (at: number | null, why = false): Promise<boolean> => {
		const shots = await each(both, async ({ standing, still, shot }) => {
			if (at !== null && await standing() !== at) throw new Error(`정지 자리 ${at} 에 서지 않았다`);
			// 문서의 시계가 서 있어 함께 보내도 같은 때를 본다
			const [quiet, picture] = await Promise.all([still(why), shot()]);
			return quiet ? picture : null;
		});
		if (shots.includes(null)) return false;
		if (shots[0] === shots[1]) return true;
		// 키운 화면은 같은 그림도 앞에 그려 둔 조각에 따라 가장자리의 화소가 조금 다를 때가 있다. 정말 다른 그림은 다시 그려도 다르다
		const drawn = await each(both, ({ redrawn }) => redrawn());
		return drawn[0] === drawn[1];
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
		await each(both, ({ ahead }) => ahead(FRAME));
		for (let shot = every; shot <= count; shot += every) {
			await until(Math.round((move * shot) / (count + 0.5)));
			if (!await same(null)) return false;
		}
		// 뒤 장에 닿은 뒤에는 견줄 것이 없다
		if (index === last) break;
		const stood = [...new Set([...(index === 0 ? ARRIVED : BETWEEN), ...(index === last - 1 ? LONG : [])])].sort((a, b) => a - b)
			.filter((_, order) => (order + 1) % every === 0);
		for (const after of stood) {
			await until(move + after);
			// 뗀 처리기도 목록에 남으므로 처음과 끝에만 보아도 그 사이에 단 것까지 본다
			if (!await same(index + 1, after === stood[0] || after === stood.at(-1))) return false;
		}
	}
	return true;
}

/**
 * 두 문서의 화면이 모두 같으면 true 다. 누르면 무슨 일이든 하는 장면은 false 다. 끝까지 그려 보지 못했으면 까닭을 던진다. 앞뒤 모습에 창을 하나씩
 * 주고 화면이 바뀔 때마다 문서만 다시 연다. 새 창은 플레이어와 글꼴을 처음부터 읽어, 그리는 것보다 여는 데 시간이 더 든다
 */
export function samePlayback(o: SamePlaybackInput, withPage: WithPage): Promise<boolean> {
	const { canvas, looks } = o;
	const home = new URL(looks[0].present).origin + '/';
	const large = { w: Math.round(canvas.w * LARGE), h: Math.round(canvas.h * LARGE) };
	return withPage(canvas, (first) => withPage(canvas, async (second) => {
		const both: Both = [await player(first, home), await player(second, home)];
		const on = async (size: typeof canvas, scale: number, look: () => Promise<boolean>): Promise<boolean> => {
			await each(both, ({ resize }) => resize(size, scale));
			return look();
		};
		// Chrome 은 문서와 시각이 똑같아도 기울인 글자의 가장자리를 드물게 다르게 굳힌다. 정말 다른 것은 처음부터 다시 넘겨도 다르다
		const played = async (every: number) => await samePlay(both, o, every) || samePlay(both, o, every);
		const same = await on(canvas, 1, () => sameStops(both, o)) && await on(canvas, DENSE, () => sameStops(both, o)) &&
			await on(canvas, 1, () => played(1)) && await on(large, 1, () => played(SPARSE));
		const problem = both.flatMap(({ problems }) => problems)[0];
		if (same && problem !== undefined) throw new Error(problem);
		return same;
	}));
}
