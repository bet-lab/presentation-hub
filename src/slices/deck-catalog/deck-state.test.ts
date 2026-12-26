import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showGrid, showTable } from './deck-table-harness.client.ts';
import { DeckSort } from './list-view.values.ts';
import type { DeckBakeJson, DeckListJson } from './list.wire.ts';

vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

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
	expect(deck('blank')?.textContent.match(/구간이 없습니다/g) ?? []).toHaveLength(form === '표' ? 0 : 1);
	expect(deck('talk')?.querySelector('[data-testid="deck-present"]')?.getAttribute('href')).toBe('/talk');
	// 그리지 않은 줄을 제목의 설명으로 가리키지 않는다
	for (const link of document.querySelectorAll('[aria-describedby]')) {
		expect(document.getElementById(link.getAttribute('aria-describedby') ?? ''), link.textContent).not.toBeNull();
	}
});
