import { describe, expect, it } from 'vitest';
import { applyEdit } from './edit.client.ts';
import type { DeckJson } from './format.wire.ts';
import { gapStops, linkedRest, markGap, nearestMark, placeText, reordered, stepStop, type Mark } from './segment-order.client.ts';

/** 이름이 한 글자인 구간들. 대문자는 한 묶음으로 이어져 있다 */
const rows = (names: string) => [...names].map((id) => ({ id, ...(id !== id.toLowerCase() && { part: 'linked' }) }));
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

describe('이어진 구간', () => {
	it.each([
		['aBCd', 'B', 4, 'C', '떼어 놓으면'], ['aBCd', 'C', 1, 'B', '차례를 뒤집으면'], ['aBCd', 'aB', 4, 'C', '일부만 함께 고르면'],
		['aBCd', 'BC', 4, '', '모두 옮기면'], ['aBCd', 'd', 2, '', '사이에 다른 것을 넣으면'], ['aBCd', 'a', 4, '', '이어지지 않은 것이면'],
		['aBcDe', 'D', 5, '', '떨어져 있던 것을 차례대로 두면'], ['aBcDe', 'D', 1, 'B', '떨어져 있던 것의 차례를 뒤집으면']
	])('%s에서 %s를 %i번 틈으로 옮길 때 연결이 끊기는 나머지는 「%s」다 (%s)', (deck, ids, gap, rest) => {
		expect(linkedRest(rows(deck), [...ids], gap)).toEqual([...rest]);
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
