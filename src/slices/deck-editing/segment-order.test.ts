import { describe, expect, it } from 'vitest';
import { applyEdit } from './edit.client.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { gapStops, linkedMove, markGap, nearestMark, placeText, reordered, stepStop, type Mark } from './segment-order.client.ts';

/** 이름이 한 글자인 구간들 */
const rows = (names: string) => [...names].map((id) => ({ id }));
const names = (list: readonly { id: string }[]) => list.map(({ id }) => id).join('');
const written = ({ id, side }: Mark) => side === 'before' ? '|' + id : id + '|';

describe('놓을 틈', () => {
	it('이어지지 않은 여러 장도 서로의 차례를 지키며 그 틈에 모인다', () => {
		const deck = rows('abcde');
		expect(names(reordered(deck, ['b', 'd'], 5))).toBe('acebd');
		expect(names(reordered(deck, ['d', 'b'], 0))).toBe('bdace');
		expect(names(reordered(deck, ['b', 'd'], 3))).toBe('acbde');
		expect(names(reordered(deck, ['b', 'd'], 1))).toBe('abdce');
	});

	it('칸의 앞과 뒤를 덱의 틈으로 바꾸고 없는 칸이면 null이다', () => {
		const deck = rows('abc');
		expect(markGap(deck, { id: 'b', side: 'before' })).toBe(1);
		expect(markGap(deck, { id: 'b', side: 'after' })).toBe(2);
		expect(markGap(deck, { id: 'x', side: 'after' })).toBeNull();
	});

	it('키보드로 멈추는 틈은 놓은 결과마다 하나이고, 검색에 가려진 장의 앞과 뒤는 나뉜다', () => {
		const deck = rows('abcde');
		expect(gapStops(deck, deck, ['b', 'd']).map(written)).toEqual(['|a', 'a|', 'c|', 'e|']);
		// b와 c가 가려졌다. a 바로 뒤와 d 바로 앞은 다른 자리다
		expect(gapStops(deck, rows('ade'), ['e']).map(written)).toEqual(['|a', 'a|', '|d', 'd|']);
	});

	it('좌우는 한 틈씩, 위아래는 한 줄만큼 가고 양 끝에서 멈춘다', () => {
		const deck = rows('abcdefg');
		const stops = gapStops(deck, deck, ['a']);
		const go = (from: number, key: string) => stepStop({ deck, shown: deck, ids: ['a'], stops, columns: 3 }, from, key);
		expect(stops.map(written)).toEqual(['|a', 'b|', 'c|', 'd|', 'e|', 'f|', 'g|']);
		expect([go(0, 'ArrowRight'), go(0, 'ArrowLeft'), go(6, 'ArrowRight')]).toEqual([1, 0, 6]);
		expect([go(1, 'ArrowDown'), go(4, 'ArrowDown'), go(4, 'ArrowUp')]).toEqual([4, 6, 1]);
		expect([go(3, 'Home'), go(3, 'End'), go(3, 'x')]).toEqual([0, 6, null]);
	});

	it('가리킨 줄에서 가장 가까운 칸의 앞이나 뒤를 고른다. 줄의 끝과 다음 줄의 처음은 가리킨 쪽이다', () => {
		const boxes = ['a', 'b', 'c', 'd'].map((id, index) => {
			const [left, top] = [(index % 3) * 110, Math.floor(index / 3) * 90];
			return { id, left, top, right: left + 100, bottom: top + 80 };
		});
		expect(nearestMark(boxes, { x: 130, y: 40 })).toEqual({ id: 'b', side: 'before' });
		expect(nearestMark(boxes, { x: 400, y: 40 })).toEqual({ id: 'c', side: 'after' });
		expect(nearestMark(boxes, { x: 2, y: 100 })).toEqual({ id: 'd', side: 'before' });
		expect(nearestMark(boxes, { x: 300, y: 300 })).toEqual({ id: 'd', side: 'after' });
		expect(nearestMark([], { x: 0, y: 0 })).toBeNull();
	});

	it('어디에 놓이는지 번호로 적고, 이웃이 검색에 가려졌으면 알린다', () => {
		const deck = rows('abcde');
		const text = (ids: string[], gap: number, shown = deck) => placeText(deck, ids, gap, shown);
		expect(text(['b'], 0)).toBe('맨 앞에 놓습니다.');
		expect(text(['b', 'd'], 5)).toBe('맨 뒤, 5번 다음에 놓습니다.');
		expect(text(['b', 'd'], 3)).toBe('3번과 5번 사이에 놓습니다.');
		expect(text(['e'], 1, rows('ade'))).toBe('1번과 2번 사이에 놓습니다. 2번은 검색에 가려져 있습니다.');
		expect(text(['e'], 2, rows('ade'))).toBe('2번과 3번 사이에 놓습니다. 2번과 3번은 검색에 가려져 있습니다.');
		expect(text(['a'], 5, rows('ad'))).toBe('맨 뒤, 5번 다음에 놓습니다. 5번은 검색에 가려져 있습니다.');
	});
});

