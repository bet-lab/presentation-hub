import { describe, expect, it } from 'vitest';
import {
	applyEdit, copySegments, duplicateDeck, edit, formatDeck, openDeckText, redo, startHistory, undo, validateDeck,
	type DeckJson, type EditHistory, type EditJson, type SceneMetaJson, type SegmentJson
} from './index.ts';

const scene: SceneMetaJson = {
	id: 'board', name: '보드', version: 2, kind: 'continuous', continuable: true,
	fields: { title: { kind: 'text', label: '제목', description: null } }, anchors: [], beats: [0.3, 0.6, 1], beatDur: 700, variantOf: null
};
const scenes = { scenes: [
	scene, { ...scene, id: 'board--night', version: 3, variantOf: 'board' },
	{ ...scene, id: 'other', fields: { n: { kind: 'number', label: '수', description: null, unit: null, min: 0, max: 1, step: null } } }
] } satisfies { scenes: SceneMetaJson[] };
const first: SegmentJson = {
	id: 'a', scene: 'board', sceneVersion: 2, seed: 7, props: { title: '원래' },
	beats: [{ at: 0.3, dur: 200, ease: 'ease', auto: 0, notes: '한 번만' }, { at: 0.6 }],
	enter: { kind: 'wipe', extra: [null, { a: 1 }] }, part: 'pair', source: '출처'
};
const second: SegmentJson = { ...first, id: 'b', range: [0.6, 1], beats: [{ at: 1 }], enter: { kind: 'continue' } };
const deck: DeckJson = {
	id: 'deck', v: 1, title: '강', canvas: { w: 1280, h: 720 }, theme: 'day', segments: [first, second]
};
const clip = { deckId: deck.id, segments: [first] };
const operations: EditJson[] = [
	{ kind: 'insert', index: 2, id: 'c', scene: 'board', seed: 0xffffffff, props: { title: '미리보기' } },
	{ kind: 'move', ids: ['b'], index: 0 },
	{ kind: 'duplicate', index: 0, ids: ['copy'], parts: [], clip },
	{ kind: 'remove', ids: ['a'] },
	{ kind: 'setSkip', ids: ['b', 'a'], skip: true },
	{ kind: 'split', id: 'a', at: 0.3, newId: 'c' },
	{ kind: 'unlinkPart', id: 'b' },
	{ kind: 'setProps', id: 'a', props: { title: '다른' } },
	{ kind: 'swapScene', id: 'b', scene: 'board--night' },
	{ kind: 'setBeats', id: 'b', beats: [{ at: 0.8, dur: 50, ease: 'ease', auto: 400, notes: '한 박자' }] },
	{ kind: 'setRange', id: 'a', range: [0.1, 0.6] },
	{ kind: 'setEnter', id: 'b', enter: { kind: 'morph', dur: 0, params: { size: 2 } } },
	{ kind: 'setEnters', items: [{ id: 'b', enter: { kind: 'fade', dur: 300 } }, { id: 'a', enter: null }] },
	{ kind: 'setNotes', id: 'a', notes: '슬라이드 노트' },
	{ kind: 'setFrame', id: 'b', source: null, pageFrame: false },
	{ kind: 'setDeck', title: '밤', theme: 'night', pageFrame: true, type: { scale: 1.2, title: { weight: 700 } } },
	{ kind: 'setCanvas', canvas: { w: 1280, h: 800 }, redraw: ['a'] },
	{ kind: 'setLinks', id: 'a', links: [{ at: '/title', to: { segment: 'b' } }] },
	{ kind: 'setAdjust', id: 'a', adjust: [{ at: '/title', size: 40 }] }
];

const isSuccess = <T extends { ok: boolean }>(value: T): value is T & { ok: true } => value.ok;
const accept = <T extends { ok: true } | { ok: false; errors: unknown }>(result: T) => {
	if (!isSuccess(result)) throw new Error(JSON.stringify(result));
	return result;
};

