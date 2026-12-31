/** 두 덱을 함께 바꾸는 요청이 커밋 하나로 끝나거나 아무것도 남기지 않는지 빌드한 허브와 실제 Git으로 대조한다. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sceneMeta } from '@presentation-hub/scene-kit/core';
import { describe, expect, it, vi } from 'vitest';
import title from '../../src/scenes/title/scene.ts';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { listWorkspaces, readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { article, book, experiment, fixture, format, interrupt, path } from './deck-save-fixture.ts';
import { post } from './theme-fixture.ts';

const other = 'decks/article/deck.json';
const live = '/api/decks/';
const paper = '/api/w/paper/decks/';
const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const segment = (id: string) => ({ ...book.segments[0], id, props: { title: id } });

type Pair = { from: DeckJson; to: DeckJson };
/** 원본의 b와 c를 받는 덱의 끝으로 옮긴다. */
const before: Pair = {
	from: { ...book, segments: ['a', 'b', 'c'].map(segment) },
	to: { ...article, title: '글', segments: ['x'].map(segment) }
};
const after: Pair = {
	from: { ...before.from, segments: ['a'].map(segment) },
	to: { ...before.to, segments: ['x', 'y', 'z'].map(segment) }
};

async function stocked() {
	const repo = await fixture();
	await writeFile(join(repo.root, path), format(before.from));
	await writeFile(join(repo.root, other), format(before.to));
	await repo.git('commit', '-qam', '옮길 구간');
	return { ...repo, initial: await repo.head() };
}

const body = (next: Pair, now = before, undo = false) => ({
	to: { id: 'article', etag: tagOf(format(now.to)) }, count: 2, undo, from: next.from, deck: next.to
});

function request(origin: string, payload: object | string, tag: string | null, headers: Record<string, string> = {}) {
	return {
		method: 'POST', body: typeof payload === 'string' ? payload : JSON.stringify(payload),
		headers: { origin, 'content-type': 'application/json', ...(tag && { 'if-match': tag }), ...headers }
	};
}

function move(hub: Hub, payload: object, now = before, base = live) {
	return fetch(hub.url + base + 'book/move', request(hub.url, payload, tagOf(format(now.from))));
}

/** 브랜치와 작업 폴더, 디스크의 두 파일을 함께 읽는다. */
async function state(root: string) {
	const git = gitIn(root);
	return {
		head: (await git('rev-parse', 'HEAD')).trim(), status: await git('status', '--porcelain'),
		from: readFileSync(join(root, path), 'utf8'), to: readFileSync(join(root, other), 'utf8')
	};
}

const files = (pair: Pair) => ({ status: '', from: format(pair.from), to: format(pair.to) });

