import { afterEach, expect, it, vi } from 'vitest';
import { comparisonSession } from './comparison.svelte.ts';

afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

it('다시 읽는 동안 다른 조회가 겹치면 새 목록을 받은 뒤에 끝난다', async () => {
	const answers: ((theme: string) => void)[] = [];
	vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => {
		answers.push((theme) => resolve(Response.json({
			themes: [], reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [{ id: 'rules', theme }], writable: true, held: false
		})));
	}));
	const session = comparisonSession('/api/themes', () => { throw new Error('편집기를 열지 않는다'); });
	const seen: (string | undefined)[] = [];
	const first = session.refresh().then(() => { seen.push(session.catalog?.decks[0]?.theme); });
	const second = session.refresh();
	answers[0]?.('ink');
	await settle();
	expect(seen).toEqual([]);
	answers[1]?.('night');
	await Promise.all([first, second]);
	expect(seen).toEqual(['night']);
	session.stop();
});

it('겹친 조회 중 최신 조회가 먼저 끝나면 옛 요청이 남아 있어도 refreshing을 해제하고, 더 새 요청은 옛 요청 완료로 풀리지 않는다', async () => {
	const answers: ((theme: string) => void)[] = [];
	vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => {
		answers.push((theme) => resolve(Response.json({
			themes: [], reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [{ id: 'rules', theme }], writable: true, held: false
		})));
	}));
	const session = comparisonSession('/api/themes', () => { throw new Error('편집기를 열지 않는다'); });
	expect(session.refreshing).toBe(false);

	const first = session.refresh();
	const second = session.refresh();
	expect(session.refreshing).toBe(true);

	// 두 번째(최신) 요청이 먼저 끝나면 첫 번째(옛) 요청이 아직 미완료여도 refreshing이 false로 풀린다
	answers[1]?.('night');
	await second;
	expect(session.refreshing).toBe(false);
	expect(session.catalog?.decks[0]?.theme).toBe('night');

	// 세 번째 요청이 진행 중일 때 뒤늦게 끝난 첫 번째 요청은 refreshing을 풀거나 값을 덮어쓰지 않는다
	const third = session.refresh();
	expect(session.refreshing).toBe(true);
	answers[0]?.('stale');
	await settle();
	expect(session.refreshing).toBe(true);
	expect(session.catalog?.decks[0]?.theme).toBe('night');

	answers[2]?.('paper');
	await Promise.all([first, third]);
	expect(session.refreshing).toBe(false);
	expect(session.catalog?.decks[0]?.theme).toBe('paper');
	session.stop();
});