it('이어진 두 장 중 고른 장만 제외하고 섞인 두 장을 다시 포함하면 원문이 된다', () => {
	const alone = accept(applyEdit(deck, { kind: 'setSkip', ids: ['a'], skip: true }, scenes)).deck;
	expect(alone.segments).toStrictEqual([{ ...first, skip: true }, second]);
	const both = accept(applyEdit(alone, { kind: 'setSkip', ids: ['a', 'b'], skip: null }, scenes));
	expect(both.deck).toStrictEqual(deck);
	expect(accept(applyEdit(both.deck, both.inverse, scenes)).deck).toStrictEqual(alone);
});

it('모양을 바꿔도 구역과 링크, 강조는 그대로 둔다', () => {
	const additions = {
		section: 'start', links: [{ at: '/title', to: { segment: 'a' } }], marks: [{ at: '/title', text: '앞', bold: true as const }]
	};
	const value = { ...deck, segments: [first, { ...second, ...additions }] };
	const changed = accept(applyEdit(value, { kind: 'swapScene', id: 'b', scene: 'board--night' }, scenes));
	expect(changed.deck.segments[1]).toMatchObject({ ...additions, scene: 'board--night' });
	expect(accept(applyEdit(changed.deck, changed.inverse, scenes)).deck).toEqual(value);
});

describe('한 동작의 적용과 역연산', () => {
	for (const op of operations) {
		it(`${op.kind}은 입력을 보존하고 역연산의 역연산으로 같은 바이트를 만든다`, () => {
			const before = structuredClone({ deck, op });
			const applied = accept(applyEdit(deck, op, scenes));
			expect({ deck, op }).toStrictEqual(before);
			expect(applied.deck).not.toEqual(deck);
			expect(applyEdit(deck, op, scenes)).toEqual(applied);
			const rolled = accept(applyEdit(applied.deck, applied.inverse, scenes));
			expect(rolled.deck).toStrictEqual(deck);
			expect(formatDeck(rolled.deck)).toBe(formatDeck(deck));
			const replay = accept(applyEdit(rolled.deck, rolled.inverse, scenes));
			expect(formatDeck(replay.deck)).toBe(formatDeck(applied.deck));
			const history = accept(edit(startHistory(deck), op, scenes)).history;
			expect(history.past).toHaveLength(1);
			const restored = accept(undo(history, scenes)).history;
			expect(restored.deck).toStrictEqual(deck);
			expect(accept(redo(restored, scenes)).history).toStrictEqual(history);
		});
	}

	it('새 구간은 기본 멈춤점·미리보기 내용·새 씨앗을 쓰고 이동하면 진입 전환도 따라간다', () => {
		const added = accept(applyEdit(deck, {
			kind: 'insert', index: 1, id: 'c', scene: 'board', seed: 22, props: { title: '한강' }
		}, scenes));
		expect(added.deck.segments[1]).toEqual({
			id: 'c', scene: 'board', sceneVersion: 2, seed: 22, props: { title: '한강' }, beats: [{ at: 0.3 }, { at: 0.6 }, { at: 1 }]
		});
		const moved = accept(applyEdit(added.deck, { kind: 'move', ids: ['a'], index: 2 }, scenes));
		expect(moved.deck.segments).toEqual([added.deck.segments[1], second, first]);
	});

	it('선택 값 삭제와 구간 노트는 멈춤점의 시간·노트에 손대지 않는다', () => {
		const state = { ...deck, pageFrame: true, segments: [{ ...first, notes: '원래', pageFrame: false as const }, second] };
		const edits: EditJson[] = [
			{ kind: 'setRange', id: 'b', range: null }, { kind: 'setEnter', id: 'b', enter: null },
			{ kind: 'setDeck', pageFrame: null }, { kind: 'setNotes', id: 'a', notes: null },
			{ kind: 'setFrame', id: 'a', pageFrame: null, source: null }
		];
		let history = startHistory(state);
		for (const op of edits) history = accept(edit(history, op, scenes)).history;
		expect(history.deck).not.toHaveProperty('pageFrame');
		const [a, b] = history.deck.segments;
		for (const name of ['notes', 'source', 'pageFrame']) expect(a).not.toHaveProperty(name);
		for (const name of ['source', 'range', 'enter']) expect(b).not.toHaveProperty(name);
		expect(a?.beats).toStrictEqual(first.beats);
		for (let i = 0; i < edits.length; i++) history = accept(undo(history, scenes)).history;
		expect(history.deck).toStrictEqual(state);
	});

	it('덱을 다시 복제해도 직전 원본을 가리키고 중첩 값도 원본과 분리한다', () => {
		const original = { ...deck, derivedFrom: 'older' };
		const copy = accept(duplicateDeck(original, 'copy', scenes));
		expect(copy.deck).toEqual({ ...deck, id: 'copy', title: deck.title + ' 사본', derivedFrom: deck.id });
		expect(copy.deck.segments[0]?.props).not.toBe(first.props);
		expect(duplicateDeck(deck, deck.id, scenes).ok).toBe(false);
		expect(duplicateDeck(deck, '../bad', scenes).ok).toBe(false);
	});

	it.each([
		['발표', '발표 사본'], ['발표 사본', '발표 사본 2'], ['발표 사본 2', '발표 사본 3'], ['발표 사본 9', '발표 사본 10'],
		['사본', '사본 사본']
	])('「%s」의 사본 제목은 「%s」', (title, copied) => {
		const source = { ...deck, title };
		expect(accept(duplicateDeck(source, 'copy', scenes)).deck.title).toBe(copied);
	});
});

