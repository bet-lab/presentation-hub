/** 충돌로 멈춘 동기화가 풀 자리를 가리키는지 본다. 창 사이의 초점과 실제 단추의 흐름은 tests/e2e/sync-status.spec.ts 가 본다 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FIRST_CHECK_DELAY } from './first-check.client.ts';
import { showSyncStatus } from './sync-status-harness.client.ts';

vi.mock('$app/paths', () => ({
	resolve: (path: string, params: Record<string, string> = {}) => path.replace(/\/\([^)]*\)/g, '').replace(/\[(\w+)\]/g, (_, key: string) => params[key])
}));

let close: (() => Promise<void>) | undefined;
const onresolve = vi.fn();
const onreview = vi.fn();
const CONFLICT = { state: 'stopped', stage: 'conflict', problem: 'merge', retry: 'land', experiment: 'sync-conflict-20261225' };

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
	// 시험의 문서에는 배치가 없다
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
});
afterEach(async () => {
	vi.useRealTimers();
	await close?.();
	close = undefined;
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

const dialog = () => document.querySelector('[role=dialog]');
const buttons = () => [...dialog()?.querySelectorAll('button') ?? []].map((one) => one.textContent.trim());

async function open(report: object, writeBlocked = false) {
	vi.stubGlobal('fetch', vi.fn(async () => Response.json({ sync: { report, lastSyncedAt: null, running: false }, writeBlocked, cleanup: null })));
	close = showSyncStatus({ reviewAction: null, onreview, onresolve, onfallback: () => {} });
	await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY);
	const trigger = await vi.waitFor(() => {
		const found = document.querySelector<HTMLButtonElement>('[data-testid="sync-controls"] button');
		if (!found) throw new Error('상태 단추가 없다');
		return found;
	});
	trigger.click();
	await vi.waitFor(() => expect(dialog()).not.toBeNull());
}

it('충돌로 멈추면 그 실험의 링크를 두고, 누를 수 없는 「지금 동기화」 대신 「충돌 풀기」를 둔다', async () => {
	await open(CONFLICT);
	const link = dialog()?.querySelector('a');
	expect([link?.textContent, link?.getAttribute('href')]).toEqual([CONFLICT.experiment, '/w/sync-conflict-20261225/decks']);
	expect(buttons()).toContain('충돌 풀기');
	expect(buttons()).not.toContain('지금 동기화');
	[...dialog()?.querySelectorAll('button') ?? []].find((one) => one.textContent.trim() === '충돌 풀기')?.click();
	await vi.waitFor(() => expect(onresolve).toHaveBeenCalledExactlyOnceWith(CONFLICT.experiment));
	expect(onreview).not.toHaveBeenCalled();
	expect(dialog()).toBeNull();
});

it('쓰기까지 멈췄으면 충돌보다 쓰기를 먼저 풀라고 말한다', async () => {
	await open(CONFLICT, true);
	expect(buttons()).not.toContain('충돌 풀기');
	expect(buttons()).toContain('쓰기 상태 확인');
	expect(dialog()?.textContent).toContain('아직 충돌을 풀 수 없습니다.');
	expect(dialog()?.querySelector('a')?.textContent).toBe(CONFLICT.experiment);
});

it('다른 이유로 멈추면 「지금 동기화」를 그대로 둔다', async () => {
	await open({ ...CONFLICT, stage: 'fetch', problem: 'fetch', retry: 'next', experiment: null });
	expect(buttons()).toContain('지금 동기화');
	expect(buttons()).not.toContain('충돌 풀기');
	expect(dialog()?.querySelector('a')).toBeNull();
});
