import { describe, expect, it } from 'vitest';
import { applyEdit, edit, startHistory, undo, type EditJson, type ListShift } from './edit.client.ts';
import { formatDeck, type AdjustJson, type DeckJson, type JsonObject, type JsonValue, type SegmentJson } from './format.wire.ts';
import type { SceneMetaJson } from './ports.ts';
import { carried, followed } from './take-follow.client.ts';

describe('고친 내용을 다른 버전에 옮기기', () => {
	const before = { title: '앞', points: ['하나', '둘'], size: 3 };
	const cases: [string, JsonObject, JsonObject, JsonObject][] = [
		['같던 글만 바꾼다', { title: '앞', size: 5 }, { ...before, title: '뒤' }, { title: '뒤', size: 5 }],
		['그 버전만의 글은 둔다', { title: '다른 글' }, { ...before, title: '뒤' }, { title: '다른 글' }],
		['없는 칸을 만들지 않는다', { heading: '앞' }, { ...before, title: '뒤' }, { heading: '앞' }],
		['목록에서는 같던 항목만 바꾼다', { points: ['하나', '나의 둘'] }, { ...before, points: ['새 하나', '새 둘'] }, { points: ['새 하나', '나의 둘'] }],
		['같던 목록에는 끼운 항목도 옮긴다', { points: ['하나', '둘'] }, { ...before, points: ['하나', '둘', '셋'] }, { points: ['하나', '둘', '셋'] }],
		['길이가 다른 목록은 둔다', { points: ['하나'] }, { ...before, points: ['새 하나', '둘'] }, { points: ['하나'] }]
	];
	for (const [name, theirs, after, wanted] of cases) {
		it(name, () => expect(carried(theirs, before, after)).toEqual(wanted));
	}

	it('장면이 받지 않는 값이면 그 버전을 그대로 둔다', () => {
		const look = { scene: 'a', sceneVersion: 1, seed: 1, beats: [] };
		const segment: SegmentJson = {
			id: 's', ...look, props: { title: '뒤' }, takes: [{ id: 's', name: '지금', use: true }, { id: 't', name: '앞 것', ...look, scene: 'b', props: { title: '앞' } }]
		};
		expect(followed(segment, { before, followers: { t: 'b' } }, () => null)).toEqual(segment);
	});
});

const text = { kind: 'text', label: '글', description: null } as const;
const list = (item: SceneMetaJson['fields'][string]) => ({ kind: 'list', description: null, item }) as const;
const box = { kind: 'variant', label: '상자', description: null, tag: 'kind', cases: { text: { text }, image: {} } } as const;
const scene: SceneMetaJson = {
	id: 'a', name: '앞 디자인', version: 1, kind: 'continuous', continuable: true, anchors: [], beats: [1], beatDur: 700, variantOf: null,
	fields: { title: text, points: list(text), groups: list(list(text)), boxes: list(box) }
};
const scenes = { scenes: [scene, { ...scene, id: 'b', name: '뒤 디자인' }] };
const content = (more: JsonObject): JsonObject => ({ title: '제목', points: [], groups: [], boxes: [], ...more });
const look = (props: JsonObject, name: string, adjust?: AdjustJson[]) =>
	({ scene: name, sceneVersion: 1, seed: 1, beats: [{ at: 1 }], props: content(props), ...(adjust && { adjust }) });
/** 쓰는 버전과, 그림이 다른 버전 둘 */
const deckOf = (mine: JsonObject, first: JsonObject, second: JsonObject, adjust?: AdjustJson[]): DeckJson => ({
	id: 'deck', v: 1, title: '덱', canvas: { w: 1280, h: 720 }, theme: 'day', segments: [{
		id: 's', ...look(mine, 'a', adjust), takes: [
			{ id: 's', name: '지금', use: true }, { id: 'x', name: '첫째', ...look(first, 'b', adjust) }, { id: 'y', name: '둘째', ...look(second, 'b', adjust) }
		]
	}]
});
const followers = { x: 'b', y: 'b' };
const setProps = (props: JsonObject, shift?: ListShift): EditJson =>
	({ kind: 'setProps', id: 's', props: content(props), follow: followers, ...(shift && { list: shift }) });
