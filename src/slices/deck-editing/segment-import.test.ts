import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import { bringSlides, broughtTerms, firstPlace, notNow, openSource, pickSlides, spotIn } from './segment-import.client.ts';
import { createSource } from './segment-import.svelte.ts';
import { placesIn } from './segment-send.client.ts';

const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', themes: {}, scenes: {},
	sceneMetas: { scenes: [{
		id: 'map', version: 1, name: '지도', kind: 'slide', fields: { label: { kind: 'text', label: '지명', description: null } },
		anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
	}] }
};
const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'map', sceneVersion: 1, seed: 1, props: { label: id }, beats: [], ...more });
const deckOf = (id: string, segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id, title: id + ' 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments, ...more });
const labels = (deck: DeckJson) => deck.segments.map(({ props }) => props.label).join('');
const never = new AbortController().signal;
const reply = (deck: DeckJson, writable: '0' | '1') => new Response(formatDeck(deck), {
	headers: { etag: '"' + '1'.repeat(64) + '"', 'x-deck-writable': writable }
});

const source = deckOf('source', [
	row('a'), row('b', { part: 'p' }), row('c', { part: 'p' }),
	row('d', { takes: [{ id: 'x', name: '지금', use: true }, { id: 'y', name: '전', scene: 'map', sceneVersion: 1, seed: 2, props: { label: '쓰지 않는 글' }, beats: [] }] })
]);

describe('가져올 덱', () => {
	it('읽기 전용이어도 읽고, 답이 덱이 아니면 null이다', async () => {
		const request = vi.fn(async () => reply(source, '0'));
		expect(await openSource({ id: 'source', workspace: 'paper' }, generation.sceneMetas, never, request)).toEqual(source);
		expect(request).toHaveBeenCalledWith('/api/w/paper/decks/source', expect.anything());
		expect(await openSource({ id: 'source' }, generation.sceneMetas, never, async () => new Response('', { status: 500 }))).toBeNull();
	});
});

describe('고르기', () => {
	it('누르면 고르고 다시 누르면 푼다. 누른 차례와 상관없이 원래 덱의 차례다', () => {
		const picked = pickSlides(source, pickSlides(source, [], 'd', null), 'a', null);
		expect(picked).toEqual(['a', 'd']);
		expect(pickSlides(source, picked, 'd', null)).toEqual(['a']);
	});

	it('이어 고르면 그 사이를 모두 더하고, 앞서 고른 것은 풀지 않는다', () => {
		expect(pickSlides(source, ['a'], 'b', 'd')).toEqual(['a', 'b', 'c', 'd']);
		expect(pickSlides(source, ['b'], 'c', 'b')).toEqual(['b', 'c']);
		expect(pickSlides(source, [], 'b', '없는 것')).toEqual(['b']);
	});

	it('이어 고르기는 마지막으로 누른 것에서 시작하고, 모두 해제하면 시작점도 잊는다', async () => {
		const { actions } = await opened(deckOf('to', []));
		vi.stubGlobal('fetch', async () => reply(source, '1'));
		const from = createSource(actions);
		await from.open({ id: 'source', title: 'source 덱', theme: 'default', canvas: { w: 1280, h: 720 }, segmentCount: 4 });
		from.pick('d', null);
		expect(from.anchor).toBe('d');
		from.all();
		expect(from.picked).toEqual(['a', 'b', 'c', 'd']);
		from.all();
		expect([from.picked, from.anchor]).toEqual([[], null]);
		from.pick('a', from.anchor);
		expect(from.picked).toEqual(['a']);
	});
});

describe('이 덱에서 달라지는 것', () => {
	it('같은 설정의 덱이면 없다', () => {
		expect(broughtTerms(source, ['a'], deckOf('to', []))).toEqual({ reshaped: false, theme: false, letters: false, frame: false, linked: 0, spare: 0 });
	});

	it('테마, 덱 전체 글자, 이어진 구간의 일부, 쓰지 않는 버전을 알린다', () => {
		const to = deckOf('to', [], { theme: 'night', type: { scale: 1.2 } });
		expect(broughtTerms(source, ['b', 'd'], to)).toEqual({ reshaped: false, theme: true, letters: true, frame: false, linked: 2, spare: 1 });
	});

	it('쪽 번호와 출처 표시가 한 덱에만 있으면 알리고, 고른 것이 모두 꺼 두었으면 알리지 않는다', () => {
		const framed = { ...source, pageFrame: true, segments: [row('a'), row('b', { pageFrame: false })] };
		expect(broughtTerms(framed, ['a', 'b'], deckOf('to', [])).frame).toBe(true);
		expect(broughtTerms(source, ['a'], deckOf('to', [], { pageFrame: true })).frame).toBe(true);
		expect(broughtTerms(framed, ['b'], deckOf('to', [])).frame).toBe(false);
		expect(broughtTerms(framed, ['a'], deckOf('to', [], { pageFrame: true })).frame).toBe(false);
	});

	it('비율은 새로 적을 것이 있을 때만 묻는다', () => {
		const to = deckOf('to', [], { canvas: { w: 1280, h: 800 } });
		const mixed = { ...source, segments: [row('a'), row('b', { canvas: { w: 1280, h: 800 } })] };
		expect(broughtTerms(mixed, ['a', 'b'], to).reshaped).toBe(true);
		expect(broughtTerms(mixed, ['b'], to).reshaped).toBe(false);
	});
});

const stops: (() => void)[] = [];
afterEach(() => { vi.unstubAllGlobals(); for (const stop of stops.splice(0)) stop(); });

async function opened(deck: DeckJson, writable: '0' | '1' = '1', publish: (now: EditorSnapshot) => void = vi.fn()) {
	const session = createEditorSession({
		id: deck.id, generation, previews: {}, library: 0, position: null, onposition: vi.fn(), focus: vi.fn(), notify: vi.fn(),
		publish, kept: vi.fn(), request: async () => reply(deck, writable)
	});
	stops.push(session.dispose);
	await session.saving.refresh();
	return session;
}

describe('놓을 자리', () => {
	const deck = deckOf('to', [row('x'), row('y'), row('z')]);
	const at = (...segments: DeckJson['segments']) => ({ deck: { ...deck, segments }, generation });

	it('함께 고른 것의 마지막 뒤에서 시작하고, 마지막 구간의 뒤는 맨 뒤다', () => {
		expect(firstPlace({ deck, chosen: ['x', 'y'] })).toBe('after:y');
		expect(firstPlace({ deck, chosen: ['x', 'z'] })).toBe('last');
		expect(firstPlace({ deck: deckOf('to', []), chosen: [] })).toBe('last');
	});

	it('고른 구간이 없어지면 비고, 마지막이 되면 맨 뒤다', () => {
		const spot = (view: ReturnType<typeof at>) => spotIn(placesIn(view), 'after:y', view.deck)?.value;
		expect(spot(at(row('x'), row('y'), row('z')))).toBe('after:y');
		expect(spot(at(row('x'), row('y')))).toBe('last');
		expect(spot(at(row('x'), row('z')))).toBeUndefined();
		// 'undefined'도 쓸 수 있는 id다. 빈 덱의 없는 마지막 구간과 헷갈리지 않는다.
		expect(spotIn(placesIn(at()), 'after:undefined', at().deck)).toBeUndefined();
	});
});

describe('지금 넣을 수 없는 까닭', () => {
	it('읽기 전용 덱을 저장하는 중이라고 적지 않는다', async () => {
		const seen: EditorSnapshot[] = [];
		await opened(deckOf('to', []), '0', (now) => seen.push(now));
		const { view, save } = seen.at(-1) ?? {};
		expect(view && save && notNow(view, save)).toBe('읽기 전용 덱이라 넣을 수 없습니다.');
	});

	it('이력, 저장하지 못한 까닭, 잠긴 까닭, 저장 중을 가려 적고, 쓸 수 있으면 비운다', async () => {
		const seen: EditorSnapshot[] = [];
		const { actions } = await opened(deckOf('to', []), '1', (now) => seen.push(now));
		const save = seen.at(-1)?.save;
		if (!save) throw new Error('저장 상태가 없다');
		const [view, locked] = [actions.current(), { ...save, writable: false, readOnly: true }];
		expect(notNow(view, save)).toBe('');
		const peek = { deck: view.deck, now: view.deck, commit: '1'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: null };
		expect(notNow({ ...view, peek }, save)).toContain('이력을 보고 있어');
		const shut = { ...view, writable: false };
		expect(notNow(shut, { ...locked, error: '저장하지 못했다', hold: '밖에서 바뀌었다' })).toBe('저장하지 못했다');
		expect(notNow(shut, { ...locked, hold: '밖에서 바뀌었다' })).toBe('밖에서 바뀌었다');
		expect(notNow(shut, { ...locked, readOnly: false })).toBe('이 덱을 저장하는 중이라 잠시 넣을 수 없습니다.');
	});
});

describe('넣기', () => {
	const to = deckOf('to', [row('x'), row('y')]);

	it.each([['first', 'acxy'], [{ after: 'x' }, 'xacy'], ['last', 'xyac']] as const)('%j에 원래 차례로 넣고, 넣은 것을 고르고, 한 번에 되돌린다', async (place, want) => {
		const { actions, step } = await opened(to);
		expect(bringSlides(actions, source, ['c', 'a'], { place, redraw: false })).toBe(true);
		const { deck, chosen, segment } = actions.current();
		expect(labels(deck)).toBe(want);
		const added = deck.segments.filter(({ id }) => id !== 'x' && id !== 'y');
		expect(chosen).toEqual(added.map(({ id }) => id));
		expect(segment?.id).toBe(added[0]?.id);
		// 원래 덱의 id는 하나도 이어 쓰지 않는다.
		expect(added.filter(({ id }) => source.segments.some((from) => from.id === id))).toEqual([]);
		step('undo');
		expect(actions.current().deck).toEqual(to);
	});

	it('함께 넣은 이어진 구간끼리만 새 묶음으로 잇는다', async () => {
		const { actions } = await opened(to);
		bringSlides(actions, source, ['b', 'c'], { place: 'last', redraw: false });
		bringSlides(actions, source, ['b'], { place: 'last', redraw: false });
		const [first, second, alone] = actions.current().deck.segments.slice(2).map(({ part }) => part);
		expect(first).toBeDefined();
		expect(second).toBe(first);
		expect(first).not.toBe('p');
		expect(alone === undefined || ![first, 'p'].includes(alone)).toBe(true);
	});

	it('넣을 자리의 슬라이드가 없어졌으면 넣지 않는다', async () => {
		const { actions } = await opened(to);
		expect(bringSlides(actions, source, ['a'], { place: { after: 'gone' }, redraw: false })).toBe(false);
		expect(actions.current().deck).toEqual(to);
	});

	it('쓰지 않는 버전은 두고 오고, 비율이 다르면 만든 비율을 적는다', async () => {
		const { actions } = await opened({ ...to, canvas: { w: 1280, h: 800 } });
		bringSlides(actions, source, ['d'], { place: 'last', redraw: false });
		bringSlides(actions, source, ['a'], { place: 'last', redraw: true });
		const [kept, redrawn] = actions.current().deck.segments.slice(2);
		expect(kept?.canvas).toEqual({ w: 1280, h: 720 });
		expect(redrawn?.canvas).toEqual({ w: 1280, h: 720, fit: 'redraw' });
		expect(JSON.stringify(actions.current().deck)).not.toContain('쓰지 않는 글');
	});
});
