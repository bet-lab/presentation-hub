import { describe, expect, it } from 'vitest';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { findSlides, slidesOf } from './slide-find.client.ts';
import { slideList } from './slide-list.client.ts';
import { alikeDecks, editedDay, excerptLine, slidePlace, slideShot, slidesReference, tileGrid } from './slide-view.client.ts';

const segment = (id: string, props: Record<string, string>, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'board', sceneVersion: 1, seed: 0, props, beats: [], ...more });
const deck = (id: string, title: string, segments: SegmentJson[]): DeckJson =>
	({ v: 1, id, title, canvas: { w: 1280, h: 720 }, theme: 'default', segments });
const fields = Object.fromEntries(['title', 'body'].map((name) => [name, { kind: 'text' as const, label: name, description: null }]));
const scenes = { scenes: [{
	id: 'board', version: 1, name: '단면도', kind: 'slide' as const, anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null, fields
}] };
const decks = [
	deck('heat', '열펌프', [
		segment('cycle', { title: '냉매 순환', body: '압축기가 냉매를 밀어낸다' }, { beats: [{ at: 0.5 }], notes: '손으로 가리킨다' }),
		segment('bare', { title: '제목만' })
	]),
	deck('talk', '발표', [segment('again', { title: '냉매 순환', body: '압축기가 냉매를 밀어낸다' }, { beats: [{ at: 0.5 }] })])
];
/** 덱 목록에서 받은 그대로의 슬라이드. 세대가 없으면 첫 빌드 전이다 */
const slidesAt = (generation?: string) => slidesOf(slideList({
	generation, scenes, times: new Map([['heat', 2000], ['talk', 1000]]), decks: decks.map((item) => ({ id: item.id, opened: { ok: true as const, deck: item, warnings: [] } }))
}));
const slides = slidesAt('0123456789abcdef');
const find = (query: string) => findSlides(slides, { query, from: null, order: 'recent' });

describe('그림', () => {
	it('마지막 멈춤 지점까지 펼친 모습을 청하고, 폭을 정하면 다른 그림으로 센다', () => {
		const [cycle] = slides;
		const full = slideShot(cycle);
		expect(full?.url).toMatch(new RegExp(`^/decks/heat/.*cycle.*${cycle.look}`));
		const small = slideShot(cycle, 'lab', 384);
		expect(small?.url).toMatch(/^\/w\/lab\/decks\/heat\/.*&width=384$/);
		expect(new Set([full?.key, small?.key, slideShot(cycle, 'lab', 768)?.key]).size).toBe(3);
	});

	it('성공한 빌드가 아직 없으면 그림을 청하지 않는다', () => {
		expect(slideShot(slidesAt()[0])).toBeNull();
	});
});

describe('칸의 글', () => {
	it('번호와 다른 덱의 수를 적고, 덱마다 묶은 줄에서는 덱 이름을 뺀다', () => {
		const [found] = find('');
		expect(slidePlace(found, 1, false)).toBe('1번 · 다른 덱 1곳에도 · 열펌프');
		expect(slidePlace(found, 0, true)).toBe('1번');
	});

	it.each<[string, string, string]>([
		['본문에서 맞으면 그 글만', '밀어낸다', '압축기가 냉매를 [밀어낸다]'],
		['노트에서 맞으면 자리의 이름을 앞에', '가리킨다', '노트: 손으로 [가리킨다]'],
		['제목에서만 맞으면 본문의 첫 글', '순환', '압축기가 냉매를 밀어낸다'],
		['본문이 없으면 빈 줄', '제목만', '']
	])('%s 적어 칸마다 한 줄을 채운다', (_, query, expected) => {
		expect(excerptLine(find(query)[0]).map(({ text, hit }) => hit ? `[${text}]` : text).join('')).toBe(expected);
	});

	it('올해 고친 덱은 월과 일만, 지난해에 고친 덱은 해까지 적는다', () => {
		const now = new Date(2026, 11, 27);
		expect(editedDay(new Date(2026, 0, 5).getTime(), now)).toBe('1월 5일');
		expect(editedDay(new Date(2025, 10, 30).getTime(), now)).toBe('2025년 11월 30일');
	});
});

it('덱마다 한 줄에 한 줄 분량만 보이고, 휴대폰에서는 두 줄을 보인다. 칸이 192px보다 넓으면 큰 그림을 받는다', () => {
	expect(tileGrid(1176)).toEqual({ columns: 5, shown: 5, picture: 768 });
	expect(tileGrid(358)).toEqual({ columns: 2, shown: 4, picture: 384 });
	expect(tileGrid(100)).toEqual({ columns: 1, shown: 2, picture: 384 });
});

it('뒤가 잘리면 같아 보이는 덱만 id를 함께 적는다', () => {
	const long = 'A Catalog-Driven Thermodynamic Modeling Framework';
	expect([...alikeDecks([{ id: 'talk', title: long }, { id: 'copy', title: long + ' 사본' }, { id: 'short', title: 'A Catalog' }])]).toEqual(['talk', 'copy']);
});

it('에이전트에게 줄 글은 덱마다 파일을 한 번 적고, 고른 차례대로 슬라이드의 자리와 주소를 적는다', () => {
	const [cycle, bare, again] = slides;
	expect(slidesReference([bare, again, cycle], (id) => 'https://hub.test/decks/' + id + '/edit', 'lab')).toBe(
		`덱 「열펌프」 (decks/heat/deck.json, 실험 lab)
- 2번 「제목만」 · 컴포넌트 board · segments[1] · id bare
  https://hub.test/decks/heat/edit?segment=bare&beat=0
- 1번 「냉매 순환」 · 컴포넌트 board · segments[0] · id cycle
  https://hub.test/decks/heat/edit?segment=cycle&beat=0
덱 「발표」 (decks/talk/deck.json, 실험 lab)
- 1번 「냉매 순환」 · 컴포넌트 board · segments[0] · id again
  https://hub.test/decks/talk/edit?segment=again&beat=0
`);
});
