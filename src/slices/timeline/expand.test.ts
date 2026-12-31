// 펴기와 기준 시각: 구간마다 1 + beats.length 개의 정지 자리, 같은 part 를 이어 붙인 이동 시간의 합.
import { describe, expect, it } from 'vitest';
import { expandDeck, type JsonValue, type SceneMetaListJson, type TimelineJson, type TimelineRejectedJson } from './index.ts';

const meta = (id: string, kind: 'continuous' | 'slide', beatDur: number) => ({
	id,
	version: 1,
	name: id,
	kind,
	fields: {},
	anchors: [],
	beats: null,
	beatDur,
	continuable: kind === 'continuous',
	variantOf: null
});

const SCENES: SceneMetaListJson = {
	scenes: [
		meta('bar-chart', 'slide', 700),
		meta('hill-map', 'continuous', 700),
		meta('quote-card', 'slide', 800),
		meta('river-map', 'continuous', 900)
	]
};

const segment = (id: string, scene: string, over: { [key: string]: JsonValue } = {}) => ({
	id,
	scene,
	sceneVersion: 1,
	seed: 7,
	props: {},
	beats: [],
	...over
});

const deck = (...segments: JsonValue[]) => ({
	v: 1,
	id: 'sample',
	title: '덱',
	canvas: { w: 1280, h: 720 },
	theme: 'default',
	segments
});

const expanded = (value: JsonValue, scenes: SceneMetaListJson = SCENES): TimelineJson => {
	const result: TimelineJson | TimelineRejectedJson = expandDeck(value, scenes);
	if ('errors' in result) throw new Error(`펴지 못했다: ${JSON.stringify(result.errors)}`);
	return result;
};

// 강을 따라 훑는 장면을 둘로 나누고 그 사이에 낱장 둘을 끼운 덱(설계 2절의 예제 덱과 같은 짜임)
const NINE = deck(
	segment('river-a', 'river-map', {
		range: [0, 0.6],
		beats: [{ at: 0.2 }, { at: 0.4, dur: 1200, ease: 'ease-in-out' }, { at: 0.6 }],
		part: 'river'
	}),
	segment('quote', 'quote-card', { enter: { kind: 'morph', dur: 800 } }),
	segment('rain', 'bar-chart', { enter: { kind: 'fade', dur: 400, ease: 'ease' } }),
	segment('river-b', 'river-map', {
		range: [0.6, 1],
		beats: [{ at: 0.8 }, { at: 1, auto: 2000 }],
		enter: { kind: 'continue' },
		part: 'river'
	})
);

