import { describe, expect, it } from 'vitest';
import { createAudience, LATE_MS } from './audience.client.ts';

// 청중이 보는 자리와, 나오지 못한 자리 뒤의 다음·이전. 정지 자리 여섯의 구간은 0 0 1 2 3 4 다.

const SEGMENTS = [0, 0, 1, 2, 3, 4];

function setup(first = 0, segments: readonly number[] = SEGMENTS) {
	let now = 0;
	const audience = createAudience(first, segments, () => now);
	return {
		audience,
		pass: (ms: number) => { now += ms; },
		/** 그 자리로 가서 닿는다 */
		reach: (at: number) => { audience.began(at); audience.appeared(); audience.arrived(); },
		/** 그 자리로 가다 그림이 나오지 못하고 끝난다 */
		miss: (at: number, visible: number | null) => { audience.began(at); audience.failed(visible); }
	};
}

describe('청중이 보는 자리', () => {
	it('가는 자리의 그림이 나온 때부터 그 자리다. 나오기 전에는 보던 자리다', () => {
		const { audience, reach } = setup();
		reach(1);
		audience.began(2);
		expect(audience.at()).toBe(1);
		expect(audience.appeared()).toBe(true);
		expect(audience.at()).toBe(2);
		expect(audience.appeared()).toBe(false);
	});

	it('아직 아무 그림도 나오지 않았으면 여는 자리다', () => {
		const { audience } = setup(3);
		audience.began(3);
		expect(audience.at()).toBe(3);
	});

	it(`그림이 ${LATE_MS}ms 안에 나오지 않으면 불러오는 중이라고 알린다`, () => {
		const { audience, reach, pass } = setup();
		reach(1);
		audience.began(2);
		pass(LATE_MS - 1);
		expect(audience.unseen()).toBeNull();
		pass(1);
		expect(audience.unseen()).toEqual({ at: 2, failed: false, next: null, blank: false });
		audience.appeared();
		expect(audience.unseen()).toBeNull();
	});

	it('그리지 못하면 보던 자리에 남고, 못 그린 자리와 다음을 눌렀을 때 갈 자리를 알린다', () => {
		const { audience, reach, miss } = setup();
		reach(1);
		miss(2, 0);
		expect(audience.at()).toBe(1);
		expect(audience.unseen()).toEqual({ at: 2, failed: true, next: 2, blank: false });
		miss(2, 0);
		expect(audience.unseen()).toEqual({ at: 2, failed: true, next: 3, blank: false });
		reach(3);
		expect(audience.unseen()).toBeNull();
	});

	it('그림이 나오다 못 그려 앞 그림으로 돌아갔으면 화면에 남은 구간의 자리다', () => {
		const { audience, reach } = setup();
		reach(1);
		// 2 의 그림이 나오기 시작했지만 닿기 전에 3 으로 가다 못 그렸고, 화면에는 0번 구간이 남았다
		audience.began(2);
		audience.appeared();
		audience.began(3);
		audience.failed(0);
		expect(audience.at()).toBe(1);
	});

	it('화면에 아무것도 남지 않았으면 그것도 알린다', () => {
		const { audience, miss } = setup();
		miss(0, null);
		expect(audience.unseen()).toEqual({ at: 0, failed: true, next: 0, blank: true });
	});
});

