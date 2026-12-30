/** 테마 비교의 슬라이드·장면 번호 매핑이 /stops 의 slideStops 와 내장 견본·9장 덱 분포에 일치하고 안전하게 폴백하는지 고정한다. */
import { expect, it } from 'vitest';
import { readDecks, readPositions } from './comparison.wire.ts';
import {
	advanceSlideKey,
	columnLabel,
	deckOptionLabel,
	duplicateDeckIds,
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

it('여러 자리 숫자 입력(예: 11)은 입력 묶음을 시작한 위치 기준으로 장면을 순환하고 단일 숫자 반복도 유지한다', () => {
	// 12장 덱, 슬라이드 11에 장면 셋(인덱스 10, 11, 12), 전체 14장면
	const counts12 = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 1];
	const places12 = slidePlaces(counts12, 14);
	expect(places12).not.toBeNull();

	// 슬라이드 11 첫 장면(10)에서 '1' -> '1' 입력: 첫 '1'로 0에 갔더라도 시작 위치(10) 기준으로 11(장면 2/3)로 순환한다
	const first1 = advanceSlideKey(places12, 14, 10, '1', null);
	expect(first1.target).toBe(0);
	expect(first1.state).toEqual({ typed: '1', origin: 10, lastStop: 0 });
	const first11 = advanceSlideKey(places12, 14, 0, '1', first1.state);
	expect(first11.target).toBe(11);
	expect(first11.state).toEqual({ typed: '11', origin: 10, lastStop: 11 });

	// 타이머 만료(state=null) 뒤 11 다시 입력: 장면 3/3(12) -> 다시 11 입력: 장면 1/3(10)으로 순환한다
	const second1 = advanceSlideKey(places12, 14, 11, '1', null);
	const second11 = advanceSlideKey(places12, 14, 0, '1', second1.state);
	expect(second11.target).toBe(12);
	const third1 = advanceSlideKey(places12, 14, 12, '1', null);
	const third11 = advanceSlideKey(places12, 14, 0, '1', third1.state);
	expect(third11.target).toBe(10);

	// 타이머를 기다리지 않고 '1','1','1','1','1','1' 연속 입력해도 11의 세 장면을 순환한다
	let state = null;
	let stop = 10;
	const seen: (number | null)[] = [];
	for (const key of ['1', '1', '1', '1', '1', '1']) {
		const next = advanceSlideKey(places12, 14, stop, key, state);
		seen.push(next.target);
		state = next.state;
		if (next.target !== null) stop = next.target;
	}
	expect(seen).toEqual([0, 11, 0, 12, 0, 10]);

	// 기존 9장 덱에서 단일 숫자 '3' 연속 반복도 2 -> 3 -> 4 -> 2로 순환한다
	const places9 = slidePlaces(PAGES_COUNTS, 11);
	state = null;
	stop = 0;
	const singleSeen: (number | null)[] = [];
	for (const key of ['3', '3', '3', '3', '5']) {
		const next = advanceSlideKey(places9, 11, stop, key, state);
		singleSeen.push(next.target);
		state = next.state;
		if (next.target !== null) stop = next.target;
	}
	expect(singleSeen).toEqual([2, 3, 4, 2, 6]);

	// '0' 단독이나 유효하지 않은 키는 이동하지 않고 묶음을 비운다
	expect(advanceSlideKey(places12, 14, 5, '0', null)).toEqual({ target: null, state: null });
	expect(advanceSlideKey(places12, 14, 5, 'a', null)).toEqual({ target: null, state: null });
});

it('중복 제목 덱만 ID를 표시 대상으로 가려내고 긴 제목에서도 ID를 앞에 둔 옵션 라벨을 만든다', () => {
	const longTitle = '아주 긴 중복 발표 자료 제목이 좁은 선택 칸에서도 실제 덱 ID를 가리지 않는지 확인하는 덱';
	const decks = [
		{ id: 'pages-a', title: longTitle },
		{ id: 'pages-b', title: longTitle },
		{ id: 'demo', title: '고유 제목' }
	];
	const duplicates = duplicateDeckIds(decks);
	expect([...duplicates].sort()).toEqual(['pages-a', 'pages-b']);
	expect(deckOptionLabel(decks[0], duplicates)).toBe(`pages-a · ${longTitle}`);
	expect(deckOptionLabel(decks[1], duplicates)).toBe(`pages-b · ${longTitle}`);
	expect(deckOptionLabel(decks[2], duplicates)).toBe('고유 제목');

	// 현재 /stops 제목이 다른 덱 제목과 겹치게 바뀐 경우도 즉시 감지한다
	const liveDup = duplicateDeckIds(
		[{ id: 'pages', title: '원래 제목' }, { id: 'demo', title: '고유 제목' }],
		{ id: 'pages', title: '고유 제목' }
	);
	expect([...liveDup].sort()).toEqual(['demo', 'pages']);

	// 빈 제목(ID가 표시명)과 다른 덱 제목이 겹쳐도 중복 ID 반복 없이 구별한다
	const idCollision = duplicateDeckIds([{ id: 'demo', title: '' }, { id: 'demo-2', title: 'demo' }]);
	expect([...idCollision].sort()).toEqual(['demo', 'demo-2']);
	expect(deckOptionLabel({ id: 'demo', title: '' }, idCollision)).toBe('demo');
	expect(deckOptionLabel({ id: 'demo-2', title: 'demo' }, idCollision)).toBe('demo-2 · demo');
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
