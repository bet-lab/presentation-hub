import { describe, expect, it } from 'vitest';
import { defineScene, media, SceneDefError, text } from '#lib/scene-kit/index.ts';

const base = {
	id: 'panning-board',
	version: 1,
	name: '패닝 보드',
	kind: 'continuous',
	props: { title: text({ label: '제목' }) }
} as const;

describe('defineScene', () => {
	it('accepts a valid scene', () => expect(defineScene(base)).toEqual(base));
	it('accepts a variant whose variantOf matches the prefix', () =>
		expect(() =>
			defineScene({ ...base, id: 'panning-board--wide', variantOf: 'panning-board' })
		).not.toThrow());
	it.each([
		[{ id: 'Panning' }],
		[{ id: '패닝' }],
		[{ id: 'a--b--c' }],
		[{ id: 'panning-board--wide' }], // variantOf 없음
		[{ variantOf: 'other' }], // -- 가 없는데 variantOf 있음
		[{ version: 0 }],
		[{ beats: [0.5, 0.3] }],
		[{ beats: [0, 0.5] }],
		[{ beats: [0.5, 1.2] }],
		[{ beatDur: 0 }]
	])('rejects %o', (patch) =>
		expect(() => defineScene({ ...base, ...patch } as never)).toThrow(SceneDefError)
	);
	it('media() keeps the pixels flag', () =>
		expect(media({ label: 't', pixels: true }).pixels).toBe(true));
});
