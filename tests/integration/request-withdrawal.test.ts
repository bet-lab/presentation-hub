/** 요청을 거두고 되돌리고 다시 여는 길을 빌드한 허브와 실제 Git, 에이전트가 쓰는 hub 명령으로 대조한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { experiment } from './deck-save-fixture.ts';
import { cli, fixture } from './theme-fixture.ts';

const draft = { deck: 'book', text: '이 문단을 줄여 주세요.', target: { segment: 'first' } };
const etag = (raw: string) => '"' + createHash('sha256').update(raw).digest('hex') + '"';

/** 한 탭이 보내는 요청이다. 태그를 주지 않으면 조건 없이 보낸다. */
function send(hub: Hub, method: string, path: string, body?: object, tag?: string, headers: Record<string, string> = {}) {
	return fetch(hub.url + path, {
		method, body: body && JSON.stringify(body),
		headers: { origin: hub.url, 'content-type': 'application/json', ...(tag && { 'if-match': tag }), ...headers }
	});
}
const restore = (hub: Hub, path: string, undelete: string) => send(hub, 'POST', path, { undelete }, undefined, { 'if-none-match': '*' });

async function opened(hub: Hub, root: string, api = '/api/requests') {
	const response = await send(hub, 'POST', api, draft);
	expect(response.status, hub.output()).toBe(201);
	const { id }: { id: string } = await response.json();
	const file = 'decks/book/requests/' + id + '.json';
	const raw = () => readFile(join(root, file), 'utf8');
	return { id, file, path: api + '/decks/book/' + id, raw, tag: etag(await raw()) };
}

async function listed(hub: Hub, api = '/api/requests') {
	const { requests }: { requests: { id: string; request: { status: string } }[] } = await (await fetch(hub.url + api)).json();
	return requests.map(({ id, request }) => [id, request.status]);
}

/** 연 뒤에 온 요청 알림의 수를 센다. */
async function listen(hub: Hub, route: string) {
	const stream = await fetch(hub.url + route, { signal: AbortSignal.timeout(140_000) });
	const reader = stream.body?.getReader();
	if (!reader) throw new Error('알림을 열 수 없습니다.');
	let received = '';
	void (async () => {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			received += new TextDecoder().decode(value);
		}
	})().catch(() => undefined);
	return { count: () => received.split('event: requests\n').length - 1, close: () => reader.cancel() };
}

