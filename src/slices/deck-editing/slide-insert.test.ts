import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyEdit } from './edit.client.ts';
import type { EditorActions, EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import { watchInsert } from './segment-list.client.ts';
import { slidesOf, type Slide } from './slide-find.client.ts';
import { insertsDone, insertSlide } from './slide-insert.client.ts';
import { slideList } from './slide-list.client.ts';

const segment = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'board', sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...more });
const deckOf = (id: string, segments: SegmentJson[], h: 720 | 800 = 720): DeckJson =>
	({ v: 1, id, title: id, canvas: { w: 1280, h }, theme: 'default', segments });
const made = segment('made', { beats: [{ at: 0.5, notes: '멈춤 노트' }], notes: '노트', adjust: [{ at: '/title', size: 40 }] });
const source = deckOf('other', [made, segment('rest')]);
const tag = '"' + 'c'.repeat(64) + '"';
/** 목록에서 본 것과 지금 파일의 것이 다를 때의 까닭 */
const CHANGED = '그 사이 바뀐 슬라이드라 넣지 않았습니다. 새 모습을 보고 다시 누르세요.';
afterEach(() => { document.body.replaceChildren(); });

/** 편집 중인 덱과 그 편집 동작. 첫 슬라이드를 고른 채로 시작하고, taken은 놓은 뒤 옮겨 간 슬라이드다 */
function editor(deck = deckOf('mine', [segment('a'), segment('b')])) {
	let view: EditorView = {
		deck, segment: deck.segments[0] ?? null, chosen: deck.segments.slice(0, 1).map(({ id }) => id), target: null, warnings: [], preview: null,
		writable: true, peek: null, readOnly: false, savedTag: tag, revision: 1, acts: 1, library: 0,
		generation: { id: 'a'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [] } }, previews: {}
	};
	const moved: string[] = [];
	/** 허브 밖에서 바뀐 것. act는 사용자가 한 일이다 */
	const put = (change: Partial<EditorView>) => { view = { ...view, ...change, revision: view.revision + 1 }; };
	const act = (change: Partial<EditorView>) => put({ ...change, acts: view.acts + 1 });
	const commit: EditorActions['commit'] = (op, target) => {
		const result = applyEdit(view.deck, op, view.generation.sceneMetas);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		// 새 슬라이드로 가지 않고 넣기만 하면 사용자가 하던 일은 그대로다
		if (!target && view.segment) put({ deck: result.deck });
		else if (!target) act({ deck: result.deck, segment: result.deck.segments[0] ?? null, chosen: result.deck.segments.slice(0, 1).map(({ id }) => id) });
		else {
			act({ deck: result.deck, segment: result.deck.segments.find(({ id }) => id === target.segment) ?? null });
			moved.push(target.segment);
		}
		return true;
	};
	let serial = 0;
	const actions: EditorActions = {
		commit, select: vi.fn(), choose: (ids) => { if (ids.join() !== view.chosen.join()) act({ chosen: [...ids] }); }, current: () => view, cancel: vi.fn(), notify: vi.fn(), preview: () => false,
		freshId: () => 'new-' + ++serial, media: async () => ({ ok: false, message: '' }), draft: () => () => undefined, lost: vi.fn(),
		saved: async () => true, presentCopy: vi.fn(), withCommit: (run) => run(), transfer: vi.fn(), stands: vi.fn(), takeBack: vi.fn(), forget: vi.fn(), unsent: () => false
	};
	return { actions, put, act, moved, titles: () => view.deck.segments.map(({ props }) => props.title), segments: () => view.deck.segments };
}

