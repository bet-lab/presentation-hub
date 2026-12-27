import { beforeEach, expect, it, vi } from 'vitest';
import { showResult } from './result-toast.ts';

const { message } = vi.hoisted(() => ({ message: vi.fn<(text: string, options: Record<string, unknown>) => void>() }));
vi.mock('svelte-sonner', () => ({ toast: { message } }));

beforeEach(() => message.mockClear());

/** 첫 알림의 단추를 누른다. 알림이 걷히지 않게 막았으면 true다 */
function press(which: 'action' | 'cancel') {
	const button = message.mock.calls[0]?.[1][which];
	if (typeof button !== 'object' || button === null || !('onClick' in button) || typeof button.onClick !== 'function') throw new Error('단추가 없다');
	const event = new Event('click', { cancelable: true });
	button.onClick(event);
	return event.defaultPrevented;
}

it.each([
	['단추가 없으면 5초', {}, 5_000],
	['단추가 있으면 30초', { action: { label: '되돌리기', run: () => undefined } }, 30_000],
	['둘째 단추만 있어도 30초', { second: { label: '덱 열기', run: () => undefined } }, 30_000]
])('%s 뒤에 걷는다', (_, options, duration) => {
	showResult('지웠습니다.', options);
	expect(message.mock.calls[0]?.[1]).toMatchObject({ duration });
});

it('둘째 단추를 따로 놓고, 같은 알림을 바꿀 때 없는 단추는 지운다', () => {
	const [first, second] = [vi.fn(), vi.fn()];
	showResult('보냈습니다.', { id: 'sent', action: { label: '되돌리기', run: first }, second: { label: '덱 열기', run: second } });
	expect(message.mock.calls[0]?.[1]).toMatchObject({ action: { label: '되돌리기' }, cancel: { label: '덱 열기' } });
	press('action');
	expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 0]);
	press('cancel');
	expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 1]);
	showResult('되돌렸습니다.', { id: 'sent' });
	const last = message.mock.calls[1]?.[1];
	expect(last).toHaveProperty('action', undefined);
	expect(last).toHaveProperty('cancel', undefined);
});

it('누른 일이 같은 알림에 결과를 적었을 때만 알림을 남긴다', () => {
	showResult('지웠습니다.', { id: 'gone', action: { label: '되돌리기', run: () => showResult('되돌리지 않았습니다.', { id: 'gone' }) } });
	expect(press('action')).toBe(true);
	message.mockClear();
	showResult('지웠습니다.', { id: 'gone', action: { label: '되돌리기', run: () => showResult('다른 일입니다.', { id: 'other' }) } });
	expect(press('action')).toBe(false);
});
