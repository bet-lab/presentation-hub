/** 이미 있는 편집 조작이 버전을 잃거나 밖으로 흘리지 않는지 본다. */
import { describe, expect, it } from 'vitest';
import { applyEdit, copySegments, type EditJson } from './edit.client.ts';
import { clipChosen, copyText, pastedEdit } from './editor-clipboard.client.ts';
import type { EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson, type KeptTakeJson, type SegmentJson, type TakeJson } from './format.wire.ts';
import { duplicateDeck, openDeckText } from './deck.wire.ts';
import type { SceneMetaJson } from './ports.ts';
import { editSegments, passSegments } from './segment-command.client.ts';

const scene: SceneMetaJson = {
	id: 'board', name: '보드', version: 2, kind: 'continuous', continuable: true,
	fields: { title: { kind: 'text', label: '제목', description: null } }, anchors: [], beats: [0.3, 1], beatDur: 700, variantOf: null
};
const scenes = { scenes: [scene, { ...scene, id: 'board--night', variantOf: 'board' }] };
const look = (title: string) => ({ scene: 'board', sceneVersion: 2, seed: 7, props: { title }, beats: [{ at: 0.3 }, { at: 1 }] });
const used: TakeJson = { id: 'now', name: '지금 것', made: '2026-12-25', use: true };
const kept: KeptTakeJson = {
	id: 'old', name: '표식 이름', why: '표식 메모', pair: '표식 짝', at: 'a'.repeat(40), ...look('표식 글'), notes: '표식 노트', source: '표식 출처'
};
const wide = { w: 1280, h: 720 } as const;
const tall = { w: 1280, h: 800 } as const;
const versioned: SegmentJson = { id: 'a', ...look('쓰는 글'), notes: '쓰는 노트', takes: [kept, used] };
/** 버전을 뗀 구간 */
const only = (): SegmentJson => {
	const copy = { ...versioned };
	delete copy.takes;
	return copy;
};
const plain: SegmentJson = { id: 'b', ...look('둘째') };
const deckOf = (segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id: 'deck', title: '강', canvas: wide, theme: 'day', segments, ...more });
const deck = deckOf([versioned, plain]);

const apply = (from: DeckJson, op: EditJson): DeckJson => {
	const done = applyEdit(from, op, scenes);
	if (!done.ok) throw new Error(JSON.stringify(done.errors));
	const back = applyEdit(done.deck, done.inverse, scenes);
	expect(back.ok && formatDeck(back.deck)).toBe(formatDeck(from));
	return done.deck;
};
const counter = () => {
	let at = 0;
	return () => 'new-' + ++at;
};

describe('버전이 있는 구간의 편집', () => {
	const edits: EditJson[] = [
		{ kind: 'setProps', id: 'a', props: { title: '고친 글' } }, { kind: 'swapScene', id: 'a', scene: 'board--night' },
		{ kind: 'setBeats', id: 'a', beats: [{ at: 0.5 }] }, { kind: 'setRange', id: 'a', range: [0.1, 1] }, { kind: 'setNotes', id: 'a', notes: '새 노트' },
		{ kind: 'setEnter', id: 'a', enter: { kind: 'fade' } }, { kind: 'setFrame', id: 'a', source: '새 출처', pageFrame: false },
		{ kind: 'setAdjust', id: 'a', adjust: [{ at: '/title', size: 40 }] }, { kind: 'setDeck', title: '밤' }, { kind: 'move', ids: ['a'], index: 1 },
		{ kind: 'remove', ids: ['b'] }
	];
	for (const op of edits) {
		it(`${op.kind}은 쓰는 모습만 바꾸고 남긴 버전은 그대로 둔다`, () => {
			const next = apply(deck, op).segments.find(({ id }) => id === 'a');
			expect(next?.takes).toEqual(versioned.takes);
		});
	}

	it('지운 구간은 되돌리면 버전까지 돌아온다', () => {
		expect(apply(deck, { kind: 'remove', ids: ['a'] }).segments).toEqual([plain]);
	});

	it('나누기는 까닭을 우리말로 알리고 거절한다', () => {
		expect(applyEdit(deck, { kind: 'split', id: 'a', at: 0.3, newId: 'c', part: 'p' }, scenes)).toEqual({ ok: false, errors: [{
			rule: 'has-takes', path: '/segments/0/takes',
			message: '버전이 여러 개인 구간은 나눌 수 없습니다. 쓰지 않는 버전을 지우거나, 구간을 복제해 그 사본을 나누세요.'
		}] });
	});

	it('비율을 바꾸면 모든 버전이 저마다 만든 비율을 적고, 원래대로 돌아오면 지운다', () => {
		const third: KeptTakeJson = { ...kept, id: 'third', pair: '다른 짝', canvas: { ...tall, fit: 'redraw' } };
		const from = deckOf([{ ...versioned, takes: [kept, used, third] }, plain]);
		const next = apply(from, { kind: 'setCanvas', canvas: tall, redraw: ['a'] });
		expect(next.segments[0]).toMatchObject({ canvas: { ...wide, fit: 'redraw' }, takes: [{ id: 'old', canvas: { ...wide, fit: 'redraw' } }, used, { id: 'third' }] });
		// 처음부터 새 비율로 만든 버전은 적을 것이 없다
		expect(next.segments[0].takes?.[2]).not.toHaveProperty('canvas');
		expect(next.segments[1].canvas).toEqual(wide);
		const back = apply(next, { kind: 'setCanvas', canvas: wide, redraw: [] });
		expect(back.segments[0].takes).toEqual([kept, used, { ...third, canvas: tall }]);
	});

	it('맞춤을 고르면 만든 비율이 다른 버전에도 똑같이 적용하고 비율이 같은 버전은 두지 않는다', () => {
		const other: KeptTakeJson = { ...kept, canvas: tall };
		const from = deckOf([{ ...versioned, canvas: tall, takes: [other, used, { ...kept, id: 'same', pair: '다른 짝' }] }]);
		const next = apply(from, { kind: 'setFit', keep: [], redraw: ['a'] });
		expect(next.segments[0]).toMatchObject({ canvas: { ...tall, fit: 'redraw' }, takes: [{ canvas: { ...tall, fit: 'redraw' } }, used, { id: 'same' }] });
		expect(next.segments[0].takes?.[2]).not.toHaveProperty('canvas');
	});
});

