// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createUndoNotices } from './request-undo.server.ts';

const path = 'decks/demo/requests/r1.json';
afterEach(() => { vi.useRealTimers(); });

it('삭제한 창이 사라지면 마지막 갱신부터 2분 뒤 그 사본만 알리고 거둔다', () => {
	vi.useFakeTimers();
	const ended = vi.fn();
	const notices = createUndoNotices(ended);
	notices.begin(undefined, path, 'one');
	notices.begin('paper', path, 'two');
	vi.advanceTimersByTime(110_000);
	expect(notices.update('paper', path, 'one', 'closed')).toBe(false);
	expect(notices.update('paper', path, 'two', 'open')).toBe(true);
	vi.advanceTimersByTime(10_000);
	expect(ended.mock.calls).toEqual([[undefined, path]]);
	expect(notices.open(undefined, path)).toBe(false);
	expect(notices.open('paper', path)).toBe(true);
	vi.advanceTimersByTime(110_000);
	expect(ended.mock.calls).toEqual([[undefined, path], ['paper', path]]);
	expect(notices.update('paper', path, 'two', 'open')).toBe(false);
	expect(vi.getTimerCount()).toBe(0);
});

it('같은 요청을 다시 지우면 앞 알림이 새 알림을 끝내지 못한다. 복원하면 다시 알리지 않는다', () => {
	vi.useFakeTimers();
	const ended = vi.fn();
	const notices = createUndoNotices(ended);
	notices.begin(undefined, path, 'one');
	notices.begin(undefined, path, 'two');
	expect(notices.update(undefined, path, 'one', 'closed')).toBe(false);
	expect(notices.open(undefined, path)).toBe(true);
	notices.finish(undefined, path);
	expect(vi.getTimerCount()).toBe(0);
	expect(notices.open(undefined, path)).toBe(false);
	expect(ended).not.toHaveBeenCalled();
});
