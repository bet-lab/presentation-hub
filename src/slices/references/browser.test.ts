/** 묶음의 순서, 출처와 조건부 편집 payload를 HTTP와 무관하게 검증한다. */
import { expect, it } from 'vitest';
import { changes, marking, tiles } from './browser.client.ts';
import { emptyText, readFilters, matches } from './filters.client.ts';
import { capture, pageNumber, sceneImage } from './pictures.client.ts';
import { readings } from './readings.client.ts';
import type { LibraryItemJson } from './item.wire.ts';

const deck: LibraryItemJson = {
	v: 1, id: 'deck-blue', kind: 'deck', title: '청중과 숫자', tags: ['처음'], favorite: true,
	collected: { at: '2026-01-01T00:00:00Z', how: 'scene:chart' }, rights: { note: '직접 제작' },
	media: ['media:' + 'a'.repeat(64), 'media:' + 'b'.repeat(64)],
	detail: { pages: [{ image: 'media:' + 'a'.repeat(64) }, { image: 'media:' + 'b'.repeat(64) }] }
};

it('묶음에서 같은 항목의 조각과 중복 자리도 원래 차례와 메모를 지킨다', () => {
	const rows = tiles([deck], {
		id: 'blue', name: '차례', about: [],
		members: ['page-2', 'page-1', 'page-2'].map((piece, i) => ({ item: deck.id, piece, note: String(i) }))
	});
	expect(rows.map((row) => [row.member, row.piece, row.note])).toEqual([[1, 'page-2', '0'], [2, 'page-1', '1'], [3, 'page-2', '2']]);
	expect(new Set(rows.map((row) => row.key)).size).toBe(3);
	expect(capture(deck, rows[0].piece)).toBe('/media/' + 'b'.repeat(64));
});

it('정확한 수집 출처와 지금 작업 공간의 장면만 세대가 붙은 같은 주소로 읽는다', () => {
	const source = { prefix: '/w/one', id: 'a', scenes: ['chart'], revision: 0 };
	const first = sceneImage(deck, source);
	expect(first).toBe('/w/one/scenes/chart/thumbnail?generation=a&revision=0&watch=existing');
	expect(sceneImage({ ...deck, favorite: false }, source)).toBe(first);
	expect(sceneImage(deck, { ...source, id: 'b' })).not.toBe(first);
	expect(sceneImage(deck, { ...source, prefix: '' })).toBe('/scenes/chart/thumbnail?generation=a&revision=0');
	expect(sceneImage(deck, { ...source, scenes: [] })).toBeUndefined();
	for (const how of ['scene:chart-x', 'scene:chart ', 'chart', ' scene:chart']) {
		expect(sceneImage({ ...deck, collected: { ...deck.collected, how } }, source)).toBeUndefined();
	}
});

it('태그·종류·즐겨찾기·제목을 함께 대조한다', () => {
	const query = 'tab=deck&tag=처음&favorites=1&q=숫자';
	expect(matches(deck, readFilters(new URLSearchParams(query)))).toBe(true);
	expect(matches({ ...deck, favorite: false }, readFilters(new URLSearchParams(query)))).toBe(false);
	for (const word of ['처음', 'deck', '숫자']) {
		expect(matches(deck, readFilters(new URLSearchParams(query.replace(word, 'site'))))).toBe(false);
	}
});

it('메모 수정은 즐겨찾기와 방향·까닭을 덮지 않고 한글과 공백을 보존한다', () => {
	let seed = 42;
	for (let i = 0; i < 90; ++i) {
		seed = seed * 16807 % 2147483647;
		const like = (seed % 3 === 2) ? null : seed % 3 === 1;
		const item = { ...deck, favorite: seed % 2 === 1, marks: { like, reasons: like === null ? [] : ['여백'], note: '원래 메모' } };
		const note = '  ' + String.fromCodePoint(0xac00 + seed % 11172) + '\n';
		const base = marking(item, null);
		expect(changes(item, base)).toBeNull();
		const patch = changes(item, { ...base, note });
		expect(patch).toEqual({ marks: { note } });
		expect(marking(item, patch)).toEqual({ ...base, note });
	}
});

it('쪽과 계측 요약은 실제로 있는 값에만 출처와 흩어짐을 붙인다', () => {
	expect(readings({ characters: undefined, layout: { columns: { count: { value: 2, source: 'pdf', spread: 0.4 } } } }))
		.toEqual([{ field: '배치 단 개수', value: '2', method: 'PDF · 흩어짐 0.4' }]);
});

it('덱의 공통 조각을 고를 때 보던 쪽을 유지하고 쪽을 직접 고르면 새 쪽이 우선한다', () => {
	expect(pageNumber(deck, 'layout', '2')).toBe(2);
	expect(pageNumber(deck, 'page-1', '2')).toBe(1);
	for (const value of ['-1', '0', '3', '2e0', '02', '/2', null]) {
		expect(pageNumber(deck, 'palette', value)).toBe(1);
	}
});

it('비어 있는 탭은 작업 사본에서 쓸 수집 명령을, 거르개로 가린 항목은 검색 상태를 보인다', () => {
	for (const [tab, command] of [['deck', 'deck'], ['site', 'site'], ['effect', 'effect'], ['taste', 'canvas']]) {
		const filters = readFilters(new URLSearchParams({ tab }));
		expect(emptyText([], filters)).toContain('pnpm --dir <허브> ref:' + command);
	}
	expect(emptyText([deck], readFilters(new URLSearchParams('tab=deck&q=없음')))).toBe('조건에 맞는 참고가 없습니다.');
});
