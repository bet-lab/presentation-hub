import { expect, it } from 'vitest';
import { edit, startHistory, undo } from './edit.client.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import type { FieldJson, SceneMetaJson } from './ports.ts';
import { continuation, contextOf, findText, locate, previewMarks, replacement, type ReplaceText } from './replace-text.client.ts';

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

it('같은 버전의 여러 칸을 한 번만 알리고 나뉜 슬라이드와 버전 목록을 구별한다', () => {
	const takes = [
		{ id: 'a', name: '사용', use: true as const },
		{ ...first, id: 'b', name: '비교' },
		{ ...first, id: 'c', name: '다른 그림' }
	];
	const input = { ...deck, segments: [{ ...first, takes }, { ...first, id: 'second', takes }] };
	const change = { ...op, followers: { word: { b: 'board', c: 'board' }, second: { c: 'board' } } };
	const plan = replacement(findText(input, scenes, change), change);
	expect(plan.positions).toHaveLength(6);
	expect(plan.values).toBe(2);
	expect(plan.shared).toEqual({
		parts: ['함께 쓰는 슬라이드 1번, 2번'],
		versions: [{ row: 0, names: ['비교', '다른 그림'] }, { row: 1, names: ['다른 그림'] }]
	});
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

it('나뉜 두 장의 글이 같아져도 남은 자리가 다르면 따로 바꾼다', () => {
	const input = { ...deck, segments: ['보고서 보고서', '보고서 초안 보고서'].map((title, i) =>
		({ ...first, id: 'ab'[i], props: { ...first.props, title } })) };
	const change = { ...op, query: '보고서', to: '보고서 초안', one: 0 };
	const { remaining } = continuation(findText(input, scenes, change), change);
	const done = edit(startHistory(input), change, scenes);
	if (!done.ok) throw new Error(JSON.stringify(done.errors));
	const rest = { ...op, query: change.query, to: change.to, remaining };
	const hits = findText(done.history.deck, scenes, rest);
	expect(hits.map(({ start }) => start)).toEqual([7, 0, 7]);
	const all = edit(done.history, rest, scenes);
	expect(all.ok && all.history.deck.segments.map((row) => row.props.title)).toEqual([
		'보고서 초안 보고서 초안', '보고서 초안 초안 보고서 초안'
	]);
	expect(replacement(hits, rest).values).toBe(2);
});

it('한 칸에서 찾은 자리는 들어온 순서와 관계없이 왼쪽부터 자른다', () => {
	const hits = findText(deck, scenes, op).slice(0, 2).reverse();
	expect(replacement(hits, op).changes[0].text).toBe('new new');
});

it('장을 옮겨도 같은 글의 남은 위치를 따르고 선택한 글이 사라지면 그 뒤를 본다', () => {
	const rows = ['a', 'b', 'c'].map((id) => ({ ...first, id, part: undefined, props: { title: 'word', rows: [] } }));
	const input = { ...deck, segments: rows };
	const change = { ...op, one: 0, to: 'word draft' };
	const { remaining, next } = continuation(findText(input, scenes, change), change);
	if (!next) throw new Error('다음 결과가 없다');
	const moved = { ...input, segments: [rows[1], { ...rows[0], props: { title: 'word draft', rows: [] } }, rows[2]] };
	const hits = findText(moved, scenes, { ...op, remaining });
	expect(hits.map((hit) => hit.id)).toEqual(['b', 'c']);
	expect(hits[locate(hits, next)].id).toBe('b');
	const removed = findText({ ...moved, segments: [rows[0], { ...rows[1], props: { title: '', rows: [] } }, rows[2]] }, scenes, { ...op, remaining });
	expect(removed[locate(removed, next)].id).toBe('c');
});

it('컴포넌트가 없는 장에서도 고른 본문 칸을 유지한다', () => {
	const lost = { ...deck.segments[2], props: { title: 'word', detail: 'word' } };
	const hits = findText({ ...deck, segments: [lost] }, scenes, op);
	expect(locate(hits, hits[1])).toBe(1);
});

it('문맥 밖에서 시작한 강조도 표시만 걷고 원문 위치와 짝 없는 별표는 그대로 둔다', () => {
	const title = '**' + '가'.repeat(26) + 'word** **글** 2 ** 3';
	const input = { ...deck, segments: [{ ...first, props: { title } }] };
	const [hit] = findText(input, scenes, op);
	hit.cell.label = '**제목** 칸';
	expect(contextOf(hit)).toEqual({ label: '제목 칸', before: '…' + '가'.repeat(24), match: 'word', after: ' 글 2 ** 3' });
	expect(hit).toMatchObject({ start: 28, end: 32, cell: { text: title } });
	const [symbol] = findText(input, scenes, { ...op, query: '**' });
	expect(contextOf(symbol).match).toBe('**');
});

it('두 숫자를 모두 바꿔도 두 번째의 굵기와 강조색만 버전마다 미리 보고 그대로 저장한다', () => {
	const props = { ...first.props, title: '15분 발표 뒤 15분 토론' };
	const marks = [{ at: '/title', text: '15분', nth: 2, bold: true, accent: true }] as const;
	const row: SegmentJson = { ...first, props, marks: [...marks] };
	delete row.part;
	const takes = [{ id: 'a', name: '사용', use: true as const },
		{ id: 'b', name: '비교', scene: 'board', sceneVersion: 1, seed: 0, props, beats: row.beats, marks: [...marks] }];
	const input = { ...deck, segments: [{ ...row, takes }] };
	const change = { ...op, query: '15', to: '20', followers: { word: { b: 'board' } } };
	const preview = previewMarks(input, replacement(findText(input, scenes, change), change));
	expect(preview).toHaveLength(2);
	for (const { runs } of preview) {
		expect(runs.filter(run => run.bold || run.accent)).toMatchObject([{ text: '20분', bold: true, accent: true }]);
	}
	const done = edit(startHistory(input), change, scenes);
	if (!done.ok) throw new Error(JSON.stringify(done.errors));
	const changed = done.history.deck.segments[0];
	expect(changed.marks).toEqual([{ ...marks[0], text: '20분' }]);
	expect(changed.takes?.[1]).toMatchObject({ marks: changed.marks });
});
