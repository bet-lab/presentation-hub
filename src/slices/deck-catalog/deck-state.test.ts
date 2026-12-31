import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showGrid, showTable } from './deck-table-harness.client.ts';
import { DeckSort } from './list-view.values.ts';
import type { DeckBakeJson, DeckListJson } from './list.wire.ts';

vi.mock('$app/paths', () => ({
	resolve: (path: string, params?: { id: string }) => path.replace('/(hub)/(live)', '').replace('[id]', params?.id ?? '')
}));

const row = (id: string, state?: DeckBakeJson['state'], segmentCount = 3): DeckListJson['decks'][number] => ({
	id, title: id + ' 발표', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount, warnings: [],
	...(state && { bake: { input: id, state, different: [] } })
});
const listOf = (...decks: DeckListJson['decks']): DeckListJson => ({ decks, unreadable: [] });

let screen: { close(): Promise<void> } | undefined;
beforeEach(() => {
	const watcher = vi.fn(function () { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('ResizeObserver', watcher);
	vi.stubGlobal('IntersectionObserver', watcher);
});
afterEach(async () => {
	await screen?.close();
	screen = undefined;
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});
/** 폭은 시험이 정한다. 시험의 문서에는 배치가 없다 */
function open(form: '카드' | '표' | '휴대폰의 표', list: DeckListJson) {
	if (form === '휴대폰의 표') vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
	screen = form === '카드' ? showGrid(list) : showTable({ list, sort: DeckSort.RECENT, onsort: vi.fn() });
}
const deck = (id: string) => document.querySelector<HTMLElement>(`[data-deck-id="${id}"]`);

it.each(['카드', '표', '휴대폰의 표'] as const)('빈 덱의 발표는 누를 수 없고, 구간이 없다고 한 번만 적는다: %s', (form) => {
	open(form, listOf(row('blank', 'empty', 0), row('talk', 'ready')));
	const present = deck('blank')?.querySelector<HTMLButtonElement>('[data-testid="deck-present"]');
	expect([present?.disabled, present?.getAttribute('href')]).toEqual([true, null]);
	expect(deck('blank')?.textContent.match(/슬라이드가 없습니다/g) ?? []).toHaveLength(form === '표' ? 0 : 1);
	expect(deck('talk')?.querySelector('[data-testid="deck-present"]')?.getAttribute('href')).toBe('/talk');
	// 그리지 않은 줄을 제목의 설명으로 가리키지 않는다
	for (const link of document.querySelectorAll('[aria-describedby]')) {
		expect(document.getElementById(link.getAttribute('aria-describedby') ?? ''), link.textContent).not.toBeNull();
	}
});

it('카드에는 덱마다 다른 것만 적고, 뺀 것은 제목의 도움말과 표에 남는다', () => {
	const wide = row('wide', 'ready');
	const tall: typeof wide = { ...row('tall', 'ready'), canvas: { w: 1280, h: 800 } };
	open('카드', listOf(wide, tall));
	const seen = (id: string) => {
		const words = deck(id)?.cloneNode(true);
		if (!(words instanceof HTMLElement)) throw new Error('카드가 없다');
		for (const hidden of words.querySelectorAll('.sr-only')) hidden.remove();
		return words.textContent.replace(/\s+/g, ' ');
	};
	expect(seen('wide')).toContain('default 테마');
	expect(seen('wide')).toContain('슬라이드 3장');
	for (const left of ['발표 가능', '16:9']) expect(seen('wide'), left).not.toContain(left);
	// 비율은 보통과 다를 때만 적는다
	expect(seen('tall')).toContain('16:10');
	const title = deck('wide')?.querySelector<HTMLElement>('[data-testid="deck-edit"]');
	expect(title?.title).toBe('wide 발표\nid wide · 16:9');
	expect(document.getElementById(title?.getAttribute('aria-describedby') ?? '')?.textContent.trim()).toBe('발표 가능');
});

it('표에는 id 와 비율, 판정이 그대로 있고 테마는 이름으로 적는다', () => {
	open('표', listOf(row('talk', 'ready')));
	const cells = [...deck('talk')?.querySelectorAll('td') ?? []].map((cell) => cell.textContent.trim());
	expect(cells.slice(1, 5)).toEqual(['talk', '', '16:9', 'default 테마']);
	expect(cells[0]).toContain('발표 가능');
});

it.each(['카드', '표', '휴대폰의 표'] as const)('검사 중과 실패, 남은 자리 표시는 어디서나 글과 표시로 보인다: %s', (form) => {
	const failed = row('failed', 'failed');
	open(form, listOf(row('checking', 'checking'), { ...failed, bake: { input: 'x', state: 'failed', different: [3, 4], unchecked: [5], places: [
		{ reason: 'different', segment: 'two', beat: 1, label: '2번 슬라이드의 2·3번째 장면' },
		{ reason: 'unchecked', segment: 'three', beat: 0, label: '3번 슬라이드' }
	] } }, row('placeholder', 'placeholder')));
	const words = { checking: '검사 중', failed: '검사 실패', placeholder: '비워 둔 칸이 남아 있습니다' };
	for (const [id, label] of Object.entries(words)) {
		const status = deck(id)?.querySelector('[role="status"]');
		expect(status?.textContent).toContain(label);
		expect(status?.querySelector('svg'), label).not.toBeNull();
		expect(status?.classList.contains('sr-only'), label).toBe(false);
	}
	const numbers = deck('failed')?.querySelector('[role="status"]')?.textContent.replace(/\s+/g, ' ');
	expect(numbers).toContain('다르게 그려진 곳 2번 슬라이드의 2·3번째 장면');
	expect(numbers).toContain('확인하지 못한 곳 3번 슬라이드');
	expect(deck('failed')?.querySelector('[role="status"] a')?.getAttribute('href')).toBe('/decks/failed/edit?segment=two&beat=1');
});
