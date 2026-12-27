import { describe, expect, it } from 'vitest';
import {
	BOTH_THEMES,
	DECK,
	FONT,
	GEN,
	METAS,
	PLAN,
	THEME_CSS,
	abs,
	deckMessage,
	deferred,
	flush,
	key,
	start,
	stops,
	themeLinks,
	themeRoot,
	type ThemesJson
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 플레이어가 deck 을 펴서 정지 자리를 그 덱의 테마와 글꼴로 그리고 stop 으로 답하는 일, 같은 테마 이름의 새 세대, deck 의 실패.
// 가짜와 띄우기는 deck-player-harness.client.ts 에 있다. 키·준비됨·자동 진행·앞으로 재생은 deck-player-*.test.ts 에 있다.

// ---------- 시험 ----------

describe('deck 그리기', () => {
	it('덱을 펴서 at 의 정지 자리를 그 구간의 장면과 기준 시각으로 그리고, 고른 테마를 걸고 stop 으로 답한다', async () => {
		const h = start();
		h.send(deckMessage(4, { at: 1 }));
		await flush();
		// 덱과 장면 메타 목록은 받은 그대로 넘긴다
		expect(h.expandCalls).toEqual([[DECK, METAS]]);
		expect(h.expandCalls[0]?.[0]).toBe(DECK);
		expect(h.replies).toEqual([{ type: 'stop', seq: 4, at: 1 }]);
		// 정지 자리 1: 구간 0 의 장면 a, 진행도 0.5, 기준 시각 0.8초. 멈춰 선 기준 화면(active), 허브에 넣은 플레이어(edit).
		// 다음 구간 1(장면 b)은 그 첫 정지 자리(2)의 기준 화면으로 숨겨 띄운다(idle)
		expect(h.mounts).toEqual([
			{
				label: 'a',
				input: {
					progress: 0.5,
					time: 0.8,
					props: { title: '하나' },
					phase: 'active',
					mode: 'edit',
					seed: 11,
					canvas: { width: 1280, height: 800 }
				},
				theme: 'brand'
			},
			{
				label: 'b',
				input: {
					progress: 1,
					time: 2.25,
					props: { title: '둘' },
					phase: 'idle',
					mode: 'edit',
					seed: 22,
					canvas: { width: 1280, height: 800 }
				},
				theme: 'brand'
			}
		]);
		const theme = themeRoot(h.root);
		expect(theme.dataset.theme).toBe('brand');
		expect(theme.textContent).toBe('a:하나');
		// 무대 뿌리에는 테마를 달지 않는다
		expect(h.root.querySelector('.ph-stage')?.hasAttribute('data-theme')).toBe(false);
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.brand), theme: 'brand' }]);
		// 건 테마의 글꼴만 기다리고, 다 받았으니 타이머를 거뒀다
		expect(h.fontCalls).toEqual([
			{ theme: 'brand', url: abs(FONT.brand1) },
			{ theme: 'brand', url: abs(FONT.brand2) }
		]);
		expect(h.timers()).toEqual([]);
	});

	it('고른 테마가 세대에 없으면 default 로 그리고, theme-unavailable 을 stop 보다 먼저 보낸다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2, themes: { default: BOTH_THEMES.default ?? { css: '', fonts: [] } } }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'stop', seq: 1, at: 2 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		expect(themeRoot(h.root).textContent).toBe('b:둘');
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.default), theme: 'default' }]);
		expect(h.fontCalls.map((c) => c.url)).toEqual([abs(FONT.default1)]);
	});

	it('default 도 없으면 테마 없이 그리고(data-theme 없음) 알린다', async () => {
		const h = start();
		h.send(deckMessage(1, { themes: {} }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(themeRoot(h.root).hasAttribute('data-theme')).toBe(false);
		expect(themeLinks()).toEqual([]);
		expect(h.fontCalls).toEqual([]);
	});

	it('테마 CSS 를 읽지 못하면 없는 테마로 다룬다. 읽지 못한 스타일 노드는 떼고 다시 걸지 않는다', async () => {
		const h = start({ styleLoaded: (link) => (link.href.includes('/brand/') ? Promise.reject(new Error('404')) : Promise.resolve()) });
		h.send(deckMessage(1));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.default), theme: 'default' }]);

		h.send(deckMessage(2));
		await flush();
		expect(h.replies.slice(2)).toEqual([
			{ type: 'theme-unavailable', seq: 2, theme: 'brand' },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.default), theme: 'default' }]);
	});

	it('한 번 건 테마 스타일은 문서에 남고, 같은 주소는 두 번 걸지 않는다', async () => {
		const h = start();
		h.send(deckMessage(1));
		await flush();
		h.send(deckMessage(2, { themes: { default: BOTH_THEMES.default ?? { css: '', fonts: [] } } }));
		await flush();
		h.send(deckMessage(3));
		await flush();
		expect(themeLinks()).toEqual([
			{ href: abs(THEME_CSS.brand), theme: 'brand' },
			{ href: abs(THEME_CSS.default), theme: 'default' }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
		expect(h.replies.filter((r) => typeof r === 'object' && r !== null && 'type' in r && r.type === 'stop')).toHaveLength(3);
	});
});

