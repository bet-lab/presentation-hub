/** 같은 part에서 생략한 박자 길이만 앞 장면의 기본값에 의존한다. */
import { expect, it } from 'vitest';
import { requestPictures } from './request-picture.server.ts';

it('먼저 지난 박자의 기본 시간이 달라지면 그 박자를 이어 그린 그림만 달라진다', () => {
	const same = { scene: 'other', props: {}, beats: [], part: 'motion' };
	const deck = {
		title: '제목', theme: 'default', canvas: { w: 1280, h: 720 },
		segments: [
			{ ...same, id: 'before', scene: 'opening', beats: [{ at: 0.5 }] },
			{ ...same, id: 'now' }, { ...same, id: 'separate', part: 'new' }
		]
	};
	const before = requestPictures(deck, { of: () => '같은 그림', beatDur: () => 300 });
	const after = requestPictures(deck, { of: () => '같은 그림', beatDur: (name) => name === 'opening' ? 500 : 300 });
	expect(after.now).not.toBe(before.now);
	expect(after.separate).toBe(before.separate);
	const fixed = { ...deck, segments: [{ ...deck.segments[0], beats: [{ at: 0.5, dur: 300 }] }, ...deck.segments.slice(1)] };
	expect(requestPictures(fixed, { of: () => '같은 그림', beatDur: () => 300 }).now)
		.toBe(requestPictures(fixed, { of: () => '같은 그림', beatDur: () => 500 }).now);
});