describe('빌드한 허브의 이동', { timeout: 150_000 }, () => {
	it.each([['라이브', live], ['허브가 맡은 실험', paper]])('%s에서 옮기고 되돌리면 커밋이 하나씩이고 두 파일이 처음 바이트다', async (_, base) => {
		const repo = await stocked();
		const root = base === paper ? (await experiment(repo.root)).root : repo.root;
		const git = gitIn(root);
		const hub = await repo.start();
		expect((await fetch(hub.url + '/decks.json')).status, hub.output()).toBe(200);
		const start = await state(root);
		const step = async (next: Pair, now: Pair, undo: boolean) => {
			const parent = (await state(root)).head;
			const response = await move(hub, body(next, now, undo), now, base);
			const text = await response.text();
			expect(response.status, text + hub.output()).toBe(200);
			expect(response.headers.get('cache-control')).toBe('no-store');
			const found = await state(root);
			expect(found).toMatchObject(files(next));
			expect(JSON.parse(text)).toEqual({
				commit: found.head, from: { etag: tagOf(format(next.from)) }, to: { etag: tagOf(format(next.to)) }
			});
			expect((await git('rev-parse', 'HEAD^')).trim()).toBe(parent);
			expect((await git('diff', '--name-status', 'HEAD^', 'HEAD')).trim().split('\n')).toEqual(['M\t' + other, 'M\t' + path]);
		};
		await step(after, before, false);
		for (const [id, deck] of [['book', after.from], ['article', after.to]] as const) {
			const read = await fetch(hub.url + base + id);
			expect([read.headers.get('etag'), await read.text()]).toEqual([tagOf(format(deck)), format(deck)]);
		}
		await step(before, after, true);
		expect(await state(root)).toMatchObject({ from: start.from, to: start.to });
		expect((await git('log', '-2', '--format=%s')).trim().split('\n')).toEqual([
			'덱 book 구간 2개 이동 되돌리기 (받은 덱 article)', '덱 book 구간 2개 이동 (받은 덱 article)'
		]);
		if (base !== paper) return;
		expect(await repo.head()).toBe(repo.initial);
		expect(await (await post(hub, 'experiment', { action: 'try', name: 'paper' })).json()).toMatchObject({ owner: 'files' });
		const handed = await state(root);
		expect((await move(hub, body(after), before, base)).status).toBe(403);
		expect(await state(root)).toEqual(handed);
	});

	it('저마다 한도 안인 두 덱은 본문이 512 KiB를 넘어도 옮기고, 한 덱이 한도를 넘으면 그대로 둔다', async () => {
		const repo = await stocked();
		const hub = await repo.start(undefined, { BODY_SIZE_LIMIT: '2105344' });
		expect((await fetch(hub.url + '/decks.json')).status, hub.output()).toBe(200);
		const start = await state(repo.root);
		const long = (deck: DeckJson, bytes: number) => ({
			...deck, segments: deck.segments.map((row, i) => i ? row : { ...row, notes: 'a'.repeat(bytes) })
		});
		const both = (bytes: number) => ({ from: long(after.from, bytes), to: long(after.to, bytes) });
		const over = await move(hub, body({ ...after, to: long(after.to, 520 * 1024) }));
		expect([over.status, await over.json()]).toEqual([413, { message: '저장할 덱이 512 KiB를 넘습니다.' }]);
		expect((await move(hub, body(both(560 * 1024)))).status).toBe(413);
		expect(await state(repo.root)).toEqual(start);
		const next = both(500 * 1024);
		expect((await move(hub, body(next))).status, hub.output()).toBe(200);
		expect(await state(repo.root)).toMatchObject(files(next));
	});

	it.each([['before', before], ['after', after]] as const)('서버가 브랜치 이동 %s에 끝나도 다시 켜면 두 덱이 같은 쪽 판이다', async (step, expected) => {
		const repo = await stocked();
		const hub = await repo.start(interrupt(step, 'main'));
		expect((await fetch(hub.url + '/decks.json')).status, hub.output()).toBe(200);
		await expect(move(hub, body(after)), hub.output()).rejects.toThrow();
		const restarted = await repo.start();
		await expect.poll(() => existsSync(join(repo.root, '.git/hub-write.json')), { timeout: 30_000 }).toBe(false);
		expect(await state(repo.root)).toMatchObject(files(expected));
		const again = await move(restarted, body(after));
		expect(again.status, restarted.output()).toBe(step === 'before' ? 200 : 412);
		expect(await state(repo.root)).toMatchObject(files(after));
	});
});

const origin = 'https://hub.example';