const commit = (deck: DeckJson, op: EditJson) => {
	const done = applyEdit(deck, op, scenes);
	if (!done.ok) throw new Error(JSON.stringify(done.errors));
	return done.deck.segments[0];
};

describe('목록의 순서 변경과 추가, 삭제를 다른 버전에 옮기기', () => {
	const [a, b, c]: JsonValue[] = [{ kind: 'text', text: 'A' }, { kind: 'text', text: 'B' }, { kind: 'image' }];
	const cases: [string, string, ListShift, JsonValue[], JsonValue[], JsonValue[]][] = [
		['글을 옮긴다', 'points', { at: '/points', move: [0, 1] }, ['A', 'B'], ['B', 'A'], ['A', 'C']],
		['문장 중간에 세 줄을 붙인다', 'points', { at: '/points', insert: 1, count: 2 }, ['AB', 'C'], ['A가', '나', '다B', 'C'], ['AB', 'D']],
		['글을 더한다', 'points', { at: '/points', insert: 1 }, ['A', 'B'], ['A', 'X', 'B'], ['A', 'C']],
		['길이가 다른 목록이 더한 뒤의 길이와 같다', 'points', { at: '/points', insert: 2 }, ['A', 'B'], ['A', 'B', 'X'], ['A', 'B', 'C']],
		['글을 지운다', 'points', { at: '/points', remove: 0 }, ['A', 'B'], ['B'], ['A', 'C']],
		['객체를 옮긴다', 'boxes', { at: '/boxes', move: [0, 2] }, [a, b, c], [b, c, a], [a, c, b]],
		['객체를 더한다', 'boxes', { at: '/boxes', insert: 0 }, [a, b], [c, a, b], [a, c]],
		['객체를 지운다', 'boxes', { at: '/boxes', remove: 1 }, [a, b], [a], [a, c]],
		['목록 안의 목록에서 옮긴다', 'groups', { at: '/groups/1', move: [0, 1] }, [['A'], ['B', 'C']], [['A'], ['C', 'B']], [['A'], ['B', 'D']]],
		['목록 안의 목록에 더한다', 'groups', { at: '/groups/0', insert: 1 }, [['A'], ['B']], [['A', 'X'], ['B']], [['Z'], ['B']]],
		['목록 안의 목록에서 지운다', 'groups', { at: '/groups/0', remove: 0 }, [['A', 'B'], ['C']], [['B'], ['C']], [['A', 'Z'], ['C']]],
		['목록을 통째로 옮긴다', 'groups', { at: '/groups', move: [0, 1] }, [['A'], ['B', 'C']], [['B', 'C'], ['A']], [['A'], ['B', 'D']]]
	];
	it.each(cases)('%s: 같은 목록은 똑같이 바꾸고 내용이 다른 목록은 그대로 두며, 한 번에 되돌아온다', (_, key, shift, before, after, other) => {
		const deck = deckOf({ [key]: before }, { [key]: before }, { [key]: other });
		const op = setProps({ [key]: after }, shift);
		const { props, takes } = commit(deck, op);
		expect(props[key]).toEqual(after);
		expect(takes?.slice(1)).toMatchObject([{ id: 'x', props: { [key]: after } }, { id: 'y', props: { [key]: other } }]);
		const made = edit(startHistory(deck), op, scenes);
		const back = made.ok && undo(made.history, scenes);
		expect(back && back.ok && formatDeck(back.history.deck)).toBe(formatDeck(deck));
	});

	it('다른 안쪽 목록이 달라도 옮긴 안쪽 목록이 같으면 옮긴다', () => {
		const deck = deckOf({ groups: [['A', 'B'], ['C']] }, { groups: [['A', 'B'], ['Z']] }, { groups: [['C'], ['A', 'B']] });
		expect(commit(deck, setProps({ groups: [['B', 'A'], ['C']] }, { at: '/groups/0', move: [0, 1] })).takes?.slice(1))
			.toMatchObject([{ props: { groups: [['B', 'A'], ['Z']] } }, { props: { groups: [['C'], ['A', 'B']] } }]);
	});

	it('목록과 함께 바꾼 글은 목록을 그대로 두는 버전에도 적고, 항목에 적은 모양은 항목이 옮겨 간 버전에서만 따라간다', () => {
		const deck = deckOf({ points: ['A', 'B'] }, { points: ['A', 'B'] }, { points: ['A', 'C'] }, [{ at: '/points/0', size: 40 }]);
		const { takes } = commit(deck, setProps({ title: '새 제목', points: ['B', 'A'] }, { at: '/points', move: [0, 1] }));
		expect(takes?.slice(1)).toMatchObject([
			{ props: { title: '새 제목', points: ['B', 'A'] }, adjust: [{ at: '/points/1', size: 40 }] },
			{ props: { title: '새 제목', points: ['A', 'C'] }, adjust: [{ at: '/points/0', size: 40 }] }
		]);
	});

	it.each<[string, ListShift, JsonValue[], JsonValue[], string]>([
		['옮긴다', { at: '/points', move: [0, 1] }, ['A', 'A'], ['A', 'A'], '/points/1'],
		['더한다', { at: '/points', insert: 0 }, ['A', 'A'], ['A', 'A', 'A'], '/points/1'],
		['지운다', { at: '/points', remove: 0 }, ['A', 'A'], ['A'], '']
	])('같은 글이 되풀이되는 목록에서 항목을 %s: 항목에 적은 모양이 지금 버전처럼 따라간다', (_, shift, before, after, at) => {
		const deck = deckOf({ points: before }, { points: before }, { points: ['A', 'B'] }, [{ at: '/points/0', size: 40 }]);
		const made = commit(deck, setProps({ points: after }, shift));
		const adjust = at ? [{ at, size: 40 }] : undefined;
		expect(made.adjust).toEqual(adjust);
		const take = made.takes?.[1];
		expect(take && !take.use && take.adjust).toEqual(adjust);
		expect(made.takes?.[2]).toMatchObject({ props: { points: ['A', 'B'] }, adjust: [{ at: '/points/0', size: 40 }] });
	});

	it('바깥 목록의 길이가 달라 그대로 두는 버전에서는 같은 글을 옮겨도 모양을 옮기지 않는다', () => {
		const deck = deckOf({ groups: [['A', 'A'], ['C']] }, { groups: [['A', 'A'], ['D']] }, { groups: [['A', 'A']] }, [{ at: '/groups/0/0', size: 40 }]);
		expect(commit(deck, setProps({ groups: [['A', 'A'], ['C']] }, { at: '/groups/0', move: [0, 1] })).takes?.slice(1))
			.toMatchObject([{ adjust: [{ at: '/groups/0/1', size: 40 }] }, { adjust: [{ at: '/groups/0/0', size: 40 }] }]);
	});

	it('글만 고치면 목록의 나머지가 달라도 그 글을 적고, 한 번에 되돌아온다', () => {
		const deck = deckOf({ points: ['A', 'B'] }, { points: ['A', 'C'] }, { points: ['D', 'B'] });
		const op = setProps({ points: ['새 A', 'B'] });
		expect(commit(deck, op).takes?.slice(1)).toMatchObject([{ props: { points: ['새 A', 'C'] } }, { props: { points: ['D', 'B'] } }]);
		const made = edit(startHistory(deck), op, scenes);
		const back = made.ok && undo(made.history, scenes);
		expect(back && back.ok && formatDeck(back.history.deck)).toBe(formatDeck(deck));
	});
});
