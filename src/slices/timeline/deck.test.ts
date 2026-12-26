// 펴기가 받는 덱과 장면 메타의 가장자리: 지금 판(v: 1)의 꼴만 펴고, 펴지 못하는 덱은 규칙 이름과 자리로 거절한다.
import { describe, expect, it } from 'vitest';
import { expandDeck, type JsonValue, type SceneMetaListJson } from './index.ts';

const NO_SCENES: SceneMetaListJson = { scenes: [] };

const segment = (over: { [key: string]: JsonValue } = {}) => ({
	id: 'one',
	scene: 'quote-card',
	sceneVersion: 1,
	seed: 11,
	props: {},
	beats: [],
	...over
});

const deck = (over: { [key: string]: JsonValue } = {}) => ({
	v: 1,
	id: 'sample',
	title: '덱',
	canvas: { w: 1280, h: 720 },
	theme: 'default',
	segments: [segment()],
	...over
});

const issues = (value: JsonValue) => {
	const result = expandDeck(value, NO_SCENES);
	return 'errors' in result ? result.errors.map((e) => [e.rule, e.path]) : [];
};

describe('덱의 판', () => {
	it('허브보다 새 판의 덱은 deck-version-newer 로 거절한다', () => {
		expect(issues(deck({ v: 2 }))).toEqual([['deck-version-newer', '/v']]);
	});

	it('옛 판이나 판이 아닌 v 는 deck-shape 다(판 옮기기는 덱을 여는 쪽이 한다)', () => {
		expect(issues(deck({ v: 0 }))).toEqual([['deck-shape', '/v']]);
		expect(issues(deck({ v: '1' }))).toEqual([['deck-shape', '/v']]);
		expect(issues(deck({ v: 1.5 }))).toEqual([['deck-shape', '/v']]);
	});
});