/** 요청 처리만 같은 프로세스에서 연다. 후보를 검사하는 동안 할 일은 시험이 바꿔 끼운다. */
async function open(repo: Awaited<ReturnType<typeof stocked>>, name?: string) {
	const scenes = async () => ({ scenes: [sceneMeta(title)] });
	const checks = { run: async () => true };
	const workspaceSaved = vi.fn();
	const service = createWriteService({ hubRoot: HUB, contentRoot: repo.root }, {
		readCheckout, listWorkspaces, validate: () => checks.run(),
		decks: { ...deckSaveApi(scenes, scenes), workspaceChanged() {}, workspaceSaved },
		experiments: {
			delayMs: 120_000, prepare: async () => true, builds: { pause: async () => {}, resume: async () => {}, errors: async () => [] },
			authoring: async (commit) => ({ state: 'checked', commit, errors: [] })
		}
	}, { testResources: false });
	repo.close.push(service.close);
	await service.ready;
	return {
		checks, workspaceSaved,
		async send(payload: object | string, tag: string | null = tagOf(format(before.from)), headers?: Record<string, string>) {
			const sent = new Request(origin + live + 'book/move', request(origin, payload, tag, headers));
			const response = await service.decks(sent, { id: 'book', name, move: true });
			return [response.status, await response.json()];
		}
	};
}

describe('이동의 거절', { timeout: 120_000 }, () => {
	it('조건과 본문, 두 덱의 내용이 맞지 않으면 어느 덱이 문제인지 답하고 커밋과 두 파일을 그대로 둔다', async () => {
		const repo = await stocked();
		const { send, checks } = await open(repo);
		const start = await state(repo.root);
		const good = body(after);
		const old = tagOf('다른 판');
		const message = '그 사이 덱이 바뀌어 옮기지 않았습니다.';
		const late = { ...good, to: { ...good.to, etag: old } };
		expect(await send(late)).toEqual([412, { changed: ['to'], message }]);
		expect(await send(good, old)).toEqual([412, { changed: ['from'], message }]);
		expect(await send(late, old)).toEqual([412, { changed: ['from', 'to'], message }]);
		expect(await send({ ...good, to: { ...good.to, id: 'none' } })).toEqual([412, { changed: ['to'], message }]);

		const shape = [400, { message: '옮길 두 덱과 슬라이드 수를 확인해 주세요.' }];
		const text = JSON.stringify(good);
		for (const wrong of [
			{ ...good, count: 0 }, { ...good, count: 1.5 }, { ...good, count: '2' }, { ...good, count: undefined },
			{ ...good, from: undefined }, { ...good, deck: undefined }, { ...good, undo: null }, { ...good, title: '제목' },
			{ ...good, to: { ...good.to, workspace: 'paper' } }, { ...good, to: { ...good.to, id: 'book' } },
			{ ...good, to: { ...good.to, id: '../book' } }, { ...good, to: { ...good.to, etag: '*' } },
			[], 'null', '{', text.replace('"count":2', '"count":2,"count":2'), text.replace('"w":1280', '"w":2,"w":1280')
		]) expect(await send(wrong), JSON.stringify(wrong).slice(0, 80)).toEqual(shape);

		const broken = (deck: DeckJson) => ({ ...deck, segments: [{ ...deck.segments[0], props: { title: 4 } }, ...deck.segments.slice(1)] });
		const issue = (deck: string) => ({ deck, rule: expect.any(String), path: '/segments/0/props/title', message: expect.any(String) });
		const invalid = '덱의 내용을 확인해 주세요.';
		expect(await send({ ...good, deck: broken(after.to) })).toEqual([422, { message: invalid, issues: [issue('to')] }]);
		expect(await send({ ...good, from: broken(after.from), deck: broken(after.to) }))
			.toEqual([422, { message: invalid, issues: [issue('from'), issue('to')] }]);
		const [swapped, { issues }] = await send({ ...good, from: after.to, deck: after.from });
		expect([swapped, new Set(issues.map((row: { deck: string }) => row.deck))]).toEqual([422, new Set(['from', 'to'])]);
		const same = [400, { message: '두 덱 가운데 바뀌지 않은 덱이 있습니다.' }];
		expect(await send({ ...good, from: before.from })).toEqual(same);
		expect(await send({ ...good, deck: before.to })).toEqual(same);

		expect((await send(good, null))[0]).toBe(428);
		expect((await send(good, '*'))[0]).toBe(412);
		expect((await send(good, undefined, { origin: 'https://other.example' }))[0]).toBe(403);
		expect((await send(good, undefined, { 'content-type': 'text/plain' }))[0]).toBe(415);
		expect((await send(' '.repeat(1100 * 1024) + text))[0]).toBe(413);
		checks.run = async () => false;
		expect(await send(good)).toEqual([422, { message: '내용 검사를 통과하지 못해 슬라이드를 옮기지 않았습니다.' }]);
		// 검사를 끝내지 못한 것은 덱이 잘못됐다는 답과 나눈다.
		const reason = '검사를 마치지 못했습니다. 잠시 뒤 다시 시도하세요.';
		checks.run = async () => { throw new Error('검사 중단'); };
		expect(await send(good)).toEqual([424, { code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason }]);
		expect(await state(repo.root)).toEqual(start);
		expect(existsSync(join(repo.root, '.git/hub-write.json'))).toBe(false);
	});

	it.each([['원본', path], ['받는 덱', other]])('검사하는 동안 허브 밖에서 %s의 파일을 고치면 그 글을 덮지 않고 다른 덱도 그대로 둔다', async (_, file) => {
		const repo = await stocked();
		const { send, checks } = await open(repo);
		checks.run = async () => { await writeFile(join(repo.root, file), '밖에서 쓴 글'); return true; };
		expect((await send(body(after)))[0]).toBe(412);
		expect(await state(repo.root)).toMatchObject({
			...files(before), [file === path ? 'from' : 'to']: '밖에서 쓴 글', head: repo.initial, status: ' M ' + file + '\n'
		});
	});
});

