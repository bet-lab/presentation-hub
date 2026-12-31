// 덧씌운 값이 덱 길을 따라 걸리는지: 올린 그 차례와 진행도를 바꾼 그 차례, 준비됨, 만든 비율이 다른 구간의 전환, 걸지 못한 값을 알리는 곳.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	abs, deckBoot, deckMessage, deferred, entering, FLOW, fakePlayback, flush, GEN, key, PLAN, passFrames, start, stops, themeRoot,
	type Harness, type Input
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

const generation = GEN.slice(3);
type Segment = TimelineJson['segments'][number];

/** 진행도에 따라 제목 요소를 새로 그리는 장면 */
const titled = (label: string) => ({
	scene: { id: label, version: 1 },
	configureMedia: () => {},
	mount: (target: HTMLElement, input: Input) => {
		const draw = (next: Input): void => {
			const titles = Array.isArray(next.props.titles) ? next.props.titles : [];
			target.innerHTML = `<h1 data-name="${label}">${String(titles[next.progress >= 0.5 ? 1 : 0] ?? '')}</h1>`;
			mounted.set(label, target);
		};
		draw(input);
		return { update: draw, destroy: () => target.replaceChildren() };
	}
});
const mounted = new Map<string, HTMLElement>();
const chunks = { [abs(`${GEN}/scenes/a.js`)]: titled('a'), [abs(`${GEN}/scenes/b.js`)]: titled('b') };

/** 두 구간에 값을 더한 덱. 두 장면은 props.titles 의 첫째를, 진행도 0.5 부터는 둘째를 그린다 */
const deck = (patch: Partial<TimelineJson>, ...segments: Partial<Segment>[]): TimelineJson => ({
	...PLAN,
	...patch,
	segments: (patch.segments ?? PLAN.segments).map((segment, i) => ({ ...segment, props: { titles: ['처음', '다음'] }, ...segments[i] }))
});
const shownStyle = (label: string): CSSStyleDeclaration => {
	const element = mounted.get(label)?.querySelector('h1');
	if (!element) throw new Error(`장면 ${label} 의 제목이 없다`);
	return getComputedStyle(element);
};
const ofType = (h: Harness, type: string): unknown[] =>
	h.replies.filter((reply) => typeof reply === 'object' && reply !== null && 'type' in reply && reply.type === type);

const TITLES = [{ at: '/titles', size: 90 }];

/** jsdom 에는 문서의 글꼴 목록이 없다 */
let faces: { family: string; status: string; loaded: Promise<unknown> }[] = [];
beforeEach(() => {
	faces = [];
	const theme = document.createElement('style');
	theme.textContent = '.ph-theme { --font-sans: sans-serif; }';
	document.head.append(theme);
	Object.defineProperty(document, 'fonts', { configurable: true, value: { forEach: (each: (face: unknown) => void) => { for (const face of faces) each(face); } } });
});
afterEach(() => {
	mounted.clear();
	Reflect.deleteProperty(document, 'fonts');
});

