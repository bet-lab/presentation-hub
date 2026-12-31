import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { attachList, isHidden, removeDeck, restoreRemoved } from './deck-removal.svelte.ts';
import type { DeckRemoval } from './ports.ts';

const { showFailure, showResult, hideResult } = vi.hoisted(() => ({
	hideResult: vi.fn<(id: string) => void>(),
	showFailure: vi.fn<(message: string, retry: () => void, action?: string, id?: string) => void>(),
	showResult: vi.fn<(message: string, options?: { action?: { run(): void } }) => void>()
}));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking: vi.fn(), hideResult }));
/** 머리줄의 「최근 삭제」가 읽는 목록을 그대로 본다. */
const recent = vi.hoisted((): { list: Map<string, { name: string; restore(): void }> } => ({ list: new Map() }));
vi.mock('$hub-ui/parts/recent-removals.svelte.ts', async (original) => {
	const real = await original<{ recentRemovals: typeof recent.list }>();
	recent.list = real.recentRemovals;
	return real;
});

const etag = '"' + 'a'.repeat(64) + '"';
const reason = '허브 밖에서 바뀐 파일이나 중단 기록을 먼저 확인해 주세요.';
const reload = vi.fn(async () => {});
const fetch = vi.fn();
let detach: () => void;

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('fetch', fetch);
	detach = attachList(undefined, reload);
});
afterEach(() => {
	detach();
	vi.unstubAllGlobals();
});

function removal() {
	return {
		deleteDeckFile: vi.fn<DeckRemoval['deleteDeckFile']>(async () => ({ ok: true, commit: 'c'.repeat(40) })),
		restoreDeckFile: vi.fn<DeckRemoval['restoreDeckFile']>(async () => ({ ok: true, etag })),
		openList: vi.fn(async () => {})
	};
}

it('목록이 실은 태그를 그대로 보내고, 지우기 전에 덱을 다시 읽지 않는다', async () => {
	const ports = removal();
	await removeDeck({ id: 'tagged', name: '책', etag, ports });
	expect(fetch).not.toHaveBeenCalled();
	expect(ports.deleteDeckFile).toHaveBeenCalledExactlyOnceWith({ id: 'tagged', workspace: undefined, etag });
	expect(reload).toHaveBeenCalledOnce();
});

it('방금 만든 덱을 지우면 「덱 열기」가 달린 만들기 알림도 거둔다. 실험의 같은 id는 남의 덱이다', async () => {
	const ports = removal();
	await removeDeck({ id: 'fresh', name: '새 책', etag, ports });
	await removeDeck({ id: 'fresh', name: '새 책', workspace: 'draft', etag, ports });
	expect(hideResult.mock.calls).toEqual([['deck-creation:/fresh'], ['deck-creation:draft/fresh']]);
});

it('두 덱이 같은 까닭으로 실패해도 덱마다 이름을 적어 따로 알린다', async () => {
	const ports = removal();
	const decks = [{ id: 'one', name: '책' }, { id: 'two', name: '글' }];
	const messages = decks.map(({ name }) => `「${name}」: ${reason}`);
	const failures = () => showFailure.mock.calls.map(([message]) => message);

	ports.deleteDeckFile.mockResolvedValue({ ok: false, message: reason });
	for (const deck of decks) await removeDeck({ ...deck, etag, ports });
	expect(failures()).toEqual(messages);

	showFailure.mockClear();
	ports.deleteDeckFile.mockResolvedValue({ ok: true, commit: 'c'.repeat(40) });
	ports.restoreDeckFile.mockResolvedValue({ ok: false, message: reason });
	for (const deck of decks) await removeDeck({ ...deck, etag, ports });
	for (const [, options] of showResult.mock.calls) options?.action?.run();
	await expect.poll(failures).toEqual(messages);

	// 「다시 하기」는 저마다 제 덱을 되돌린다.
	ports.restoreDeckFile.mockClear();
	for (const [, retry] of showFailure.mock.calls) retry();
	expect(ports.restoreDeckFile.mock.calls.map(([{ id }]) => id)).toEqual(['one', 'two']);
});