describe('요청 거두기와 다시 열기', { timeout: 150_000 }, () => {
	it.each([['라이브', false], ['허브가 맡은 실험', true]])('%s에서 열린 요청 파일만 지우고, 그 커밋을 지목하면 바이트까지 되돌린다', async (_, branch) => {
		const repo = await fixture();
		const root = branch ? (await experiment(repo.root)).root : repo.root;
		const git = gitIn(root);
		const hub = await repo.start();
		const [api, events] = branch ? ['/api/w/paper/requests', '/w/paper/events'] : ['/api/requests', '/events'];
		// 실험의 알림은 그 작업 공간을 연 뒤에 들을 수 있다.
		if (branch) expect((await fetch(hub.url + '/w/paper/decks.json')).status, hub.output()).toBe(200);
		const row = await opened(hub, root, api);
		const raw = await row.raw();
		const before = (await git('rev-parse', 'HEAD')).trim();
		const heard = await listen(hub, events);
		try {
			const response = await send(hub, 'DELETE', row.path, undefined, row.tag, { 'x-hub-request-undo': 'watch' });
			expect(response.status, hub.output()).toBe(200);
			const { commit }: { commit: string } = await response.json();
			expect((await git('rev-parse', 'HEAD')).trim()).toBe(commit);
			expect((await git('log', '--format=%s', before + '..HEAD')).trim()).toBe('요청 거두기 ' + row.id);
			expect((await git('diff', '--name-status', before, 'HEAD')).trim()).toBe('D\t' + row.file);
			expect(await git('status', '--porcelain')).toBe('');
			expect(existsSync(join(root, 'decks/book/requests'))).toBe(false);
			expect(await listed(hub, api)).toEqual([]);
			await expect.poll(heard.count, { timeout: 30_000 }).toBeGreaterThan(0);

			// 알림이 떠 있는 동안에만 지운 요청의 조회에 표시한다. 대기를 끝내도 복원 권한과 파일은 그대로다.
			const mark = async () => (await fetch(hub.url + row.path)).headers.get('x-hub-request-undo');
			const keep = { 'if-none-match': '*', 'x-hub-request-undo': 'open' };
			const body = { toast: commit };
			expect(response.headers.get('x-hub-request-undo')).toBe('open');
			expect(await mark()).toBe('open');
			expect((await send(hub, 'POST', row.path, body, undefined, { ...keep, origin: 'https://example.test' })).status).toBe(403);
			expect((await send(hub, 'POST', row.path, body, undefined, { 'x-hub-request-undo': 'open' })).status).toBe(428);
			expect((await send(hub, 'POST', row.path, { undelete: commit }, undefined, keep)).status).toBe(400);
			expect((await send(hub, 'POST', row.path, { toast: before }, undefined, keep)).status).toBe(410);
			expect((await send(hub, 'POST', row.path, body, undefined, keep)).status).toBe(204);
			if (branch) {
				expect((await send(hub, 'POST', row.path, body, undefined, { ...keep, 'x-hub-request-undo': 'closed' })).status).toBe(204);
				expect(await mark()).toBeNull();
				expect((await send(hub, 'POST', row.path, body, undefined, keep)).status).toBe(410);
			}
			expect((await git('rev-parse', 'HEAD')).trim()).toBe(commit);
			expect(await listed(hub, api)).toEqual([]);
			const back = await restore(hub, row.path, commit);
			expect((await send(hub, 'POST', row.path, body, undefined, keep)).status).toBe(410);
			expect(back.status, hub.output()).toBe(201);
			expect(back.headers.get('etag')).toBe(row.tag);
			expect(await row.raw()).toBe(raw);
			expect((await git('diff', '--name-status', before, 'HEAD')).trim()).toBe('');
			expect((await git('log', '-1', '--format=%s')).trim()).toBe('요청 거두기 되돌리기 ' + row.id);
			expect(await listed(hub, api)).toEqual([[row.id, 'open']]);
			expect((await restore(hub, row.path, commit)).status).toBe(412);
		} finally {
			await heard.close();
		}
	});

	it('조건과 출처가 없거나 시작한 요청이면 거두지 않고, 다른 커밋으로는 되돌리지 않는다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const row = await opened(hub, repo.root);
		const added = await repo.head();
		expect((await send(hub, 'DELETE', row.path)).status).toBe(428);
		expect((await send(hub, 'DELETE', row.path, undefined, etag('다른 글'))).status).toBe(412);
		expect((await send(hub, 'DELETE', row.path, undefined, row.tag, { origin: 'http://example.test' })).status).toBe(403);
		expect((await send(hub, 'POST', row.path, { undelete: added })).status).toBe(428);
		expect((await restore(hub, row.path, added)).status).toBe(400);
		expect((await restore(hub, row.path, '--all')).status).toBe(400);
		expect(await repo.head()).toBe(added);
		await cli(hub, repo.root, 0, 'request', 'reply', 'book', row.id, '--status', 'doing');
		const refused = await send(hub, 'DELETE', row.path, undefined, etag(await row.raw()));
		expect([refused.status, await refused.json()]).toEqual([409, { message: '열린 요청만 거둘 수 있습니다.' }]);
		expect(await listed(hub)).toEqual([[row.id, 'doing']]);
	});

	it('열린 요청의 글만 고치고 id와 시각, 대상을 지킨다. 지운 번호의 자리는 빼고, 에이전트가 받았으면 고치지 않는다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const marks = [1, 2].map((n) => ({ n, region: { x: 10 * n, y: 20, w: 30, h: 40 } }));
		const made = await send(hub, 'POST', '/api/requests', { ...draft, text: '①을 ②에 맞춰 주세요.', target: { segment: 'first', marks } });
		expect(made.status, hub.output()).toBe(201);
		const before: { id: string; at: string } = await made.json();
		const path = '/api/requests/decks/book/' + before.id;
		const tag = made.headers.get('etag') ?? '';
		const edit = (text: string, at = tag) => send(hub, 'PUT', path, { text }, at);

		expect((await send(hub, 'PUT', path, { text: '조건 없음' })).status).toBe(428);
		expect((await edit('오래된 판', etag('다른 글'))).status).toBe(412);
		expect((await edit('  ')).status).toBe(422);
		const head = await repo.head();
		const same = await edit('①을 ②에 맞춰 주세요.');
		expect([same.status, await repo.head()]).toEqual([200, head]);

		const saved = await edit('②만 키워 주세요.');
		expect(saved.status, hub.output()).toBe(200);
		expect(await saved.json()).toEqual({ ...before, text: '②만 키워 주세요.', target: { segment: 'first', marks: [marks[1]] } });
		expect((await gitIn(repo.root)('log', '--format=%s', head + '..HEAD')).trim()).toBe('요청 글 수정 ' + before.id);
		expect((await edit('두 번째 창에서 고침')).status).toBe(412);

		// 처음과 똑같은 글로 되돌려도 지운 번호의 자리는 돌아오지 않는다. 앞서 읽은 자리로 고치지 않게 받을 때 글과 자리를 다시 보인다
		expect((await edit('①을 ②에 맞춰 주세요.', saved.headers.get('etag') ?? '')).status).toBe(200);
		const reply = (code: number, ...rest: string[]) => cli(hub, repo.root, code, 'request', 'reply', 'book', before.id, ...rest);
		const taken = await reply(0, '--status', 'doing');
		expect(taken).toContain('①을 ②에 맞춰 주세요.');
		expect(taken).toContain('② 영역');
		expect(taken).not.toContain('① 영역');
		const doing = await fetch(hub.url + path);
		const refused = await edit('늦게 고침', doing.headers.get('etag') ?? '');
		expect([refused.status, await refused.json()]).toMatchObject([422, { issues: [{ rule: 'request-edit' }] }]);
		expect(await (await fetch(hub.url + path)).text()).toBe(await doing.text());

		// 남이 받은 요청을 또 받지 않고, 먼저 온 답을 지우며 받지도 않는다
		expect(await reply(1, '--status', 'doing')).toContain('이미 진행 중인 요청이라');
		await reply(0, '--revision', doing.headers.get('etag')!.slice(1, -1), '--reply', '맞췄습니다.');
		const answered = await (await fetch(hub.url + path)).text();
		expect(await reply(1, '--status', 'doing')).toContain('이미 답한 요청이라');
		expect(await (await fetch(hub.url + path)).text()).toBe(answered);
	});

	it('발표자 메모처럼 글에 번호가 없는 요청은 글을 고쳐도 가리킨 자리를 지킨다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const target = { segment: 'first', marks: [{ n: 1, region: { x: 10, y: 20, w: 30, h: 40 }, object: { name: '제목', from: '/title' } }] };
		const made = await send(hub, 'POST', '/api/requests', { ...draft, text: '이 제목 너무 큼', target });
		expect(made.status, hub.output()).toBe(201);
		const before: { id: string } = await made.json();
		const path = '/api/requests/decks/book/' + before.id;
		const saved = await send(hub, 'PUT', path, { text: '이 제목이 너무 큼' }, made.headers.get('etag') ?? '');
		expect([saved.status, await saved.json()]).toEqual([200, { ...before, text: '이 제목이 너무 큼', target }]);
	});

	it('거둔 요청은 에이전트의 목록에서 사라지고 답을 받지 않으며, 그 덱은 그대로 지울 수 있다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const row = await opened(hub, repo.root);
		expect(await cli(hub, repo.root, 0, 'request', 'list')).toContain(row.id + ' · 열림 · book');
		// 에이전트가 요청을 읽은 뒤에 사람이 거둔 차례다.
		const withdrawn = await send(hub, 'DELETE', row.path, undefined, row.tag);
		const { commit }: { commit: string } = await withdrawn.json();
		expect(await cli(hub, repo.root, 0, 'request', 'list', '--all')).toBe('요청이 없습니다.\n');
		expect(await cli(hub, repo.root, 1, 'request', 'show', row.id)).toContain('요청자가 거두었을 수 있습니다.');
		expect(await cli(hub, repo.root, 1, 'request', 'reply', 'book', row.id, '--reply', '줄였습니다.')).toMatch(/404.*요청자가 거두었을 수 있습니다/);
		expect(await repo.head()).toBe(commit);

		const deck = await fetch(hub.url + '/api/decks/book', { method: 'HEAD' });
		const removed = await send(hub, 'DELETE', '/api/decks/book', undefined, deck.headers.get('etag') ?? '');
		expect(removed.status, await removed.text() + hub.output()).toBe(200);
		const late = await restore(hub, row.path, commit);
		expect([late.status, await late.json()]).toEqual([409, { message: '요청을 남긴 덱이 없어 되돌리지 못했습니다.' }]);
		expect(existsSync(join(repo.root, 'decks/book'))).toBe(false);
	});

	it('요청 폴더에 Git이 무시하는 다른 파일이 있으면 마지막 요청을 거두어도 폴더와 그 파일을 남긴다', async () => {
		const repo = await fixture();
		await writeFile(join(repo.root, '.git/info/exclude'), '*.local\n');
		const hub = await repo.start();
		const row = await opened(hub, repo.root);
		const memo = join(repo.root, 'decks/book/requests/memo.local');
		await writeFile(memo, '메모');
		expect((await send(hub, 'DELETE', row.path, undefined, row.tag)).status, hub.output()).toBe(200);
		expect(await readFile(memo, 'utf8')).toBe('메모');
	});

	it('두 탭과 에이전트가 같은 판에서 겹치면 먼저 닿은 하나만 저장하고 나머지는 아무것도 쓰지 않는다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const reply = { status: 'done', reply: '줄였습니다.' };
		const commits = async (from: string) => Number((await repo.git('rev-list', '--count', from + '..HEAD')).trim());
		// 거두기가 먼저면 답은 갈 곳이 없고, 답이 먼저면 거두지 않는다.
		const row = await opened(hub, repo.root);
		let before = await repo.head();
		const [withdrawn, answered] = await Promise.all([send(hub, 'DELETE', row.path, undefined, row.tag), send(hub, 'PUT', row.path, reply, row.tag)]);
		expect([[200, 404], [412, 200]]).toContainEqual([withdrawn.status, answered.status]);
		expect(await commits(before)).toBe(1);
		expect(existsSync(join(repo.root, row.file))).toBe(answered.ok);

		// 두 탭이 저마다 다시 연다. 한쪽 글만 이어지고, 진 쪽은 412를 받아 자기 글을 그대로 갖는다.
		const pin = await opened(hub, repo.root);
		expect((await send(hub, 'PUT', pin.path, reply, pin.tag)).status).toBe(200);
		const done = etag(await pin.raw());
		before = await repo.head();
		const asks = ['왼쪽도요.', '오른쪽도요.'];
		const both = await Promise.all(asks.map((more) => send(hub, 'PUT', pin.path, { status: 'open', more }, done)));
		expect(both.map(({ status }) => status).sort(), hub.output()).toEqual([200, 412]);
		const kept = asks[both.findIndex(({ ok }) => ok)];
		const reopened = JSON.parse(await pin.raw());
		expect(reopened).toMatchObject({
			id: pin.id, target: draft.target, status: 'open', text: `${draft.text}\n\n[이전 답]\n줄였습니다.\n\n[더 필요한 점]\n${kept}`
		});
		expect(reopened).not.toHaveProperty('reply');
		expect(await commits(before)).toBe(1);
		expect((await repo.git('log', '-1', '--format=%s')).trim()).toBe('요청 다시 열기 ' + pin.id);

		// 에이전트는 다시 연 요청을 이번에 더 필요한 점으로 읽고, 답하면 지나온 글이 남는다.
		const line = (await cli(hub, repo.root, 0, 'request', 'list')).split('\n').find((text) => text.startsWith(pin.id));
		expect(line).toMatch(/ · 다시 열림 · book · /);
		expect(line?.endsWith(' · ' + kept)).toBe(true);
		await cli(hub, repo.root, 0, 'request', 'reply', 'book', pin.id, '--revision', etag(await pin.raw()).slice(1, -1), '--reply', '마저 줄였습니다.');
		expect(JSON.parse(await pin.raw())).toEqual({ ...reopened, status: 'done', reply: '마저 줄였습니다.' });

		// 빈 글이나 다른 상태로는 잇지 않는다.
		const last = etag(await pin.raw());
		expect((await send(hub, 'PUT', pin.path, { status: 'open', more: ' ' }, last)).status).toBe(422);
		expect((await send(hub, 'PUT', pin.path, { status: 'doing', more: '더' }, last)).status).toBe(422);
		expect(etag(await pin.raw())).toBe(last);
	});
});
