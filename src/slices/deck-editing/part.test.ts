import { describe, expect, it } from 'vitest';
import {
	applyEdit, copySegments, edit, formatDeck, redo, startHistory, undo,
	type DeckJson, type EditJson, type SceneMetaListJson, type SegmentJson
} from './index.ts';

const scenes: SceneMetaListJson = { scenes: [
	{
		id: 'pan', version: 1, name: '지도', kind: 'continuous', fields: { label: { kind: 'text', label: '지명', description: null } },
		anchors: [], beats: null, beatDur: 500, continuable: true, variantOf: null
	},
	{
		id: 'pan--night', version: 3, name: '밤', kind: 'slide', fields: { label: { kind: 'text', label: '지명', description: null } },
		anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: 'pan'
	}
] };
const segment: SegmentJson = {
	id: 'map', scene: 'pan', sceneVersion: 1, seed: 0, props: { label: '서울' }, notes: '경로', source: '지도',
	beats: [0.2, 0.4, 0.6, 0.8, 1].map((at, n) => ({ at, auto: n * 10, ease: 'ease', dur: n * 50, notes: String(n) })),
	enter: { kind: 'fade', dur: 700 }
};
const deck: DeckJson = {
	v: 1, id: 'original', title: '경로', canvas: { w: 1280, h: 800 }, theme: 'base', segments: [segment]
};
const apply = (input: DeckJson, op: EditJson): DeckJson => {
	const output = applyEdit(input, op, scenes);
	if (!output.ok) throw new Error(JSON.stringify(output.errors));
	return output.deck;
};
const split = (id: string, at: number, newId: string, part?: string): EditJson =>
	({ kind: 'split', id, at, newId, part });
const halves = apply(deck, split('map', 0.6, 'end', 'path'));
const three = apply(halves, split('map', 0.4, 'middle'));
const partIds = (input: DeckJson) => input.segments.map((s) => s.part);
const clip = { deckId: three.id, segments: three.segments };

describe('나누기와 묶음 편집', () => {
	it('두 번 나눠도 경계 멈춤점은 앞쪽 한 번, 원래 진입 효과는 첫 구간 한 번이다', () => {
		expect(three.segments.map((s) => s.id)).toEqual(['map', 'middle', 'end']);
		expect(three.segments.map((s) => s.range)).toEqual([[0, 0.4], [0.4, 0.6], [0.6, 1]]);
		expect(three.segments.map((s) => s.beats.length)).toEqual([2, 1, 2]);
		expect(three.segments.flatMap((s) => s.beats)).toStrictEqual(segment.beats);
		expect(three.segments.map((s) => s.enter)).toEqual([segment.enter, undefined, undefined]);
		expect(partIds(three)).toEqual(['path', 'path', 'path']);
		for (const s of three.segments) expect(s).toMatchObject({ scene: 'pan', seed: 0, props: segment.props, source: '지도' });
	});

	it('첫 나누기에서만 새 이름이 필요하고, 기존 이름과 구간 id를 가로챌 수 없다', () => {
		const other = { ...halves, segments: [...halves.segments, { ...segment, id: 'other' }] };
		for (const [input, op] of [
			[deck, split('map', 0.6, 'end')], [other, split('other', 0.4, 'other-b', 'path')],
			[halves, split('map', 0.4, 'end')], [halves, split('end', 0.6, 'tail')], [deck, { kind: 'unlinkPart', id: 'map' }]
		] satisfies [DeckJson, EditJson][]) expect(applyEdit(input, op, scenes).ok).toBe(false);
		expect(partIds(apply(halves, split('end', 0.8, 'last', 'ignored')))).toEqual(['path', 'path', 'path']);
	});

	it('내용, 장면과 출처는 세 구간에, 틀 끄기와 노트는 선택한 곳에만 적용한다', () => {
		const props = apply(three, { kind: 'setProps', id: 'middle', props: { label: '부산' } });
		const framed = apply(props, { kind: 'setFrame', id: 'end', pageFrame: false, source: '측량' });
		const noted = apply(framed, { kind: 'setNotes', id: 'map', notes: '첫 구간' });
		const swapped = apply(noted, { kind: 'swapScene', id: 'middle', scene: 'pan--night' });
		for (const item of swapped.segments) {
			expect(item).toMatchObject({ scene: 'pan--night', sceneVersion: 3, props: { label: '부산' }, source: '측량' });
		}
		expect(swapped.segments.map((s) => s.pageFrame)).toEqual([undefined, undefined, false]);
		expect(swapped.segments.map((s) => s.notes)).toEqual(['첫 구간', '경로', '경로']);
		expect(applyEdit(swapped, split('map', 0.2, 'x'), scenes)).toMatchObject({ ok: false, errors: [{ rule: 'cannot-split' }] });
		const detached = apply(swapped, { kind: 'unlinkPart', id: 'middle' });
		const changed = apply(detached, { kind: 'setProps', id: 'map', props: { label: '서울' } });
		expect(partIds(changed)).toEqual(['path', undefined, 'path']);
		expect(changed.segments.map((s) => s.props['label'])).toEqual(['서울', '부산', '서울']);
		const after = apply(changed, { kind: 'swapScene', id: 'middle', scene: 'pan' });
		expect(after.segments.map((s) => s.sceneVersion)).toEqual([3, 1, 3]);
	});

	it('현재 구간마다 다른 멈춤점 수로 등장 번호를 검사하고 한 곳만 잘못돼도 전체 연산을 거절한다', () => {
		const withBeat = { scenes: scenes.scenes.map((meta) => ({
			...meta, fields: { ...meta.fields, show: { kind: 'beat' as const, label: '등장', description: null } }
		})) };
		const original = { ...three, segments: three.segments.map((s) => ({ ...s, props: { ...s.props, show: 1 } })) };
		const history = startHistory(original);
		const result = edit(history, { kind: 'setProps', id: 'map', props: { label: '전주', show: 2 } }, withBeat);
		expect(result).toMatchObject({ ok: false, errors: [{ rule: 'prop-field', path: '/segments/1/props/show' }] });
		expect(history.deck.segments.map((s) => s.props['label'])).toEqual(['서울', '서울', '서울']);
		expect(history.past).toEqual([]);
	});

	it('생성한 멈춤점·분할 위치마다 원래 범위, 순서, 박자와 역연산의 바이트를 보존한다', () => {
		for (let count = 2; count <= 10; count++) {
			const beats = Array.from({ length: count }, (_, i) => ({ at: (i + 2) / (count + 3), notes: String(i), auto: i }));
			const initial: DeckJson = { ...deck, segments: [{ ...segment, range: [0.05, 0.99], beats }] };
			for (const { at } of beats) {
				const result = edit(startHistory(initial), split('map', at, 'tail', 'two'), scenes);
				if (!result.ok) throw new Error(JSON.stringify(result.errors));
				const { segments } = result.history.deck;
				expect(segments.map((s) => s.range)).toEqual([[0.05, at], [at, 0.99]]);
				expect(segments.flatMap((s) => s.beats)).toStrictEqual(beats);
				expect(segments[0]?.beats.at(-1)?.at).toBe(at);
				expect(segments[1]?.beats.every((beat) => beat.at > at)).toBe(true);
				const restored = undo(result.history, scenes);
				if (!restored.ok) throw new Error(JSON.stringify(restored.errors));
				expect(formatDeck(restored.history.deck)).toBe(formatDeck(initial));
				const repeated = redo(restored.history, scenes);
				expect(repeated).toEqual(result);
			}
		}
	});
});