it('제목이 같은 두 사본의 실패도 하나로 합치지 않는다', async () => {
	const ports = removal();
	ports.deleteDeckFile.mockResolvedValue({ ok: false, message: reason });
	for (const id of ['copy', 'copy-2']) await removeDeck({ id, name: '책 사본', etag, ports });
	const notices = showFailure.mock.calls.map(([message, , , id]) => id ?? message);
	expect(new Set(notices).size).toBe(2);
});

it('최종본을 지우고 되돌릴 때는 덱이 아니라 최종본이라고 알린다', async () => {
	const ports = removal();
	const shelf = '/finals';
	const seen = vi.fn(async () => {});
	const leave = attachList(shelf, seen);
	await removeDeck({ id: 'talk', name: '학회 발표', etag, workspace: shelf, what: '최종본', ports });
	expect(showResult.mock.calls[0]?.[0]).toBe('「학회 발표」 최종본을 삭제했습니다.');
	expect(isHidden('talk', shelf)).toBe(true);
	expect(isHidden('talk', undefined)).toBe(false);
	expect([seen.mock.calls.length, reload.mock.calls.length]).toEqual([1, 0]);
	leave();
	showResult.mock.calls[0]?.[1]?.action?.run();
	await expect.poll(() => showResult.mock.lastCall?.[0]).toBe('「학회 발표」 최종본을 되돌렸습니다.');
});

/** 덱 목록 화면처럼 지금 받은 목록에 있는 덱을 답한다. */
function shownList(ids: string[]) {
	const showRemoved = vi.fn();
	const seen = vi.fn(async () => {});
	const leave = attachList('draft', seen, { has: (id) => ids.includes(id), showRemoved });
	return { ids, seen, showRemoved, leave };
}

it('머리줄의 「최근 삭제」에는 최종본만 남기고, 덱은 저장소에서 읽은 목록에 맡긴다', async () => {
	recent.list.clear();
	const ports = removal();
	await removeDeck({ id: 'gone', name: '책', etag, ports });
	expect(recent.list.size).toBe(0);
	showResult.mock.lastCall?.[1]?.action?.run();
	expect(ports.restoreDeckFile).toHaveBeenCalledExactlyOnceWith({ id: 'gone', workspace: undefined, commit: 'c'.repeat(40) });
	await removeDeck({ id: 'kept', name: '학회 발표', workspace: '/finals', what: '최종본', etag, ports });
	expect([...recent.list.values()].map(({ name }) => name)).toEqual(['라이브 · 최종본 · 학회 발표']);
	recent.list.clear();
});

it('답이 끊긴 삭제가 실제로 됐으면 되찾을 곳을 알리고, 내 삭제로 등록하지 않는다', async () => {
	recent.list.clear();
	const ports = removal();
	ports.deleteDeckFile.mockResolvedValue({ ok: false, message: reason });
	const { ids, seen, showRemoved, leave } = shownList(['book']);
	seen.mockImplementationOnce(async () => { ids.length = 0; });
	await removeDeck({ id: 'book', name: '책', workspace: 'draft', etag, ports });
	const [message, open, action] = showFailure.mock.calls[0] ?? [];
	expect([message, action]).toEqual(['「책」 덱이 목록에 없습니다. 삭제됐으면 ‘최근 삭제한 덱’에서 복원할 수 있습니다.', '최근 삭제한 덱']);
	open?.();
	expect(showRemoved).toHaveBeenCalledOnce();
	expect([recent.list.size, showResult.mock.calls.length, isHidden('book', 'draft')]).toEqual([0, 0, false]);
	leave();
});

it('덱이 아직 목록에 있으면 까닭을 알리고, 「목록 확인」으로 다시 읽은 뒤 사라졌으면 그때 되찾을 곳을 알린다', async () => {
	const ports = removal();
	ports.deleteDeckFile.mockResolvedValue({ ok: false, message: reason });
	const { ids, seen, leave } = shownList(['book']);
	await removeDeck({ id: 'book', name: '책', workspace: 'draft', etag, ports });
	expect(showFailure.mock.calls.map(([message, , action]) => [message, action])).toEqual([[`「책」: ${reason}`, '목록 확인']]);
	const again = showFailure.mock.calls[0]?.[1];
	again?.();
	await expect.poll(() => seen.mock.calls.length).toBe(2);
	expect(showFailure).toHaveBeenCalledOnce();
	seen.mockImplementationOnce(async () => { ids.length = 0; });
	again?.();
	await expect.poll(() => showFailure.mock.lastCall?.[2]).toBe('최근 삭제한 덱');
	// 같은 덱의 알림은 하나로 이어진다.
	expect(new Set(showFailure.mock.calls.map((call) => call[3])).size).toBe(1);
	leave();
});