// 테마를 고친 새 세대가 오면 같은 테마 이름의 CSS 주소가 바뀐다(/g/<세대 id>/…). 문서는 그대로다
const GEN_A = '/g/aaaaaaaaaaaaaaaa';
const GEN_B = '/g/bbbbbbbbbbbbbbbb';
const brandCss = (gen: string): string => `${gen}/themes/brand/theme-33333333.css`;
const brandOf = (gen: string, fonts: string[] = []): ThemesJson => ({ brand: { css: brandCss(gen), fonts } });

describe('같은 테마 이름의 새 세대', () => {
	it('같은 이름의 다른 주소가 읽히면 앞의 스타일을 떼어 그 이름의 스타일은 하나다. 새 것이 읽히는 동안에는 앞의 것이 남는다', async () => {
		const heldB = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.includes(GEN_B) ? heldB.promise : Promise.resolve()) });
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_A)), theme: 'brand' }]);

		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		// 새 스타일이 아직 읽히지 않았다. 그리던 화면이 테마를 잃지 않게 앞의 것을 남긴다
		expect(themeLinks().map((l) => l.href)).toEqual([abs(brandCss(GEN_A)), abs(brandCss(GEN_B))]);

		heldB.resolve();
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 2, at: 1 }
		]);
	});

	it('A 에서 B 로 갔다가 A 로 돌아오면 A 의 스타일 하나만 걸린다', async () => {
		const h = start();
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		h.send(deckMessage(3, { themes: brandOf(GEN_A) }));
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_A)), theme: 'brand' }]);
		expect(stops(h.replies)).toHaveLength(3);
	});

	it('B 가 읽히는 동안 밀려난 A 의 읽기가 늦게 끝나도 A 는 걸린 채 남지 않는다', async () => {
		const heldA = deferred<void>();
		const heldB = deferred<void>();
		const h = start({
			styleLoaded: (link) => (link.href.includes(GEN_A) ? heldA.promise : link.href.includes(GEN_B) ? heldB.promise : Promise.resolve())
		});
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		heldA.resolve();
		await flush();
		expect(themeLinks().map((l) => l.href)).toEqual([abs(brandCss(GEN_B))]);

		heldB.resolve();
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(h.replies).toEqual([{ type: 'stop', seq: 2, at: 1 }]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
	});

	it('그만둔 일만 기다리던 같은 이름의 새 스타일은 늦게 읽혀도 걸지 않는다. 앞 스타일이 걸린 채 남는다', async () => {
		const heldB = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.includes(GEN_B) ? heldB.promise : Promise.resolve()) });
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		// 덱 밖의 at 이라 거절된다. 그 deck 은 B 를 기다리던 앞 일을 그만두게 한다
		h.send(deckMessage(3, { at: 3, themes: brandOf(GEN_B) }));
		await flush();
		heldB.resolve();
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_A)), theme: 'brand' }]);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'deck-rejected', seq: 3, message: 'at 3 은 이 덱의 정지 자리(0–2) 밖이다' }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('B 를 기다리던 일을 그만두고 같은 B 를 다시 고른 일이 있으면 그 일이 결과를 받아 B 가 걸린다', async () => {
		const heldB = deferred<void>();
		let readsB = 0;
		const h = start({
			styleLoaded: (link) => {
				if (!link.href.includes(GEN_B)) return Promise.resolve();
				readsB += 1;
				return heldB.promise;
			}
		});
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		h.send(deckMessage(3, { at: 3, themes: brandOf(GEN_B) }));
		await flush();
		h.send(deckMessage(4, { at: 0, themes: brandOf(GEN_B) }));
		await flush();
		heldB.resolve();
		await flush();
		// 같은 읽기를 함께 기다렸다(다시 걸지 않았다)
		expect(readsB).toBe(1);
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 4, at: 0 }
		]);
	});

	it('같은 읽기를 붙잡은 채 B 를 고른 일을 여러 번 그만두어도, 마지막 일이 받으면 B 가 걸린다', async () => {
		const heldB = deferred<void>();
		let readsB = 0;
		const h = start({
			styleLoaded: (link) => {
				if (!link.href.includes(GEN_B)) return Promise.resolve();
				readsB += 1;
				return heldB.promise;
			}
		});
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		// 뒤의 deck 이 올 때마다 B 를 기다리던 앞 일은 그만두어진다
		for (const seq of [2, 3, 4, 5]) {
			h.send(deckMessage(seq, { at: 0, themes: brandOf(GEN_B) }));
			await flush();
		}
		heldB.resolve();
		await flush();
		expect(readsB).toBe(1);
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 5, at: 0 }
		]);
	});

	it('그만둔 뒤 읽혀 버려진 스타일을 다시 고르면 새로 건다', async () => {
		const heldB = deferred<void>();
		let readsB = 0;
		const h = start({
			styleLoaded: (link) => {
				if (!link.href.includes(GEN_B)) return Promise.resolve();
				readsB += 1;
				return readsB === 1 ? heldB.promise : Promise.resolve();
			}
		});
		h.send(deckMessage(1, { themes: brandOf(GEN_A) }));
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B) }));
		await flush();
		h.send(deckMessage(3, { at: 3, themes: brandOf(GEN_B) }));
		await flush();
		heldB.resolve();
		await flush();
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_A)), theme: 'brand' }]);

		h.send(deckMessage(4, { at: 0, themes: brandOf(GEN_B) }));
		await flush();
		expect(readsB).toBe(2);
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 4, at: 0 });
	});
});

