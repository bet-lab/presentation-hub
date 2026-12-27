import { describe, expect, it } from 'vitest';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import type { SceneMetaJson } from './ports.ts';
import { deckRows, decksOf, findSlides, otherDecks, slidesOf, stillPicked, titleParts, type SlideOrder } from './slide-find.client.ts';
import { slideList } from './slide-list.client.ts';
import { readSlideList } from './slide-list.wire.ts';

const meta = (id: string, name: string): SceneMetaJson => ({
	id, version: 1, name, kind: 'slide', anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null,
	fields: { title: { kind: 'text', label: '제목', description: null }, body: { kind: 'text', label: '본문', description: null } }
});
const pinned = 'board@' + 'a'.repeat(40);
const scenes = { scenes: [meta('board', '열펌프 단면'), meta(pinned, '열펌프 단면'), meta('chapter', '간지')] };
const segment = (id: string, title: string, rest: Partial<SegmentJson> & { body?: string } = {}): SegmentJson => {
	const { body, ...more } = rest;
	return { id, scene: 'board', sceneVersion: 1, seed: 0, props: { title, ...(body !== undefined && { body }) }, beats: [], ...more };
};
const deck = (id: string, title: string, segments: SegmentJson[]): DeckJson =>
	({ v: 1, id, title, canvas: { w: 1280, h: 720 }, theme: 'default', segments });
const contents = '1 소개 2 보정 3 결론';
const decks = [
	deck('heat', '10월 열펌프', [
		segment('c1', '소개', { scene: 'chapter', body: contents }),
		segment('cycle', '냉매가 한 바퀴 돈다', { body: '압축기와 응축기', notes: '보정 이야기는 뒤에 한다.' }),
		segment('c2', '모델', { scene: 'chapter', body: contents }),
		segment('fit', '두 단계 보정', { beats: [{ at: 0.5, notes: '남은 오차를 가리킨다.' }] })
	]),
	deck('talk', '2월 발표', [
		segment('fit-again', '두 단계 보정', { scene: pinned, source: '측정 자료', notes: '짧게' }),
		segment('own', '다른 장', { body: '보정한 값' })
	])
];
const input = {
	generation: '0123456789abcdef', scenes, decks: decks.map((item) => ({ id: item.id, opened: { ok: true as const, deck: item, warnings: [] } })),
	times: new Map([['heat', 1000], ['talk', 2000]])
};
const list = slideList(input);
const slides = slidesOf(list);
/** 찾은 장과 그 아래에 보일 글. 맞은 낱말은 대괄호로 감싼다 */
const find = (query: string, from: string | null = null, order: SlideOrder = 'recent') => findSlides(slides, { query, from, order }).map(({ slide, excerpt }) =>
	slide.id + (excerpt ? ` ${excerpt.place} · ${excerpt.parts.map(({ text, hit }) => hit ? `[${text}]` : text).join('')}` : ''));

describe('목록', () => {
	it('쓰는 버전의 글만 싣고 쓰지 않는 버전은 수만 적는다', () => {
		const kept = deck('kept', '버전', [segment('a', '지금', {
			takes: [{ id: 'a', name: '버전 1', use: true }, { ...segment('b', '숨긴 글'), id: 'b', name: '버전 2' }]
		})]);
		const [{ slides: [slide] }] = slideList({ ...input, decks: [{ id: 'kept', opened: { ok: true, deck: kept, warnings: [] } }] }).decks;
		expect(slide).toMatchObject({ title: '지금', kept: 1 });
		expect(JSON.stringify(slide)).not.toContain('숨긴 글');
	});

	it('읽지 못한 덱은 따로 적고, 첫 빌드 전이면 그림의 이름이 없다', () => {
		const made = slideList({ ...input, generation: undefined, decks: [...input.decks, { id: 'broken', opened: { ok: false, errors: [] } }] });
		expect(made).toMatchObject({ generation: null, unreadable: [{ id: 'broken' }] });
		expect(made.decks.flatMap((row) => row.slides.map(({ look }) => look)).join('')).toBe('');
	});

	it('브라우저가 받은 값에서 같은 목록을 읽고, 꼴이 틀리면 읽지 않는다', () => {
		expect(readSlideList(JSON.parse(JSON.stringify(list)))).toEqual(list);
		expect(readSlideList({ ...list, decks: [{ id: 1 }] })).toBeNull();
	});
});

