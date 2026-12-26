/** 테마 화면의 「이 덱에 쓰기」를 빌드한 허브와 실제 Git으로 왕복한다. 두 탭이 함께 고쳐도 서로의 편집을 지우지 않는다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { changeDeckTheme } from '../../src/slices/themes/deck-theme.client.ts';
import type { Hub } from '../helpers/hub.ts';
import { fixture } from './theme-fixture.ts';

const path = 'decks/book/deck.json';
const change = (request: typeof fetch, from: string, to: string) => changeDeckTheme({ url: '/api/decks/book', from, to }, request);

/** 브라우저가 붙이는 절대 주소와 출처를 채운다. before 는 첫 PUT 이 나가기 직전에 다른 탭이 하는 일이다. */
function tab(hub: Hub, before?: () => Promise<void>) {
	const puts: number[] = [];
	let other = before;
	const request: typeof fetch = async (url, init) => {
		const headers = new Headers(init?.headers);
		headers.set('origin', hub.url);
		if (init?.method === 'PUT') {
			const first = other;
			other = undefined;
			await first?.();
		}
		const response = await fetch(new URL(String(url), hub.url), { ...init, headers });
		if (init?.method === 'PUT') puts.push(response.status);
		return response;
	};
	return { request, puts };
}

async function rewrite(request: typeof fetch, edit: (deck: Record<string, unknown>) => object) {
	const current = await request('/api/decks/book');
	const saved = await request('/api/decks/book', {
		method: 'PUT', body: JSON.stringify(edit(await current.json())),
		headers: { 'content-type': 'application/json', 'if-match': current.headers.get('etag') ?? '', 'x-deck-operations': 'setDeck' }
	});
	expect(saved.status, await saved.text()).toBe(204);
}

describe('덱의 테마 바꾸기', { timeout: 120_000 }, () => {
	it('덱 파일의 테마 한 칸만 커밋하고, 다른 탭이 먼저 고친 제목을 남기고, 되돌리면 테마만 돌아온다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const read = async () => JSON.parse(await readFile(join(repo.root, path), 'utf8'));
		const before = await read();

		const other = tab(hub);
		const mine = tab(hub, () => rewrite(other.request, (deck) => ({ ...deck, title: '다른 탭이 고친 제목' })));
		expect(await change(mine.request, 'ink', 'old')).toEqual({ ok: true });
		expect(mine.puts).toEqual([412, 204]);
		expect(await read()).toEqual({ ...before, title: '다른 탭이 고친 제목', theme: 'old' });
		expect((await repo.git('diff', '--name-only', 'HEAD^', 'HEAD')).trim()).toBe(path);
		expect((await repo.git('rev-list', '--count', repo.initial + '..HEAD')).trim()).toBe('2');

		expect(await change(tab(hub).request, 'old', 'ink')).toEqual({ ok: true });
		expect(await read()).toEqual({ ...before, title: '다른 탭이 고친 제목' });
		expect(await repo.git('status', '--porcelain')).toBe('');
	});

	it('다른 탭이 먼저 바꾼 테마와 없는 테마, 다른 출처의 요청은 덱을 바꾸지 않는다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const other = tab(hub);
		const mine = tab(hub, () => rewrite(other.request, (deck) => ({ ...deck, theme: 'default' })));
		expect(await change(mine.request, 'ink', 'old')).toMatchObject({ ok: false, message: expect.stringContaining('다른 곳에서 이 덱의 테마를 바꿨습니다') });
		expect(mine.puts).toEqual([412]);
		const head = await repo.head();

		const missing = tab(hub);
		expect(await change(missing.request, 'default', 'gone')).toMatchObject({ ok: false });
		expect(missing.puts).toEqual([422]);
		const stranger: typeof fetch = (url, init) => fetch(new URL(String(url), hub.url), {
			...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), origin: 'http://127.0.0.1:1' }
		});
		expect(await change(stranger, 'default', 'old')).toMatchObject({ ok: false });
		expect(await repo.head()).toBe(head);
		expect(JSON.parse(await readFile(join(repo.root, path), 'utf8')).theme).toBe('default');
	});
});