describe('deck 의 글꼴', () => {
	it('글꼴 하나를 받지 못하면 font-unavailable 에 그 주소를 담아 stop 보다 먼저 보내고 그대로 그린다', async () => {
		const h = start({ fontLoaded: (url) => (url.endsWith('/b1.woff2') ? Promise.reject(new Error('404')) : Promise.resolve()) });
		h.send(deckMessage(1));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
		expect(h.timers()).toEqual([]);
	});

	it('한도를 넘으면 받지 못한 글꼴을 덱의 차례로 알리고 stop 이 온다. 한도는 부트 값이다', async () => {
		const b1 = deferred<void>();
		const b2 = deferred<void>();
		const h = start({
			fontTimeoutMs: 250,
			fontLoaded: (url) => (url.endsWith('/b1.woff2') ? b1.promise : b2.promise)
		});
		h.send(deckMessage(1));
		await flush();
		// 글꼴을 기다리는 동안은 답하지 않고 장면도 올리지 않는다
		expect(h.replies).toEqual([]);
		expect(h.mounts).toEqual([]);
		expect(h.timers()).toEqual([250]);
		b2.resolve();
		await flush();
		expect(h.replies).toEqual([]);

		h.elapse();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		// 늦게 와도 다시 알리지 않는다
		b1.resolve();
		await flush();
		expect(h.replies).toHaveLength(2);
	});

	it('한도에 걸린 글꼴은 테마 스타일에서 떼고, 그 스타일이 걸려 있는 동안 key·theme·deck 에서도 기다리지 않고 받지 못한 글꼴로 알린다', async () => {
		const b1 = deferred<void>();
		const h = start({
			fontTimeoutMs: 250,
			fontLoaded: (url) => (url.endsWith('/b1.woff2') ? b1.promise : Promise.resolve())
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.dropped).toEqual([]);
		h.elapse();
		await flush();
		// 장면을 올리기 전에 뗀다. 늦게 와도 그 스타일로는 그려지지 않는다
		expect(h.dropped).toEqual([{ css: abs(THEME_CSS.brand), fonts: [abs(FONT.brand1)] }]);
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		b1.resolve();
		await flush();

		const before = h.fontCalls.length;
		h.send(key('ArrowRight'));
		await flush();
		h.send({ type: 'theme', theme: 'default' });
		await flush();
		h.send({ type: 'theme', theme: 'brand' });
		await flush();
		h.send(deckMessage(2, { at: 0 }));
		await flush();
		// 한도를 다시 기다리지 않는다(타이머를 부르지 않았다). 뗀 글꼴은 다시 받지 않는다
		expect(h.timers()).toEqual([]);
		expect(h.fontCalls.slice(before).map((c) => c.url)).toEqual([
			abs(FONT.brand2),
			abs(FONT.default1),
			abs(FONT.brand2),
			abs(FONT.brand2)
		]);
		expect(h.replies.slice(2)).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'font-unavailable', seq: 2, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 2, at: 0 }
		]);
		expect(h.dropped).toHaveLength(1);
	});

	it('새 세대의 스타일이 걸리면 앞 세대에서 한도에 걸린 글꼴을 다시 받는다', async () => {
		const late = deferred<void>();
		const fontA = `${GEN_A}/themes/brand/fonts/b1.woff2`;
		const fontB = `${GEN_B}/themes/brand/fonts/b1.woff2`;
		const h = start({ fontTimeoutMs: 250, fontLoaded: (url) => (url.includes(GEN_A) ? late.promise : Promise.resolve()) });
		h.send(deckMessage(1, { themes: brandOf(GEN_A, [fontA]) }));
		await flush();
		h.elapse();
		await flush();
		h.send(deckMessage(2, { themes: brandOf(GEN_B, [fontB]) }));
		await flush();
		expect(h.fontCalls.map((c) => c.url)).toEqual([abs(fontA), abs(fontB)]);
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(fontA)] },
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		expect(themeLinks()).toEqual([{ href: abs(brandCss(GEN_B)), theme: 'brand' }]);
	});

	it('글꼴 확인이 던지면 그 글꼴을 받지 못한 글꼴로 알리고 stop 이 온다', async () => {
		const h = start({
			fontLoaded: (url) => {
				if (url.endsWith('/b1.woff2')) throw new Error('글꼴 확인이 던졌다');
				return Promise.resolve();
			}
		});
		h.send(deckMessage(1));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1)] },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(h.timers()).toEqual([]);
	});

	it('theme-unavailable 과 font-unavailable 이 함께면 그 차례로 stop 보다 먼저 온다. font 의 theme 은 실제로 건 id 다', async () => {
		const h = start({ fontLoaded: () => Promise.reject(new Error('404')) });
		h.send(deckMessage(1, { themes: { default: BOTH_THEMES.default ?? { css: '', fonts: [] } } }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 1, theme: 'brand' },
			{ type: 'font-unavailable', seq: 1, theme: 'default', fonts: [abs(FONT.default1)] },
			{ type: 'stop', seq: 1, at: 1 }
		]);
	});
});

