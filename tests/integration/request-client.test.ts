/** 쓰는 탭의 응답과 독립된 구독으로 실제 서버의 요청 알림과 명령의 답을 받는다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createRequestClient, type RequestState } from '../../src/slices/requests/index.ts';
import { fixture, original, path } from './deck-save-fixture.ts';
import { cli } from './theme-fixture.ts';

/** Node에서도 브라우저와 같은 id·이름·data로 전달한다. HTTP 조각 사이에 프레임이 걸칠 수 있다. */
async function subscribe(origin: string) {
	const response = await fetch(origin + '/events', { signal: AbortSignal.timeout(90_000) });
	const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
	if (!reader || !response.ok) throw new Error('허브 알림을 열지 못했습니다.');
	const received: string[] = [];
	const source = Object.assign(new EventTarget(), { readyState: 1, close: () => reader.cancel() });
	const stream = (async () => {
		let buffer = '';
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			const frames = (buffer + value).split('\n\n');
			buffer = frames.pop() ?? '';
			for (const frame of frames) {
				const event = /^id: (.+)\nevent: (.+)\ndata: (.+)$/.exec(frame);
				if (!event) continue;
				received.push(event[2]);
				source.dispatchEvent(new MessageEvent(event[2], { data: event[3], lastEventId: event[1] }));
			}
		}
	})();
	return { received, source, close: async () => { await source.close(); await stream; } };
}

it('저장 응답을 잃어도 한 파일만 생기고, 열린 다른 탭은 요청 알림으로만 명령의 답을 받는다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const publication = async () => {
		const response = await fetch(hub.url + '/decks.json');
		expect(response.status, hub.output()).toBe(200);
		const { generation, revision } = await response.json();
		expect(generation).toMatch(/^[a-f0-9]{16}$/);
		expect(revision).toEqual(expect.any(String));
		return { generation, revision };
	};
	const before = await publication();
	const events = await subscribe(hub.url);
	repo.close.push(events.close);
	const posts: [string, number][] = [];
	const request: typeof fetch = async (url, init) => {
		const headers = new Headers(init?.headers);
		headers.set('origin', hub.url);
		const response = await fetch(hub.url + url, { ...init, headers });
		if (init?.method === 'POST') {
			posts.push([String(url), response.status]);
			await response.arrayBuffer();
			throw new TypeError('응답 분실');
		}
		return response;
	};
	const states: RequestState[] = [];
	const observer = createRequestClient({ workspace: null, openEvents: () => events.source, request, publish: (state) => states.push(state) });
	const author = createRequestClient({ workspace: null, request, publish: () => {} });
	repo.close.push(async () => { observer.dispose(); author.dispose(); });
	const rows = () => states.at(-1)?.requests;
	observer.start();
	await author.refresh();
	await expect.poll(() => states.at(-1), { timeout: 10_000 }).toMatchObject({ writable: true, loading: false, requests: [] });
	await expect.poll(() => events.received).toContain('decks');
	const offset = events.received.length;
	const draft = { deck: 'book', target: { segment: 'a' }, text: '제목의 띄어쓰기를 확인해 주세요.' };
	expect(await author.create(draft)).toMatchObject({ ok: false, unknown: true });
	await expect.poll(() => rows()?.[0]?.request, { timeout: 10_000 }).toMatchObject({ text: draft.text, status: 'open' });
	const saved = rows()?.[0];
	if (!saved?.id) throw new Error('요청을 찾지 못했습니다.');
	const reply = '제목을 확인했습니다.';
	await cli(hub, repo.root, 0, 'request', 'reply', 'book', saved.id, '--revision', saved.etag.slice(1, -1), '--reply', reply);
	await expect.poll(() => rows()?.[0]?.request, { timeout: 10_000 }).toEqual({ ...saved.request, status: 'done', reply });
	const current = rows()?.[0];
	expect(current?.etag).not.toBe(saved.etag);
	expect(await author.read({ deck: 'book', id: saved.id })).toEqual({ ok: true, request: current?.request, etag: current?.etag });
	expect(await author.update(saved, { status: 'doing' })).toMatchObject({ ok: false, status: 412 });
	expect(posts).toEqual([['/api/requests', 201]]);
	expect(await publication()).toEqual(before);
	expect(events.received.slice(offset)).toEqual(['requests', 'requests']);
	expect(await readFile(join(repo.root, saved.file), 'utf8')).toBe(current?.raw);
	expect(await repo.git('show', 'HEAD:' + path)).toBe(original);
	expect((await repo.git('diff', '--name-only', repo.initial, 'HEAD')).trim()).toBe(saved.file);
	expect((await repo.git('rev-list', '--count', repo.initial + '..HEAD')).trim()).toBe('2');
	expect(await repo.git('status', '--porcelain')).toBe('');
}, 120_000);

it('실험을 인계하고 인수하면 열린 요청 목록의 쓰기 권한이 바뀌고 라이브에는 알리지 않는다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const name = 'paper';
	const api = hub.url + '/api/experiments';
	const headers = { origin: hub.url, 'content-type': 'application/json' };
	async function manage(action: 'create' | 'give' | 'take') {
		const create = action === 'create';
		const current = await fetch(create ? api : api + '?name=' + name);
		expect(current.status, hub.output()).toBe(200);
		const { base } = await current.json();
		const tag = current.headers.get('etag');
		if (!tag) throw new Error('실험 판이 없습니다.');
		const response = await fetch(api, {
			method: 'POST', headers: { ...headers, ...(create ? { 'if-none-match': '*' } : { 'if-match': tag }) },
			body: JSON.stringify({ action, name, ...(create && { base }) })
		});
		expect(response.status, await response.text() + hub.output()).toBe(200);
	}
	await manage('create');
	const work = hub.url + '/w/' + name;
	expect((await fetch(work + '/decks.json')).status, hub.output()).toBe(200);
	const branch = await subscribe(work);
	repo.close.push(branch.close);
	const live = await subscribe(hub.url);
	repo.close.push(live.close);
	await expect.poll(() => live.received).toContain('decks');
	const offset = live.received.length;
	const states: RequestState[] = [];
	const client = createRequestClient({
		workspace: name, openEvents: () => branch.source, publish: (state) => states.push(state),
		request: (url, init) => {
			const requestHeaders = new Headers(init?.headers);
			requestHeaders.set('origin', hub.url);
			return fetch(hub.url + url, { ...init, headers: requestHeaders });
		}
	});
	repo.close.push(async () => client.dispose());
	client.start();
	const latest = () => states.at(-1);
	const wait = { timeout: 10_000 };
	await expect.poll(latest, wait).toMatchObject({ loading: false, writable: true, requests: [] });
	await manage('give');
	await expect.poll(latest, wait).toMatchObject({ error: null, writable: false });
	await manage('take');
	await expect.poll(latest, wait).toMatchObject({ error: null, writable: true });
	const draft = { deck: 'book', target: { segment: 'a' }, text: '첫 제목을 줄여 주세요.' };
	expect(await client.create(draft)).toMatchObject({ ok: true });
	await expect.poll(() => latest()?.requests[0]?.request, wait).toMatchObject({ text: draft.text });
	const row = latest()?.requests[0];
	if (!row) throw new Error('실험 요청이 없습니다.');
	await cli(hub, repo.dir, 0, 'try', name);
	await expect.poll(latest, wait).toMatchObject({ error: null, writable: false, requests: [row] });
	expect(await repo.head()).toBe(repo.initial);
	expect(live.received.slice(offset)).toEqual([]);
}, 120_000);
