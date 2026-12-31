import { describe, expect, it, vi } from 'vitest';
import { applyEdit, copySegments, type EditJson } from './edit.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import { editSegments, passSegments, type SegmentEdit } from './segment-command.client.ts';
import { duplicateSelection } from './segment-list.client.ts';
import { receive } from './segment-send.client.ts';

const scenes = { scenes: [{
	id: 'map', version: 2, name: '지도', kind: 'slide' as const, fields: { label: { kind: 'text' as const, label: '지명', description: null } },
	anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
}] };
const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'map', sceneVersion: 2, seed: 1, props: { label: id }, beats: [], ...more });
const deckOf = (id: string, segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments, ...more });
const talk = () => deckOf('talk', [row('a'), row('b', { part: 'p' }), row('c', { part: 'p', notes: '말' }), row('d')]);
const other = () => deckOf('other', [row('x'), row('y')], { canvas: { w: 1280, h: 800 } });
const file = (deck: DeckJson) => ({ id: deck.id, text: formatDeck(deck) });
const counter = () => {
	let at = 0;
	return () => 'new-' + ++at;
};
const run = (ids: string[], change: SegmentEdit, deck = talk()) => editSegments(file(deck), ids, change, scenes, counter());
const names = (text: string) => JSON.parse(text).segments.map((item: SegmentJson) => item.props.label).join('');

/** 편집기의 복제를 그대로 부른다. */
function duplicated(deck: DeckJson, chosen: string[]) {
	const view: EditorView = {
		deck, segment: null, chosen, target: null, warnings: [], preview: null, writable: true, peek: null, readOnly: false, savedTag: '', revision: 1, acts: 1, library: 0,
		generation: { id: '', player: '', scenes: {}, themes: {}, sceneMetas: scenes }, previews: {}
	};
	const part: EditorPart = { view, actions: {
		commit(op: EditJson) {
			const result = applyEdit(view.deck, op, scenes);
			if (result.ok) view.deck = result.deck;
			return result.ok;
		},
		select: vi.fn(), choose: vi.fn(), current: () => view, cancel: vi.fn(), notify: vi.fn(), preview: () => false, freshId: counter(),
		media: async () => ({ ok: false, message: '' }), draft: () => () => undefined, lost: vi.fn(), saved: async () => true, presentCopy: vi.fn(), withCommit: (run) => run(), transfer: vi.fn(),
		stands: vi.fn(), takeBack: vi.fn(), forget: vi.fn(), unsent: () => false
	} };
	expect(duplicateSelection(part)).toBe(true);
	return formatDeck(view.deck);
}