describe('복사와 덱 사이 붙여넣기', () => {
	it('선택 순서와 관계없이 덱 순서로 복사하고 원본과 붙인 뒤의 입력을 분리한다', () => {
		const selection = copySegments(three, ['end', 'map']);
		if (!selection.ok) throw new Error(JSON.stringify(selection.errors));
		expect(selection.clip.segments.map((item) => item.id)).toEqual(['map', 'end']);
		const pasted = apply(three, { kind: 'duplicate', index: 1, clip: selection.clip, ids: ['one', 'two'], parts: ['extra'] });
		const first = selection.clip.segments[0];
		if (!first) throw new Error('복사할 구간이 없다');
		first.props['label'] = '편집';
		expect(three.segments[0]?.props['label']).toBe('서울');
		expect(pasted.segments[1]?.props['label']).toBe('서울');
		for (const ids of [[], ['missing'], ['end', 'end']]) expect(copySegments(three, ids).ok).toBe(false);
	});

	it('원래 구간 하나를 복사하면 독립하며 이어 가기의 원래 값은 유지한다', () => {
		const source = { ...segment, id: 'tail', part: 'path', enter: { kind: 'continue' } };
		const result = apply(three, {
			kind: 'duplicate', index: 0, clip: { deckId: three.id, segments: [source] }, ids: ['copy'], parts: []
		});
		expect(result.segments[0]).toMatchObject({ id: 'copy', seed: 0, props: source.props, enter: source.enter });
		expect(result.segments[0]).not.toHaveProperty('part');
	});

	it('같은 덱의 묶음과 다른 덱의 동명 묶음을 갈라 새 이름을 붙이고 테마·씨앗과 내용을 보존한다', () => {
		const ids = ['a', 'b', 'c'];
		const copied = apply(three, { kind: 'duplicate', index: 3, clip, ids, parts: ['west'] });
		expect(partIds(copied)).toEqual(['path', 'path', 'path', 'west', 'west', 'west']);
		const target = { ...copied, id: 'second', theme: 'night' };
		const source = { ...segment, id: 'other', part: 'west' };
		const result = apply(target, {
			kind: 'duplicate', index: 0, ids: [...ids.map((id) => 'new-' + id), 'new-last'], parts: ['north', 'south'],
			clip: { deckId: three.id, segments: [...three.segments, source] }
		});
		expect(result.theme).toBe('night');
		expect(partIds(result)).toEqual(['north', 'north', 'north', 'south', 'path', 'path', 'path', 'west', 'west', 'west']);
		expect(result.segments[3]).toStrictEqual({ ...source, id: 'new-last', part: 'south' });
		const changed = apply(result, { kind: 'setProps', id: 'new-a', props: { label: '복사 후' } });
		expect(changed.segments.map((s) => s.props['label'])).toEqual([...Array(3).fill('복사 후'), ...Array(7).fill('서울')]);
	});

	it('이름 발급 전 원본을 검사하고, 대상과 충돌하거나 잘못 배정한 이름은 덱에 넣지 않는다', () => {
		const input: EditJson = { kind: 'duplicate', index: 0, clip, ids: ['a', 'b', 'c'], parts: ['other'] };
		for (const op of [
			{ ...input, parts: ['path'] }, { ...input, parts: [] }, { ...input, ids: ['a', 'b', 'a'] },
			{ ...input, ids: ['a', 'b'] }, { ...input, ids: ['a', 'b', 'map'] }, { ...input, index: 1.5 },
			{ ...input, clip: { deckId: 'another', segments: [segment, segment] }, ids: ['x', 'y'], parts: [] },
			{ ...input, clip: { deckId: 'another', segments: [{ ...segment, props: {} }] }, ids: ['x'], parts: [] },
			{ ...input, clip: { deckId: 'another', segments: [] }, ids: [], parts: [] }
		]) expect(applyEdit(three, op, scenes).ok).toBe(false);
	});
});