describe('덱의 꼴', () => {
	it('JSON 객체가 아니면 deck-shape 다', () => {
		for (const value of [null, [], 'deck', 1]) expect(issues(value)).toEqual([['deck-shape', '']]);
	});

	it('seed 는 0 이상 2³²−1 이하의 정수만 받는다', () => {
		expect(issues(deck({ segments: [segment({ seed: 0 }), segment({ id: 'two', seed: 4294967295 })] }))).toEqual([]);
		for (const seed of [-1, 4294967296, 1.5]) {
			expect(issues(deck({ segments: [segment({ seed })] })), String(seed)).toEqual([['deck-shape', '/segments/0/seed']]);
		}
	});

	it('제목은 비었거나 공백뿐이면 덱을 여는 쪽과 같게 받지 않는다', () => {
		for (const title of ['', ' ', '\t\n', 3]) expect(issues(deck({ title })), JSON.stringify(title)).toEqual([['deck-shape', '/title']]);
		expect(issues(deck({ title: ' 물 ' }))).toEqual([]);
	});

	it('쪽 틀의 열쇠(덱의 pageFrame, 구간의 source 와 pageFrame: false)는 덱을 여는 쪽과 같은 꼴로 받고 거절한다', () => {
		expect(issues(deck({ pageFrame: true, segments: [segment({ source: '기상청, 2024' }), segment({ id: 'two', pageFrame: false })] }))).toEqual([]);
		expect(issues(deck({ pageFrame: false, segments: [segment({ source: '기상청', pageFrame: false })] }))).toEqual([]);
		expect(issues(deck({ pageFrame: 'on' }))).toEqual([['deck-shape', '/pageFrame']]);
		// 구간은 끄기만 한다
		expect(issues(deck({ pageFrame: true, segments: [segment({ pageFrame: true })] }))).toEqual([['deck-shape', '/segments/0/pageFrame']]);
		for (const source of [7, '', ' ', '\n']) {
			expect(issues(deck({ segments: [segment({ source })] })), JSON.stringify(source)).toEqual([['deck-shape', '/segments/0/source']]);
		}
	});

	it('없는 열쇠, 모르는 열쇠, 틀린 캔버스와 range, dur 를 적은 cut 은 deck-shape 다', () => {
		const noTheme = Object.fromEntries(Object.entries(deck()).filter(([key]) => key !== 'theme'));
		expect(issues(noTheme)).toEqual([['deck-shape', '/theme']]);
		expect(issues(deck({ extra: true }))).toEqual([['deck-shape', '/extra']]);
		expect(issues(deck({ canvas: { w: 1024, h: 768 } }))).toEqual([
			['deck-shape', '/canvas/w'],
			['deck-shape', '/canvas/h']
		]);
		expect(issues(deck({ segments: [segment({ range: [0.6, 0.2] })] }))).toEqual([['deck-shape', '/segments/0/range']]);
		expect(issues(deck({ segments: [segment({ enter: { kind: 'cut', dur: 300 } })] }))).toEqual([
			['deck-shape', '/segments/0/enter/dur']
		]);
	});

	it('덱 id 와 derivedFrom 은 덱 id 꼴, 테마 id 는 변형(--)을 한 번까지 받는다', () => {
		expect(issues(deck({ theme: 'night-sky--dark', derivedFrom: 'other-deck' }))).toEqual([]);
		expect(issues(deck({ id: 'Bad Id' }))).toEqual([['deck-shape', '/id']]);
		expect(issues(deck({ id: '' }))).toEqual([['deck-shape', '/id']]);
		expect(issues(deck({ derivedFrom: 'a--b' }))).toEqual([['deck-shape', '/derivedFrom']]);
		expect(issues(deck({ theme: 'night--sky--dark' }))).toEqual([['deck-shape', '/theme']]);
	});

	it('모르는 전환 종류도 함께 쓰는 dur·ease·params·kind 의 꼴은 본다', () => {
		const enter = (value: JsonValue) => issues(deck({ segments: [segment({ enter: value })] }));
		expect(enter({ kind: 'wipe', angle: 30, constructor: 1 })).toEqual([]);
		expect(enter({ kind: 'wipe', dur: -5 })).toEqual([['deck-shape', '/segments/0/enter/dur']]);
		expect(enter({ kind: '' })).toEqual([['deck-shape', '/segments/0/enter/kind']]);
		// 객체가 아니면 그 자리 하나만 적는다(함께 쓰는 넷의 검사는 돌지 않는다)
		expect(enter('fade')).toEqual([['deck-shape', '/segments/0/enter']]);
	});

	it('덱 값 어디에 있든 유한하지 않은 수는 그 자리의 deck-shape 다', () => {
		const props = { n: Infinity, list: [1, -Infinity], deep: { x: Number.NaN, ok: 2 } };
		expect(issues(deck({ segments: [segment({ props })] }))).toEqual([
			['deck-shape', '/segments/0/props/n'],
			['deck-shape', '/segments/0/props/list/1'],
			['deck-shape', '/segments/0/props/deep/x']
		]);
		const enter = (value: JsonValue) => issues(deck({ segments: [segment({ enter: value })] }));
		expect(enter({ kind: 'fade', params: { from: [Infinity] } })).toEqual([['deck-shape', '/segments/0/enter/params/from/0']]);
		expect(enter({ kind: 'wipe', angle: Infinity, params: { x: -Infinity }, edge: { soft: [0, Number.NaN] } })).toEqual([
			['deck-shape', '/segments/0/enter/params/x'],
			['deck-shape', '/segments/0/enter/angle'],
			['deck-shape', '/segments/0/enter/edge/soft/1']
		]);
		// 유한한 큰 수는 받는다
		expect(issues(deck({ segments: [segment({ props: { n: Number.MAX_VALUE } })] }))).toEqual([]);
	});

	it('덱 값 하나는 배열과 객체를 64 겹까지 겹친다. 더 깊으면 그 열쇠를 가리키는 deck-shape 다', () => {
		// 배열과 객체를 번갈아 싼다
		const nest = (leaf: JsonValue, depth: number): JsonValue => {
			let value = leaf;
			for (let n = depth; n > 0; n -= 1) value = n % 2 === 0 ? { k: value } : [value];
			return value;
		};
		const props = (extra: JsonValue) => issues(deck({ segments: [segment({ props: { extra } })] }));
		expect(props(nest(1, 64))).toEqual([]);
		expect(props(nest(1, 65))).toEqual([['deck-shape', '/segments/0/props/extra']]);
		// 아주 깊은 값(20000 겹)도 던지지 않고 같은 자리로 답한다. 그 아래의 수는 보지 않는다
		expect(props(nest(Infinity, 20000))).toEqual([['deck-shape', '/segments/0/props/extra']]);
		// 전환의 매개변수와 모르는 전환의 열쇠도 같다
		const enter = (value: JsonValue) => issues(deck({ segments: [segment({ enter: value })] }));
		expect(enter({ kind: 'fade', params: { extra: nest(1, 64) } })).toEqual([]);
		expect(enter({ kind: 'fade', params: { extra: nest(1, 65) } })).toEqual([['deck-shape', '/segments/0/enter/params/extra']]);
		expect(enter({ kind: 'wipe', edge: nest(1, 65) })).toEqual([['deck-shape', '/segments/0/enter/edge']]);
	});

	it('결함이 아주 많아도 던지지 않고 모두 답한다', () => {
		// 결함 200000 개: 함수 인자로 펼치면 인자 수의 한도를 넘는다
		const list: JsonValue = Array.from({ length: 200000 }, () => Infinity);
		expect(issues(deck({ segments: [segment({ props: { list } })] }))).toHaveLength(200000);
	});

	it('길이(ms)는 0 이상 Number.MAX_SAFE_INTEGER 이하다', () => {
		const max = Number.MAX_SAFE_INTEGER;
		const at = (beat: { [key: string]: JsonValue }, enter: JsonValue = { kind: 'fade' }) =>
			issues(deck({ segments: [segment({ beats: [{ at: 1, ...beat }], enter })] }));
		expect(at({ dur: max, auto: max }, { kind: 'fade', dur: max })).toEqual([]);
		expect(at({ dur: 1e308, auto: max + 2 }, { kind: 'wipe', dur: max + 2 })).toEqual([
			['deck-shape', '/segments/0/beats/0/dur'],
			['deck-shape', '/segments/0/beats/0/auto'],
			['deck-shape', '/segments/0/enter/dur']
		]);
	});

	it('멈춤점의 차례와 range 는 덱을 여는 쪽과 같은 규칙 이름으로 거절한다', () => {
		const beats = (range: [number, number], ...at: number[]) => deck({ segments: [segment({ range, beats: at.map((a) => ({ at: a })) })] });
		expect(issues(beats([0, 1], 0.5, 0.5))).toEqual([['beat-order', '/segments/0/beats/1']]);
		expect(issues(beats([0.2, 0.6], 0.8))).toEqual([['beat-out-of-range', '/segments/0/beats/0']]);
		expect(issues(beats([0.2, 0.6], 0.2))).toEqual([['beat-at-range-start', '/segments/0/beats/0']]);
	});

	it('펴지 못한 까닭은 덱을 쓰는 사람이 읽을 글로 적는다', () => {
		const result = expandDeck(deck({ v: 2 }), NO_SCENES);
		expect(result).toEqual({ errors: [{ rule: 'deck-version-newer', path: '/v', message: expect.stringMatching(/\S/) }] });
	});
});

