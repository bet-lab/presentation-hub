// 요소 도구의 명령이 지금 그림에만 닿는지: 낡은 표식, 되감긴 번호, 전환 중, 준비 전, 창 크기, 새 그림, 발표 화면.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { abs, deckBoot, deckMessage, flush, GEN, passFrames, PLAN, start, type Harness, type Input } from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

const generation = GEN.slice(3);
const mounted = new Map<string, HTMLElement>();

/** 진행도에 따라 제목이 바뀌는 장면. 요소는 그대로 두고 글만 바꾼다 */
const titled = (label: string) => ({
	scene: { id: label, version: 1 },
	configureMedia: () => {},
	mount: (target: HTMLElement, input: Input) => {
		const heading = document.createElement('h1');
		const draw = (next: Input): void => { heading.textContent = next.progress >= 0.5 ? '다음' : '처음'; };
		target.append(heading);
		mounted.set(label, target);
		draw(input);
		return { update: draw, destroy: () => target.replaceChildren() };
	}
});
const chunks = { [abs(`${GEN}/scenes/a.js`)]: titled('a'), [abs(`${GEN}/scenes/b.js`)]: titled('b') };
const deck = (over: Partial<TimelineJson['segments'][number]> = {}): TimelineJson => ({
	...PLAN, segments: PLAN.segments.map((segment, i) => ({ ...segment, props: { titles: ['처음', '다음'] }, ...(i === 0 ? over : {}) }))
});
const size = (label = 'a'): string => {
	const title = mounted.get(label)?.querySelector('h1');
	if (!title) throw new Error('제목이 없다');
	return getComputedStyle(title).fontSize;
};
const states = (h: Harness): Record<string, unknown>[] =>
	h.replies.filter((reply): reply is Record<string, unknown> => typeof reply === 'object' && reply !== null && 'type' in reply && reply.type === 'element-state');

/** 편집기가 붙은 문서. 그림은 구간 s1 의 첫 자리다 */
async function connect(timeline: TimelineJson, target: Record<string, unknown> = { segment: 's1', progress: 0 }, options: Parameters<typeof start>[0] = {}) {
	const h = start({ chunks, expandDeck: () => timeline, ...options });
	h.send({ type: 'preview-connect', generation, seq: 1 });
	const ready = h.replies.at(-1);
	if (!ready || typeof ready !== 'object' || !('document' in ready)) throw new Error('문서 번호 누락');
	const base = { document: ready.document, generation, load: 2 };
	const draw = (seq: number, next: Record<string, unknown>, input?: unknown): void =>
		h.send({ type: 'preview', ...base, seq, target: next, ...(input === undefined ? {} : { input }) });
	draw(2, target, deckMessage(2));
	const stamp = { ...base, seq: 2, segment: String(target.segment), batch: 1 };
	const send = async (command: Record<string, unknown>): Promise<Record<string, unknown> | null> => {
		const before = states(h).length;
		h.send({ type: 'element-tool', ...stamp, ...command });
		await flush();
		const fresh = states(h).slice(before);
		expect(fresh.length).toBeLessThan(2);
		return fresh[0] ?? null;
	};
	return { h, draw, send, stamp };
}

const HIT = { act: 'pick', x: 10, y: 10 };
const wear = (px: number) => ({ act: 'try', adjust: [{ at: '/titles', size: px }] });

beforeEach(() => {
	const style = document.createElement('style');
	style.textContent = '* { opacity: 1; font-size: 20px; }';
	document.head.append(style);
	Object.defineProperty(document, 'fonts', { configurable: true, value: { forEach: () => {} } });
	vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
		return this.localName === 'h1' ? new DOMRect(0, 0, 200, 40) : new DOMRect(0, 0, 1280, 800);
	});
	Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [new DOMRect(0, 0, 200, 40)] });
});
afterEach(() => {
	mounted.clear();
	Reflect.deleteProperty(document, 'fonts');
	Reflect.deleteProperty(Range.prototype, 'getClientRects');
	vi.restoreAllMocks();
});