describe('정지 자리', () => {
	it('예제 덱을 정지 자리 아홉으로 편다', () => {
		const timeline = expanded(NINE);
		expect(timeline.stops.map((s) => [s.segment, s.progress])).toEqual([
			[0, 0],
			[0, 0.2],
			[0, 0.4],
			[0, 0.6],
			[1, 0],
			[2, 0],
			[3, 0.6],
			[3, 0.8],
			[3, 1]
		]);
		// 구간마다 1 + beats.length
		expect(timeline.segments.map((_, i) => timeline.stops.filter((s) => s.segment === i).length)).toEqual([4, 1, 1, 3]);
	});

	it('4와 7은 기준 시각과 진행도가 같다(0-기준 번호 3과 6)', () => {
		const { stops } = expanded(NINE);
		expect(stops[3]?.segment).not.toBe(stops[6]?.segment);
		expect(stops[6]?.at).toBe(stops[3]?.at);
		expect(stops[6]?.progress).toBe(stops[3]?.progress);
	});

	it('기준 시각은 같은 part 를 이어 붙인 이동 시간의 합 / 1000 이다', () => {
		// river-map 의 beatDur 는 900. 0.4 로 가는 멈춤점만 1200 을 적었다. 도착 화면은 시간을 더하지 않는다
		expect(expanded(NINE).stops.map((s) => s.at)).toEqual([0, 0.9, 2.1, 3, 0, 0, 3, 3.9, 4.8]);
	});

	it('part 가 없는 구간은 제 구간 안에서만 센다', () => {
		const timeline = expanded(
			deck(
				segment('one', 'river-map', { beats: [{ at: 0.5 }, { at: 1 }] }),
				segment('two', 'river-map', { beats: [{ at: 0.5 }, { at: 1 }] }),
				segment('three', 'river-map', { range: [0, 0.5], beats: [{ at: 0.5 }], part: 'river' })
			)
		);
		expect(timeline.stops.map((s) => [s.segment, s.at])).toEqual([
			[0, 0],
			[0, 0.9],
			[0, 1.8],
			[1, 0],
			[1, 0.9],
			[1, 1.8],
			[2, 0],
			[2, 0.9]
		]);
	});

	it('서로 다른 part 가 엇갈려 와도 기준 시각은 part 마다 따로 이어 센다', () => {
		// river(900ms) 앞 → hill(700ms) 앞 → river 뒤 → hill 뒤. 뒷부분은 저마다 제 part 의 앞부분 끝에서 잇는다
		const timeline = expanded(
			deck(
				segment('river-a', 'river-map', { range: [0, 0.5], beats: [{ at: 0.5 }], part: 'river' }),
				segment('hill-a', 'hill-map', { range: [0, 0.5], beats: [{ at: 0.25 }, { at: 0.5 }], part: 'hill' }),
				segment('river-b', 'river-map', { range: [0.5, 1], beats: [{ at: 1 }], enter: { kind: 'continue' }, part: 'river' }),
				segment('hill-b', 'hill-map', { range: [0.5, 1], beats: [{ at: 1 }], enter: { kind: 'continue' }, part: 'hill' })
			)
		);
		expect(timeline.stops.map((s) => [s.segment, s.at])).toEqual([
			[0, 0],
			[0, 0.9],
			[1, 0],
			[1, 0.7],
			[1, 1.4],
			[2, 0.9],
			[2, 1.8],
			[3, 1.4],
			[3, 2.1]
		]);
		expect(timeline.segments.map((s) => s.continueFrom)).toEqual([null, null, 0, 1]);
	});

	it('낱장에서 머문 시간은 뒷부분으로 넘어가지 않는다', () => {
		const timeline = expanded(
			deck(
				segment('first', 'river-map', { range: [0, 0.5], beats: [{ at: 0.5, dur: 1000 }], part: 'river' }),
				segment('chart', 'bar-chart', { beats: [{ at: 0.5, dur: 5000 }, { at: 1 }] }),
				segment('second', 'river-map', {
					range: [0.5, 1],
					beats: [{ at: 1, dur: 500 }],
					enter: { kind: 'continue' },
					part: 'river'
				})
			)
		);
		expect(timeline.stops.map((s) => [s.segment, s.at])).toEqual([
			[0, 0],
			[0, 1],
			[1, 0],
			[1, 5],
			[1, 5.7],
			[2, 1],
			[2, 1.5]
		]);
	});

	it('구간이 없는 덱은 정지 자리 0개다', () => {
		expect(expanded(deck())).toEqual({ canvas: { w: 1280, h: 720 }, theme: 'default', segments: [], stops: [] });
	});
});

describe('쪽 틀', () => {
	const framed = (pageFrame: boolean, ...segments: JsonValue[]) => ({ ...deck(...segments), pageFrame });
	const frames = (value: JsonValue) => expanded(value).stops.map((s) => [s.segment, s.pageFrame]);

	it('쪽 틀을 켜지 않은 덱은 정지 자리마다 쪽 틀이 없다. 구간에 출처 줄을 적어도 같다', () => {
		expect(expanded(NINE).stops.map((s) => s.pageFrame)).toEqual(Array.from({ length: 9 }, () => null));
		expect(frames(framed(false, segment('a', 'quote-card', { source: '기상청, 2024' })))).toEqual([[0, null]]);
		expect(frames(deck(segment('a', 'quote-card', { source: '기상청, 2024', pageFrame: false })))).toEqual([[0, null]]);
	});

	it('제외한 장을 미리 볼 때 출처만 싣고 쪽 번호를 매기지 않는다', () => {
		const one = segment('a', 'quote-card', { skip: true, source: '출처 A' });
		expect(frames(framed(true, one))).toEqual([[0, { page: null, source: '출처 A' }]]);
		expect(frames(framed(false, one))).toEqual([[0, null]]);
		expect(frames(framed(true, segment('b', 'quote-card', { skip: true })))).toEqual([[0, null]]);
	});

	it('쪽 틀을 켠 덱은 정지 자리마다 그 구간의 쪽 번호(구간 차례, 1부터)와 출처 줄을 싣는다', () => {
		const timeline = framed(
			true,
			segment('a', 'quote-card', { beats: [{ at: 0.5 }, { at: 1 }], source: '기상청, 2024' }),
			segment('b', 'bar-chart'),
			segment('c', 'no-such-scene', { source: ' 앞뒤 공백은 그대로 ' })
		);
		expect(frames(timeline)).toEqual([
			[0, { page: 1, source: '기상청, 2024' }],
			[0, { page: 1, source: '기상청, 2024' }],
			[0, { page: 1, source: '기상청, 2024' }],
			[1, { page: 2, source: null }],
			[2, { page: 3, source: ' 앞뒤 공백은 그대로 ' }]
		]);
	});

	it('쪽 틀을 끈 구간(pageFrame: false)은 쪽 틀이 없고 쪽 번호는 차지한다', () => {
		const timeline = framed(
			true,
			segment('a', 'quote-card'),
			segment('b', 'bar-chart', { pageFrame: false, source: '그리지 않는 출처', beats: [{ at: 1 }] }),
			segment('c', 'quote-card')
		);
		expect(frames(timeline)).toEqual([
			[0, { page: 1, source: null }],
			[1, null],
			[1, null],
			[2, { page: 3, source: null }]
		]);
	});

	it('구간의 순서를 바꾸면 쪽 번호가 따라 바뀐다', () => {
		const a = segment('a', 'quote-card', { source: '가' });
		const b = segment('b', 'bar-chart', { source: '나' });
		expect(frames(framed(true, a, b))).toEqual([
			[0, { page: 1, source: '가' }],
			[1, { page: 2, source: '나' }]
		]);
		expect(frames(framed(true, b, a))).toEqual([
			[0, { page: 1, source: '나' }],
			[1, { page: 2, source: '가' }]
		]);
	});

	it('나눈 장면의 뒷부분도 제 구간 차례의 쪽 번호를 갖는다', () => {
		expect(expanded({ ...NINE, pageFrame: true }).stops.map((s) => [s.segment, s.pageFrame?.page])).toEqual([
			[0, 1],
			[0, 1],
			[0, 1],
			[0, 1],
			[1, 2],
			[2, 3],
			[3, 4],
			[3, 4],
			[3, 4]
		]);
	});
});