/** 덱 파일을 주는 서버. 답하기 전에 before를 부른다 */
const serve = (deck: DeckJson, before = () => {}): typeof fetch => async () => {
	before();
	return new Response(formatDeck(deck), { headers: { etag: tag, 'x-deck-writable': '0' } });
};
/** 열어 줄 때까지 답하지 않는 서버와, 여는 함수 */
const held = (deck: DeckJson): [typeof fetch, () => void] => {
	const { promise, resolve } = Promise.withResolvers<void>();
	return [async (...input) => { await promise; return serve(deck)(...input); }, resolve];
};
const settle = () => new Promise((resolve) => { setTimeout(resolve); });
const slideOf = (deck: DeckJson, id: string): Slide => {
	const found = slidesOf(slideList({
		generation: 'g', scenes: { scenes: [] }, times: new Map(), decks: [{ id: deck.id, opened: { ok: true, deck, warnings: [] } }]
	})).find((slide) => slide.id === id);
	if (!found) throw new Error(id);
	return found;
};

describe('만든 슬라이드 넣기', () => {
	it('고른 슬라이드 뒤에 내용, 멈춤 지점, 노트, 맞춤을 새 id로 넣고 그 슬라이드로 간다. 원본 덱은 읽기 전용이어도 된다', async () => {
		const mine = editor();
		expect(await insertSlide(mine, slideOf(source, 'made'), undefined, serve(source))).toEqual({ ok: true, index: 1, ratio: null });
		expect(mine.titles()).toEqual(['a', 'made', 'b']);
		expect(mine.segments()[1]).toEqual({ ...made, id: 'new-1' });
		expect(mine.moved).toEqual(['new-1']);
	});

	it('끌어 놓은 자리에 넣는다. 읽는 사이 앞에 다른 슬라이드가 끼어도 그 자리의 앞 슬라이드 뒤에 놓는다', async () => {
		for (const [at, expected] of [[0, ['made', 'x', 'a', 'b']], [2, ['x', 'a', 'b', 'made']]] as const) {
			const mine = editor();
			const later = () => mine.put({ deck: deckOf('mine', [segment('x'), segment('a'), segment('b')]) });
			await insertSlide(mine, slideOf(source, 'made'), at, serve(source, later));
			expect(mine.titles()).toEqual(expected);
		}
	});

	it('읽는 사이 덱이 허브 밖에서 바뀌면 새 슬라이드로 가고, 사용자가 덱을 고치거나 다른 것을 골랐으면 보던 슬라이드에 남는다', async () => {
		const deck = deckOf('mine', [segment('x'), segment('a'), segment('b')]);
		const meanwhile: [(mine: ReturnType<typeof editor>) => void, string[]][] = [
			[(mine) => mine.put({ deck }), ['new-1']],
			// 고른 슬라이드가 밖에서 지워져 이웃이 대신 골라졌다
			[(mine) => mine.put({ deck: deckOf('mine', [segment('b')]), segment: segment('b'), chosen: ['b'] }), ['new-1']],
			[(mine) => mine.act({ deck }), []],
			[(mine) => mine.act({ segment: segment('b'), chosen: ['b'] }), []]
		];
		for (const [act, moved] of meanwhile) {
			const mine = editor();
			await insertSlide(mine, slideOf(source, 'made'), undefined, serve(source, () => act(mine)));
			expect(mine.moved).toEqual(moved);
		}
	});

	it('앞의 것을 읽는 동안 이어 누른 것도 누른 차례대로 넣고, 하던 일이 그대로면 마지막 것으로 간다', async () => {
		const mine = editor();
		const [slow, open] = held(source);
		const first = insertSlide(mine, slideOf(source, 'made'), undefined, slow);
		const second = insertSlide(mine, slideOf(source, 'rest'), undefined, serve(source));
		const third = insertSlide(mine, slideOf(source, 'made'), 0, serve(source));
		await settle();
		expect(mine.titles()).toEqual(['a', 'b']);
		open();
		expect(await Promise.all([first, second, third])).toEqual([1, 2, 0].map((index) => ({ ok: true, index, ratio: null })));
		expect(mine.titles()).toEqual(['made', 'a', 'made', 'rest', 'b']);
		expect(mine.moved).toEqual(['new-1', 'new-2', 'new-3']);
		// 다 넣은 뒤에 누른 것은 앞의 것과 상관없이 지금 고른 슬라이드의 뒤다
		mine.act({ segment: mine.segments()[1] ?? null, chosen: ['a'] });
		await insertSlide(mine, slideOf(source, 'rest'), undefined, serve(source));
		expect(mine.titles()).toEqual(['made', 'a', 'rest', 'made', 'rest', 'b']);
	});

	it('먼저 넣은 것을 지웠으면 그 자리에, 이미 보고 누른 것 앞이면 누른 자리에 넣는다', async () => {
		const mine = editor();
		const [slow, open] = held(source);
		const first = insertSlide(mine, slideOf(source, 'made'), undefined, serve(source));
		const second = insertSlide(mine, slideOf(source, 'rest'), undefined, slow);
		await first;
		expect(mine.titles()).toEqual(['a', 'made', 'b']);
		const between = insertSlide(mine, slideOf(source, 'made'), 1, serve(source));
		mine.act({ deck: deckOf('mine', [segment('a'), segment('b')]) });
		open();
		await Promise.all([second, between]);
		expect(mine.titles()).toEqual(['a', 'rest', 'made', 'b']);
		expect(mine.moved).toEqual(['new-1']);
	});

	it('넣기만 하고 고른 슬라이드를 둔 뒤에 이어 누르면 먼저 넣은 것 뒤에 놓는다. 그 자리를 끌어 가리켰거나 다른 것을 골랐다 돌아왔으면 그 자리다', async () => {
		document.body.innerHTML = '<div data-editor-list><section data-scene-browser><input id="search"></section></div>';
		const search = document.querySelector('input');
		search?.focus();
		const mine = editor();
		/** 읽는 사이 다른 말을 찾기 시작했다 */
		const more = (id: string, at?: number) => insertSlide(mine, slideOf(source, id), at, serve(source, () => { if (search) search.value += '.'; }));
		await more('made');
		await more('rest');
		expect(mine.titles()).toEqual(['a', 'made', 'rest', 'b']);
		await more('rest', 1);
		expect(mine.titles()).toEqual(['a', 'rest', 'made', 'rest', 'b']);
		mine.act({ segment: segment('b'), chosen: ['b'] });
		mine.act({ segment: segment('a'), chosen: ['a'] });
		await more('made');
		expect(mine.titles()).toEqual(['a', 'made', 'rest', 'made', 'rest', 'b']);
		expect(mine.moved).toEqual([]);
	});

	it('기다리는 것을 같은 자리에 또 누르면 한 번만 넣고, 마지막에 누른 때부터 하던 일이 그대로면 그 슬라이드로 간다', async () => {
		const mine = editor();
		const [slow, open] = held(source);
		const once = insertSlide(mine, slideOf(source, 'made'), undefined, slow);
		mine.act({});
		const twice = insertSlide(mine, slideOf(source, 'made'), undefined, serve(source));
		open();
		expect(await Promise.all([once, twice])).toEqual([1, 1].map((index) => ({ ok: true, index, ratio: null })));
		expect(mine.titles()).toEqual(['a', 'made', 'b']);
		expect(mine.moved).toEqual(['new-1']);
	});

	it('기다리는 것을 다른 슬라이드를 고른 뒤에 또 누르면 그 자리에도 넣고, 이 덱의 슬라이드는 다시 누른 때의 내용을 넣는다', async () => {
		const mine = editor();
		const [slow, open] = held(source);
		const all = [insertSlide(mine, slideOf(source, 'made'), undefined, slow)];
		mine.act({ segment: segment('b'), chosen: ['b'] });
		all.push(insertSlide(mine, slideOf(source, 'made'), undefined, serve(source)));
		const own = slideOf(deckOf('mine', [segment('a'), segment('b')]), 'b');
		all.push(insertSlide(mine, own));
		mine.put({ deck: deckOf('mine', [segment('a'), segment('b', { props: { title: '고친 b' } })]) });
		all.push(insertSlide(mine, own));
		open();
		await Promise.all(all);
		expect(mine.titles()).toEqual(['a', 'made', '고친 b', 'made', '고친 b']);
	});

	it('빈 덱에서는 먼저 넣은 것이 저절로 골라져도 이어 누른 것으로 간다', async () => {
		const mine = editor(deckOf('mine', []));
		const [slow, open] = held(source);
		let sought = '처음';
		const first = insertSlide(mine, slideOf(source, 'made'), undefined, slow, watchInsert(() => sought));
		sought = '다음';
		const second = insertSlide(mine, slideOf(source, 'rest'), undefined, serve(source), watchInsert(() => sought));
		open();
		await Promise.all([first, second]);
		expect(mine.titles()).toEqual(['made', 'rest']);
		expect(mine.moved).toEqual(['new-2']);
	});

	it('앞의 것을 넣지 못해도 뒤의 것은 넣고, 까닭은 다 넣은 뒤에 알릴 수 있다', async () => {
		const mine = editor();
		const [slow, open] = held(source);
		const failed = insertSlide(mine, slideOf(source, 'made'), undefined, async () => { throw new TypeError('network'); });
		const added = insertSlide(mine, slideOf(source, 'rest'), undefined, slow);
		expect(await failed).toMatchObject({ ok: false });
		const told = vi.fn();
		void insertsDone(mine.actions).then(told);
		await settle();
		expect(told).not.toHaveBeenCalled();
		open();
		expect(await added).toEqual({ ok: true, index: 1, ratio: null });
		await settle();
		expect(told).toHaveBeenCalledOnce();
		expect(mine.titles()).toEqual(['a', 'rest', 'b']);
	});

	it('읽는 사이 목록에서 다른 것을 찾거나 다른 칸에서 쓰기 시작했을 때만 새 슬라이드로 가지 않는다', async () => {
		document.body.innerHTML = '<div data-editor-list><section data-scene-browser><input id="search"><button id="result"></button></section></div>' +
			'<main tabindex="-1"><section data-scene-browser><button id="center"></button></section><textarea id="notes"></textarea><button id="opener"></button></main>';
		const at = (id: string) => document.querySelector<HTMLElement>(id);
		/** 목록에서 지금 찾는 것. 닫혔으면 undefined다 */
		let sought: string | undefined;
		const meanwhile: [string, () => void, string[]][] = [
			['그대로 기다린다', () => {}, ['new-1']],
			['초점만 잃는다', () => at('#search')?.blur(), ['new-1']],
			['목록을 닫아 연 단추가 초점을 받는다', () => { sought = undefined; at('#opener')?.focus(); }, ['new-1']],
			['빈 곳을 눌러 본문이 초점을 받는다', () => at('main')?.focus(), ['new-1']],
			// 첫 슬라이드가 들어오면 사라지는 자리라 남겨 둘 것이 없다
			['빈 덱의 가운데 목록으로 옮긴다', () => at('#center')?.focus(), ['new-1']],
			['다른 칸에서 쓴다', () => at('#notes')?.focus(), []],
			['목록의 결과로 내려간다', () => at('#result')?.focus(), []],
			['다른 말을 찾는다', () => { sought = '다른 말'; }, []],
			['다른 말을 찾고 빈 곳을 누른다', () => { sought = '다른 말'; at('main')?.focus(); }, []],
			['다른 말을 찾다가 목록을 닫는다', () => { sought = '다른 말'; sought = undefined; at('#opener')?.focus(); }, ['new-1']]
		];
		for (const [what, act, moved] of meanwhile) {
			at('#search')?.focus();
			sought = '찾던 말';
			const mine = editor();
			await insertSlide(mine, slideOf(source, 'made'), undefined, serve(source, act), watchInsert(() => sought));
			expect(mine.titles()).toEqual(['a', 'made', 'b']);
			expect([what, mine.moved]).toEqual([what, moved]);
		}
	});

	it('빈 덱의 가운데 목록에서는 그 검색 칸에 새로 쓰고 있을 때만 새 슬라이드로 가지 않는다', async () => {
		document.body.innerHTML = '<section data-scene-browser><input id="search"><button id="tab"></button></section>';
		const search = document.querySelector('input');
		const meanwhile: [() => void, string[]][] = [
			[() => {}, ['new-1']],
			[() => document.querySelector('button')?.focus(), ['new-1']],
			[() => { if (search) search.value = '다른 말'; }, []]
		];
		for (const [act, moved] of meanwhile) {
			search?.focus();
			const mine = editor();
			await insertSlide(mine, slideOf(source, 'made'), undefined, serve(source, act));
			expect(mine.moved).toEqual(moved);
		}
	});

	it('목록 밖의 입력 칸에서 쓰던 중에 넣으면 새 슬라이드로 가지 않는다', async () => {
		document.body.innerHTML = '<textarea></textarea>';
		document.querySelector('textarea')?.focus();
		const mine = editor();
		await insertSlide(mine, slideOf(source, 'made'), undefined, serve(source));
		expect(mine.titles()).toEqual(['a', 'made', 'b']);
		expect(mine.moved).toEqual([]);
	});

	it('이 덱의 슬라이드는 서버에 묻지 않고 아직 저장하지 않은 지금 내용을 넣는다', async () => {
		const old = deckOf('mine', [segment('a', { props: { title: '저장된 글' } })]);
		const mine = editor(deckOf('mine', [segment('a', { props: { title: '고친 글' } })]));
		const request = vi.fn<typeof fetch>();
		await insertSlide(mine, slideOf(old, 'a'), undefined, request);
		expect(mine.titles()).toEqual(['고친 글', '고친 글']);
		expect(request).not.toHaveBeenCalled();
	});

	it('비율이 다른 덱에서 온 슬라이드는 원래 비율로 놓고 그 비율을 알려 준다', async () => {
		const mine = editor();
		const tall = deckOf('tall', [made], 800);
		expect(await insertSlide(mine, slideOf(tall, 'made'), undefined, serve(tall))).toEqual({ ok: true, index: 1, ratio: { ids: ['new-1'], canvas: { w: 1280, h: 800 } } });
		expect(mine.segments()[1]?.canvas).toEqual({ w: 1280, h: 800 });
	});

	it.each<[string, (mine: ReturnType<typeof editor>) => typeof fetch, string]>([
		['덱을 읽지 못하면', () => async () => { throw new TypeError('network'); }, '슬라이드가 든 덱을 읽지 못해 넣지 않았습니다. 다시 누르세요.'],
		['그 사이 지워졌으면', () => serve(deckOf('other', [segment('rest')])), '그 사이 삭제된 슬라이드라 넣지 않았습니다.'],
		['글이 바뀌었으면', () => serve(deckOf('other', [segment('made', { props: { title: '바뀐 글' } })])), CHANGED],
		['그림은 같고 노트만 바뀌었으면', () => serve(deckOf('other', [{ ...made, notes: '바뀐 노트' }])), CHANGED],
		['다른 덱이 그 파일 이름을 이어 쓰면', () => serve({ ...source, title: '다른 덱' }), CHANGED],
		['그 덱의 화면 비율이 바뀌었으면', () => serve({ ...source, canvas: { w: 1280, h: 800 } }), CHANGED],
		['읽는 사이 저장이 잠기면', (mine) => serve(source, () => mine.put({ writable: false })), '저장이 잠겨 넣지 않았습니다. 다시 누르세요.']
	])('%s 덱을 그대로 두고 까닭을 준다', async (_, answer, message) => {
		const mine = editor();
		expect(await insertSlide(mine, slideOf(source, 'made'), undefined, answer(mine))).toEqual({ ok: false, message });
		expect(mine.titles()).toEqual(['a', 'b']);
	});
});
