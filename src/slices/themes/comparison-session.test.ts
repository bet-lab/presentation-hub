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
