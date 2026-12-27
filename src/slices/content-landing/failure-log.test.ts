import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { explainedFailure, logSlowTurn, withFailureLog } from './failure-log.server.ts';

const lines = () => vi.mocked(console.warn).mock.calls.map(([line]) => String(line));

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['performance'] });
	vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const fail = (kind: string, cause: unknown, elapsed = 0) => withFailureLog(kind, async () => {
	vi.advanceTimersByTime(elapsed);
	throw cause;
}).catch((error: unknown) => error);

it('실패의 종류, 걸린 시간과 오류 코드만 남기고 오류는 그대로 다시 던진다', async () => {
	const cause = Object.assign(new Error("EACCES: permission denied, open '/private/content/secret.json'"), {
		code: 'EACCES', path: '/private/content/secret.json'
	});
	expect(await fail('library', cause, 1234)).toBe(cause);
	expect(lines()).toEqual(['[content-landing] failed: library · EACCES · 1234ms']);
});

it('코드 자리에 온 글과 이름은 적지 않는다', async () => {
	await fail('themes', Object.assign(new Error('비밀'), { code: '/private/token' }));
	await fail('themes', Object.assign(new Error('비밀'), { name: '비밀 이름' }));
	await fail('requests', new TypeError("Cannot read properties of undefined (reading 'secret')"));
	await fail('requests', '비밀');
	expect(lines()).toEqual([
		'[content-landing] failed: themes · Error · 0ms',
		'[content-landing] failed: requests · TypeError · 0ms',
		'[content-landing] failed: requests · unknown · 0ms'
	]);
});

it('같은 줄은 1분에 한 번만 남기고 그동안의 횟수를 다음 줄에 싣는다', async () => {
	const cause = () => Object.assign(new Error(), { code: 'ENOSPC' });
	for (let i = 0; i < 4; i++) await fail('save', cause(), 10);
	await fail('review', cause());
	expect(lines()).toHaveLength(2);
	vi.advanceTimersByTime(60_000);
	await fail('save', cause(), 10);
	expect(lines().at(-1)).toBe('[content-landing] failed: save · ENOSPC · 10ms (+3)');
});

it('요청한 쪽이 끊은 조회는 남기지 않는다', async () => {
	const gone = new AbortController();
	gone.abort();
	await fail('library', gone.signal.reason);
	expect(lines()).toEqual([]);
});

it('이유를 따로 적는 거절은 남기지 않고 그대로 다시 던진다', async () => {
	const refusal = explainedFailure('external');
	expect(await fail('autosave', refusal)).toBe(refusal);
	expect(lines()).toEqual([]);
});

it('기다린 시간과 쓴 시간을 더해 5초를 넘긴 쓰기만 단계와 함께 적는다', () => {
	const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
	logSlowTurn('save', 1000, 3999, 'compare 300');
	logSlowTurn('save', 1200.4, 3900, 'compare 300, publish 1500');
	logSlowTurn('land', 0, 60_000, '');
	expect(info.mock.calls).toEqual([
		['[content-landing] slow: save · waited 1200ms · ran 3900ms (compare 300, publish 1500)'],
		['[content-landing] slow: land · waited 0ms · ran 60000ms']
	]);
	expect(lines()).toEqual([]);
});
