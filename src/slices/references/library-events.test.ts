/** 브라우저가 스스로 연결하는 동안에는 구독을 더 열지 않는다. */
import { afterEach, expect, it, vi } from 'vitest';
import { watchLibrary } from './library-events.client.ts';
import { errorMessage } from './screen.wire.ts';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

function observe(initial: Promise<string | null | undefined> = Promise.resolve('before')) {
	vi.useFakeTimers();
	const channels: (EventTarget & { readyState: number; close: () => void })[] = [];
	function Source(url: string) {
		expect(url).toBe('/w/paper/events');
		const source = Object.assign(new EventTarget(), { readyState: 0, close: vi.fn() });
		channels.push(source);
		return source;
	}
	vi.stubGlobal('EventSource', Object.assign(Source, { CLOSED: 2 }));
	const reload = vi.fn();
	const build = vi.fn(() => true);
	const disconnected = vi.fn();
	const stop = watchLibrary('/w/paper/events', { initial, reload, build, disconnected });
	const close = () => {
		const last = channels[channels.length - 1];
		last.readyState = 2;
		last.dispatchEvent(new Event('error'));
	};
	return { channels, close, stop, reload, build, disconnected };
}

it('502가 이어지면 간격을 늘려 하나씩만 열고 화면을 떠나면 대기 중인 연결도 거둔다', () => {
	const { channels, close, stop, reload } = observe();
	for (const delay of [1, 2, 4, 8, 16, 30, 30]) {
		const count = channels.length;
		close();
		close();
		vi.advanceTimersByTime(delay * 1000 - 1);
		expect(channels).toHaveLength(count);
		vi.advanceTimersByTime(1);
		expect(channels).toHaveLength(count + 1);
	}
	expect(reload).not.toHaveBeenCalled();
	channels.at(-1)?.dispatchEvent(new Event('open'));
	vi.advanceTimersByTime(1000);
	expect(reload).toHaveBeenCalledTimes(1);
	close();
	vi.advanceTimersByTime(1000);
	expect(channels).toHaveLength(9);
	close();
	stop();
	vi.runAllTimers();
	expect(channels).toHaveLength(9);
});

it('자동 재연결·첫 인사에는 한 번만 다시 읽고 이전 연결의 늦은 알림과 해제 뒤 예약은 버린다', () => {
	const { channels, close, stop, reload, build, disconnected } = observe();
	const first = channels[0];
	first.dispatchEvent(new Event('open'));
	first.dispatchEvent(new Event('decks'));
	first.dispatchEvent(new Event('error'));
	vi.advanceTimersByTime(60_000);
	expect(channels).toHaveLength(1);
	expect(reload).not.toHaveBeenCalled();
	first.dispatchEvent(new Event('open'));
	first.dispatchEvent(new MessageEvent('build', { data: '처음' }));
	first.dispatchEvent(new Event('decks'));
	vi.runAllTimers();
	expect(reload).toHaveBeenCalledTimes(1);
	close();
	expect(disconnected).toHaveBeenLastCalledWith(true);
	vi.advanceTimersByTime(1000);
	first.dispatchEvent(new Event('open'));
	first.dispatchEvent(new MessageEvent('build', { data: '늦은 답' }));
	first.dispatchEvent(new Event('library'));
	vi.runAllTimers();
	expect(build).toHaveBeenCalledTimes(1);
	expect(reload).toHaveBeenCalledTimes(1);
	const second = channels[1];
	second.dispatchEvent(new Event('open'));
	expect(disconnected).toHaveBeenLastCalledWith(false);
	second.dispatchEvent(new Event('library'));
	vi.runAllTimers();
	expect(reload).toHaveBeenCalledTimes(2);
	second.dispatchEvent(new Event('library'));
	stop();
	expect(second.close).toHaveBeenCalledTimes(1);
	vi.runAllTimers();
	expect(reload).toHaveBeenCalledTimes(2);
});

it('진단은 파일·칸·규칙·설명을 구별하고 길거나 형식이 틀린 응답은 제한한다', () => {
	const issue = { file: 'library/items/site-x.json', path: '/title', rule: 'missing-field', message: '필수 칸' };
	const message = '자료를 확인하세요.';
	expect(errorMessage({ message, issues: [issue] }, '실패')).toBe(message + '\nlibrary/items/site-x.json#/title [missing-field] 필수 칸');
	expect(errorMessage({ message, issues: [{ ...issue, path: '' }] }, '실패')).toContain('.json [missing-field]');
	expect(errorMessage({ message, issues: Array(10).fill(issue) }, '실패').split('\n').at(-1)).toBe('외 5건');
	expect(errorMessage({ message, issues: [{ file: false }] }, '실패')).toBe(message);
	expect(errorMessage(null, '실패')).toBe('실패');
});