describe('정지 자리의 이동', () => {
	it('멈춤점의 dur·ease·auto 를 싣고, 없으면 장면의 beatDur·ease-in-out·null 이다', () => {
		const { stops } = expanded(NINE);
		expect(stops.slice(1, 4).map((s) => [s.dur, s.ease, s.autoAfter])).toEqual([
			[900, 'ease-in-out', null],
			[1200, 'ease-in-out', null],
			[900, 'ease-in-out', null]
		]);
		expect(stops[8]).toEqual({ segment: 3, progress: 1, at: 4.8, dur: 900, ease: 'ease-in-out', autoAfter: 2000, pageFrame: null });
	});

	it('구간의 첫 자리는 그 구간 enter 의 dur·ease 로 들어오고, 자르기가 아닌 전환에 dur 가 없으면 500 이다', () => {
		const { stops, segments } = expanded(NINE);
		expect([0, 4, 5, 6].map((i) => [stops[i]?.dur, stops[i]?.ease, stops[i]?.autoAfter])).toEqual([
			[0, 'ease-in-out', null],
			[800, 'ease-in-out', null],
			[400, 'ease', null],
			[500, 'ease-in-out', null]
		]);
		expect(segments.map((s) => s.enter)).toEqual([
			{ kind: 'cut', dur: 0, ease: 'ease-in-out', params: null },
			{ kind: 'morph', dur: 800, ease: 'ease-in-out', params: null },
			{ kind: 'fade', dur: 400, ease: 'ease', params: null },
			{ kind: 'continue', dur: 500, ease: 'ease-in-out', params: null }
		]);
	});

	it('자르기는 적었든 enter 가 없든 시간이 0 이고, 모르는 종류에 dur 가 없으면 500 이다', () => {
		const timeline = expanded(
			deck(
				segment('written', 'quote-card', { enter: { kind: 'cut' } }),
				segment('absent', 'quote-card'),
				segment('unknown', 'quote-card', { enter: { kind: 'wipe' } })
			)
		);
		expect(timeline.segments.map((s) => [s.enter.kind, s.enter.dur])).toEqual([
			['cut', 0],
			['cut', 0],
			['wipe', 500]
		]);
		expect(timeline.stops.map((s) => s.dur)).toEqual([0, 0, 500]);
	});
});

