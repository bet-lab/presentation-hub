import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { attachList, isHidden, removeDeck } from './deck-removal.svelte.ts';
import type { DeckRemoval } from './ports.ts';

const { showFailure, showResult, hideResult } = vi.hoisted(() => ({
	hideResult: vi.fn<(id: string) => void>(),
	showFailure: vi.fn<(message: string, retry: () => void, action?: string, id?: string) => void>(),
	showResult: vi.fn<(message: string, options?: { action?: { run(): void } }) => void>()
}));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking: vi.fn(), hideResult }));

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
