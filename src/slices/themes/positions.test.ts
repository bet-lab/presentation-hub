/** 테마 비교의 슬라이드·장면 번호 매핑이 /stops 의 slideStops 와 내장 견본·9장 덱 분포에 일치하고 안전하게 폴백하는지 고정한다. */
import { expect, it } from 'vitest';
import { readDecks, readPositions } from './comparison.wire.ts';
import {
	columnLabel,
	fullPositionLabel,
	optionLabel,
	positionPrimary,
	slidePlaces,
	SPECIMEN_LABELS,
	stopForSlideKey
} from './positions.client.ts';
import { specimenDeck } from './specimen.values.ts';

// 공개 예제(examples/content/decks/pages/deck.json)와 같은 9장·11장면 분포(3번 슬라이드에 기본 장면 + 멈춤점 2개 = 3장면)
const PAGES_COUNTS = [1, 1, 3, 1, 1, 1, 1, 1, 1];

it('9장·11장면 덱의 모든 정지 자리가 편집기·발표자 보기의 슬라이드/장면 번호와 일치한다', () => {
	const places = slidePlaces(PAGES_COUNTS, 11);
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

it('총 장면 수(11)가 같고 슬라이드별 분포만 달라지면 각 정지 자리의 슬라이드·장면 번호가 분포에 맞게 바뀐다', () => {
	const shifted = [1, 1, 1, 1, 3, 1, 1, 1, 1];
	const original = slidePlaces(PAGES_COUNTS, 11);
	const moved = slidePlaces(shifted, 11);
	expect(original).not.toBeNull();
	expect(moved).not.toBeNull();
	if (!original || !moved) return;
	expect(optionLabel(original[4], 4, 11)).toBe('슬라이드 3 / 9 · 장면 3 / 3');
	expect(optionLabel(moved[4], 4, 11)).toBe('슬라이드 5 / 9 · 장면 1 / 3');
	expect(optionLabel(moved[6], 6, 11)).toBe('슬라이드 5 / 9 · 장면 3 / 3');
	expect(columnLabel(moved[4], 4, 11)).toBe('슬라이드 5 · 장면 1/3');
});

it('내장 견본 덱의 자리 표는 specimen.values.ts 의 실제 장면 수 분포와 같은 경로를 쓰고 표지 등 이름을 유지한다', () => {
	const parsed: { segments: { beats: unknown[] }[] } = JSON.parse(specimenDeck(720, 'media:' + 'a'.repeat(64)).text);
	const counts = parsed.segments.map((segment) => segment.beats.length + 1);
	const expectedTotal = counts.reduce((sum, count) => sum + count, 0);
	expect(counts).toEqual([1, 1, 1, 1, 1, 3]);
	expect(SPECIMEN_LABELS).toHaveLength(parsed.segments.length);

	const places = slidePlaces(counts, expectedTotal, SPECIMEN_LABELS);
	expect(places).not.toBeNull();
	if (!places) return;
	expect(places).toHaveLength(8);
	expect(places[0]).toMatchObject({ slide: 1, totalSlides: 6, scene: 1, sceneCount: 1, label: '표지', stop: 1, totalStops: 8 });
	expect(places[5]).toMatchObject({ slide: 6, totalSlides: 6, scene: 1, sceneCount: 3, label: '도형', stop: 6, totalStops: 8 });
	expect(places[7]).toMatchObject({ slide: 6, totalSlides: 6, scene: 3, sceneCount: 3, label: '도형', stop: 8, totalStops: 8 });
	expect(columnLabel(places[0], 0, 8)).toBe('슬라이드 1 · 표지');
	expect(columnLabel(places[5], 5, 8)).toBe('슬라이드 6 · 장면 1/3');

	// 슬라이드 수가 라벨 표와 달라지면 어긋난 이름을 붙이지 않고 번호만 유지한다.
	const altered = slidePlaces([1, 1, 1, 1, 4], 8, SPECIMEN_LABELS);
	expect(altered).not.toBeNull();
	expect(altered?.[0].label).toBeUndefined();
	expect(columnLabel(altered?.[0] ?? null, 0, 8)).toBe('슬라이드 1 · 장면 1/1');
});

it('응답 누락·null·잘못된 총합·작은 total 에 거대 값이 들어오면 루프 전에 걸러 총 장면 번호로 안전하게 후퇴한다', () => {
	expect(slidePlaces(null, 11)).toBeNull();
	expect(slidePlaces(undefined, 11)).toBeNull();
	expect(slidePlaces([], 1)).toBeNull();
	expect(slidePlaces([], 0)).toBeNull();
	expect(slidePlaces(PAGES_COUNTS, 10)).toBeNull();
	expect(slidePlaces(PAGES_COUNTS, 12)).toBeNull();
	expect(slidePlaces(PAGES_COUNTS, 0)).toBeNull();
	expect(slidePlaces(PAGES_COUNTS, -1)).toBeNull();
	expect(slidePlaces([0, 5], 5)).toBeNull();
	expect(slidePlaces([-1, 6], 5)).toBeNull();
	expect(slidePlaces([1.5, 3.5], 5)).toBeNull();
	expect(slidePlaces([Number.NaN], 1)).toBeNull();
	// 작은 total 에 거대 값이 들어와도 전개 루프를 돌기 전에 즉시 null 을 돌려준다.
	expect(slidePlaces([1_000_000_000], 5)).toBeNull();
	expect(slidePlaces([Number.MAX_SAFE_INTEGER, 1], 5)).toBeNull();
	expect(slidePlaces([2, 1_000_000_000], 5)).toBeNull();
	expect(slidePlaces([1, 1, 1, 1, 1, 1], 5)).toBeNull();

	expect(positionPrimary(null, 4, 11)).toBe('장면 5 / 11');
	expect(columnLabel(null, 4, 11)).toBe('5번');
	expect(fullPositionLabel(null, 4, 11)).toBe('장면 5 / 11');
});

it('숫자 키 이동은 해당 슬라이드의 첫 장면으로 옮기고, 같은 슬라이드를 다시 누르면 안의 장면을 순환한다', () => {
	const places = slidePlaces(PAGES_COUNTS, 11);
	expect(stopForSlideKey(places, 11, 0, 3)).toBe(2);
	expect(stopForSlideKey(places, 11, 2, 3)).toBe(3);
	expect(stopForSlideKey(places, 11, 3, 3)).toBe(4);
	expect(stopForSlideKey(places, 11, 4, 3)).toBe(2);
	expect(stopForSlideKey(places, 11, 0, 5)).toBe(6);
	expect(stopForSlideKey(places, 11, 0, 10)).toBeNull();
	expect(stopForSlideKey(null, 11, 0, 3)).toBe(2);
	expect(stopForSlideKey(null, 11, 0, 12)).toBeNull();
});

it('decks.json 의 segmentCount 와 /stops 의 title·slideStops(누락·null 포함)를 안전하게 읽는다', () => {
	expect(readDecks({ decks: [{ id: 'pages', title: '세포', segmentCount: 9 }, { id: 'demo', title: '예제' }] })).toEqual([
		{ id: 'pages', title: '세포', segmentCount: 9 },
		{ id: 'demo', title: '예제' }
	]);
	const base = { generation: 'g1', input: 'i1', stops: 11, canvas: { w: 1280, h: 720 } };
	expect(readPositions({ ...base, title: '세포', slideStops: PAGES_COUNTS })).toEqual({
		...base, title: '세포', slideStops: PAGES_COUNTS
	});
	expect(readPositions(base)).toEqual(base);
	expect(readPositions({ ...base, slideStops: null })).toEqual({ ...base, slideStops: null });
});
