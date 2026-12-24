import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toast } from 'svelte-sonner';
import { attachList, removeDeck } from './deck-removal.svelte.ts';
import type { DeckRemoval } from './ports.ts';

vi.mock('svelte-sonner', () => ({ toast: { error: vi.fn(), message: vi.fn(), loading: vi.fn(), dismiss: vi.fn() } }));

const etag = '"' + 'a'.repeat(64) + '"';
const reason = '외부 변경이나 중단 기록을 먼저 확인해 주세요.';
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

it('두 덱이 같은 까닭으로 실패해도 덱마다 이름을 적어 따로 알린다', async () => {
	const ports = removal();
	const decks = [{ id: 'one', name: '책' }, { id: 'two', name: '글' }];
	const messages = decks.map(({ name }) => `「${name}」: ${reason}`);
	const failures = () => vi.mocked(toast.error).mock.calls.map(([message]) => message);
	const press = (shown: { mock: { calls: unknown[][] } }) => {
		for (const [, options] of shown.mock.calls) {
			(options as { action: { onClick(): void } }).action.onClick();
		}
	};

	ports.deleteDeckFile.mockResolvedValue({ ok: false, message: reason });
	for (const deck of decks) await removeDeck({ ...deck, etag, ports });
	expect(failures()).toEqual(messages);

	vi.mocked(toast.error).mockClear();
	ports.deleteDeckFile.mockResolvedValue({ ok: true, commit: 'c'.repeat(40) });
	ports.restoreDeckFile.mockResolvedValue({ ok: false, message: reason });
	for (const deck of decks) await removeDeck({ ...deck, etag, ports });
	press(vi.mocked(toast.message));
	await expect.poll(failures).toEqual(messages);

	// 「다시 하기」는 저마다 제 덱을 되돌린다.
	ports.restoreDeckFile.mockClear();
	press(vi.mocked(toast.error));
	expect(ports.restoreDeckFile.mock.calls.map(([{ id }]) => id)).toEqual(['one', 'two']);
});