describe('구간의 계획', () => {
	it('구간의 id·장면·판·씨앗·props·range 를 그대로 싣고, range 가 없으면 [0, 1] 이다', () => {
		const props = { title: '하구', tiles: ['a', 'b'] };
		const timeline = expanded(
			deck(segment('one', 'river-map', { sceneVersion: 2, seed: 4294967295, props, beats: [{ at: 1 }] }))
		);
		expect(timeline.segments).toEqual([
			{
				id: 'one',
				scene: 'river-map',
				sceneFound: true,
				sceneVersion: 2,
				seed: 4294967295,
				props,
				range: [0, 1],
				enter: { kind: 'cut', dur: 0, ease: 'ease-in-out', params: null },
				continueFrom: null,
				morphCandidates: [],
				warnings: []
			}
		]);
	});

	it('캔버스와 테마를 싣는다', () => {
		const timeline = expanded({ ...deck(), canvas: { w: 1280, h: 800 }, theme: 'night-sky' });
		expect([timeline.canvas, timeline.theme]).toEqual([{ w: 1280, h: 800 }, 'night-sky']);
	});

	it('없는 장면의 구간은 sceneFound: false 이고 beatDur 800 으로 편다', () => {
		const timeline = expanded(deck(segment('lost', 'no-such-scene', { beats: [{ at: 0.5 }, { at: 1 }] })));
		expect(timeline.segments[0]?.sceneFound).toBe(false);
		expect(timeline.stops.map((s) => [s.at, s.dur])).toEqual([
			[0, 0],
			[0.8, 800],
			[1.6, 800]
		]);
	});

	it('모르는 전환 종류는 거절하지 않고 그 이름과 dur·ease·params 를 싣는다', () => {
		const timeline = expanded(
			deck(segment('one', 'quote-card', { enter: { kind: 'wipe', dur: 300, params: { from: 'left' }, angle: 30 } }))
		);
		expect(timeline.segments[0]?.enter).toEqual({ kind: 'wipe', dur: 300, ease: 'ease-in-out', params: { from: 'left' } });
		expect(timeline.stops[0]?.dur).toBe(300);
	});

	it('모르는 이징 이름은 적힌 그대로 싣는다(곡선은 ease 가 ease-in-out 으로 대신한다)', () => {
		const timeline = expanded(deck(segment('one', 'quote-card', { beats: [{ at: 1, ease: 'springy' }] })));
		expect(timeline.stops[1]?.ease).toBe('springy');
	});
});

describe('모핑의 선언 검사', () => {
	const scenes = {
		scenes: [
			{ ...meta('river-map', 'continuous', 900), anchors: ['map', 'title', 'marker'] },
			{ ...meta('quote-card', 'slide', 800), anchors: ['marker', 'quote', 'title'] },
			meta('bar-chart', 'slide', 700)
		]
	};
	const from = segment('river', 'river-map', { part: 'river' });
	const between = segment('rain', 'bar-chart');
	const enter = { kind: 'morph', dur: 810, ease: 'ease-out', params: { keep: ['title'] } };
	const to = segment('quote', 'quote-card', { enter, seed: 11, part: 'river' });

	it('공통 이름만 들어오는 장면의 선언 순서로 싣는다. 전환이 모핑이 아니면 같은 선언이라도 후보가 없다', () => {
		const timeline = expanded(deck(from, to, segment('last', 'river-map', { enter: { kind: 'fade' } })), scenes);
		expect(timeline.segments.map((s) => [s.morphCandidates, s.continueFrom, s.warnings])).toEqual([
			[[], null, []],
			[['marker', 'title'], null, []],
			[[], null, []]
		]);
	});

	it('순서를 바꾸면 바로 앞 구간만 보고, 다시 맞추면 같은 후보와 전환을 얻는다. 원래 덱과 선언은 그대로다', () => {
		const input = deck(between, from, to);
		const before = JSON.stringify([input, scenes]);
		const first = expanded(input, scenes);
		const moved = expanded(deck(from, between, to), scenes).segments[2];
		expect(moved).toMatchObject({ enter, morphCandidates: [], warnings: [expect.stringContaining('"rain"')] });
		expect(moved?.enter.params).toBe(enter.params);
		expect(expanded(input, scenes)).toEqual(first);
		expect(first.segments[2]?.morphCandidates).toEqual(['marker', 'title']);
		expect(JSON.stringify([input, scenes])).toBe(before);
	});

	it('선두, 앞이나 뒤의 메타가 없는 경우, 공통 선언이 없는 경우를 경고로 가른다', () => {
		for (const [segments, why] of [
			[[to], '첫 슬라이드'],
			[[segment('gone', 'lost-before'), to], 'lost-before'],
			[[from, segment('gone', 'lost-after', { enter })], 'lost-after'],
			[[from, segment('rain', 'bar-chart', { enter })], '모핑으로 이어지는 요소가 없어']
		] as const) {
			const plan = expanded(deck(...segments), scenes).segments.at(-1);
			expect(plan).toMatchObject({ enter, morphCandidates: [], warnings: [expect.stringContaining(why)] });
		}
	});

	it('메타에 비거나 중복된 이름이 있으면 배선 오류로 거절한다', () => {
		for (const anchors of [[''], ['title', 'title']]) {
			const invalid = { scenes: [{ ...meta('river-map', 'continuous', 900), anchors }] };
			expect(() => expanded(deck(from), invalid)).toThrow(/anchors/);
		}
	});
});