describe('구간을 덱 밖으로 꺼내기', () => {
	it('복사한 글과 복제한 구간에는 쓰는 모습만 있다', () => {
		const copied = copySegments(deck, ['a', 'b']);
		expect(copied).toMatchObject({ ok: true, clip: { segments: [only(), plain] } });
		expect(JSON.stringify(copied)).not.toMatch(/표식|takes/);
		// 앞 판에서 담은 글처럼 버전이 든 것을 붙여도 버전은 들어오지 않는다
		const pasted = apply(deck, { kind: 'duplicate', index: 2, ids: ['c'], parts: [], clip: { deckId: 'deck', segments: [versioned] } });
		expect(pasted.segments).toEqual([versioned, plain, { ...only(), id: 'c' }]);
	});

	it('클립보드의 글에도, 붙이는 연산에도 버전이 없고 잘라내면 함께 지운 수를 알린다', () => {
		const view: EditorView = {
			deck, segment: null, chosen: ['a'], target: null, warnings: [], preview: null, writable: true, peek: null, readOnly: false, savedTag: '', revision: 1,
			library: 0, generation: { id: '', player: '', scenes: {}, themes: {}, sceneMetas: scenes }, previews: {}
		};
		const text = copyText(view) ?? '';
		expect(text).toContain('쓰는 글');
		expect(text).not.toMatch(/표식|takes/);
		const foreign = text.replace('"beats":', '"takes":' + JSON.stringify(versioned.takes) + ',"beats":');
		expect(foreign).toContain('표식');
		expect(JSON.stringify(pastedEdit(foreign, view, counter()))).not.toMatch(/표식|takes/);
		const message = (cut: boolean) => {
			const clipped = clipChosen(view, cut);
			return typeof clipped === 'object' ? clipped?.message : clipped;
		};
		expect(message(true)).toContain('쓰지 않는 버전 1개는 담지 않고 함께 지웠습니다.');
		expect(message(false)).not.toContain('버전');
	});

	it('덱을 복제하면 버전까지 그대로 간다', () => {
		const copy = duplicateDeck(deck, 'next', scenes);
		expect(copy.ok && copy.deck.segments).toEqual(deck.segments);
	});
});

describe('명령', () => {
	const file = (value: DeckJson) => ({ id: value.id, text: formatDeck(value) });
	const other = deckOf([{ ...versioned, id: 'x' }], { id: 'other' });
	const read = (text: string | null) => {
		const opened = openDeckText({ id: 'any', text: (text ?? '').replace(/"id": "(deck|other)"/, '"id": "any"') }, scenes);
		if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
		return opened.deck.segments;
	};

	it('건드리지 않은 버전은 글자까지 남고, 지우거나 옮긴 구간과 함께 사라진 버전의 수를 준다', () => {
		const dup = editSegments(file(deck), ['a'], { kind: 'dup' }, scenes, counter());
		expect(dup).toMatchObject({ ok: true, kept: 0 });
		const moved = editSegments(file(deck), ['b'], { kind: 'mv', place: 'first' }, scenes, counter());
		expect(moved).toMatchObject({ ok: true, kept: 0 });
		const block = formatDeck(deckOf([versioned])).split('"takes": ')[1].split('\n      ]')[0];
		for (const done of [dup, moved]) expect(done.ok && done.text.split(block)).toHaveLength(2);
		expect(editSegments(file(deck), ['a'], { kind: 'rm' }, scenes, counter())).toMatchObject({ ok: true, kept: 1 });
		expect(editSegments(file(deck), ['b'], { kind: 'rm' }, scenes, counter())).toMatchObject({ ok: true, kept: 0 });
	});

	it('다른 덱에는 쓰는 모습만 보내고 받는 덱의 버전은 그대로 둔다', () => {
		const how = { place: 'last' as const, redraw: false };
		const moved = passSegments(file(deck), file(other), ['a'], { ...how, move: true }, scenes, counter());
		if (!moved.ok) throw new Error(moved.message);
		expect(moved.kept).toBe(1);
		expect(read(moved.left)).toEqual([plain]);
		expect(read(moved.text)).toEqual([...other.segments, { ...only(), id: 'new-1' }]);
		expect(passSegments(file(deck), file(other), ['a'], { ...how, move: false }, scenes, counter())).toMatchObject({ ok: true, kept: 0, left: null });
	});

	it('남긴 버전의 장면이 지금 없어도 덱을 고칠 수 있다', () => {
		const lost = deckOf([{ ...versioned, takes: [{ ...kept, scene: 'gone' }, used] }, plain]);
		expect(editSegments(file(lost), ['b'], { kind: 'dup' }, scenes, counter())).toMatchObject({ ok: true });
	});
});
