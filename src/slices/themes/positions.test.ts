/** 테마 비교의 슬라이드·장면 번호 매핑이 내장 견본 및 9장·11장면 예제 덱과 일치하는지 고정한다. */
import { expect, it } from 'vitest';
import { readDeckSlides, readDecks } from './comparison.wire.ts';
import {
	columnLabel,
	deckPlaces,
	fullPositionLabel,
	optionLabel,
	positionPrimary,
	SPECIMEN_SLIDE_COUNT,
	specimenPlaces,
	stopForSlideKey
} from './positions.client.ts';
import { specimenDeck } from './specimen.values.ts';

// 공개 예제(examples/content/decks/pages/deck.json)와 같은 9장·11장면 구조(3번 슬라이드에 멈춤점 2개 -> 장면 3개)
const PAGES_SLIDES = [
	{ title: '세포 자동자를 알린 세 편의 글', stops: 0 },
	{ title: '생명 게임에서 규칙 110까지', stops: 0 },
	{ title: '생명 게임의 규칙은 두 줄이다', stops: 2 },
	{ title: '한 줄 규칙 256개에 번호가 붙다', stops: 0 },
	{ title: '256가지', stops: 0 },
	{ title: '규칙 90', stops: 0 },
	{ title: '세대가 지나도 켜진 칸은 절반 근처에 머문다(%)', stops: 0 },
	{ title: '규칙 110은 범용 계산기다', stops: 0 },
	{ title: '규칙은 짧고, 따라가 본 결과는 길다', stops: 0 }
];

it('9장·11장면 덱의 모든 정지 자리가 편집기·발표자 보기의 슬라이드/장면 번호와 일치한다', () => {
	const places = deckPlaces(PAGES_SLIDES, 11);
	expect(places).not.toBeNull();
	if (!places) return;
	expect(places).toHaveLength(11);
	expect(places.map(({ slide, scene, sceneCount, stop }) => [slide, scene, sceneCount, stop])).toEqual([
		[1, 1, 1, 1],
		[2, 1, 1, 2],
		[3, 1, 3, 3],
		[3, 2, 3, 4],
		[3, 3, 3, 5],
		[4, 1, 1, 6],
		[5, 1, 1, 7],
		[6, 1, 1, 8],
		[7, 1, 1, 9],
		[8, 1, 1, 10],
		[9, 1, 1, 11]
	]);
	// 이전의 "5번 / 11" (index 4)은 슬라이드 3 / 9 · 장면 3 / 3 이다.
	expect(optionLabel(places[4], 4, 11)).toBe('슬라이드 3 / 9 · 장면 3 / 3');
	expect(columnLabel(places[4], 4, 11)).toBe('슬라이드 3 · 장면 3/3');
	expect(fullPositionLabel(places[4], 4, 11)).toBe('슬라이드 3 / 9 · 장면 3 / 3 · 전체 5 / 11');
	// index 6은 슬라이드 5 / 9 (발표자 보기에서 5 + Enter 와 일치)
	expect(optionLabel(places[6], 6, 11)).toBe('슬라이드 5 / 9 · 장면 1 / 1');
});

it('내장 견본 덱의 자리 표는 specimen.values.ts 의 실제 구간·멈춤점 수와 같다', () => {
	const parsed: { segments: { beats: unknown[] }[] } = JSON.parse(specimenDeck(720, 'media:' + 'a'.repeat(64)).text);
	const expectedTotal = parsed.segments.reduce((sum, segment) => sum + segment.beats.length + 1, 0);
	expect(parsed.segments).toHaveLength(SPECIMEN_SLIDE_COUNT);
	const places = specimenPlaces(expectedTotal);
	expect(places).not.toBeNull();
	if (!places) return;
	expect(places).toHaveLength(8);
	expect(places[0]).toMatchObject({ slide: 1, totalSlides: 6, scene: 1, sceneCount: 1, label: '표지', stop: 1, totalStops: 8 });
	expect(places[5]).toMatchObject({ slide: 6, totalSlides: 6, scene: 1, sceneCount: 3, label: '도형', stop: 6, totalStops: 8 });
	expect(places[7]).toMatchObject({ slide: 6, totalSlides: 6, scene: 3, sceneCount: 3, label: '도형', stop: 8, totalStops: 8 });
	expect(columnLabel(places[0], 0, 8)).toBe('슬라이드 1 · 표지');
	expect(columnLabel(places[5], 5, 8)).toBe('슬라이드 6 · 장면 1/3');
});

it('슬라이드 목록의 총 장면 수가 /stops 와 어긋나면 잘못된 번호를 만들지 않고 안전하게 폴백한다', () => {
	expect(deckPlaces(PAGES_SLIDES, 10)).toBeNull();
	expect(deckPlaces(PAGES_SLIDES, 0)).toBeNull();
	expect(deckPlaces([], 1)).toBeNull();
	expect(specimenPlaces(7)).toBeNull();
	expect(positionPrimary(null, 4, 11)).toBe('장면 5 / 11');
	expect(columnLabel(null, 4, 11)).toBe('5번');
	expect(fullPositionLabel(null, 4, 11)).toBe('장면 5 / 11');
});

it('숫자 키 이동은 해당 슬라이드의 첫 장면으로 옮기고, 같은 슬라이드를 다시 누르면 안의 장면을 순환한다', () => {
	const places = deckPlaces(PAGES_SLIDES, 11);
	expect(stopForSlideKey(places, 11, 0, 3)).toBe(2);
	expect(stopForSlideKey(places, 11, 2, 3)).toBe(3);
	expect(stopForSlideKey(places, 11, 3, 3)).toBe(4);
	expect(stopForSlideKey(places, 11, 4, 3)).toBe(2);
	expect(stopForSlideKey(places, 11, 0, 5)).toBe(6);
	expect(stopForSlideKey(places, 11, 0, 10)).toBeNull();
	expect(stopForSlideKey(null, 11, 0, 3)).toBe(2);
	expect(stopForSlideKey(null, 11, 0, 12)).toBeNull();
});

it('decks.json 의 segmentCount 와 slides.json 의 멈춤점 수를 안전하게 읽는다', () => {
	expect(readDecks({ decks: [{ id: 'pages', title: '세포', segmentCount: 9 }, { id: 'demo', title: '예제' }] })).toEqual([
		{ id: 'pages', title: '세포', segmentCount: 9 },
		{ id: 'demo', title: '예제' }
	]);
	expect(readDeckSlides({ decks: [{ id: 'pages', title: '세포', slides: [{ id: 'life', title: '생명', stops: 2 }] }] })).toEqual([
		{ id: 'pages', title: '세포', slides: [{ id: 'life', title: '생명', stops: 2 }] }
	]);
	expect(readDeckSlides({ invalid: true })).toBeNull();
});
