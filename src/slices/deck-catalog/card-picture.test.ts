import { describe, expect, it } from 'vitest';
import { FrameDrawn, FrameFailed, FrameWaiting, NoFrame } from './card-picture.model.ts';
import { pictureName, pictureOf, seatCards, stageBoxOf } from './card-picture.wire.ts';
import { PlayerLimit, SegmentCount } from './card-player.values.ts';
import { InvalidValue } from './deck-id.values.ts';
import type { DeckListJson } from './list.wire.ts';

const deck = (id: string, segmentCount = 3): DeckListJson['decks'][number] => ({
	id,
	title: id,
	canvas: { w: 1280, h: 720 },
	theme: 'default',
	segmentCount,
	warnings: []
});

/** a 부터 f 까지 문서 차례의 덱 여섯 */
const LIST: DeckListJson = { decks: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => deck(id)), unreadable: [] };

const seat = (visible: string[], seated: string[], limit: number, list: DeckListJson = LIST): string[] =>
	seatCards({ list, visible: new Set(visible), seated, limit });

describe('자리 주기', () => {
	it('보이는 카드가 한도보다 많으면 문서 차례로 한도만큼만 자리를 받는다', () => {
		expect(seat(['a', 'b', 'c', 'd', 'e'], [], 3)).toEqual(['a', 'b', 'c']);
		// 보인 차례가 아니라 문서 차례다
		expect(seat(['e', 'd', 'c', 'b'], [], 2)).toEqual(['b', 'c']);
	});

	it('이미 자리를 가진 보이는 카드는 자리를 지키고, 빈 자리는 문서 차례로 채운다', () => {
		// a 가 보이지 않게 되고 b 와 e 가 보인다. c·d 는 자리를 지키고, 빈 한 자리는 문서 차례로 먼저인 b 가 받는다
		expect(seat(['b', 'c', 'd', 'e'], ['a', 'c', 'd'], 3)).toEqual(['b', 'c', 'd']);
		// 자리를 가진 카드가 문서 차례로 뒤에 있어도 앞의 새 카드에 밀려나지 않는다
		expect(seat(['a', 'b', 'c', 'd', 'e'], ['d', 'e'], 3)).toEqual(['a', 'd', 'e']);
		expect(seat(['a', 'b', 'c', 'd', 'e'], ['c', 'd', 'e'], 3)).toEqual(['c', 'd', 'e']);
	});

	it('보이지 않게 된 카드는 자리를 잃는다', () => {
		expect(seat(['c', 'd'], ['a', 'b', 'c'], 3)).toEqual(['c', 'd']);
		expect(seat([], ['a', 'b', 'c'], 3)).toEqual([]);
	});

	it('목록에서 빠진 카드(거르개에 걸러짐)는 보인다고 해도 자리를 받지 못한다', () => {
		const filtered: DeckListJson = { decks: [deck('b'), deck('e')], unreadable: [] };
		expect(seat(['a', 'b', 'c', 'e'], ['a', 'b', 'c'], 3, filtered)).toEqual(['b', 'e']);
	});

	it('한도가 0 이면 아무 카드도 자리를 받지 않는다. 한도 값의 꼴이 틀려도 그렇다', () => {
		expect(seat(['a', 'b'], ['a'], 0)).toEqual([]);
		expect(seat(['a', 'b'], ['a'], -1)).toEqual([]);
		expect(seat(['a', 'b'], ['a'], 1.5)).toEqual([]);
	});

	it('구간이 없는 덱과 읽지 못한 덱은 자리를 청하지 않는다', () => {
		const list: DeckListJson = {
			decks: [deck('a'), deck('empty', 0), deck('b')],
			unreadable: [{ id: 'broken', errors: [{ rule: 'deck-shape', path: '', message: '읽지 못했다' }] }]
		};
		expect(seat(['a', 'empty', 'broken', 'b'], [], 3, list)).toEqual(['a', 'b']);
		// 앞에 자리를 가졌다고 해도 청하지 않는 카드는 갖지 못한다
		expect(seat(['empty', 'broken'], ['empty', 'broken'], 3, list)).toEqual([]);
	});
});

describe('무대 틀 안의 플레이어 크기', () => {
	/** 16:9 무대 틀에 대한 플레이어의 폭과 높이의 몫 */
	const share = (w: number, h: number): [number, number] => {
		const box = stageBoxOf({ w, h });
		return [box.width, box.height];
	};

	it('16:9 덱은 무대 틀을 꽉 채운다', () => {
		expect(share(1280, 720)).toEqual([1, 1]);
		expect(share(16, 9)).toEqual([1, 1]);
	});

	it('16:9 보다 좁은 덱은 높이를 채우고 좌우가 남는다', () => {
		const [w16x10, h16x10] = share(1280, 800);
		expect(w16x10).toBeCloseTo(0.9, 10);
		expect(h16x10).toBe(1);
		const [w4x3, h4x3] = share(4, 3);
		expect(w4x3).toBeCloseTo(0.75, 10);
		expect(h4x3).toBe(1);
	});

	it('16:9 보다 넓은 덱은 폭을 채우고 위아래가 남는다', () => {
		const [w, h] = share(21, 9);
		expect(w).toBe(1);
		expect(h).toBeCloseTo(16 / 21, 10);
	});

	it('캔버스 크기의 꼴이 틀리면 무대 틀을 채운다', () => {
		expect(share(1280, 0)).toEqual([1, 1]);
		expect(share(-16, 9)).toEqual([1, 1]);
		expect(share(Number.NaN, 9)).toEqual([1, 1]);
	});
});

describe('그림 자리의 상태', () => {
	it('자리를 가진 카드는 문서가 그리는 중이면 drawing, 그렸으면 drawn, 못 그렸으면 failed 다', () => {
		expect(pictureName(pictureOf(3, new FrameWaiting()))).toBe('drawing');
		expect(pictureName(pictureOf(3, new FrameDrawn()))).toBe('drawn');
		expect(pictureName(pictureOf(3, new FrameFailed()))).toBe('failed');
	});

	it('자리가 없는 카드는 unseated 다(보이면 한도를 넘은 카드다)', () => {
		expect(pictureName(pictureOf(1, new NoFrame()))).toBe('unseated');
	});

	it('구간이 없는 덱은 자리와 문서에 상관없이 no-segments 다', () => {
		for (const frame of [new NoFrame(), new FrameWaiting(), new FrameDrawn(), new FrameFailed()]) {
			expect(pictureName(pictureOf(0, frame))).toBe('no-segments');
		}
	});
});

describe('값', () => {
	it('플레이어 한도는 0 이상의 정수다', () => {
		expect(PlayerLimit.parse(0)).toBeInstanceOf(PlayerLimit);
		expect(PlayerLimit.parse(16)).toBeInstanceOf(PlayerLimit);
		for (const raw of [-1, 1.5, Number.NaN, '3', null]) expect(PlayerLimit.parse(raw), String(raw)).toBeInstanceOf(InvalidValue);
	});

	it('구간 수는 0 이상의 정수이고, 0 이면 구간이 없다', () => {
		const none = SegmentCount.parse(0);
		const some = SegmentCount.parse(4);
		expect(none instanceof SegmentCount && none.none).toBe(true);
		expect(some instanceof SegmentCount && some.none).toBe(false);
		for (const raw of [-1, 2.5, '3']) expect(SegmentCount.parse(raw), String(raw)).toBeInstanceOf(InvalidValue);
	});
});