const last = 'd'.repeat(40);

it('목록에서 고른 복원은 마지막 삭제일 때만 해 달라고 보내고, 마치면 알리며 그 덱을 지웠다는 알림을 거둔다', async () => {
	const ports = removal();
	const { seen, leave } = shownList([]);
	const target = { id: 'book', name: '책', workspace: 'draft', ports };
	await restoreRemoved(target, last);
	expect(ports.restoreDeckFile).toHaveBeenCalledExactlyOnceWith({ id: 'book', workspace: 'draft', commit: last, latest: true });
	expect(seen).toHaveBeenCalledOnce();
	expect(hideResult).toHaveBeenCalledWith('deck-removal:draft/book');
	expect(showResult.mock.calls.map(([message]) => message)).toEqual(['「책」 덱을 되돌렸습니다.']);

	// 다시 시도해도 같은 조건으로 보낸다.
	ports.restoreDeckFile.mockResolvedValue({ ok: false, message: reason });
	await restoreRemoved(target, last);
	expect(showFailure.mock.lastCall?.[0]).toBe(`「책」: ${reason}`);
	ports.restoreDeckFile.mockClear();
	showFailure.mock.lastCall?.[1]();
	expect(ports.restoreDeckFile).toHaveBeenCalledExactlyOnceWith({ id: 'book', workspace: 'draft', commit: last, latest: true });
	leave();
});

it('그 사이 다시 지운 덱이라고 거절당하면 다시 시도하지 않고 새 목록에서 고르게 한다', async () => {
	const ports = removal();
	const changed = '그 사이 삭제 기록이 바뀌어 되돌리지 않았습니다. 목록에서 다시 골라 주세요.';
	ports.restoreDeckFile.mockResolvedValue({ ok: false, message: changed, changed: true });
	const { showRemoved, leave } = shownList([]);
	const target = { id: 'book', name: '책', workspace: 'draft', ports };
	await restoreRemoved(target, last);
	const [message, open, action] = showFailure.mock.lastCall ?? [];
	expect([message, action]).toEqual([`「책」: ${changed}`, '최근 삭제한 덱']);
	open?.();
	expect(showRemoved).toHaveBeenCalledOnce();
	leave();
	expect(ports.restoreDeckFile).toHaveBeenCalledOnce();
	// 지운 직후 알림의 되돌리기도 같다.
	await removeDeck({ ...target, etag });
	showResult.mock.lastCall?.[1]?.action?.run();
	await expect.poll(() => showFailure.mock.lastCall?.[2]).toBe('최근 삭제한 덱');
	expect(ports.restoreDeckFile).toHaveBeenCalledTimes(2);
});

it('알림을 누를 때 덱 목록을 떠났으면 그 작업 공간의 목록으로 옮긴 뒤 되찾는 창을 연다', async () => {
	const ports = removal();
	ports.deleteDeckFile.mockResolvedValue({ ok: false, message: reason });
	const first = shownList([]);
	await removeDeck({ id: 'book', name: '책', workspace: 'draft', etag, ports });
	const press = () => showFailure.mock.lastCall?.[1]();
	first.leave();

	let next: ReturnType<typeof shownList> | undefined;
	ports.openList.mockImplementation(async () => { next = shownList([]); });
	press();
	expect(ports.openList).toHaveBeenCalledOnce();
	expect([first.showRemoved.mock.calls.length, next?.showRemoved.mock.calls.length]).toEqual([0, 1]);
	// 새로 연 목록이 떠 있으면 옮기지 않고 그 자리에서 연다.
	press();
	expect([ports.openList.mock.calls.length, next?.showRemoved.mock.calls.length]).toEqual([1, 2]);
	next?.leave();

	// 옮기지 못했으면 나중에 연 목록에 창을 띄우지 않는다.
	ports.openList.mockImplementation(async () => {});
	press();
	await Promise.resolve();
	await Promise.resolve();
	const later = shownList([]);
	expect(later.showRemoved).not.toHaveBeenCalled();
	later.leave();
});