describe('비율이 다른 덱으로 복사하기', () => {
	const wide = { w: 1280, h: 720 } as const;
	const tall = { w: 1280, h: 800 } as const;
	const at = (id: string, canvas: DeckJson['canvas'], segments: SegmentJson[] = []): DeckJson => ({ ...deck, id, canvas, segments });
	const plain: SegmentJson = { ...first, part: undefined };
	/** from의 구간을 모두 to에 붙이고 새로 붙은 구간을 돌려준다. */
	const paste = (from: DeckJson, to: DeckJson, redraw?: true) => {
		const { clip } = accept(copySegments(from, from.segments.map(({ id }) => id)));
		const ids = clip.segments.map((_, index) => to.id + '-' + index);
		return accept(applyEdit(to, { kind: 'duplicate', index: 0, ids, parts: [], clip, ...(redraw && { redraw }) }, scenes)).deck;
	};

	it('슬라이드를 복제하거나 다른 덱에서 붙여 넣어도 구성에 새 장을 넣지 않는다', () => {
		const runs = [{ id: 'short', name: '요약', segments: ['a'] }];
		const target = { ...at('target', wide, [plain]), runs };
		for (const from of [target, at('other', tall, [plain])]) {
			const result = paste(from, target);
			expect(result.segments).toHaveLength(2);
			expect(result.runs).toEqual(runs);
		}
	});

	it('만든 비율이 받는 덱과 다르면 적고, 원래 비율의 덱으로 돌아오면 지운다', () => {
		const moved = paste(at('tall', tall, [plain]), at('wide', wide));
		expect(moved.segments[0]?.canvas).toEqual(tall);
		expect(paste(moved, at('back', tall)).segments[0]).not.toHaveProperty('canvas');
	});

	it('다른 비율로 만든 구간을 그 비율의 덱에 붙이면 비율을 지운다', () => {
		const from = at('tall', tall, [{ ...plain, canvas: { ...wide, fit: 'redraw' } }]);
		expect(paste(from, at('wide', wide)).segments[0]).not.toHaveProperty('canvas');
	});

	it('다시 그리기는 비율을 새로 적은 구간에만 붙이고, 전부터 적혀 있던 맞춤은 그대로 둔다', () => {
		const from = at('wide', wide, [plain, { ...plain, id: 'kept', canvas: tall }]);
		const to = at('other', tall);
		expect(paste(from, to, true).segments.map(({ canvas }) => canvas)).toEqual([{ ...wide, fit: 'redraw' }, undefined]);
		const same = at('same', wide);
		expect(paste(from, same, true).segments.map(({ canvas }) => canvas)).toEqual([undefined, tall]);
		const drawn = at('drawn', wide, [{ ...plain, canvas: { ...tall, fit: 'redraw' } }]);
		expect(paste(drawn, same).segments[0]?.canvas).toEqual({ ...tall, fit: 'redraw' });
	});

	it('비율이 없는 옛 글은 붙이는 덱과 같은 비율로 본다', () => {
		const op: EditJson = { kind: 'duplicate', index: 0, ids: ['copy'], parts: [], clip: { deckId: 'old', segments: [plain] } };
		expect(accept(applyEdit(at('tall', tall), op, scenes)).deck.segments[0]).not.toHaveProperty('canvas');
	});
});

