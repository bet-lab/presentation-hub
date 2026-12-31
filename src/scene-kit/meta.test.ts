import { describe, expect, expectTypeOf, it } from 'vitest';
import {
	boolean,
	CANVASES,
	color,
	defineScene,
	list,
	media,
	number,
	sceneMeta,
	select,
	text,
	THEME_COLOR_NAMES,
	type SceneMetaJson
} from './core.ts';
import * as core from './core.ts';
import * as entry from './index.ts';

const base = {
	id: 'panning-board',
	version: 1,
	name: '패닝 보드',
	kind: 'continuous' as const,
	props: { title: text({ label: '제목' }) }
};

describe('sceneMeta', () => {
	it('목록 안에서도 판별값에 따라 안쪽 갈래와 선택지의 값 타입이 남는다', () => {
		const style = core.variant({ label: '스타일', tag: 'kind', cases: {
			solid: { tone: color({ label: '색' }) },
			line: { dash: select({ label: '선', options: ['short', 'long'] }) }
		} });
		const fields = { items: list(core.variant({ label: '항목', tag: 'role', cases: {
			label: { style, show: core.beat({ label: '등장' }) },
			image: { src: media({ label: '그림' }) }
		} })) };
		type Item = core.PropsOf<typeof fields>['items'][number];
		type Label = Extract<Item, { role: 'label' }>;
		expectTypeOf<Item['role']>().toEqualTypeOf<'label' | 'image'>();
		expectTypeOf<keyof Label>().toEqualTypeOf<'role' | 'style' | 'show'>();
		expectTypeOf<Label['show']>().toEqualTypeOf<number>();
		expectTypeOf<Extract<Label['style'], { kind: 'line' }>['dash']>().toEqualTypeOf<'short' | 'long'>();
		const meta = sceneMeta({ ...base, props: fields });
		const toggles = { shown: boolean({ label: '보이기' }), marks: list(boolean({ label: '표시' })) };
		expectTypeOf<core.PropsOf<typeof toggles>>().toEqualTypeOf<{ shown: boolean; marks: boolean[] }>();
		expect(sceneMeta({ ...base, props: toggles }).fields.marks).toMatchObject({ kind: 'list', item: { kind: 'boolean' } });
		style.cases.solid.tone.label = '수정';
		expect(meta.fields.items).toMatchObject({ item: { cases: {
			label: { style: { cases: { solid: { tone: { label: '색' } } } } }
		} } });
	});

	it('적지 않은 열쇠를 빼지 않고 null·false·빈 배열·기본값으로 채운다', () => {
		const expected: SceneMetaJson = {
			id: 'panning-board',
			version: 1,
			name: '패닝 보드',
			kind: 'continuous',
			fields: { title: { kind: 'text', label: '제목', description: null } },
			anchors: [],
			beats: null,
			beatDur: 800,
			continuable: false,
			variantOf: null
		};
		const meta = sceneMeta(defineScene(base));
		expect(meta).toEqual(expected);
		expect(Object.keys(meta)).toEqual(Object.keys(expected));
	});

	it('칸마다 JSON 꼴을 채우고 선언한 차례를 지킨다', () => {
		const meta = sceneMeta(
			defineScene({
				...base,
				props: {
					zeta: text({ label: '끝' }),
					photo: media({ label: '사진' }),
					texture: media({ label: '텍스처', pixels: true }),
					panels: list(list(media({ label: '패널' }))),
					count: number({ label: '개수', min: 1, max: 12, step: 1 }),
					ratio: number({ label: '비율' }),
					tone: color({ label: '강조색' }),
					side: select({ label: '자리', options: ['left', 'right'] }),
					alpha: text({ label: '처음' }),
					shown: boolean({ label: '보이기', description: '막대를 보입니다.' }),
					percent: number({ label: '비율', unit: '%' }),
					marks: list(boolean({ label: '표시' }), { description: '차례대로 켭니다.' })
				}
			})
		);
		expect(Object.keys(meta.fields)).toEqual([
			'zeta',
			'photo',
			'texture',
			'panels',
			'count',
			'ratio',
			'tone',
			'side',
			'alpha',
			'shown',
			'percent',
			'marks'
		]);
		expect(meta.fields).toEqual({
			zeta: { kind: 'text', label: '끝', description: null },
			photo: { kind: 'media', label: '사진', description: null, pixels: false },
			texture: { kind: 'media', label: '텍스처', description: null, pixels: true },
			panels: {
				kind: 'list', description: null,
				item: { kind: 'list', description: null, item: { kind: 'media', label: '패널', description: null, pixels: false } }
			},
			count: { kind: 'number', label: '개수', description: null, unit: null, min: 1, max: 12, step: 1 },
			ratio: { kind: 'number', label: '비율', description: null, unit: null, min: null, max: null, step: null },
			tone: { kind: 'color', label: '강조색', description: null, options: [...THEME_COLOR_NAMES] },
			side: { kind: 'select', label: '자리', description: null, options: ['left', 'right'] },
			alpha: { kind: 'text', label: '처음', description: null },
			shown: { kind: 'boolean', label: '보이기', description: '막대를 보입니다.' },
			percent: { kind: 'number', label: '비율', description: null, unit: '%', min: null, max: null, step: null },
			marks: { kind: 'list', description: '차례대로 켭니다.', item: { kind: 'boolean', label: '표시', description: null } }
		});
	});

	it('적은 값은 그대로 싣고 migrate 는 싣지 않는다', () => {
		const meta = sceneMeta(
			defineScene({
				...base,
				id: 'panning-board--wide',
				variantOf: 'panning-board',
				version: 3,
				kind: 'slide',
				anchors: ['intro', 'detail'],
				beats: [0.5, 1],
				beatDur: 600,
				continuable: true,
				migrate: (props) => props
			})
		);
		expect(meta).toEqual({
			id: 'panning-board--wide',
			version: 3,
			name: '패닝 보드',
			kind: 'slide',
			fields: { title: { kind: 'text', label: '제목', description: null } },
			anchors: ['intro', 'detail'],
			beats: [0.5, 1],
			beatDur: 600,
			continuable: true,
			variantOf: 'panning-board'
		});
		expect(meta).not.toHaveProperty('migrate');
	});

	it('JSON 으로 옮겨도 같은 값이고 선언의 배열을 나눠 쓰지 않는다', () => {
		const def = defineScene({
			...base,
			anchors: ['intro'],
			beats: [1],
			props: { side: select({ label: '자리', options: ['left', 'right'] }) }
		});
		const meta = sceneMeta(def);
		expect(JSON.parse(JSON.stringify(meta))).toEqual(meta);
		expect(meta.anchors).not.toBe(def.anchors);
		expect(meta.beats).not.toBe(def.beats);
		const side = meta.fields['side'];
		expect(side?.kind === 'select' && side.options !== def.props.side.options).toBe(true);
	});

	it('꼴이 틀린 선언은 defineScene 과 같은 말로 던진다', () => {
		expect(() => sceneMeta({ ...base, version: 0 })).toThrow('장면 정의가 올바르지 않다');
		// 타입이 막는 값은 타입을 거치지 않는 호출로 넘긴다
		const loose = (def: unknown): unknown => Reflect.apply(sceneMeta, undefined, [def]);
		expect(() => loose({ ...base, props: { a: { kind: 'nope', label: 'x' } } })).toThrow('장면 정의가 올바르지 않다');
		expect(() => loose(undefined)).toThrow('장면 정의가 올바르지 않다');
		expect(() => loose({ ...base, props: null })).toThrow('장면 정의가 올바르지 않다');
		expect(() => sceneMeta({ ...base, props: { ['__proto__']: text({ label: '제목' }) } })).toThrow('__proto__');
	});

	it('객체의 이름과 같은 칸 이름도 제 칸으로 싣는다', () => {
		const meta = sceneMeta({ ...base, props: { constructor: text({ label: '만든이' }), toString: text({ label: '글' }) } });
		expect(Object.keys(meta.fields)).toEqual(['constructor', 'toString']);
		expect(JSON.parse(JSON.stringify(meta)).fields).toEqual({
			constructor: { kind: 'text', label: '만든이', description: null },
			toString: { kind: 'text', label: '글', description: null }
		});
	});
});