describe('찾기', () => {
	it.each<[string, string, string[]]>([
		['찾는 말이 없으면 최근에 고친 덱부터 덱의 차례로 놓고, 같은 내용은 앞의 한 장만 남긴다', ' ', ['fit-again', 'own', 'c1', 'cycle', 'c2']],
		['제목, 본문, 노트의 차례로 놓고, 목차가 되풀이된 간지는 첫 장만 제자리에 둔다', '보정',
			['fit-again', 'own 본문 · [보정]한 값', 'c1 본문 · 1 소개 2 [보정] 3 결론', 'cycle 노트 · [보정] 이야기는 뒤에 한다.', 'c2 본문 · 1 소개 2 [보정] 3 결론']],
		['장면을 만들 때 붙인 설명에서 찾는다', '단면', ['fit-again 설명 · 열펌프 [단면]', 'own 설명 · 열펌프 [단면]', 'cycle 설명 · 열펌프 [단면]']],
		['낱말마다 다른 자리에 있어도 찾고 가장 뒤의 자리를 보인다', '발표 보정', ['fit-again 덱 · 2월 [발표]', 'own 덱 · 2월 [발표]']],
		['없는 낱말이 있으면 찾지 않는다', '보정 없는말', []]
	])('%s', (_, query, expected) => {
		expect(find(query)).toEqual(expected);
	});

	it('노트에만 있는 말은 같은 내용이어도 그 말이 있는 장을 보인다', () => {
		expect(find('오차')).toEqual(['fit 노트 · 남은 [오차]를 가리킨다.']);
	});

	it('덱을 고르면 그 덱의 슬라이드만 덱의 차례로 놓는다', () => {
		expect(find('', 'heat')).toEqual(['c1', 'cycle', 'c2', 'fit']);
		expect(find('', 'heat', 'deck')).toEqual(['c1', 'cycle', 'c2', 'fit']);
	});

	it('덱 이름과 제목의 차례로 놓는다. 수는 크기로 견준다', () => {
		expect(find('', null, 'deck')).toEqual(['fit-again', 'own', 'c1', 'cycle', 'c2']);
		expect(find('', null, 'title')).toEqual(['cycle', 'own', 'fit-again', 'c2', 'c1']);
	});
});

describe('같은 내용', () => {
	it('장면을 묶은 커밋과 노트가 달라도 묶고, 있는 자리를 모두 적는다', () => {
		const [found] = findSlides(slides, { query: '두 단계', from: 'heat', order: 'recent' });
		expect(found.places.map(({ key }) => key)).toEqual(['heat/fit', 'talk/fit-again']);
		expect(otherDecks(found)).toBe(1);
	});

	it('덱 하나를 볼 때는 묶지 않고, 그 안에서 찾을 때는 묶는다', () => {
		const twice = slidesOf(slideList({ ...input, decks: [{ id: 'twice', opened: {
			ok: true, warnings: [], deck: deck('twice', '두 번', [segment('a', '목차'), segment('b', '본론'), segment('c', '목차')])
		} }] }));
		const keys = (query: string, order: SlideOrder = 'recent') => findSlides(twice, { query, from: 'twice', order }).map(({ slide }) => slide.id).join('');
		expect([keys(''), keys('', 'title'), keys('목차')]).toEqual(['abc', 'acb', 'a']);
	});

	it('덱마다 한 줄에서는 묶지 않는다', () => {
		expect(deckRows(slides, 'recent').map((row) => [row.deck.id, row.slides.map(({ slide, places }) => slide.id + places.length)])).toEqual([
			['talk', ['fit-again2', 'own1']], ['heat', ['c11', 'cycle1', 'c21', 'fit2']]
		]);
	});
});