describe('거절과 이력', () => {
	const rejected: [EditJson, string][] = [
		[{ kind: 'insert', index: 0, id: 'a', scene: 'board', seed: 1, props: first.props }, '/segments/1/id'],
		[{ kind: 'move', ids: ['a'], index: 2 }, '/index'],
		[{ kind: 'duplicate', index: 0, clip, ids: ['a'], parts: [] }, '/ids'],
		[{ kind: 'remove', ids: ['a', 'gone'] }, '/ids'],
		[{ kind: 'split', id: 'a', at: 0.5, newId: 'c' }, '/segments/0/beats'],
		[{ kind: 'unlinkPart', id: 'gone' }, '/id'],
		[{ kind: 'setProps', id: 'a', props: { title: 2 } }, '/segments/0/props/title'],
		[{ kind: 'swapScene', id: 'a', scene: 'other' }, '/segments/0/props/n'],
		[{ kind: 'setBeats', id: 'b', beats: [{ at: 0.6 }] }, '/segments/1/beats/0'],
		[{ kind: 'setRange', id: 'a', range: [0, 0.5] }, '/segments/0/beats/1'],
		[{ kind: 'setEnter', id: 'a', enter: { kind: 'cut', dur: 1 } }, '/segments/0/enter/dur'],
		[{ kind: 'setEnters', items: [{ id: 'b', enter: null }, { id: 'a', enter: { kind: 'cut', dur: 1 } }] }, '/segments/0/enter/dur'],
		[{ kind: 'setEnters', items: [{ id: 'b', enter: null }, { id: 'b', enter: null }] }, '/ids'],
		[{ kind: 'setEnters', items: [{ id: 'gone', enter: null }] }, '/id'],
		[{ kind: 'setEnters', items: [] }, '/items'],
		[{ kind: 'setSkip', ids: [], skip: true }, '/ids'],
		[{ kind: 'setSkip', ids: ['a', 'a'], skip: true }, '/ids'],
		[{ kind: 'setSkip', ids: ['a', 'gone'], skip: null }, '/id'],
		[{ kind: 'setNotes', id: 'gone', notes: null }, '/id'],
		[{ kind: 'setFrame', id: 'b', source: '  ' }, '/segments/0/source'],
		[{ kind: 'setDeck', title: '  ' }, '/title']
	];
	for (const [op, path] of rejected) {
		it(`${op.kind} 거절은 오류 자리를 알리고 다시 할 이력까지 지킨다`, () => {
			const state = accept(edit(startHistory(deck), { kind: 'remove', ids: ['b'] }, scenes)).history;
			const history = accept(undo(state, scenes)).history;
			const copy = structuredClone(history);
			const result = edit(history, op, scenes);
			expect(result).toMatchObject({ ok: false, errors: expect.arrayContaining([expect.objectContaining({ path })]) });
			expect(history).toStrictEqual(copy);
			expect(accept(redo(history, scenes)).history).toEqual(state);
		});
	}

	it('같은 판에서 출발한 두 명령의 늦은 역연산은 서로의 결과를 덮지 않는다', () => {
		const a = accept(applyEdit(deck, { kind: 'remove', ids: ['a'] }, scenes));
		const b = accept(applyEdit(deck, { kind: 'setNotes', id: 'a', notes: '새 내용' }, scenes));
		const current = structuredClone(b.deck);
		expect(applyEdit(b.deck, a.inverse, scenes)).toMatchObject({ ok: false, errors: [{ rule: 'stale-inverse' }] });
		expect(b.deck).toStrictEqual(current);
		const reopened = accept(openDeckText({ id: deck.id, text: formatDeck(b.deck) }, scenes));
		expect(accept(applyEdit(reopened.deck, b.inverse, scenes)).deck).toStrictEqual(deck);
		expect(applyEdit(a.deck, { kind: 'setNotes', id: 'a', notes: '늦은 입력' }, scenes))
			.toMatchObject({ ok: false, errors: [{ rule: 'segment-not-found' }] });
	});

	it('뒤늦게 바뀐 입력 값이 이력에 남은 값까지 바꾸지 않는다', () => {
		const props = { title: '확정' };
		const original = structuredClone(deck);
		const state = accept(edit(startHistory(original), { kind: 'setProps', id: 'a', props }, scenes)).history;
		const source = original.segments[0];
		if (!source) throw new Error('첫 구간이 없다');
		source.props['title'] = '이전 초안 수정';
		props.title = '다음 입력';
		expect(state.deck.segments[0]?.props).toEqual({ title: '확정' });
		expect(accept(undo(state, scenes)).history.deck).toStrictEqual(deck);
	});

	it('되돌린 뒤 새 연산을 확정할 때만 미래를 비운다', () => {
		const start = startHistory(deck);
		expect(undo(start, scenes).ok).toBe(false);
		const next = accept(edit(start, { kind: 'remove', ids: ['b'] }, scenes)).history;
		const previous = accept(undo(next, scenes)).history;
		const branch = accept(edit(previous, { kind: 'setDeck', title: '갈래' }, scenes)).history;
		expect(redo(branch, scenes).ok).toBe(false);
		expect(previous.future).toHaveLength(1);
	});

	it('잘못된 멈춤점 순서·시간, 무한대와 장면 누락을 구별한다', () => {
		for (const beats of [[{ at: 0.5 }, { at: 0.5 }], [{ at: 0.5, auto: -1 }], [{ at: Number.NaN }]]) {
			expect(applyEdit(deck, { kind: 'setBeats', id: 'a', beats }, scenes).ok).toBe(false);
		}
		const missing = { ...first, id: 'gone', scene: 'gone', props: JSON.parse('{"__proto__":{"flag":1},"v":null}') };
		const mixed = { ...deck, segments: [first, missing] };
		const applied = accept(applyEdit(mixed, { kind: 'setNotes', id: 'a', notes: '수정' }, scenes));
		expect(applied.warnings.map((warning) => warning.rule)).toEqual(['unknown-scene']);
		const read = accept(openDeckText({ id: deck.id, text: formatDeck(applied.deck) }, scenes));
		expect(read.deck.segments[1]).toStrictEqual(missing);
		expect(validateDeck({ ...mixed, segments: [{ ...missing, props: { n: Infinity } }] }, { id: deck.id, scenes }).ok).toBe(false);
	});
});

