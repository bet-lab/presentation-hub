/** 같은 part에서 생략한 박자 길이만 앞 장면의 기본값에 의존한다. */
import { expect, it } from 'vitest';
import { requestPictures, savedPicture } from './request-picture.server.ts';

it('열지 못한 덱에는 확인 값을 싣지 않고 구간이 없거나 그 작업 공간의 그림을 확인할 수 없으면 보류한다', async () => {
	const drawing = { of: () => '그림', beatDur: () => 300 };
	const deck = { title: '제목', theme: 'ink', canvas: { w: 1280, h: 720 }, segments: [{ id: 'a', scene: 'title', props: {}, beats: [] }] };
	const shown = requestPictures({ ok: true, deck }, drawing);
	expect(shown?.a).toMatch(/^[0-9a-f]{64}$/);
	expect(requestPictures({ ok: false }, drawing)).toBeUndefined();
	const check = savedPicture({
		deck: (_, id) => id === 'book' ? deck : null,
		live: async () => null,
		workspace: async (name, source) => {
			expect([name, source]).toEqual(['draft', { scenes: ['title'], theme: 'ink' }]);
			return drawing;
		}
	});
	expect(await check('draft', 'book', '', 'a')).toBe(shown?.a);
	expect(await check('draft', 'book', '', 'b')).toBeNull();
	expect(await check('draft', 'other', '', 'a')).toBeNull();
	expect(await check(null, 'book', '', 'a')).toBeNull();
});

it('먼저 지난 박자의 기본 시간이 달라지면 그 박자를 이어 그린 그림만 달라진다', () => {
	const same = { scene: 'other', props: {}, beats: [], part: 'motion' };
	const deck = {
		title: '제목', theme: 'default', canvas: { w: 1280, h: 720 },
		segments: [
			{ ...same, id: 'before', scene: 'opening', beats: [{ at: 0.5 }] },
			{ ...same, id: 'now' }, { ...same, id: 'separate', part: 'new' }
		]
	};
	const before = requestPictures({ ok: true, deck }, { of: () => '같은 그림', beatDur: () => 300 });
	const after = requestPictures({ ok: true, deck }, { of: () => '같은 그림', beatDur: (name) => name === 'opening' ? 500 : 300 });
	expect(after?.now).not.toBe(before?.now);
	expect(after?.separate).toBe(before?.separate);
	const fixed = { ...deck, segments: [{ ...deck.segments[0], beats: [{ at: 0.5, dur: 300 }] }, ...deck.segments.slice(1)] };
	expect(requestPictures({ ok: true, deck: fixed }, { of: () => '같은 그림', beatDur: () => 300 })?.now)
		.toBe(requestPictures({ ok: true, deck: fixed }, { of: () => '같은 그림', beatDur: () => 500 })?.now);
});
