import { describe, expect, it } from 'vitest';
import { color, defineScene, list, media, number, select, text } from './index.ts';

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

	it('number·color·select 칸을 받고, select 의 options 가 비면 던진다', () => {
		const def = defineScene({
			...base,
			props: {
				count: number({ label: '개수', min: 1, max: 12, step: 1 }),
				ratio: number({ label: '비율' }),
				tone: color({ label: '강조색' }),
				side: select({ label: '자리', options: ['left', 'right'] }),
				sizes: list(number({ label: '크기' }))
			}
		});
		expect(def.props.count).toEqual({ kind: 'number', label: '개수', min: 1, max: 12, step: 1 });
		// 적지 않은 범위는 선언에 열쇠가 없다
		expect(def.props.ratio).toEqual({ kind: 'number', label: '비율' });
		expect(def.props.tone).toEqual({ kind: 'color', label: '강조색' });
		expect(def.props.side.options).toEqual(['left', 'right']);
		expect(def.props.sizes.item.kind).toBe('number');

		const withField = (field: unknown): (() => unknown) => () => defineScene({ ...base, props: { a: field } } as never);
		expect(withField(select({ label: '자리', options: [] }))).toThrow('options');
		expect(withField(select({ label: '자리', options: ['left', 'left'] }))).toThrow('options');
		expect(withField({ kind: 'select', label: '자리' })).toThrow('options');
		expect(withField({ kind: 'select', label: '자리', options: ['left', 3] })).toThrow('options');
		expect(withField({ kind: 'select', label: '자리', options: [''] })).toThrow('options');
		expect(withField({ kind: 'select', options: ['left'] })).toThrow('label');
		expect(withField({ kind: 'color' })).toThrow('label');
		expect(withField({ kind: 'number' })).toThrow('label');
	});

	it('number 칸의 min·max·step 은 유한한 수이고 min 은 max 를 넘지 않으며 step 은 0 보다 크다', () => {
		const withField = (field: unknown): (() => unknown) => () => defineScene({ ...base, props: { a: field } } as never);
		expect(withField(number({ label: '수', min: 0, max: 0 }))).not.toThrow();
		expect(withField(number({ label: '수', min: 2, max: 1 }))).toThrow('min');
		expect(withField(number({ label: '수', min: Number.NaN }))).toThrow('min');
		expect(withField(number({ label: '수', max: Infinity }))).toThrow('max');
		expect(withField({ kind: 'number', label: '수', max: '3' })).toThrow('max');
		expect(withField(number({ label: '수', step: 0 }))).toThrow('step');
		expect(withField(number({ label: '수', step: -1 }))).toThrow('step');
	});

	it('anchors 는 겹치지 않는 문자열 배열, continuable 은 boolean, migrate 는 함수다', () => {
		const good = defineScene({
			...base,
			anchors: ['intro', 'detail'],
			continuable: true,
			migrate: (props) => props
		});
		expect(good.anchors).toEqual(['intro', 'detail']);
		expect(() => defineScene({ ...base, anchors: [] })).not.toThrow();
		expect(() => defineScene({ ...base, continuable: false })).not.toThrow();

		expect(() => defineScene({ ...base, anchors: ['intro', 'intro'] })).toThrow('anchors');
		expect(() => defineScene({ ...base, anchors: ['intro', 3] } as never)).toThrow('anchors');
		expect(() => defineScene({ ...base, anchors: [''] })).toThrow('anchors');
		expect(() => defineScene({ ...base, anchors: 'intro' } as never)).toThrow('anchors');
		expect(() => defineScene({ ...base, continuable: 'yes' } as never)).toThrow('continuable');
		expect(() => defineScene({ ...base, continuable: 1 } as never)).toThrow('continuable');
		expect(() => defineScene({ ...base, migrate: {} } as never)).toThrow('migrate');
		expect(() => defineScene({ ...base, migrate: 'v2' } as never)).toThrow('migrate');
	});

	it('version 이 1보다 크면 migrate 가 있어야 한다', () => {
		expect(() => defineScene({ ...base, version: 2 })).toThrow('migrate');
		expect(() => defineScene({ ...base, version: 2, migrate: (props) => props })).not.toThrow();
		// 첫 버전은 옮길 앞 버전이 없다
		expect(() => defineScene({ ...base, version: 1 })).not.toThrow();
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