describe('커밋에 묶은 장면', () => {
	it('<장면>@<커밋 40자> 로 적은 구간을 펴고, 테마는 그 꼴을 받지 않는다', () => {
		const pinned = `quote-card@${'0a'.repeat(20)}`;
		expect(issues(deck({ segments: [segment({ scene: pinned })] }))).toEqual([]);
		expect(issues(deck({ segments: [segment({ scene: 'quote-card@main' })] }))).toEqual([['deck-shape', '/segments/0/scene']]);
		expect(issues(deck({ theme: `brand@${'0a'.repeat(20)}` }))).toEqual([['deck-shape', '/theme']]);
	});
});

describe('장면 메타 목록', () => {
	it('꼴이 맞지 않거나 같은 id 가 두 번 있는 목록은 배선의 결함이라 던진다', () => {
		// 타입을 거치지 않고 들어온 목록(배선이 JSON 으로 넘긴 값)을 흉내 낸다
		const missingKeys: SceneMetaListJson = JSON.parse('{"scenes":[{"id":"quote-card"}]}');
		expect(() => expandDeck(deck(), missingKeys)).toThrow(/장면 메타/);
		const meta = {
			id: 'quote-card',
			version: 1,
			name: '인용',
			kind: 'slide' as const,
			fields: {},
			anchors: [],
			beats: null,
			beatDur: 800,
			continuable: false,
			variantOf: null
		};
		expect(() => expandDeck(deck(), { scenes: [meta, meta] })).toThrow(/장면 메타/);
	});
});
