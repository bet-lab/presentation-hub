import { expect, it } from 'vitest';
import { edit, startHistory, undo } from './edit.client.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import type { FieldJson, SceneMetaJson } from './ports.ts';
import { continuation, findText, replacement, type ReplaceText } from './replace-text.client.ts';

const text: FieldJson = { kind: 'text', label: '글', description: null };
const scene: SceneMetaJson = {
	id: 'board', name: '보드', version: 1, kind: 'slide', continuable: false, anchors: [], beats: null, beatDur: 700, variantOf: null,
	fields: { title: text, rows: { kind: 'list', description: null, item: {
		kind: 'variant', label: '행', description: null, tag: 'kind', cases: { word: {
			'a/b~c': text, option: { kind: 'select', label: '종류', description: null, options: ['word', 'new'] }
		} }
	} } }
};
const scenes = { scenes: [scene] };
const first: SegmentJson = {
	id: 'word', scene: 'board', sceneVersion: 1, seed: 0, part: 'pair',
	props: { title: 'Word word', rows: [{ kind: 'word', 'a/b~c': 'WORD', option: 'word' }] },
	beats: [{ at: 1, notes: 'word' }], notes: 'word', source: 'word'
};
const deck: DeckJson = {
	v: 1, id: 'word', title: 'word', canvas: { w: 1280, h: 720 }, theme: 'word',
	segments: [first, { ...first, id: 'b' }, { ...first, id: 'lost', part: undefined, scene: 'lost', props: { title: 'word' } }]
};
const op: ReplaceText = { kind: 'replaceText', query: 'word', to: 'new', notes: false, source: false, sensitive: false, followers: {} };

it('나뉜 두 장의 같은 칸을 한 번만 바꾸고 목록 속 고르기 값, 알 수 없는 장면, 노트와 출처는 둔다', () => {
	const hits = findText(deck, scenes, op);
	expect(hits).toHaveLength(7);
	expect(replacement(hits, op).values).toBe(2);
	const done = edit(startHistory(deck), op, scenes);
	if (!done.ok) throw new Error(JSON.stringify(done.errors));
	const props = { title: 'new new', rows: [{ kind: 'word', 'a/b~c': 'new', option: 'word' }] };
	expect(done.history.deck).toEqual({ ...deck, segments: [{ ...first, props }, { ...first, id: 'b', props }, deck.segments[2]] });
	const back = undo(done.history, scenes);
	expect(back.ok && back.history.deck).toEqual(deck);
});

it('한 건을 바꿀 때 같은 글의 다른 자리와 바꿀 말에 든 검색어는 다시 바꾸지 않는다', () => {
	const done = edit(startHistory(deck), { ...op, one: 1, to: 'word word' }, scenes);
	expect(done.ok && done.history.deck.segments.map((row) => row.props.title)).toEqual(['Word word word', 'Word word word', 'word']);
});

it('노트는 장마다 따로, 출처는 함께 바꾸고 모르는 장은 노트까지 읽기만 한다', () => {
	const change = { ...op, notes: true, source: true, sensitive: true, to: '' };
	const hits = findText(deck, scenes, change);
	expect(replacement(hits, change).values).toBe(6);
	const done = edit(startHistory(deck), change, scenes);
	expect(done.ok && done.history.deck.segments[0]).toEqual({
		id: first.id, scene: first.scene, sceneVersion: 1, part: 'pair', seed: 0,
		props: { ...first.props, title: 'Word ' }, beats: [{ at: 1 }]
	});
	expect(done.ok && done.history.deck.segments[2]).toEqual(deck.segments[2]);
});

it('조합된 글에서 찾은 자리를 원문에 맞추고 나머지 자모와 특수 문자를 보존한다', () => {
	const start = '처음'.normalize('NFD');
	const title = start + ' a.*가'.normalize('NFD') + ' a.*가';
	const input = { ...deck, segments: [{ ...first, props: { ...first.props, title } }] };
	const done = edit(startHistory(input), { ...op, query: 'a.*가', to: '$&', one: 0 }, scenes);
	expect(done.ok && done.history.deck.segments[0].props.title).toBe(start + ' $& a.*가');
});