describe('명령의 구간 연산', () => {
	it('복제는 적은 차례와 상관없이 편집기의 복제와 같다', () => {
		const done = run(['c', 'a', 'b', 'a'], { kind: 'dup' });
		expect(done).toMatchObject({ ok: true, ids: ['new-2', 'new-3', 'new-4'], count: 3, linked: 0 });
		expect(done.ok && done.text).toBe(duplicated(talk(), ['a', 'b', 'c']));
	});

	it('지우기와 옮기기는 편집기의 같은 연산과 같다', () => {
		const edited = (op: EditJson) => {
			const result = applyEdit(talk(), op, scenes);
			return result.ok && formatDeck(result.deck);
		};
		const removed = run(['c'], { kind: 'rm' });
		expect(removed).toMatchObject({ ok: true, count: 1, linked: 2 });
		expect(removed.ok && removed.text).toBe(edited({ kind: 'remove', ids: ['c'] }));
		const moved = run(['d', 'a'], { kind: 'mv', place: { after: 'b' } });
		expect(moved.ok && moved.text).toBe(edited({ kind: 'move', ids: ['a', 'd'], index: 1 }));
		expect(moved.ok && names(moved.text)).toBe('badc');
		const first = run(['d'], { kind: 'mv', place: 'first' });
		expect(first.ok && names(first.text)).toBe('dabc');
		const last = run(['b', 'a'], { kind: 'mv', place: 'last' });
		expect(last.ok && names(last.text)).toBe('cdab');
		expect(run(['d'], { kind: 'mv', place: 'last' })).toMatchObject({ ok: true, text: formatDeck(talk()) });
	});

	it('다른 덱으로 보내기는 편집기의 받는 덱과 같고 원본은 옮길 때만 바뀐다', () => {
		for (const redraw of [false, true]) {
			const copied = copySegments(talk(), ['b', 'c']);
			if (!copied.ok) throw new Error('복사');
			const wanted = receive({ deck: other(), tag: '' }, copied.clip, { place: { after: 'x' }, redraw, freshId: counter() }, scenes);
			if (!wanted.ok) throw new Error(wanted.message);
			const done = passSegments(file(talk()), file(other()), ['c', 'b'], { place: { after: 'x' }, redraw, move: true }, scenes, counter());
			expect(done).toMatchObject({ ok: true, ids: wanted.ids, count: 2, linked: 0, left: formatDeck(deckOf('talk', [row('a'), row('d')])) });
			expect(done.ok && done.text).toBe(formatDeck(wanted.deck));
		}
		expect(passSegments(file(talk()), file(other()), ['a'], { place: 'last', redraw: false, move: false }, scenes, counter()))
			.toMatchObject({ ok: true, left: null });
	});

	it('다른 덱으로 슬라이드만 보내고 두 덱의 발표 구성은 그대로 둔다', () => {
		const from = { ...talk(), runs: [{ id: 'r', name: '발표', segments: ['d', 'a'] }] };
		const to = { ...other(), runs: [{ id: 'r', name: '발표', segments: ['y'] }] };
		for (const move of [true, false]) {
			const result = passSegments(file(from), file(to), ['d'], { place: 'last', redraw: false, move }, scenes, counter());
			if (!result.ok) throw new Error('복사');
			expect(JSON.parse(result.text).runs).toEqual(to.runs);
			expect(result.left && JSON.parse(result.left).runs).toEqual(move ? from.runs : null);
		}
	});

	it('없는 구간, 남지 않는 덱, 함께 옮기는 자리는 까닭을 적는다', () => {
		const messages = [
			run(['gone', 'a', 'lost'], { kind: 'dup' }),
			run(['a'], { kind: 'mv', place: { after: 'gone' } }),
			run(['a', 'b'], { kind: 'mv', place: { after: 'b' } }),
			run(['a', 'b', 'c', 'd'], { kind: 'rm' }),
			passSegments(file(talk()), file(other()), ['a', 'b', 'c', 'd'], { place: 'last', redraw: false, move: true }, scenes, counter()),
			passSegments(file(talk()), file(other()), ['a'], { place: { after: 'a' }, redraw: false, move: false }, scenes, counter())
		].map((result) => result.ok ? '' : result.message);
		expect(messages).toEqual([
			'talk 덱에 gone, lost 구간이 없습니다. id를 확인하세요.',
			'talk 덱에 gone 구간이 없습니다. id를 확인하세요.',
			'놓을 자리로 적은 b 구간도 옮기는 구간입니다. 옮기지 않는 구간을 적으세요.',
			'talk 덱의 마지막 구간은 지울 수 없습니다. 하나는 남기세요.',
			'talk 덱의 마지막 구간은 옮길 수 없습니다. 하나는 남기거나 cp로 복사하세요.',
			'other 덱에 a 구간이 없습니다. id를 확인하세요.'
		]);
	});

	const tooBig = (id: string) => ({ ok: false, message:
		`고친 ${id} 덱이 512 KiB를 넘어 저장할 수 없으므로 고치지 않았습니다. 구간을 줄이거나 다른 덱으로 나누세요.` });
	/** 한글은 한 글자가 3바이트라 글자 수로는 한도 안이다. */
	const heavy = (letters: number) => row('a', { notes: '가'.repeat(letters) });

	it('한도 바로 아래의 덱은 UTF-8 바이트로 세어 더 키우지 않는다', () => {
		const near = deckOf('talk', [heavy(100_000), row('b')]);
		expect(run(['a'], { kind: 'dup' }, near)).toEqual(tooBig('talk'));
		expect(run(['b'], { kind: 'dup' }, near)).toMatchObject({ ok: true });
	});

	it('한도를 이미 넘은 덱에서는 지우고 순서를 바꾸고 옮겨 뺄 수 있고 키우지는 않는다', () => {
		const over = deckOf('talk', [heavy(200_000), row('b'), row('c')]);
		expect(run(['b'], { kind: 'rm' }, over)).toMatchObject({ ok: true });
		expect(run(['c'], { kind: 'mv', place: 'first' }, over)).toMatchObject({ ok: true });
		expect(passSegments(file(over), file(other()), ['b'], { place: 'last', redraw: false, move: true }, scenes, counter()))
			.toMatchObject({ ok: true });
		expect(run(['b'], { kind: 'dup' }, over)).toEqual(tooBig('talk'));
	});

	it('받는 덱이 한도를 넘게 되면 옮기기도 복사도 두 덱 모두 만들지 않는다', () => {
		const from = deckOf('talk', [heavy(100_000), row('b')]);
		const full = deckOf('other', [row('x', { notes: '나'.repeat(100_000) })]);
		for (const move of [true, false]) {
			expect(passSegments(file(from), file(full), ['a'], { place: 'last', redraw: false, move }, scenes, counter())).toEqual(tooBig('other'));
		}
	});

	it('덱에 잘못이 있으면 고치지 않고, 선언이 없는 장면은 저장을 먼저 권하되 그 구간은 지울 수 있다', () => {
		const broken = editSegments({ id: 'talk', text: '{"v":1' }, ['a'], { kind: 'dup' }, scenes, counter());
		expect(broken).toMatchObject({ ok: false, message: expect.stringMatching(/^talk 덱에 잘못이 있어 고치지 않았습니다\. hub deck check talk로 확인하세요\./) });
		expect(broken).not.toMatchObject({ message: expect.stringContaining('hub save') });
		for (const [segment, words] of [
			[row('b', { scene: 'draft' }), '2번 구간의 draft 장면 선언이 없습니다.'],
			[row('b', { sceneVersion: 3 }), '2번 구간이 map 장면의 더 새로운 판을 씁니다.']
		] as const) {
			const deck = deckOf('talk', [row('a'), segment]);
			expect(run(['a'], { kind: 'dup' }, deck)).toEqual({ ok: false, message:
				`talk 덱에 잘못이 있어 고치지 않았습니다. hub deck check talk로 확인하세요. ${words} 저장하지 않은 장면이 있으면 hub save를 먼저 실행하세요.` });
			expect(run(['a'], { kind: 'rm' }, deck)).toMatchObject({ ok: false });
			expect(run(['b'], { kind: 'rm' }, deck)).toMatchObject({ ok: true });
		}
	});
});
