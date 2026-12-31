/** 구독할 때의 인사 때문에 첫 응답을 버리고 같은 목록을 두 번 읽지 않는다. 첫 조회와 구독 사이의 변경은 놓치지 않는다. */
import { afterEach, expect, it, vi } from 'vitest';
import { showThemes } from './compare-harness.svelte.ts';
import { legacyTheme } from './theme.wire.ts';

afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function listing(name: string, revision?: string) {
	return Response.json({
		themes: [{ ...legacyTheme('paper'), name }], reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [], writable: true, held: false
	}, { headers: revision ? { 'X-Hub-Event-Revision': revision } : {} });
}

function screen(answers: (() => Response)[]) {
	const reads: string[] = [];
	vi.stubGlobal('fetch', async (url: string) => {
		reads.push(url);
		if (url === '/api/themes') {
			const answer = answers.shift();
			if (!answer) throw new Error('준비한 응답보다 많이 읽었습니다.');
			return answer();
		}
		if (url === '/decks.json') return Response.json({ decks: [] });
		return Response.json({}, { status: 404 });
	});
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('EventSource', { CLOSED: 2 });
	const source = Object.assign(new EventTarget(), { readyState: 1, close: vi.fn() });
	const idle = { base: null, remote: null, draft: null, editable: false, saving: false, saved: false, failure: '', readError: '' };
	const nothing = async () => {};
	const { target, close } = showThemes({
		eventsUrl: '/events', query: '', move: nothing, refresh: nothing, pending: false,
		generation: { id: 'one', scenes: [], themeErrors: [], themeStyles: {} },
		openEditor: () => ({ ...idle, change: vi.fn(), discard: vi.fn(), refresh: nothing, reload: nothing, submit: nothing }),
		keepDrafts: vi.fn(), openEvents: () => source, watchPicture: () => () => {}, format: () => null, readDirectory: () => null
	});
	return {
		target, close,
		count: (url: string) => reads.filter((read) => read === url).length,
		send: (type: string, id: string, data: unknown = {}) =>
			source.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data), lastEventId: id })),
		open: () => source.dispatchEvent(new Event('open')),
		drop: () => source.dispatchEvent(new Event('error'))
	};
}

/** 라이브에 붙을 때의 차례다. 인사는 지금 세대와 덱의 판을 알린다. */
function connect({ open, send }: ReturnType<typeof screen>, revision: string) {
	open();
	send('subscribed', 'greeting:' + revision);
	send('build', 'greeting:' + revision, { ok: true, generation: 'one' });
	send('decks', 'greeting:' + revision, { revision: 'deck' });
}

it.each<[string, () => Response, number]>([
	['같은 판이면 한 번만 읽는다', () => listing('종이', 'now'), 1],
	['판이 다르면 그 사이의 변경을 다시 읽는다', () => listing('종이', 'before'), 2],
	['판을 싣지 않은 답이면 다시 읽는다', () => listing('종이'), 2],
	['첫 조회가 실패했으면 다시 읽는다', () => Response.json({}, { status: 503, headers: { 'X-Hub-Event-Revision': 'now' } }), 2]
])('구독한 때와 첫 조회가 %s', async (_, first, reads) => {
	for (const early of [true, false]) {
		const page = screen([first, () => listing('새 종이', 'now')]);
		if (!early) await settle();
		connect(page, 'now');
		await settle();
		expect(['/api/themes', '/api/library', '/decks.json', '/themes/specimen/stops'].map(page.count)).toEqual([reads, reads, reads, reads]);
		expect(page.target.textContent).toContain(reads === 1 ? '종이' : '새 종이');
		await page.close();
	}
});

it('구독한 뒤의 실제 변경과 새 세대, 끊겼다가 다시 붙은 연결에서는 다시 읽는다', async () => {
	const page = screen(Array.from({ length: 6 }, (_, i) => () => listing('종이 ' + i, 'now')));
	connect(page, 'now');
	await settle();
	expect(page.count('/api/themes')).toBe(1);
	page.send('decks', 'one', { revision: 'next' });
	await settle();
	expect(page.count('/api/themes')).toBe(2);
	page.send('library', 'two');
	await settle();
	expect(page.count('/api/themes')).toBe(3);
	page.send('build', 'three', { ok: true, generation: 'one' });
	await settle();
	expect(page.count('/api/themes')).toBe(4);
	page.drop();
	// 끊긴 사이의 변경은 다시 붙을 때 한 번에 읽는다. 뒤따르는 인사로는 더 읽지 않는다.
	connect(page, 'now');
	await settle();
	expect(page.count('/api/themes')).toBe(5);
	page.send('build', 'greeting:now', { ok: true, generation: 'two' });
	await settle();
	expect(page.count('/api/themes')).toBe(6);
	await page.close();
});
