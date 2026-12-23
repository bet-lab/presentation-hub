import { describe, expect, it } from 'vitest';
import { boolean, color, defineScene, list, media, number, select, text } from './index.ts';

const base = {
	id: 'panning-board',
	version: 1,
	name: '패닝 보드',
	kind: 'continuous' as const,
	props: { title: text({ label: '제목' }) }
};

// 타입이 막는 값은 타입을 거치지 않는 호출로 넘긴다(.js 장면이 부르는 경우와 같다)
const loose = (def: unknown): unknown => Reflect.apply(defineScene, undefined, [def]);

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

	it('버전은 1 이상의 안전한 정수다(덱과 장면 메타를 읽는 쪽이 받는 범위)', () => {
		expect(() => defineScene({ ...base, version: 0 })).toThrow();
		expect(() => defineScene({ ...base, version: 1.5 })).toThrow();
		expect(() => defineScene({ ...base, version: 2 ** 53, migrate: (props) => props })).toThrow('version');
		expect(() => defineScene({ ...base, version: Number.MAX_SAFE_INTEGER, migrate: (props) => props })).not.toThrow();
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

	it('beatDur 는 0 보다 크고 Number.MAX_SAFE_INTEGER 이하다', () => {
		expect(() => defineScene({ ...base, beatDur: 0 })).toThrow();
		expect(() => defineScene({ ...base, beatDur: 600 })).not.toThrow();
		expect(() => defineScene({ ...base, beatDur: Number.MAX_SAFE_INTEGER })).not.toThrow();
		expect(() => defineScene({ ...base, beatDur: 1e308 })).toThrow('beatDur');
	});

	it('칸 이름 __proto__ 는 정의 오류다', () => {
		// 계산한 열쇠는 객체의 프로토타입이 아니라 제 칸을 만든다
		expect(() => defineScene({ ...base, props: { ['__proto__']: text({ label: '제목' }) } })).toThrow('__proto__');
		expect(() => defineScene({ ...base, props: { constructor: text({ label: '제목' }) } })).not.toThrow();
		// 글자 그대로 적은 __proto__ 는 칸을 만들지 않고 표의 프로토타입을 바꾼다. 제 열쇠로 남지 않아도 거절한다
		expect(() => defineScene({ ...base, props: { __proto__: text({ label: '제목' }) } })).toThrow('__proto__');
		expect(() => defineScene({ ...base, props: Object.create({ title: text({ label: '제목' }) }) })).toThrow('title');
		// 제 열쇠가 프로토타입의 열쇠를 같은 이름으로 가려도, __proto__ 로 적은 칸을 조용히 잃지 않고 거절한다
		expect(() =>
			defineScene({
				...base,
				props: { __proto__: text({ label: '잃는 칸' }), kind: text({ label: '종류' }), label: text({ label: '이름' }) }
			})
		).toThrow('__proto__');
		// 메타는 열거되는 제 열쇠만 싣는다. 열거되지 않게 숨긴 칸도 조용히 잃지 않고 거절한다
		const hidden = { title: text({ label: '제목' }) };
		Object.defineProperty(hidden, 'title', { enumerable: false });
		expect(() => defineScene({ ...base, props: hidden })).toThrow('title');
		// 프로토타입에 열거되는 열쇠가 없는 표는 받는다(클래스로 만든 표, 프로토타입이 없는 표)
		class Table {
			[name: string]: ReturnType<typeof text>;
			title = text({ label: '제목' });
		}
		expect(defineScene({ ...base, props: new Table() }).props.title).toMatchObject({ kind: 'text' });
		expect(() => defineScene({ ...base, props: Object.create(null) })).not.toThrow();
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
		expect(() => loose({ ...base, props: { a: { kind: 'text' } } })).toThrow();
		expect(() => loose({ ...base, props: { a: { kind: 'nope', label: 'x' } } })).toThrow();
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

		const withField = (field: unknown): (() => unknown) => () => loose({ ...base, props: { a: field } });
		expect(withField(select({ label: '자리', options: [] }))).toThrow('options');
		expect(withField(select({ label: '자리', options: ['left', 'left'] }))).toThrow('options');
		expect(withField({ kind: 'select', label: '자리' })).toThrow('options');
		expect(withField({ kind: 'select', label: '자리', options: ['left', 3] })).toThrow('options');
		expect(withField({ kind: 'select', label: '자리', options: [''] })).toThrow('options');
		expect(withField({ kind: 'select', options: ['left'] })).toThrow('label');
		expect(withField({ kind: 'color' })).toThrow('label');
		expect(withField({ kind: 'number' })).toThrow('label');
	});

	it('boolean 칸과 모든 칸의 설명, number 의 단위를 받고, 적지 않으면 열쇠를 두지 않는다', () => {
		const def = defineScene({
			...base,
			props: {
				shown: boolean({ label: '보이기' }),
				goal: boolean({ label: '목표선', description: '막대 위에 선을 긋습니다.' }),
				value: number({ label: '값', description: '지금 값입니다.', unit: '%' }),
				steps: list(text({ label: '단계' }), { description: '위에서부터 보입니다.' }),
				plain: list(boolean({ label: '항목' }))
			}
		});
		expect(def.props.shown).toStrictEqual({ kind: 'boolean', label: '보이기' });
		expect(def.props.goal).toStrictEqual({ kind: 'boolean', label: '목표선', description: '막대 위에 선을 긋습니다.' });
		expect(def.props.value).toStrictEqual({ kind: 'number', label: '값', description: '지금 값입니다.', unit: '%' });
		expect(def.props.steps).toStrictEqual({ kind: 'list', item: { kind: 'text', label: '단계' }, description: '위에서부터 보입니다.' });
		expect(def.props.plain).toStrictEqual({ kind: 'list', item: { kind: 'boolean', label: '항목' } });
	});

	it('빈 설명과 빈 단위, 글이 아닌 값은 던진다', () => {
		const withField = (field: unknown): (() => unknown) => () => loose({ ...base, props: { a: field } });
		const kinds = [
			{ kind: 'text', label: '글' }, { kind: 'media', label: '그림' }, { kind: 'beat', label: '등장' },
			{ kind: 'boolean', label: '켜기' }, { kind: 'color', label: '색' }, { kind: 'number', label: '수' },
			{ kind: 'select', label: '고르기', options: ['a'] }, { kind: 'list', item: { kind: 'text', label: '항목' } },
			{ kind: 'variant', label: '갈래', tag: 'kind', cases: { one: {} } }
		];
		for (const field of kinds) {
			expect(withField(field), field.kind).not.toThrow();
			expect(withField({ ...field, description: '' }), field.kind).toThrow('description');
			expect(withField({ ...field, description: 3 }), field.kind).toThrow('description');
		}
		expect(withField(number({ label: '수', unit: '' }))).toThrow('unit');
		expect(withField({ kind: 'number', label: '수', unit: 3 })).toThrow('unit');
		expect(withField(boolean({ label: '' }))).toThrow('label');
		expect(withField(list(text({ label: '항목' }), { description: '' }))).toThrow('description');
	});

	it('number 칸의 min·max·step 은 유한한 수이고 min 은 max 를 넘지 않으며 step 은 0 보다 크다', () => {
		const withField = (field: unknown): (() => unknown) => () => loose({ ...base, props: { a: field } });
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
		expect(() => loose({ ...base, anchors: ['intro', 3] })).toThrow('anchors');
		expect(() => defineScene({ ...base, anchors: [''] })).toThrow('anchors');
		expect(() => loose({ ...base, anchors: 'intro' })).toThrow('anchors');
		expect(() => loose({ ...base, continuable: 'yes' })).toThrow('continuable');
		expect(() => loose({ ...base, continuable: 1 })).toThrow('continuable');
		expect(() => loose({ ...base, migrate: {} })).toThrow('migrate');
		expect(() => loose({ ...base, migrate: 'v2' })).toThrow('migrate');
	});

	it('version 이 1보다 크면 migrate 가 있어야 한다', () => {
		expect(() => defineScene({ ...base, version: 2 })).toThrow('migrate');
		expect(() => defineScene({ ...base, version: 2, migrate: (props) => props })).not.toThrow();
		// 첫 버전은 옮길 앞 버전이 없다
		expect(() => defineScene({ ...base, version: 1 })).not.toThrow();
	});

	it('숫자가 아닌 beats 와 유한하지 않은 beatDur 는 던진다', () => {
		expect(() => loose({ ...base, beats: ['0.5', 1] })).toThrow();
		expect(() => defineScene({ ...base, beats: [0.5, Infinity] })).toThrow();
		expect(() => defineScene({ ...base, beats: [Number.NaN, 1] })).toThrow();
		expect(() => loose({ ...base, beats: 'x' })).toThrow();
		expect(() => defineScene({ ...base, beatDur: Infinity })).toThrow();
		expect(() => loose({ ...base, beatDur: '600' })).toThrow();
	});
});

describe('판별 열쇠로 고르는 칸 묶음', () => {
	it('빈 이름과 빈 표, 배열, 물려받은 이름, 판별 열쇠를 덮는 칸과 잘못된 내부 선언은 경로와 함께 거절한다', () => {
		const item = { kind: 'variant', tag: 'role', label: '종류', cases: { title: { show: { kind: 'beat', label: '등장' } } } };
		const check = (changes: object) => () => loose({ ...base, props: { cards: { kind: 'list', item: { ...item, ...changes } } } });
		for (const change of [
			{ tag: '' }, { tag: '__proto__' }, { cases: {} }, { cases: [] }, { cases: { '': {} } },
			{ cases: { ['__proto__']: {} } }, { cases: { title: [] } }, { cases: { title: Object.create({ extra: base.props.title }) } }
		]) expect(check(change)).toThrow('props.cards[]');
		expect(check({ cases: { title: { role: base.props.title } } })).toThrow('props.cards[].cases.title.role');
		expect(check({ cases: { title: { show: { kind: 'beat', label: '' } } } })).toThrow('props.cards[].cases.title.show');
		expect(check({ cases: { constructor: { prototype: base.props.title } } })).not.toThrow();
	});
});
