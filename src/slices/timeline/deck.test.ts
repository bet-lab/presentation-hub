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
		// 객체가 아니면 꼴 검사와 함께 쓰는 넷의 검사가 같은 자리를 한 번씩 적는다(deck-catalog 와 같다)
		expect(new Set(enter('fade').map(([rule, path]) => `${rule} ${path}`))).toEqual(new Set(['deck-shape /segments/0/enter']));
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