describe('그리지 못한 자리 뒤의 다음과 이전', () => {
	it('잘 그렸으면 재생에 그대로 넣는다', () => {
		const { audience, reach } = setup();
		reach(2);
		expect(audience.reroute('next')).toBeNull();
		expect(audience.reroute('prev')).toBeNull();
	});

	it('다음은 보던 자리에서 다시 떠나 못 그린 자리를 한 번 더 부른다. 또 못 그리면 그다음 자리로 간다', () => {
		const { audience, reach, miss } = setup();
		reach(1);
		miss(2, 0);
		expect(audience.reroute('next')).toEqual({ stand: 1, then: true });
		miss(2, 0);
		// 재생이 이미 2 에 있으므로 다음을 그대로 넣으면 3 이다
		expect(audience.reroute('next')).toBeNull();
		miss(3, 0);
		expect(audience.unseen()).toMatchObject({ at: 3, next: 3 });
		expect(audience.reroute('next')).toEqual({ stand: 3, then: false });
	});

	it('앞으로 가다 못 그렸으면 이전은 보던 자리로 돌아온다', () => {
		const { audience, reach, miss } = setup();
		reach(2);
		miss(3, 1);
		// 재생은 3 에 있으므로 이전을 그대로 넣으면 2 다
		expect(audience.reroute('prev')).toBeNull();
	});

	it('뒤로 가다 못 그렸으면 이전은 그 자리를 다시 부르고 다음은 보던 자리로 돌아온다', () => {
		const { audience, reach, miss } = setup();
		reach(3);
		miss(2, 2);
		expect(audience.unseen()).toMatchObject({ at: 2, next: 2 });
		expect(audience.reroute('prev')).toEqual({ stand: 3, then: true });
		expect(audience.reroute('next')).toBeNull();
	});

	it('뒤로 멀리 가다 못 그렸으면 다음은 못 그린 자리에서 한 칸 돌아온다', () => {
		const { audience, reach, miss } = setup();
		reach(5);
		miss(2, 4);
		expect(audience.reroute('next')).toBeNull();
	});

	it('보던 자리를 다시 부르다 못 그렸어도 이전과 다음은 그 옆이다', () => {
		const { audience, reach, miss } = setup();
		reach(3);
		miss(3, 2);
		expect(audience.reroute('prev')).toBeNull();
		expect(audience.reroute('next')).toEqual({ stand: 3, then: true });
	});

	it('멀리 건너뛰다 못 그렸으면 다음은 보던 자리의 바로 다음이다', () => {
		const { audience, reach, miss } = setup();
		reach(1);
		miss(5, 0);
		expect(audience.unseen()).toMatchObject({ at: 5, next: 2 });
		expect(audience.reroute('next')).toEqual({ stand: 1, then: true });
	});

	it('마지막 자리를 거듭 못 그려도 다음은 그 자리를 다시 부른다', () => {
		const { audience, reach, miss } = setup();
		reach(4);
		for (let i = 0; i < 3; i++) miss(5, 3);
		expect(audience.unseen()).toMatchObject({ at: 5, next: 5 });
		expect(audience.reroute('next')).toEqual({ stand: 4, then: true });
	});

	it('처음 연 자리를 못 그렸으면 다음은 그 자리를 다시 부르고, 또 못 그리면 그다음으로 간다', () => {
		const { audience, miss } = setup();
		miss(0, null);
		expect(audience.reroute('next')).toEqual({ stand: 0, then: false });
		miss(0, null);
		expect(audience.unseen()).toMatchObject({ next: 2 });
		expect(audience.reroute('next')).toEqual({ stand: 2, then: false });
	});

	it('마지막 자리를 보다가 이전에 실패했어도 다음은 보던 자리로 돌아온다', () => {
		const { audience, reach, miss } = setup();
		reach(5);
		miss(4, 4);
		expect(audience.unseen()).toMatchObject({ at: 4, next: 4 });
		expect(audience.reroute('next')).toBeNull();
	});
});

// 구간 1 은 정지 자리가 셋이다(1 2 3). 같은 장면이 그리므로 한 자리를 못 그리면 나머지도 못 그린다
describe('멈춤점이 여럿인 구간을 불러오지 못할 때', () => {
	const several = [0, 1, 1, 1, 2, 3];

	it('두 번 이어서 못 그리면 다음은 남은 멈춤점을 거치지 않고 다음 구간으로 간다', () => {
		const { audience, reach, miss } = setup(0, several);
		reach(0);
		miss(1, 0);
		expect(audience.reroute('next')).toEqual({ stand: 0, then: true });
		miss(1, 0);
		expect(audience.unseen()).toMatchObject({ at: 1, next: 4 });
		expect(audience.reroute('next')).toEqual({ stand: 4, then: false });
	});

	it('이전도 두 번 이어서 못 그리면 그 구간을 지나 앞 구간으로 간다', () => {
		const { audience, reach, miss } = setup(0, several);
		reach(4);
		miss(3, 2);
		expect(audience.unseen()).toMatchObject({ at: 3, next: 3 });
		expect(audience.reroute('prev')).toEqual({ stand: 4, then: true });
		miss(3, 2);
		expect(audience.unseen()).toMatchObject({ at: 3, next: 0 });
		expect(audience.reroute('prev')).toEqual({ stand: 0, then: false });
	});

	it('앞의 구간을 모두 못 그렸으면 이전은 바로 앞 자리를 다시 부르고, 다음은 보던 자리로 돌아온다', () => {
		const { audience, reach, miss } = setup(0, several);
		reach(4);
		for (const at of [3, 3, 0, 0]) miss(at, 2);
		expect(audience.reroute('prev')).toEqual({ stand: 4, then: true });
		expect(audience.reroute('next')).toEqual({ stand: 4, then: false });
	});

	it('그 구간의 끝에서 연 문서는 이전을 두 번 눌러 앞 구간으로 간다', () => {
		const { audience, miss } = setup(3, several);
		miss(3, null);
		expect(audience.reroute('prev')).toBeNull();
		miss(2, null);
		expect(audience.reroute('prev')).toEqual({ stand: 0, then: false });
	});

	it('장면이 화면에 있는데 멈춤점 하나를 못 그리면 그 멈춤점만 지나간다', () => {
		const { audience, reach, miss } = setup(0, several);
		reach(1);
		for (const next of [2, 3]) {
			miss(2, 1);
			expect(audience.unseen()).toMatchObject({ at: 2, next });
		}
		// 재생이 2 에 있으므로 다음을 그대로 넣으면 3 이다
		expect(audience.reroute('next')).toBeNull();
	});
});