it('다른 버전이 같은 값을 고르기 칸에 쓰면 글이 바뀌어도 따라가지 않는다', () => {
	const original = { ...first, part: undefined, takes: [
		{ id: 'a', name: '사용', use: true as const }, { id: 'b', name: '비교', scene: 'other', sceneVersion: 1, props: { title: 'Word word' }, seed: 2, beats: [] }
	] };
	const other: SceneMetaJson = { ...scene, id: 'other', fields: { title: { kind: 'select', label: '종류', options: ['Word word', 'new new'], description: null } } };
	const done = edit(startHistory({ ...deck, segments: [original] }), { ...op, followers: { word: { b: 'other' } } }, { scenes: [scene, other] });
	expect(done.ok && done.history.deck.segments[0].takes).toEqual(original.takes);
});

it('같은 이름의 매체 참조·색·테마·컴포넌트와 선언 판이 다른 슬라이드는 그대로 둔다', () => {
	const image = 'media:' + 'a'.repeat(64);
	const meta: SceneMetaJson = { ...scene, fields: {
		title: text, picture: { kind: 'media', label: '그림', description: null, pixels: true },
		ink: { kind: 'color', label: '색', description: null, options: ['--color-accent'] }
	} };
	const props = { title: 'a', picture: image, ink: '--color-accent' };
	const row = { ...first, part: undefined, props, adjust: [{ at: '/title', text: 'a', size: 40 }] };
	const before = { ...deck, theme: 'a', segments: [row, { ...row, id: 'b', sceneVersion: 2 }] };
	const change = { ...op, query: 'a', to: 'b' };
	const hits = findText(before, { scenes: [meta] }, change);
	expect(hits.map(({ cell }) => cell.place?.kind)).toEqual(['prop', undefined]);
	expect(hits[1].blocked).toBe('version');
	const done = edit(startHistory({ ...before, segments: [row] }), change, { scenes: [meta] });
	expect(done.ok && done.history.deck).toEqual({ ...before, segments: [
		{ ...row, props: { ...props, title: 'b' }, adjust: [{ at: '/title', text: 'b', size: 40 }] }
	] });
});

it('붙여 쓴 이모지와 살색 표시가 있는 글자는 중간을 자르지 않는다', () => {
	const title = '👩‍💻 👩🏽 👩';
	const input = { ...deck, segments: [{ ...first, props: { ...first.props, title } }] };
	const done = edit(startHistory(input), { ...op, query: '👩', to: '사람' }, scenes);
	expect(done.ok && done.history.deck.segments[0].props.title).toBe('👩‍💻 👩🏽 사람');
});

it('나뉜 장에서 한 곳을 늘린 다음 모두 바꾸면 처음 찾은 나머지 자리만 고친다', () => {
	const change = { ...op, one: 0, to: 'word word' };
	const { remaining } = continuation(findText(deck, scenes, change), change);
	const done = edit(startHistory(deck), change, scenes);
	if (!done.ok) throw new Error(JSON.stringify(done.errors));
	const rest = { ...op, remaining, to: change.to };
	const hits = findText(done.history.deck, scenes, rest);
	expect(hits.map(({ start }) => start)).toEqual([10, 0, 10, 0, 0]);
	const all = edit(done.history, rest, scenes);
	expect(all.ok && all.history.deck.segments.map((row) => row.props.title)).toEqual(['word word word word', 'word word word word', 'word']);
});

it('바꾼 글과 남은 글에 걸친 일치는 건너뛰고 붙어 있는 다음 자리부터 찾는다', () => {
	const before = { ...deck, segments: [{ ...first, part: undefined, props: { ...first.props, title: 'aaaa' } }] };
	const change = { ...op, query: 'aa', one: 0, to: 'a' };
	const { remaining } = continuation(findText(before, scenes, change), change);
	const done = edit(startHistory(before), change, scenes);
	if (!done.ok) throw new Error(JSON.stringify(done.errors));
	expect(findText(done.history.deck, scenes, { ...change, remaining }).map(({ start }) => start)).toEqual([1]);
});
