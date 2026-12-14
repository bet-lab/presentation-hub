import { describe, expect, it } from 'vitest';
import { defineScene, list, media, text } from './index.ts';

const base = {
	id: 'panning-board',
	version: 1,
	name: '패닝 보드',
	kind: 'continuous' as const,
	props: { title: text({ label: '제목' }) }
};

describe('defineScene', () => {
	it('올바른 선언은 그대로 돌려준다', () => expect(defineScene(base)).toEqual(base));

	it('칸 선언 text·media·list 를 받는다', () => {
		const def = defineScene({
			...base,
			props: {
				title: text({ label: '제목' }),
				photo: media({ label: '사진', pixels: true }),
				panels: list(media({ label: '패널' }))
			}
		});
		expect(def.props.photo.pixels).toBe(true);
		expect(def.props.panels.item.kind).toBe('media');
	});

	it('id 가 꼴에 맞지 않으면 던진다', () => {
		expect(() => defineScene({ ...base, id: 'Title' })).toThrow();
		expect(() => defineScene({ ...base, id: '제목' })).toThrow();
		expect(() => defineScene({ ...base, id: 'a--b--c' })).toThrow();
		expect(() => defineScene({ ...base, id: '-a' })).toThrow();
	});

	it('버전은 1 이상의 정수다', () => {
		expect(() => defineScene({ ...base, version: 0 })).toThrow();
		expect(() => defineScene({ ...base, version: 1.5 })).toThrow();
	});

	it('beats 가 오름차순이 아니거나 1 로 끝나지 않으면 던진다', () => {
		expect(() => defineScene({ ...base, beats: [0.66, 0.33, 1] })).toThrow();
		expect(() => defineScene({ ...base, beats: [0.33, 0.33, 1] })).toThrow();
		expect(() => defineScene({ ...base, beats: [0.33, 0.66] })).toThrow();
		expect(() => defineScene({ ...base, beats: [0, 1] })).toThrow();
		expect(() => defineScene({ ...base, beats: [0.5, 1.2] })).toThrow();
	});

	it('beats 는 비어도 되고 1 로 끝나는 오름차순도 된다', () => {
		expect(() => defineScene({ ...base, beats: [] })).not.toThrow();
		expect(() => defineScene({ ...base, beats: [0.33, 0.66, 1] })).not.toThrow();
	});

	it('beatDur 는 0 보다 커야 한다', () => {
		expect(() => defineScene({ ...base, beatDur: 0 })).toThrow();
		expect(() => defineScene({ ...base, beatDur: 600 })).not.toThrow();
	});

	it('변형 id 와 variantOf 는 함께 있고 앞부분이 같아야 한다', () => {
		expect(() =>
			defineScene({ ...base, id: 'panning-board--wide', variantOf: 'panning-board' })
		).not.toThrow();
		expect(() => defineScene({ ...base, id: 'panning-board--wide' })).toThrow();
		expect(() => defineScene({ ...base, variantOf: 'other' })).toThrow();
		expect(() =>
			defineScene({ ...base, id: 'panning-board--wide', variantOf: 'other' })
		).toThrow();
	});

	it('칸 선언의 꼴이 틀리면 던진다', () => {
		expect(() => defineScene({ ...base, props: { a: { kind: 'text' } } } as never)).toThrow();
		expect(() => defineScene({ ...base, props: { a: { kind: 'nope', label: 'x' } } } as never)).toThrow();
	});

	it('숫자가 아닌 beats 와 유한하지 않은 beatDur 는 던진다', () => {
		expect(() => defineScene({ ...base, beats: ['0.5', 1] } as never)).toThrow();
		expect(() => defineScene({ ...base, beats: [0.5, Infinity] })).toThrow();
		expect(() => defineScene({ ...base, beats: [Number.NaN, 1] })).toThrow();
		expect(() => defineScene({ ...base, beats: 'x' } as never)).toThrow();
		expect(() => defineScene({ ...base, beatDur: Infinity })).toThrow();
		expect(() => defineScene({ ...base, beatDur: '600' } as never)).toThrow();
	});
});
