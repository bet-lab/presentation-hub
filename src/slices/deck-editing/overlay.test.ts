import { describe, expect, it } from 'vitest';
import type { AdjustJson } from './format.wire.ts';
import { patchAdjust, patchList } from './overlay.client.ts';

describe('요소 하나에 얹기', () => {
	const list: AdjustJson[] = [{ at: '/title', size: 40, weight: 700 }, { at: '/points/1', text: '둘', move: [3, 4] }];

	it('그 항목의 값만 바꾸고 받은 목록은 그대로 둔다', () => {
		const before = structuredClone(list);
		expect(patchAdjust(list, { place: { at: '/title' }, index: 0 }, { size: 44, weight: null, align: 'center' }))
			.toEqual([{ at: '/title', size: 44, align: 'center' }, list[1]]);
		expect(list).toStrictEqual(before);
	});

	it('항목이 없던 요소는 새로 적고, 지울 값만 주면 적지 않는다', () => {
		const place = { at: '1/2', text: '글', tag: 'p', of: 2 };
		expect(patchAdjust(undefined, { place, index: null }, { size: 20 })).toEqual([{ ...place, size: 20 }]);
		expect(patchAdjust(list, { place, index: null }, { size: null })).toEqual(list);
		expect(patchAdjust(undefined, { place, index: null }, { size: null })).toBeNull();
	});

	it('마지막 값을 지우면 항목이 없어지고 마지막 항목을 지우면 null 이다', () => {
		const left = patchAdjust(list, { place: { at: '/points/1', text: '둘' }, index: 1 }, { move: null });
		expect(left).toEqual([list[0]]);
		expect(patchAdjust(left ?? [], { place: { at: '/title' }, index: 0 }, { size: null, weight: null })).toBeNull();
	});

	it('낡은 자리는 지금 자리로 고쳐 적고, 같은 자리의 항목을 둘 만들지 않는다', () => {
		expect(patchAdjust(list, { place: { at: '/points/0', text: '둘' }, index: 1 }, { size: 20 }))
			.toEqual([list[0], { at: '/points/0', text: '둘', move: [3, 4], size: 20 }]);
		expect(patchAdjust(list, { place: { at: '/title' }, index: null }, { size: 50 }))
			.toEqual([{ at: '/title', size: 50, weight: 700 }, list[1]]);
	});

	it('어느 글의 값인지 잃은 값은 새 값에 섞지 않는다. 같은 자리에 새로 적을 때만 대신하고, 적은 값이 없으면 남긴다', () => {
		const place = { at: '1/2', text: '글', tag: 'p', of: 2 };
		const lost: AdjustJson = { ...place, of: 0, size: 34, weight: 700 };
		expect(patchAdjust([lost], { place, index: null }, { size: 20 })).toEqual([{ ...place, size: 20 }]);
		expect(patchAdjust([lost], { place, index: null }, { size: null })).toEqual([lost]);
		// 낡은 자리의 값을 잃은 값과 같은 자리로 고쳐 적는다
		const own: AdjustJson = { ...place, at: '1/3', size: 50 };
		expect(patchAdjust([lost, own], { place, index: 1 }, { align: 'center' })).toEqual([{ ...place, size: 50, align: 'center' }]);
		expect(patchAdjust([lost, own], { place, index: 1 }, { size: null })).toEqual([lost]);
	});
});

describe('목록 칸 전체에 얹기', () => {
	it('항목에 적은 크기만 없어지고 굵기는 남는다', () => {
		const list: AdjustJson[] = [
			{ at: '/points/0', text: '하나', size: 20, weight: 700 }, { at: '/points/1', text: '둘', size: 22 },
			{ at: '/pointsize', size: 9 }, { at: '/title', size: 60 }
		];
		expect(patchList(list, '/points', { size: 30 })).toEqual([
			{ at: '/points/0', text: '하나', weight: 700 }, { at: '/pointsize', size: 9 }, { at: '/title', size: 60 }, { at: '/points', size: 30 }
		]);
	});

	it('칸 전체의 값을 지우면 항목의 같은 값도 지우고, 남은 것이 없으면 null 이다', () => {
		expect(patchList([{ at: '/points', size: 30 }, { at: '/points/2', size: 12 }], '/points', { size: null })).toBeNull();
		expect(patchList(undefined, '/points', { size: null })).toBeNull();
	});
});