describe('검사하는 동안 허브 밖에서 커밋한 이동', { timeout: 60_000 }, () => {
	it.each([
		['받는 덱', [other], ['to']], ['원본', [path], ['from']], ['두 덱', [path, other], ['from', 'to']]
	])('%s이 바뀌었으면 어느 덱인지 답하고 그 커밋을 그대로 둔다', async (_, files, changed) => {
		const repo = await stocked();
		const { send, checks } = await open(repo);
		checks.run = async () => {
			for (const file of files) await writeFile(join(repo.root, file), format({ ...(file === path ? before.from : before.to), title: '밖' }));
			await repo.git('commit', '-qam', '밖에서 고친 덱');
			return true;
		};
		expect(await send(body(after))).toEqual([412, { changed, message: '그 사이 덱이 바뀌어 옮기지 않았습니다.' }]);
		expect((await repo.git('log', '-1', '--format=%s')).trim()).toBe('밖에서 고친 덱');
		expect((await state(repo.root)).status).toBe('');
	});

	it('다른 파일만 바뀌었으면 어느 덱도 적지 않는다', async () => {
		const repo = await stocked();
		const { send, checks } = await open(repo);
		checks.run = async () => {
			await repo.git('commit', '-q', '--allow-empty', '-m', '다른 커밋');
			return true;
		};
		expect(await send(body(after))).toEqual([412, { message: '내용이 바뀌었습니다. 최신 내용을 다시 확인해 주세요.' }]);
	});
});

describe('실험의 이동', { timeout: 60_000 }, () => {
	it('옮긴 요청 하나에 저장을 한 번만 알리고, 거절하면 알리지 않는다', async () => {
		const repo = await stocked();
		const { root } = await experiment(repo.root);
		const { send, workspaceSaved } = await open(repo, 'paper');
		expect((await send(body(after), tagOf('다른 판')))[0]).toBe(412);
		expect(workspaceSaved).not.toHaveBeenCalled();
		expect((await send(body(after)))[0]).toBe(200);
		expect(workspaceSaved).toHaveBeenCalledExactlyOnceWith('paper');
		expect(await state(root)).toMatchObject(files(after));
		expect(await state(repo.root)).toMatchObject({ head: repo.initial, ...files(before) });
	});
});