describe('여러 구간의 옮기기와 지우기', () => {
	const five: DeckJson = { ...deck, segments: [...'abcde'].map((id, seed) => ({ ...first, id, seed })) };
	const names = (state: DeckJson) => state.segments.map(({ id }) => id).join('');

	it.each([
		[['b', 'd'], 0, 'bdace'], [['d', 'b'], 0, 'bdace'], [['b', 'd'], 3, 'acebd'], [['b', 'd'], 1, 'abdce'], [['a', 'b', 'c', 'd', 'e'], 0, 'abcde']
	])('%j 묶음을 %i번 자리에 덱의 차례대로 놓는다', (ids, index, wanted) => {
		expect(names(accept(applyEdit(five, { kind: 'move', ids, index }, scenes)).deck)).toBe(wanted);
	});

	it('여러 구간을 지운 것도 이력 한 칸이고 되돌리면 처음 바이트다', () => {
		const { history } = accept(edit(startHistory(five), { kind: 'remove', ids: ['c', 'a'] }, scenes));
		expect(names(history.deck)).toBe('bde');
		expect(history.past).toHaveLength(1);
		expect(formatDeck(accept(undo(history, scenes)).history.deck)).toBe(formatDeck(five));
	});

	const refused: [EditJson, string][] = [
		[{ kind: 'move', ids: ['b', 'd'], index: 4 }, '/index'],
		[{ kind: 'move', ids: ['b', 'gone'], index: 0 }, '/ids'], [{ kind: 'remove', ids: ['a', 'gone', 'lost'] }, '/ids'],
		[{ kind: 'move', ids: [], index: 0 }, '/ids'], [{ kind: 'remove', ids: [] }, '/ids'],
		[{ kind: 'move', ids: ['a', 'a'], index: 0 }, '/ids'], [{ kind: 'remove', ids: ['a', 'a'] }, '/ids']
	];
	it.each(refused)('%j은 하나도 바꾸지 않고 거절한다', (op, path) => {
		const state = startHistory(five);
		expect(edit(state, op, scenes)).toMatchObject({ ok: false, errors: [{ path }] });
		expect(state).toStrictEqual(startHistory(five));
	});
});

