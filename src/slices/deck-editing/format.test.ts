// 덱을 안정된 꼴로 쓰기와 한 구간의 props 바꾸기. accept/ 파일을 바이트까지 다시 쓰는 시험은
// tests/integration/deck-catalog.test.ts 에 있다.
import { describe, expect, it } from 'vitest';
import { formatDeck, replaceSegmentProps, type DeckJson, type JsonObject } from './format.wire.ts';

const DECK: DeckJson = {
	v: 1,
	id: 'sample',
	title: '시험 덱',
	canvas: { w: 1280, h: 720 },
	theme: 'default',
	segments: [
		{
			id: 'one',
			scene: 'quote-card',
			sceneVersion: 1,
			seed: 1,
			props: { quote: '물', align: 'left' },
			beats: []
		},
		{
			id: 'two',
			scene: 'map-pan',
			sceneVersion: 2,
			seed: 9,
			props: { title: '강' },
			range: [0.5, 1],
			beats: [{ at: 1, dur: 600, ease: 'ease-out', auto: 1000, notes: '끝' }],
			enter: { kind: 'continue', dur: 300 },
			part: 'river',
			notes: '노트'
		}
	]
};

const KEY_ORDER = [
	'{',
	'  "v": 1,',
	'  "id": "sample",',
	'  "title": "시험 덱",',
	'  "canvas": {',
	'    "w": 1280,',
	'    "h": 720',
	'  },',
	'  "theme": "default",',
	'  "derivedFrom": "base",',
	'  "pageFrame": true,',
	'  "segments": [',
	'    {',
	'      "id": "two",',
	'      "scene": "map-pan",',
	'      "sceneVersion": 2,',
	'      "seed": 9,',
	'      "props": {',
	'        "z": 1,',
	'        "a": 2',
	'      },',
	'      "range": [',
	'        0.5,',
	'        1',
	'      ],',
	'      "beats": [',
	'        {',
	'          "at": 1,',
	'          "dur": 600,',
	'          "ease": "ease-out",',
	'          "auto": 1000,',
	'          "notes": "끝"',
	'        }',
	'      ],',
	'      "enter": {',
	'        "kind": "wipe",',
	'        "dur": 300,',
	'        "ease": "linear",',
	'        "params": {',
	'          "b": 1',
	'        },',
	'        "edge": "soft"',
	'      },',
	'      "part": "river",',
	'      "notes": "노트",',
	'      "source": "기상청, 2024",',
	'      "pageFrame": false',
	'    }',
	'  ]',
	'}',
	''
].join('\n');

describe('formatDeck', () => {
	it('키 차례가 섞인 덱도 설계 6.2절의 차례로 쓴다', () => {
		// 열쇠를 일부러 거꾸로 적는다. props 와 params 안의 차례는 적힌 그대로 둔다
		const shuffled = JSON.parse(
			JSON.stringify({
				segments: [
					{
						pageFrame: false,
						source: '기상청, 2024',
						notes: '노트',
						part: 'river',
						enter: { edge: 'soft', params: { b: 1 }, ease: 'linear', dur: 300, kind: 'wipe' },
						beats: [{ notes: '끝', auto: 1000, ease: 'ease-out', dur: 600, at: 1 }],
						range: [0.5, 1],
						props: { z: 1, a: 2 },
						seed: 9,
						sceneVersion: 2,
						scene: 'map-pan',
						id: 'two'
					}
				],
				pageFrame: true,
				derivedFrom: 'base',
				theme: 'default',
				canvas: { h: 720, w: 1280 },
				title: '시험 덱',
				id: 'sample',
				v: 1
			})
		);
		expect(formatDeck(shuffled)).toBe(KEY_ORDER);
	});

	it('들여쓰기 2칸, 끝 줄바꿈 하나이고, 적지 않은 선택 열쇠는 쓰지 않는다', () => {
		const text = formatDeck(DECK);
		expect(text.endsWith('}\n')).toBe(true);
		expect(text.endsWith('\n\n')).toBe(false);
		expect(text.split('\n')[1]).toBe('  "v": 1,');
		expect(JSON.parse(text)).toEqual(DECK);
		expect(text).not.toContain('derivedFrom');
		// 쪽 틀을 적지 않은 덱에는 쪽 틀의 열쇠를 더하지 않는다
		expect(text).not.toContain('pageFrame');
		expect(text).not.toContain('source');
		expect(formatDeck(JSON.parse(text))).toBe(text);
	});
});

describe('replaceSegmentProps', () => {
	it('한 구간의 props 와 sceneVersion 만 바꾼 새 덱을 돌려주고 받은 덱은 그대로 둔다', () => {
		const before = JSON.stringify(DECK);
		const next = replaceSegmentProps(DECK, 1, { props: { title: '바다', tiles: [] }, sceneVersion: 3 });
		expect(next.segments[1]).toEqual({ ...DECK.segments[1], props: { title: '바다', tiles: [] }, sceneVersion: 3 });
		expect(next.segments[0]).toEqual(DECK.segments[0]);
		expect({ ...next, segments: [] }).toEqual({ ...DECK, segments: [] });
		expect(JSON.stringify(DECK)).toBe(before);
		// 열쇠 자리는 바뀌지 않는다
		expect(formatDeck(next).indexOf('"sceneVersion": 3')).toBeLessThan(formatDeck(next).indexOf('"seed": 9'));
	});

	it('없는 구간 번호, 객체가 아닌 props, 1 보다 작은 판은 결함으로 던진다', () => {
		expect(() => replaceSegmentProps(DECK, 2, { props: {}, sceneVersion: 1 })).toThrow(RangeError);
		expect(() => replaceSegmentProps(DECK, -1, { props: {}, sceneVersion: 1 })).toThrow(RangeError);
		expect(() => replaceSegmentProps(DECK, 0, { props: [1], sceneVersion: 1 })).toThrow(TypeError);
		expect(() => replaceSegmentProps(DECK, 0, { props: {}, sceneVersion: 0 })).toThrow(RangeError);
	});

	it('props 안에 유한하지 않은 수가 있으면 null 로 쓰지 않고 결함으로 던진다', () => {
		const cases: JsonObject[] = [{ n: Infinity }, { list: [1, Number.NaN] }, { deep: { x: -Infinity } }];
		for (const props of cases) {
			expect(() => replaceSegmentProps(DECK, 0, { props, sceneVersion: 1 }), JSON.stringify(Object.keys(props))).toThrow(RangeError);
		}
		expect(() => replaceSegmentProps(DECK, 0, { props: { deep: { x: Infinity } }, sceneVersion: 1 })).toThrow('/deep/x');
	});

	it('읽기가 받지 않을 만큼 깊이 겹친 값이 든 props 도 결함으로 던진다', () => {
		const nest = (depth: number): JsonObject[string] => {
			let value: JsonObject[string] = 1;
			for (let n = 0; n < depth; n += 1) value = [value];
			return value;
		};
		expect(() => replaceSegmentProps(DECK, 0, { props: { tree: nest(64) }, sceneVersion: 1 })).not.toThrow();
		expect(() => replaceSegmentProps(DECK, 0, { props: { tree: nest(65) }, sceneVersion: 1 })).toThrow('/tree');
		expect(() => replaceSegmentProps(DECK, 0, { props: { tree: nest(20000) }, sceneVersion: 1 })).toThrow(RangeError);
	});
});
