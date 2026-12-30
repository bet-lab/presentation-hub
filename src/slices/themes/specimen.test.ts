import { expect, it } from 'vitest';
import { specimenDeck, specimenPictures } from './specimen.values.ts';
import { SPECIMEN_LAYOUTS, specimenLanguage } from './specimen-layouts.values.ts';

const refs = (digit: string) => {
	const ref = (last: string) => 'media:' + digit.repeat(63) + last;
	return { joined: ref('1'), growth: ref('2'), triangle: ref('3'), square: ref('4'), rectangle: ref('5') };
};
type Box = { kind: string; appear: number; text?: string };
type Segment = { id: string; beats: unknown[]; props: { boxes?: Box[]; pictures?: { caption: string }[]; rows?: string[][] } & Record<string, unknown> };
const segmentsOf = (language: 'ko' | 'en', height: 720 | 800 = 720): Segment[] =>
	JSON.parse(specimenDeck(height, refs('a'), language).text).segments;
const circles = (svg: string) => svg.match(/<circle /g)?.length;

it.each(['ko', 'en'] as const)('%s 견본의 그림과 차트, 표의 수치는 같은 줄 수에서 나온다', (language) => {
	const segments = segmentsOf(language);
	const propsOf = (id: string) => segments.find((segment) => segment.id === id)?.props;
	expect(propsOf('pair')).toMatchObject({ image: refs('a').joined });
	expect(Object.values(specimenPictures).map(circles)).toEqual([42, 1 + 3 + 6 + 10 + 15 + 21, 21, 36, 42]);
	expect(propsOf('hundred')).toMatchObject({ value: '5,050' });
	expect(propsOf('rows')).toMatchObject({ form: 'bar', values: [1, 2, 3, 4, 5, 6].map((n) => [n, n * 2, n * 3, n * 4]) });
	expect(propsOf('growth')).toMatchObject({ form: 'line', values: [[1, 4, 9, 16, 25, 36], [1, 3, 6, 10, 15, 21]] });
	expect(propsOf('shapes')?.pictures?.map(({ caption }) => caption.match(/\d+/)?.[0])).toEqual(['21', '36', '42']);
	expect(propsOf('counts')?.rows).toContainEqual(['6', '21', '36', '42']);
	expect(propsOf('counts')?.rows).toContainEqual(['100', '5,050', '10,000', '10,100']);
	const boxes = propsOf('sum')?.boxes ?? [];
	for (const appear of [0, 1]) expect(boxes.filter((box) => box.kind === 'shape' && box.appear === appear)).toHaveLength(21);
	expect(boxes.at(-1)).toMatchObject({ appear: 2, text: '42 ÷ 2 = 21' });
});

it('언어와 비율이 달라도 레이아웃과 멈춤점은 같고 이름표와 차례가 맞는다', () => {
	const shape = (segments: Segment[]) => segments.map(({ id, beats }) => [id, beats.length]);
	const first = shape(segmentsOf('ko'));
	expect(first.map(([id]) => id)).toEqual(SPECIMEN_LAYOUTS.map(({ id }) => id));
	expect(shape(segmentsOf('en'))).toEqual(first);
	expect(shape(segmentsOf('en', 800))).toEqual(first);
	expect(JSON.stringify(segmentsOf('en'))).not.toMatch(/[가-힣]/);
});

it('이미 나눈 주소와 요청의 정지 자리 0–7은 같은 레이아웃을 가리킨다', () => {
	const stops = segmentsOf('ko').flatMap(({ id, beats }) => [id, ...beats.map(() => id)]);
	expect(stops.slice(0, 8)).toEqual(['cover', 'pair', 'hundred', 'rows', 'growth', 'sum', 'sum', 'sum']);
});

it('다른 비율과 매체로 열어도 원래 견본이 바뀌지 않는다', () => {
	const initial = specimenDeck(720, refs('1'), 'ko');
	const wide = specimenDeck(800, refs('2'), 'ko');
	expect(JSON.parse(wide.text)).toMatchObject({ theme: 'default', canvas: { w: 1280, h: 800 } });
	expect(specimenDeck(720, refs('1'), 'ko')).toEqual(initial);
});

it('견본의 언어는 테마가 적은 지원 언어를 따르고, 적지 않았으면 이름 끝을 본다', () => {
	expect(specimenLanguage({ id: 'paper', languages: ['en'] })).toBe('en');
	expect(specimenLanguage({ id: 'paper', languages: ['en', 'ko'] })).toBe('ko');
	expect(specimenLanguage({ id: 'paper--en', languages: ['ko'] })).toBe('ko');
	expect(specimenLanguage({ id: 'paper--en' })).toBe('en');
	expect(specimenLanguage({ id: 'paper--en', languages: [] })).toBe('en');
	expect(specimenLanguage({ id: 'english' })).toBe('ko');
});