describe('명령을 받는 때', () => {
	it('지금 그림의 표식을 단 명령에 그 표식을 단 답을 하나 낸다', async () => {
		const { h, send, stamp } = await connect(deck());
		// 그림을 내기 전에는 답하지 않는다
		expect(await send({ ...HIT, serial: 1 })).toBeNull();
		await passFrames(h);
		const answer = await send({ ...HIT, serial: 1 });
		expect(answer).toMatchObject({ type: 'element-state', ...stamp, serial: 1, act: 'pick', picked: { place: { at: '/titles/0', text: '처음' } }, columns: null });
		expect(await send({ act: 'hover', x: 900, y: 700, serial: 2 })).toEqual({ type: 'element-state', ...stamp, serial: 2, act: 'hover', over: null });
	});

	it('낡은 표식, 되감긴 번호, 모양이 틀린 명령에는 답하지 않는다', async () => {
		const { h, send } = await connect(deck());
		await passFrames(h);
		expect(await send({ ...HIT, serial: 5 })).not.toBeNull();
		for (const patch of [
			{ generation: 'f'.repeat(16) }, { document: 'b'.repeat(32) }, { load: 1 }, { seq: 3 }, { segment: 's2' }, { batch: 2 }, { serial: 5 }, { serial: 4 },
			{ x: '1' }, { act: 'drop' }, { extra: 1 }
		]) expect(await send({ ...HIT, serial: 6, ...patch }), JSON.stringify(patch)).toBeNull();
		// 자유 배치 도구의 번호와는 따로 센다
		expect(await send({ ...HIT, serial: 6 })).not.toBeNull();
	});

	it('전환을 그리는 중에는 답하지 않는다', async () => {
		const { h, send, draw } = await connect(deck());
		await passFrames(h);
		draw(3, { segment: 's2', t: 0.5 });
		await passFrames(h);
		expect(h.replies.at(-1)).toMatchObject({ type: 'preview-drawn', seq: 3 });
		expect(await send({ ...HIT, seq: 3, segment: 's2', serial: 1 })).toBeNull();
	});

	it('편집기가 붙지 않은 문서와 발표·캡처 문서는 답하지 않는다', async () => {
		for (const boot of [undefined, deckBoot('present'), deckBoot('capture')]) {
			const h = start({ chunks, expandDeck: () => deck(), ...(boot && { boot }) });
			if (boot) h.begin(null);
			else h.send(deckMessage(1, { at: 0 }));
			await passFrames(h);
			h.send({ type: 'element-tool', document: '0'.repeat(32), generation, load: 1, seq: 1, batch: 1, serial: 1, segment: 's1', ...HIT });
			await flush();
			expect(states(h)).toEqual([]);
		}
	});

	it('자유 배치에서는 자리로 묻는 것과 값을 걸어 보는 것만 답한다', async () => {
		const js = GEN + '/scenes/free-layout.js';
		const h = start({
			chunks: { [abs(js)]: titled('free-layout'), [abs(GEN + '/scenes/b.js')]: titled('b') },
			expandDeck: () => deck({ scene: 'free-layout' })
		});
		h.send({ type: 'preview-connect', generation, seq: 1 });
		const ready = h.replies.at(-1);
		if (!ready || typeof ready !== 'object' || !('document' in ready)) throw new Error('문서 번호 누락');
		const stamp = { document: ready.document, generation, load: 2, seq: 2 };
		const input = deckMessage(2, { scenes: { 'free-layout': { js, css: [] }, b: { js: GEN + '/scenes/b.js', css: [] } } });
		h.send({ type: 'preview', ...stamp, input, target: { segment: 's1', beat: 0 } });
		await passFrames(h);
		const acts = [HIT, { act: 'up' }, { act: 'hover', x: 1, y: 1 }, { act: 'look', place: { at: '/titles/0' } }, wear(50)];
		for (const [i, act] of acts.entries()) h.send({ type: 'element-tool', ...stamp, segment: 's1', batch: 1, serial: i + 1, ...act });
		await flush();
		expect(states(h).map(({ act }) => act)).toEqual(['look', 'try']);
	});

	it('장면이 없어 대신 놓은 상자에서는 고를 것이 없다', async () => {
		const { h, send } = await connect(deck({ scene: 'none' }));
		await passFrames(h);
		expect(await send({ ...HIT, serial: 1 })).toMatchObject({ picked: null, columns: null });
	});
});

describe('걷기', () => {
	it('새 그림을 그리면 걸어 본 값과 고른 것을 버리고 덱의 값으로 그린다', async () => {
		const { h, send, draw } = await connect(deck({ adjust: [{ at: '/titles', size: 60 }] }));
		await passFrames(h);
		expect(await send({ ...HIT, serial: 1 })).toMatchObject({ picked: { all: 0 } });
		expect(await send({ ...wear(90), serial: 2 })).toEqual(expect.objectContaining({ act: 'try', box: { x: 0, y: 0, w: 200, h: 40 } }));
		expect(size()).toBe('90px');
		// 같은 구간의 다른 멈춤점은 같은 무대를 다시 그린다
		draw(3, { segment: 's1', progress: 0.5 });
		expect(size()).toBe('60px');
		await passFrames(h);
		expect(await send({ act: 'up', seq: 3, serial: 1 })).toMatchObject({ picked: null });
		expect(await send({ ...HIT, seq: 3, serial: 2 })).toMatchObject({ picked: { place: { at: '/titles/1', text: '다음' } } });
	});

	it('값을 건 답을 기다리는 사이 새 그림을 그리면 옛 명령에는 답하지 않는다', async () => {
		const { h, draw, stamp } = await connect(deck());
		await passFrames(h);
		h.send({ type: 'element-tool', ...stamp, ...wear(90), serial: 1 });
		draw(3, { segment: 's1', progress: 0.5 });
		await passFrames(h);
		expect(states(h)).toEqual([]);
		expect(size()).toBe('20px');
	});

	it('창 크기가 바뀌면 걷고, 새 배치의 명령만 받는다', async () => {
		const { h, send } = await connect(deck());
		await passFrames(h);
		await send({ ...wear(90), serial: 3 });
		h.resize(1000, 700);
		expect(size()).toBe('20px');
		expect(h.replies.at(-1)).toMatchObject({ type: 'preview-layout', layout: { batch: 2 } });
		expect(await send({ ...HIT, serial: 4 })).toBeNull();
		expect(await send({ ...HIT, batch: 2, serial: 1 })).not.toBeNull();
	});

	it('쓰지 않은 그림에는 감시도 스타일시트도 더하지 않고, 쓴 뒤에 문서를 닫으면 남지 않는다', async () => {
		const watch = vi.spyOn(MutationObserver.prototype, 'observe');
		const stop = vi.spyOn(MutationObserver.prototype, 'disconnect');
		const { h, send, draw, stamp } = await connect(deck());
		await passFrames(h);
		draw(3, { segment: 's1', progress: 0.5 });
		await passFrames(h);
		expect([watch.mock.calls.length, document.adoptedStyleSheets.length]).toEqual([0, 0]);
		await send({ ...wear(90), seq: 3, serial: 1 });
		expect([watch.mock.calls.length, document.adoptedStyleSheets.length]).toEqual([2, 1]);
		h.send({ type: 'preview-close', document: stamp.document, generation, seq: 9 });
		expect([stop.mock.calls.length, document.adoptedStyleSheets.length]).toEqual([2, 0]);
	});
});