/** 대문자는 앞의 같은 대문자 무리에서 이어 가는 구간이다. AC와 BD처럼 두 무리를 엇갈려 둘 수 있다 */
const chained = (names: string, groups: string[], change: (segment: SegmentJson) => Partial<SegmentJson> = () => ({})): DeckJson => ({
	v: 1, id: 'demo', title: '연결', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [...names].map((id) => {
		const group = groups.find((item) => item.includes(id));
		const at = group?.indexOf(id) ?? 0;
		const segment: SegmentJson = {
			id, scene: 'board', sceneVersion: 1, seed: 1, props: {}, range: [at / 10, 1], beats: [{ at: (at + 1) / 10 }],
			...(group && { part: group }), ...(group && at > 0 && { enter: { kind: 'continue' } })
		};
		return { ...segment, ...change(segment) };
	})
});
const board = (continuable = true) => [{
	id: 'board', name: '보드', kind: 'continuous' as const, version: 1, fields: {}, anchors: [], beats: null, beatDur: 500, continuable, variantOf: null
}];
/** 늘 같은 틈에 놓는다 */
const plan = (deck: DeckJson, ids: string, gap: number, scenes = board()) => linkedMove(deck, scenes, [...ids], () => gap);
const wide = (deck: DeckJson, ids: string, gap: number) => {
	const found = plan(deck, ids, gap);
	return found && { groups: found.groups.map((group) => group.join('')), wide: found.wide?.ids.join('') ?? null };
};

