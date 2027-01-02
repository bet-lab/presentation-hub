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
		expect(await change(mine.request, 'ink', 'old')).toMatchObject({ ok: false, changed: true });
		expect(mine.puts).toEqual([412]);
		expect(await read()).toEqual({ ...before, title: '다른 탭이 고친 제목' });
		expect(await change(mine.request, 'ink', 'old')).toEqual({ ok: true });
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
		expect(await change(mine.request, 'ink', 'old')).toMatchObject({ ok: false, replaced: true });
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

describe('테마 적용과 복구의 저장 경계', { timeout: 120_000 }, () => {
	it('응답을 잃어도 성공을 단정하지 않는다. 같은 저장 요청과 다른 창의 같은 적용은 두 번째 커밋을 만들지 않는다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const other = tab(hub);
		const lost: typeof fetch = async (url, init) => {
			const result = await other.request(url, init);
			if (init?.method !== 'PUT') return result;
			expect(result.status).toBe(204);
			expect((await other.request(url, init)).status).toBe(412);
			throw new TypeError('응답 유실');
		};
		expect(await change(lost, 'ink', 'old')).toMatchObject({ ok: false, observed: true, message: expect.stringContaining('저장 결과') });
		expect(other.puts).toEqual([204, 412]);
		const mine = tab(hub, async () => {
			expect(await change(other.request, 'old', 'ink')).toEqual({ ok: true });
		});
		expect(await change(mine.request, 'old', 'ink')).toMatchObject({ ok: false, replaced: true });
		expect(mine.puts).toEqual([412]);
		expect((await repo.git('rev-list', '--count', repo.initial + '..HEAD')).trim()).toBe('2');
		expect(await repo.git('status', '--porcelain')).toBe('');
	});

	it('후보를 확인한 뒤 덱 저장 차례 전에 후보가 바뀌면 덱을 고치지 않는다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const other = tab(hub);
		const catalog = await (await other.request('/api/themes')).json();
		const folderTag = catalog.folderTags.find(({ id }: { id: string }) => id === 'ink').tag;
		expect(await change(other.request, 'ink', 'old')).toEqual({ ok: true });
		const mine = tab(hub, async () => {
			const current = await other.request('/api/themes/ink');
			const saved = await other.request('/api/themes/ink', {
				method: 'PUT', headers: { 'content-type': 'application/json', 'if-match': current.headers.get('etag') ?? '' },
				body: JSON.stringify({ status: 'retired' })
			});
			expect(saved.status, await saved.text()).toBe(204);
		});
		const result = await changeDeckTheme({ url: '/api/decks/book', from: 'old', to: 'ink', folderTag }, mine.request);
		expect(result).toMatchObject({ ok: false, staleTheme: true, message: expect.stringContaining('테마가 바뀌었거나') });
		expect(mine.puts).toEqual([409]);
		expect(JSON.parse(await repo.git('show', 'HEAD:' + path)).theme).toBe('old');
	});

	it('덱 저장 직전 다른 커밋이 먼저 들어오면 그 커밋을 지키고 성공을 알리지 않는다', async () => {
		const repo = await fixture();
		const external = (await repo.git('commit-tree', 'HEAD^{tree}', '-p', repo.initial, '-m', '외부 저장')).trim();
		// 일회용 허브의 실제 ref 교체 직전에만 다른 작성자의 커밋을 올린다.
		const hook = `
			import child from 'node:child_process';
			import { syncBuiltinESMExports } from 'node:module';
			process.env.HUB_TEST_DIRECT_GIT = '1';
			let once = true;
			child.execFile = new Proxy(child.execFile, {
				apply(run, self, input) {
					const [file, args, options] = input;
					if (once && file === 'git' && args.includes('update-ref') && args.includes('refs/heads/main')) {
						once = false;
						child.execFileSync(file, ['update-ref', 'refs/heads/main', '${external}', '${repo.initial}'], { cwd: options.cwd });
					}
					return Reflect.apply(run, self, input);
				}
			});
			syncBuiltinESMExports();
		`;
		const hub = await repo.start(repo.root, ['--import', 'data:text/javascript,' + encodeURIComponent(hook)]);
		const mine = tab(hub);
		expect(await change(mine.request, 'ink', 'old')).toMatchObject({ ok: false });
		expect(await repo.head()).toBe(external);
		expect(JSON.parse(await readFile(join(repo.root, path), 'utf8')).theme).toBe('ink');
		expect(await repo.git('status', '--porcelain')).toBe('');
	});
});

it('적용 뒤 늘어난 장과 글자 설정은 남기고, 복구 도중 고친 노트에는 새 태그를 받아야 한다', { timeout: 120_000 }, async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const other = tab(hub);
	expect(await change(other.request, 'ink', 'old')).toEqual({ ok: true });
	const read = async () => JSON.parse(await readFile(join(repo.root, path), 'utf8'));
	const applied = await read();
	const added = { ...applied.segments[0], id: 'second', notes: '새 장' };
	await rewrite(other.request, (deck) => ({
		...deck, language: 'ko', type: { scale: 1.1 }, segments: [...applied.segments, added]
	}));
	const mine = tab(hub, () => rewrite(other.request, (deck) => ({
		...deck, segments: [...applied.segments, { ...added, notes: '나중에 고친 노트' }]
	})));
	const undo = () => changeDeckTheme({
		url: '/api/decks/book', target: { id: 'book' }, from: 'old', to: 'ink'
	}, mine.request);
	expect(await undo()).toMatchObject({ ok: false, changed: true });
	expect(mine.puts).toEqual([412]);
	const changed = await read();
	expect(changed.segments[1].notes).toBe('나중에 고친 노트');
	expect(changed.theme).toBe('old');
	expect(await undo()).toEqual({ ok: true });
	expect(await read()).toEqual({ ...changed, theme: 'ink' });
});
