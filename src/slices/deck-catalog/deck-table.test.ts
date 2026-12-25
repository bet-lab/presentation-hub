import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showTable } from './deck-table-harness.client.ts';
import { DeckSort } from './list-view.values.ts';
import type { DeckListJson } from './list.wire.ts';

vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const DAY = 86_400_000;
const START = Date.parse('2026-12-25T03:04:00Z');
const list: DeckListJson = {
	decks: [
		{ id: 'one', title: '첫째', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 1, warnings: [], edited: START - 3 * DAY },
		{ id: 'two', title: '둘째', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 1, warnings: [] }
	],
	unreadable: [{ id: 'broken', errors: [] }]
};

const onsort = vi.fn<(sort: DeckSort) => void>();
let table: ReturnType<typeof showTable>;
beforeEach(() => {
	vi.useFakeTimers({ now: START });
	table = showTable({ list, sort: DeckSort.RECENT, onsort });
});
afterEach(async () => {
	await table.close();
	onsort.mockClear();
	vi.useRealTimers();
});

const heads = () => [...document.querySelectorAll('th')];
const head = (label: string) => heads().find((th) => th.textContent?.trim() === label);

it('지금 차례인 열만 방향을 말하고, 머리를 누르면 다음 차례를 청한다', () => {
	expect(heads().map((th) => [th.textContent?.trim(), th.getAttribute('aria-sort')]).filter(([, direction]) => direction)).toEqual([['마지막 수정', 'descending']]);
	head('제목')?.querySelector('button')?.click();
	expect(onsort).toHaveBeenCalledExactlyOnceWith(DeckSort.of('title'));
	// 동작 열은 차례를 매길 값이 없다
	expect(head('동작')?.querySelector('button')).toBeNull();
});

it('마지막 수정은 지난 시간으로 적고 정확한 때는 도움말에 둔다. 시간이 지나면 글도 따라간다', () => {
	const times = [...document.querySelectorAll('time')];
	expect(times.map((time) => time.textContent)).toEqual(['마지막 수정 3일 전']);
	expect(times[0]?.dateTime).toBe('2026-12-22T03:04:00.000Z');
	expect(times[0]?.title).toBe('2026년 12월 22일 12:04에 수정');
	vi.setSystemTime(START + DAY);
	vi.advanceTimersByTime(60_000);
	table.redraw();
	expect(times[0]?.textContent).toBe('마지막 수정 4일 전');
});
