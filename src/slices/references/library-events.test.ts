/** 브라우저가 스스로 연결하는 동안에는 구독을 더 열지 않는다. */
import { afterEach, expect, it, vi } from 'vitest';
import { watchHold, watchLibrary } from './library-events.client.ts';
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

const greeting = (type: string, revision: string) =>
	new MessageEvent(type, { data: type, lastEventId: 'greeting:' + revision });

it('조회 뒤에 온 인사와 조회를 기다린 인사가 같은 판이면 다시 읽지 않고 세대는 처리한다', async () => {
	const initial = Promise.withResolvers<string>();
	const { channels: [source], build, reload, stop } = observe(initial.promise);
	source.dispatchEvent(greeting('build', 'same'));
	expect(build).toHaveBeenCalledWith('build');
	initial.resolve('same');
	await vi.runAllTimersAsync();
	source.dispatchEvent(greeting('decks', 'same'));
	await vi.runAllTimersAsync();
	expect(reload).not.toHaveBeenCalled();
	stop();
});

it.each(['before', null, undefined])('첫 조회의 판이 %s이고 구독의 판이 다르면 실패한 빌드만 인사로 와도 다시 읽는다', async (revision) => {
	const { channels: [source], build, reload, stop } = observe(Promise.resolve(revision));
	build.mockReturnValue(false);
	source.dispatchEvent(greeting('build', 'after'));
	await vi.runAllTimersAsync();
	expect(reload).toHaveBeenCalledTimes(1);
	stop();
});

it.each(['decks', 'library', 'build'])('첫 %s 알림이 실제 변경이면 인사나 조회 완료를 기다리지 않는다', async (type) => {
	const initial = Promise.withResolvers<string>();
	const { channels: [source], reload, stop } = observe(initial.promise);
	source.dispatchEvent(new MessageEvent(type, { lastEventId: 'change' }));
	await vi.runAllTimersAsync();
	expect(reload).toHaveBeenCalledTimes(1);
	source.dispatchEvent(greeting('decks', 'after'));
	initial.resolve('before');
	await vi.runAllTimersAsync();
	expect(reload).toHaveBeenCalledTimes(1);
	stop();
});

it('작업 공간의 첫 빌드 실패가 인사를 대신하면 구독 전에 놓친 저장을 한 번 확인한다', async () => {
	const { channels: [source], build, reload, stop } = observe();
	build.mockReturnValue(false);
	source.dispatchEvent(new MessageEvent('build', { lastEventId: 'failed' }));
	await vi.runAllTimersAsync();
	expect(reload).toHaveBeenCalledTimes(1);
	source.dispatchEvent(new MessageEvent('build', { lastEventId: 'failed-again' }));
	await vi.runAllTimersAsync();
	expect(reload).toHaveBeenCalledTimes(1);
	stop();
});

it.each(['재연결', '화면 해제'])('판 대조 중 %s 뒤에 도착한 첫 응답으로 조회를 더 예약하지 않는다', async (action) => {
	const initial = Promise.withResolvers<string>();
	const { channels: [source], reload, stop } = observe(initial.promise);
	source.dispatchEvent(greeting('decks', 'after'));
	if (action === '재연결') {
		source.dispatchEvent(new Event('error'));
		source.dispatchEvent(new Event('open'));
		await vi.runAllTimersAsync();
		source.dispatchEvent(greeting('decks', 'after'));
	} else stop();
	initial.resolve('before');
	await vi.runAllTimersAsync();
	expect(reload).toHaveBeenCalledTimes(action === '재연결' ? 1 : 0);
	stop();
});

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

it('외부 변경으로 잠긴 동안에만 보이는 탭에서 다시 읽고, 앞의 조회가 끝나기 전에는 겹쳐 부르지 않는다', async () => {
	vi.useFakeTimers();
	const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
	const view = Object.assign(new EventTarget(), { setInterval: (work: () => void, every: number) => setInterval(work, every) });
	vi.stubGlobal('document', page);
	vi.stubGlobal('window', view);
	let held = false;
	let answer = Promise.withResolvers<void>();
	const reload = vi.fn(() => answer.promise);
	const stop = watchHold(() => held, reload);
	await vi.advanceTimersByTimeAsync(60_000);
	view.dispatchEvent(new Event('focus'));
	expect(reload).not.toHaveBeenCalled();
	held = true;
	await vi.advanceTimersByTimeAsync(20_000);
	expect(reload).toHaveBeenCalledTimes(1);
	answer.resolve();
	answer = Promise.withResolvers();
	await vi.advanceTimersByTimeAsync(0);
	view.dispatchEvent(new Event('focus'));
	expect(reload).toHaveBeenCalledTimes(2);
	answer.resolve();
	await vi.advanceTimersByTimeAsync(0);
	page.visibilityState = 'hidden';
	await vi.advanceTimersByTimeAsync(20_000);
	expect(reload).toHaveBeenCalledTimes(2);
	page.visibilityState = 'visible';
	page.dispatchEvent(new Event('visibilitychange'));
	expect(reload).toHaveBeenCalledTimes(3);
	stop();
	await vi.advanceTimersByTimeAsync(20_000);
	view.dispatchEvent(new Event('focus'));
	expect(reload).toHaveBeenCalledTimes(3);
});