describe('이어진 구간', () => {
	it.each<[string, string, number, string | null, string]>([
		['aBCd', 'B', 4, 'BC', '앞의 것을 뒤로 넘기면'], ['aBCd', 'C', 1, null, '함께 옮기면 제자리면'],
		['aBCd', 'aB', 4, 'aBC', '남의 것과 함께 골라도']
	])('%s에서 %s를 %i번 틈으로 옮기면 연결이 끊기고, 함께 옮길 것은 %s다 (%s)', (names, ids, gap, together) => {
		expect(wide(chained(names, ['BC']), ids, gap)).toEqual({ groups: ['BC'], wide: together });
	});

	it.each([
		['aBCd', 'BC', 4, '모두 옮기면'], ['aBCd', 'd', 2, '사이에 다른 것을 넣으면'], ['aBCd', 'a', 4, '이어지지 않은 것이면'],
		['aBCd', 'C', 4, '떼어 놓아도 앞뒤가 그대로면'], ['aBCd', 'B', 0, '앞의 것을 더 앞으로 보내면'], ['aBcCe', 'C', 5, '이미 떨어져 있던 것을 차례대로 두면']
	])('%s에서 %s를 %i번 틈으로 옮겨도 재생기가 이어 가므로 묻지 않는다 (%s)', (names, ids, gap) => {
		expect(wide(chained(names, ['BC']), ids, gap)).toBeNull();
	});

	it('같은 묶음이어도 재생기가 이어 가지 않는 구간이면 묻지 않는다', () => {
		const flipped = (change: (segment: SegmentJson) => Partial<SegmentJson>, scenes = board()) => plan(chained('BC', ['BC'], change), 'C', 0, scenes);
		const later = (more: Partial<SegmentJson>) => ({ id }: SegmentJson) => id === 'C' ? more : {};
		expect(flipped(() => ({}))).not.toBeNull();
		expect(flipped(later({ enter: { kind: 'fade' } }))).toBeNull();
		expect(flipped(later({ range: [0.5, 1] }))).toBeNull();
		expect(flipped(later({ scene: 'other' }))).toBeNull();
		expect(flipped(later({ seed: 2 }))).toBeNull();
		expect(flipped(later({ canvas: { w: 1280, h: 800 } }))).toBeNull();
		expect(flipped(() => ({}), board(false))).toBeNull();
	});

	it('함께 옮길 것이 다른 묶음을 끊으면 그 묶음까지 넓힌다', () => {
		// A·C와 B·D가 엇갈려 있다. A와 B를 E 뒤로 옮기면 둘 다 끊기고, A와 C만 옮기면 A·C는 이어진다
		expect(wide(chained('ABCDE', ['AC', 'BD']), 'AB', 3)).toEqual({ groups: ['AC'], wide: null });
		expect(wide(chained('ABCDE', ['AC', 'BD']), 'AB', 5)).toEqual({ groups: ['AC', 'BD'], wide: 'ABCD' });
		expect(wide(chained('ABCDE', ['AC', 'BD']), 'A', 4)).toEqual({ groups: ['AC'], wide: 'AC' });
	});

	it('같은 이동의 계획은 덱의 차례나 이어진 상대, 함께 옮길 범위가 바뀌면 달라진다', () => {
		/** A와 B를 한 자리 뒤로 옮긴다. 넓힌 것도 그 바로 뒤의 것을 넘는다 */
		const step = (deck: DeckJson) => linkedMove(deck, board(), ['A', 'B'], (ids) => {
			const at = deck.segments.findLastIndex(({ id }) => ids.includes(id)) + 1;
			return at < deck.segments.length ? at + 1 : null;
		});
		const asked = step(chained('ABCDE', ['AC', 'BD']));
		expect(asked).toEqual({ order: [...'ABCDE'], ids: ['A', 'B'], gap: 3, groups: [['A', 'C']], wide: { ids: [...'ABCD'], gap: 5 } });
		expect(step(chained('ABCDE', ['AC', 'BD'], () => ({ props: { title: '글만 바뀜' } })))).toEqual(asked);
		expect(step(chained('ABCED', ['AC', 'BD']))).not.toEqual(asked);
		expect(step(chained('ABCDE', ['AD', 'BC']))).not.toEqual(asked);
		// 끊기는 묶음은 A·C로 같지만 D의 연결이 풀려 함께 옮길 것이 줄었다
		expect(step(chained('ABCDE', ['AC', 'BD'], ({ id }) => id === 'D' ? { enter: { kind: 'fade' } } : {}))).toEqual({ ...asked, wide: { ids: [...'ABC'], gap: 4 } });
	});

	it('한 자리씩 옮길 때 넓힐 때마다 갈 자리를 다시 세고, 더 갈 자리가 없으면 함께 옮기기를 주지 않는다', () => {
		const step = (names: string) => {
			const deck = chained(names, ['AC', 'BD']);
			const past = (ids: readonly string[]) => {
				const at = deck.segments.findLastIndex(({ id }) => ids.includes(id)) + 1;
				return at < deck.segments.length ? at + 1 : null;
			};
			const found = linkedMove(deck, board(), ['A', 'B'], past);
			return { groups: found?.groups.map((group) => group.join('')), wide: found?.wide };
		};
		expect(step('ABCD')).toEqual({ groups: ['AC'], wide: null });
		expect(step('ABCDE')).toEqual({ groups: ['AC'], wide: { ids: [...'ABCD'], gap: 5 } });
	});
});

it('옮긴 구간의 노트와 단계, 구역은 그대로 따라가고 저장된 구성은 바뀌지 않는다', () => {
	const deck: DeckJson = {
		v: 1, id: 'demo', title: '차례', canvas: { w: 1280, h: 720 }, theme: 'default',
		sections: [{ id: 'start', name: '시작' }, { id: 'end', name: '끝' }],
		runs: [{ id: 'short', name: '짧게', segments: ['a', 'd'] }],
		segments: [...'abcde'].map((id, seed) => ({
			id, scene: 'text', sceneVersion: 1, seed, props: { title: id }, notes: id + ' 노트', beats: [{ at: 0.5, notes: id + ' 단계' }], section: seed < 3 ? 'start' : 'end'
		}))
	};
	const scenes = { scenes: [{
		id: 'text', name: '제목', kind: 'slide' as const, version: 1, fields: { title: { kind: 'text' as const, label: '제목', description: null } },
		anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
	}] };
	const moved = applyEdit(deck, { kind: 'move', ids: ['b', 'd'], index: 3 }, scenes);
	if (!moved.ok) throw new Error(JSON.stringify(moved.errors));
	const [a, b, c, d, e] = deck.segments;
	expect(moved.deck).toEqual({ ...deck, segments: [a, c, e, b, d] });
});