describe('값을 거는 때', () => {
	it('올린 그 차례와 진행도를 바꾼 그 차례에 걸고, 구간마다 제 값을 건다', async () => {
		const h = start({ heldFrames: true, chunks, expandDeck: () => deck({}, { adjust: TITLES }, { adjust: [{ at: '/titles/1', size: 40 }] }) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(shownStyle('a').fontSize).toBe('90px');
		expect(shownStyle('b').fontSize).toBe('40px');
		// 자리 1 에서 a 는 제목 요소를 새로 그린다. 프레임이나 감시를 기다리지 않는다
		await passFrames(h);
		h.send(key('ArrowRight'));
		expect(mounted.get('a')?.textContent).toBe('다음');
		expect(shownStyle('a').fontSize).toBe('90px');
	});

	it('덱 전체 글자는 장면 대신 놓은 상자에도 걸리고, 요소의 값은 그 상자에서 찾지 않는다', async () => {
		const h = start({ chunks: {}, chunk: () => undefined, expandDeck: () => deck({ type: { scale: 2 } }, { scene: 'none', adjust: TITLES }) });
		h.send(deckMessage(1, { at: 0, scenes: {} }));
		await passFrames(h);
		expect(themeRoot(h.root).textContent).toContain('none');
		expect(h.deck.missing()).toEqual([]);
	});

	it('건 값이 부른 글꼴을 다 읽어야 닿는다', async () => {
		const loading = deferred<void>();
		faces = [{ family: 'brand__display', status: 'loading', loaded: loading.promise }];
		const h = start({ chunks, expandDeck: () => deck({}, { adjust: [{ at: '/titles', font: 'display' }] }) });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(shownStyle('a').fontFamily).toContain('brand__display');
		expect(stops(h.replies)).toEqual([]);
		loading.resolve();
		await passFrames(h);
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
	});
});

describe('만든 비율이 다른 구간', () => {
	const kept = { canvas: { w: 1280, h: 720 } };
	const boxed = (h: Harness): number => h.root.querySelectorAll('.ph-fit').length;

	it('장면은 만든 크기를 받고 그 구간에만 줄인 상자가 선다', async () => {
		const inputs: Input[] = [];
		const plain = titled('a');
		const watching = { ...plain, mount: (target: HTMLElement, input: Input) => { inputs.push(input); return plain.mount(target, input); } };
		const h = start({ chunks: { ...chunks, [abs(`${GEN}/scenes/a.js`)]: watching }, expandDeck: () => deck({}, kept, { canvas: { w: 1280, h: 720, fit: 'redraw' } }) });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(inputs[0]?.canvas).toEqual({ width: 1280, height: 720 });
		expect(boxed(h)).toBe(1);
		expect(mounted.get('a')?.className).toBe('ph-fit');
		expect(mounted.get('b')?.className).toBe('ph-theme');
	});

	it('값이 하나도 없어도 장면이 준비를 마치며 칠한 바탕을 여백에 칠한다', async () => {
		const loaded = deferred<void>();
		const plain = titled('a');
		const late = {
			...plain,
			mount: (target: HTMLElement, input: Input) => ({
				...plain.mount(target, input),
				ready: loaded.promise.then(() => { target.firstElementChild?.setAttribute('style', 'background: rgb(7, 8, 9)'); })
			})
		};
		const h = start({ chunks: { ...chunks, [abs(`${GEN}/scenes/a.js`)]: late }, expandDeck: () => deck({}, kept) });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(stops(h.replies)).toEqual([]);
		loaded.resolve();
		await passFrames(h);
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		expect(themeRoot(h.root).style.background).toBe('rgb(7, 8, 9)');
	});

	/** 구간 1 로 넘어가는 첫 프레임까지 그린 뒤의 전환 보고 */
	const crossed = async (timeline: TimelineJson): Promise<unknown> => {
		const h = start({ heldFrames: true, chunks, playback: fakePlayback({ flowing: true }), expandDeck: () => timeline });
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		const [report] = ofType(h, 'transition');
		return report;
	};
	const REASON = '화면 맞춤이 다른 슬라이드라 교차로 재생합니다';

	it('맞춤이 다르면 앵커를 견주기 전에 교차로 바꾸고, 같으면 앵커를 견준다', async () => {
		const morph = entering({ kind: 'morph' });
		const names = { morphCandidates: ['heading'] };
		expect(await crossed(deck(morph, kept, names))).toMatchObject({ requested: 'morph', actual: 'crossfade', matched: [], excluded: [], reason: REASON });
		expect(await crossed(deck(morph, kept))).toMatchObject({ reason: REASON });
		// 준비를 기다리는 동안에는 아직 보고가 없다
		expect(await crossed(deck(morph, kept, { ...names, ...kept }))).toBeUndefined();
		// 덱의 비율로 다시 그린 구간과, 덱과 같은 비율로 만든 구간은 값이 없는 것과 같다
		expect(await crossed(deck(morph, { canvas: { w: 1280, h: 720, fit: 'redraw' } }, { ...names, canvas: { w: 1280, h: 800 } }))).toBeUndefined();
	});

	it('이어 가기도 맞춤이 다르면 교차다', async () => {
		const next = entering({ kind: 'continue' }, { seed: PLAN.segments[0]?.seed, continueFrom: 0 });
		expect(await crossed(deck(next))).toMatchObject({ requested: 'continue', actual: 'continue', reason: null });
		expect(await crossed(deck(next, kept))).toMatchObject({ requested: 'continue', actual: 'crossfade', reason: REASON });
	});

	it('편집 화면의 경고도 맞춤을 먼저 적는다', async () => {
		const h = start({ chunks, expandDeck: () => deck(entering({ kind: 'morph' }), kept, { warnings: ['공통으로 선언한 앵커가 없다'] }) });
		h.send({ type: 'preview-connect', generation, seq: 1 });
		const document = documentOf(h);
		h.send({ type: 'preview', document, generation, load: 2, seq: 2, input: deckMessage(2), target: { segment: 's1', beat: 0 } });
		await passFrames(h);
		expect(ofType(h, 'preview-drawn')).toEqual([expect.objectContaining({ warnings: [{ segment: 's2', message: REASON }] })]);
	});
});

const documentOf = (h: Harness): string => {
	const ready = h.replies.at(-1);
	if (!ready || typeof ready !== 'object' || !('document' in ready) || typeof ready.document !== 'string') throw new Error('문서 번호 누락');
	return ready.document;
};

describe('걸지 못한 값', () => {
	// 둘째 항목은 진행도 0.5 부터 보이는 제목이고, 셋째는 화면에 없는 글이다
	const adjust = [{ at: '/titles/0', size: 90 }, { at: '/titles/1', size: 40 }];
	const miss = (item: number) => ({ segment: 0, item, font: null });
	/** 편집기에는 구간을 번호가 아니라 id 로 알린다 */
	const told = (item: number) => ({ ...miss(item), segment: 's1' });

	it('편집 화면에는 앞에 보낸 것과 다를 때만 그림을 낸 뒤에 보낸다', async () => {
		const h = start({ chunks, expandDeck: () => deck({}, { adjust }) });
		h.send({ type: 'preview-connect', generation, seq: 1 });
		const base = { type: 'preview', document: documentOf(h), generation, load: 2 };
		const show = async (seq: number, target: Record<string, unknown>, input?: unknown): Promise<string[]> => {
			const before = h.replies.length;
			h.send({ ...base, seq, target, ...(input === undefined ? {} : { input }) });
			await passFrames(h);
			return h.replies.slice(before).map((reply) => (typeof reply === 'object' && reply !== null && 'type' in reply ? String(reply.type) : ''));
		};
		expect(await show(2, { segment: 's1', progress: 0 }, deckMessage(2))).toEqual(['preview-drawn', 'values-missing']);
		expect(h.replies.at(-1)).toEqual({ type: 'values-missing', generation, document: base.document, seq: 2, load: 2, missing: [told(1)] });
		expect(await show(3, { segment: 's1', progress: 0.1 })).toEqual(['preview-drawn']);
		expect(await show(4, { segment: 's1', progress: 0.5 })).toEqual(['preview-drawn', 'values-missing']);
		expect(h.replies.at(-1)).toMatchObject({ seq: 4, missing: [told(0)] });
		expect(await show(5, { segment: 's2', progress: 1 })).toEqual(['preview-drawn', 'values-missing']);
		expect(h.replies.at(-1)).toMatchObject({ seq: 5, missing: [] });
	});

	it('장면이 스스로 화면을 바꿔 달라져도 알린다', async () => {
		const h = start({ chunks, expandDeck: () => deck({}, { adjust }) });
		h.send({ type: 'preview-connect', generation, seq: 1 });
		h.send({ type: 'preview', document: documentOf(h), generation, load: 2, seq: 2, input: deckMessage(2), target: { segment: 's1', progress: 0 } });
		await passFrames(h);
		const title = mounted.get('a')?.querySelector('h1');
		if (!title) throw new Error('제목이 없다');
		title.textContent = '다음';
		await vi.waitFor(() => expect(h.replies.at(-1)).toMatchObject({ type: 'values-missing', seq: 2, missing: [told(0)] }));
	});

	it('값이 없는 덱의 편집 화면과 발표 화면에는 보내지 않고, 캡처 창구가 지금 자리의 것을 내놓는다', async () => {
		const plain = start({ chunks, expandDeck: () => deck({}) });
		plain.send({ type: 'preview-connect', generation, seq: 1 });
		plain.send({ type: 'preview', document: documentOf(plain), generation, load: 2, seq: 2, input: deckMessage(2), target: { segment: 's1', progress: 0 } });
		await passFrames(plain);
		expect(ofType(plain, 'values-missing')).toEqual([]);

		const h = start({ chunks, boot: deckBoot('capture'), expandDeck: () => deck({ ...FLOW, type: { title: { font: 'none' } } }, { adjust }) });
		expect(h.deck.missing()).toEqual([]);
		h.begin(null);
		await passFrames(h);
		const font = { segment: null, item: null, font: 'none' };
		expect(h.deck.missing()).toEqual([font, miss(1)]);
		await h.deck.seek(1);
		expect(h.deck.missing()).toEqual([font, miss(0)]);
		await h.deck.seek(2);
		expect(h.deck.missing()).toEqual([font]);
		expect(ofType(h, 'values-missing')).toEqual([]);
	});
});
