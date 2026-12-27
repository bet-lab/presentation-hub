import { describe, expect, it } from 'vitest';
import type { JsonObject, SegmentJson } from './format.wire.ts';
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
		expect(followed(segment, before, { t: 'b' }, () => null)).toEqual(segment);
	});
});