describe('deck 의 실패', () => {
	it('칸이 틀린 deck 은 seq 를 읽었으면 deck-rejected 로 답하고, 읽지 못했으면 답하지 않는다', async () => {
		const h = start();
		h.send({ ...deckMessage(1), at: -1 });
		h.send({ ...deckMessage(2), scenes: { a: { js: 'https://evil.test/g/0123456789abcdef/a.js', css: [] } } });
		h.send({ ...deckMessage(3), seq: 'x' });
		await flush();
		expect(h.replies).toEqual([
			{ type: 'deck-rejected', seq: 1, message: 'deck 메시지의 칸이 맞지 않다: at' },
			{ type: 'deck-rejected', seq: 2, message: 'deck 메시지의 칸이 맞지 않다: scenes.a.js' }
		]);
		expect(h.expandCalls).toEqual([]);
	});

	it('펴지 못한 덱, 펴다 던진 덱, 범위 밖의 at 은 deck-rejected 로 답하고 그리던 화면은 그대로 둔다', async () => {
		let next: () => unknown = () => PLAN;
		const h = start({
			expandDeck: () => {
				const result = next();
				if (result instanceof Error) throw result;
				if (typeof result !== 'object' || result === null) throw new Error('시험의 결함');
				return 'errors' in result ? { errors: [{ rule: 'deck-shape', path: '', message: '덱은 JSON 객체 하나다' }] } : PLAN;
			}
		});
		h.send(deckMessage(1));
		await flush();
		next = () => ({ errors: [] });
		h.send(deckMessage(2));
		next = () => new Error('장면 메타 목록의 꼴이 맞지 않다');
		h.send(deckMessage(3));
		next = () => PLAN;
		h.send(deckMessage(4, { at: 3 }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'deck-rejected', seq: 2, message: '덱을 펴지 못했다: [deck-shape] 덱은 JSON 객체 하나다' },
			{ type: 'deck-rejected', seq: 3, message: '덱을 펴지 못했다: 장면 메타 목록의 꼴이 맞지 않다' },
			{ type: 'deck-rejected', seq: 4, message: 'at 3 은 이 덱의 정지 자리(0–2) 밖이다' }
		]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('deck 메시지의 덱이 JSON 값이 아니거나 장면 메타 목록의 꼴이 아니면 펴는 함수에 넘기지 않고 deck-rejected 로 답한다', async () => {
		const h = start();
		const cyclic: Record<string, unknown> = { v: 1 };
		cyclic.self = cyclic;
		h.send({ ...deckMessage(1), deck: { v: 1, at: new Date(0) } });
		h.send({ ...deckMessage(2), deck: cyclic });
		h.send({ ...deckMessage(3), deck: { v: 1, segments: [undefined] } });
		h.send({ ...deckMessage(4), sceneMetas: { scenes: [{ id: 'a' }] } });
		h.send({ ...deckMessage(5), sceneMetas: [] });
		await flush();
		expect(h.replies).toEqual([
			{ type: 'deck-rejected', seq: 1, message: '덱을 펴지 못했다: deck 이 JSON 값이 아니다' },
			{ type: 'deck-rejected', seq: 2, message: '덱을 펴지 못했다: deck 이 JSON 값이 아니다' },
			{ type: 'deck-rejected', seq: 3, message: '덱을 펴지 못했다: deck 이 JSON 값이 아니다' },
			{ type: 'deck-rejected', seq: 4, message: '덱을 펴지 못했다: sceneMetas 의 장면 메타 0 의 꼴이 맞지 않다' },
			{ type: 'deck-rejected', seq: 5, message: '덱을 펴지 못했다: sceneMetas 가 장면 메타 목록({ scenes: [...] })이 아니다' }
		]);
		expect(h.expandCalls).toEqual([]);
	});

	it('펴 놓은 덱의 값이 맞지 않으면 deck-rejected 로 답한다', async () => {
		const bad: TimelineJson = { ...PLAN, stops: [{ segment: 5, progress: 0, at: 0, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null }] };
		const h = start({ expandDeck: () => bad });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'deck-rejected', seq: 1, message: '펴 놓은 덱의 값이 맞지 않다: stops.0.segment' }
		]);
	});

	it('그 구간의 장면이 scenes 에 없으면 장면 id 를 적은 상자를 그리고 stop 으로, 장면 청크가 올라오지 못하면 stop-failed 로 답한다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2, scenes: { a: { js: `${GEN}/scenes/a.js`, css: [] } } }));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
		expect(themeRoot(h.root).textContent).toBe('슬라이드 코드가 없습니다: b');
		// 그 장면의 청크를 불러오지 못한다
		h.send(deckMessage(2, { at: 2, scenes: { b: { js: `${GEN}/scenes/missing.js`, css: [] } } }));
		await flush();
		expect(h.replies[1]).toEqual({ type: 'stop-failed', seq: 2, at: 2, message: expect.stringContaining('없는 청크') });
	});

	it('테마를 거는 일이 던지면 stop-failed 로 답하고 걸던 스타일을 남기지 않는다. 덱은 남아 다음 key 를 받는다', async () => {
		let broken = true;
		const h = start({
			styleLoaded: (link) => {
				if (broken && link.dataset.themeStyle !== undefined) throw new Error('스타일 확인이 던졌다');
				return Promise.resolve();
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 0, message: expect.stringContaining('스타일 확인이 던졌다') }]);
		expect(themeLinks()).toEqual([]);
		expect(h.mounts).toEqual([]);

		broken = false;
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.slice(1)).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(themeLinks()).toEqual([{ href: abs(THEME_CSS.brand), theme: 'brand' }]);
	});
});