it('덱의 목록에는 슬라이드가 없는 덱도 최근에 고친 차례로 든다', () => {
	const empty = { id: 'blank', opened: { ok: true as const, deck: deck('blank', '빈 덱', []), warnings: [] } };
	const made = slideList({ ...input, decks: [...input.decks, empty], times: new Map([...input.times, ['blank', 1500]]) });
	expect(decksOf(made).map(({ id }) => id)).toEqual(['talk', 'blank', 'heat']);
	expect(slidesOf(made).every(({ deck: own }) => decksOf(made).includes(own))).toBe(true);
});

it('제목에서 맞은 낱말을 나눈다', () => {
	expect(titleParts('Two-step Calibration', 'cali')).toEqual([{ text: 'Two-step ', hit: false }, { text: 'Cali', hit: true }, { text: 'bration', hit: false }]);
	expect(titleParts('그대로', '')).toEqual([{ text: '그대로', hit: false }]);
});

describe('고른 채로 두기', () => {
	const read = (all: DeckJson[]) => slidesOf(slideList({
		generation: 'g', scenes, times: new Map(), decks: all.map((one) => ({ id: one.id, opened: { ok: true as const, deck: one, warnings: [] } }))
	}));
	const mapOf = (all: DeckJson[]) => new Map(read(all).map((slide) => [slide.key, slide]));
	const a = deck('a', '가', [segment('intro', '가의 소개'), segment('end', '끝')]);
	const b = deck('b', '나', [segment('intro', '나의 소개')]);

	it('차례나 다른 슬라이드가 바뀌어도 고른 차례대로 남고, 없어진 것은 빠진다', () => {
		const [intro, end] = read([a]);
		const picked = [end, intro].flatMap((slide) => slide ?? []);
		const moved = { ...a, segments: [segment('new', '새것'), ...a.segments.toReversed()] };
		expect(stillPicked(picked, mapOf([moved])).map(({ key, index }) => [key, index])).toEqual([['a/end', 1], ['a/intro', 2]]);
		expect(stillPicked(picked, mapOf([{ ...a, segments: a.segments.slice(0, 1) }])).map(({ key }) => key)).toEqual(['a/intro']);
	});

	it('다른 덱이 그 id를 이어 쓰면 그 덱의 같은 id 슬라이드는 고른 것이 아니다', () => {
		const picked = read([a, b]).filter(({ key }) => key === 'a/intro');
		expect(stillPicked(picked, mapOf([{ ...a, id: 'archive' }, { ...b, id: 'a' }]))).toEqual([]);
		// 복제한 덱은 구간의 id와 내용이 원본과 같다
		expect(stillPicked(picked, mapOf([{ ...a, id: 'archive' }, { ...a, title: '가 사본' }]))).toEqual([]);
		expect(stillPicked(picked, mapOf([{ ...a, id: 'archive' }, { ...a, derivedFrom: 'a' }]))).toEqual([]);
	});

	it('제목과 원본까지 같은 사본끼리는 이름을 쓰기 시작한 커밋으로 가른다', () => {
		const at = (since: string) => slidesOf(slideList({
			generation: 'g', scenes, times: new Map(), since: new Map([['a', since]]), decks: [{ id: 'a', opened: { ok: true, deck: a, warnings: [] } }]
		}));
		const now = (since: string) => new Map(at(since).map((slide) => [slide.key, slide]));
		expect(stillPicked(at('1'), now('1'))).toHaveLength(2);
		expect(stillPicked(at('1'), now('2'))).toEqual([]);
		// 이력을 읽지 못한 목록에서는 같은 덱인지 알 수 없다
		expect(stillPicked(at('1'), mapOf([a]))).toEqual([]);
	});
});