describe('scene-kit 의 두 면', () => {
	it('CANVASES 는 16:9 와 16:10 두 캔버스다', () => {
		expect(CANVASES).toEqual([
			{ width: 1280, height: 720 },
			{ width: 1280, height: 800 }
		]);
	});

	it('전체 면은 core 의 값을 모두 같은 것으로 내보내고 Svelte 어댑터와 글 강조 부품을 더한다', () => {
		const coreNames = Object.keys(core).sort();
		const entryNames = Object.keys(entry).sort();
		for (const name of coreNames) expect(Reflect.get(entry, name), name).toBe(Reflect.get(core, name));
		expect(entryNames.filter((name) => !coreNames.includes(name))).toEqual(['MarkedText', 'svelteScene', 'useHold', 'useObjectAt']);
		expect(coreNames).toEqual(
			[
				'CANVASES',
				'EASE_NAMES',
				'THEME_COLOR_NAMES',
				'THEME_CONTRACT',
			'THEME_CONTRACT_DEFAULTS',
				'THEME_FONT_FAMILY_NAMES',
				'beat',
				'boolean',
				'centeredBody',
				'color',
				'configureMedia',
				'defineScene',
				'drawObject',
				'ease',
				'followClip',
				'list',
				'media',
				'mediaReady',
				'mediaUrl',
				'nextFrame',
				'number',
				'pictureBorder',
				'pictureFold',
				'pictureSized',
				'pictureView',
				'sceneMeta',
				'seededRandom',
				'select',
				'text',
				'variant'
			].sort()
		);
	});
});