it('서로 다른 덱 길이와 위치에서 연속 이동을 전부 되돌리고 다시 하면 매 단계의 바이트가 같다', () => {
	for (let size = 1; size <= 7; size++) {
		const segments = Array.from({ length: size }, (_, index) => ({ ...first, id: String(index), seed: index }));
		let state: EditHistory = startHistory({ ...deck, segments });
		const snapshots = [formatDeck(state.deck)];
		for (let from = 0; from < size; from++) {
			for (let to = 0; to < size; to++) {
				const order = state.deck.segments.slice();
				const [moving] = order.splice(from, 1);
				if (!moving) throw new Error('이동할 구간이 없다');
				order.splice(to, 0, moving);
				state = accept(edit(state, { kind: 'move', ids: [moving.id], index: to }, scenes)).history;
				expect(state.deck.segments).toEqual(order);
				snapshots.push(formatDeck(state.deck));
			}
		}
		for (const before of snapshots.slice(0, -1).reverse()) {
			state = accept(undo(state, scenes)).history;
			expect(formatDeck(state.deck)).toBe(before);
		}
		for (const after of snapshots.slice(1)) {
			state = accept(redo(state, scenes)).history;
			expect(formatDeck(state.deck)).toBe(after);
		}
	}
});

it('발표 구성 저장과 삭제는 한 번에 되돌리고 장을 지워도 참조를 남긴다', () => {
	const runs = [{ id: 'r', name: '요약', segments: ['b', 'a'] }];
	const saved = accept(applyEdit(deck, { kind: 'setDeck', runs }, scenes));
	expect(saved.deck.runs).toEqual(runs);
	expect(accept(applyEdit(saved.deck, saved.inverse, scenes)).deck).toEqual(deck);
	for (const op of [{ kind: 'remove', ids: ['b'] }, { kind: 'setDeck', runs: null }] satisfies EditJson[]) {
		const changed = accept(applyEdit(saved.deck, op, scenes));
		expect(changed.deck.runs).toEqual(op.kind === 'remove' ? runs : undefined);
		expect(accept(applyEdit(changed.deck, changed.inverse, scenes)).deck).toEqual(saved.deck);
	}
	expect(applyEdit(deck, { kind: 'setDeck', runs: [{ ...runs[0], segments: ['a', 'a'] }] }, scenes).ok).toBe(false);
});

it('나눈 장을 쓰는 모든 구성에 뒤쪽을 넣고 한 번에 되돌리고 다시 한다', () => {
	const runs = [['a', 'b'], ['b', 'a'], ['b']].map((segments, i) => ({ id: String(i), name: String(i), segments }));
	const before = { ...deck, runs };
	const next = accept(edit(startHistory(before), { kind: 'split', id: 'a', at: 0.3, newId: 'c' }, scenes)).history;
	expect(next.deck.runs?.map(run => run.segments)).toEqual([['a', 'c', 'b'], ['b', 'a', 'c'], ['b']]);
	const previous = accept(undo(next, scenes)).history;
	expect(previous.deck).toEqual(before);
	expect(accept(redo(previous, scenes)).history.deck).toEqual(next.deck);
});
