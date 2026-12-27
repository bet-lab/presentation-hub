/** 쓰기 차례가 도는 동안 온 라이브 조회가 기다리지 않으면서도 온전한 커밋 하나만 보여 주는지 실제 Git에서 확인한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sceneMeta } from '@presentation-hub/scene-kit/core';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { libraryApi } from '../../src/apps/hub-server/library-api.server.ts';
import { requestApi } from '../../src/apps/requests.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import title from '../../src/scenes/title/scene.ts';
import { createWriteService, HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { listWorkspaces, readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { article, book, fixture, format, original, path } from './deck-save-fixture.ts';

const origin = 'https://hub.example';
const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const ref = 'a'.repeat(64);

/** 브랜치를 옮기기 바로 앞과 뒤에서 시험이 멈춰 세운다. 그때 중단 기록이 디스크에 있다. */
const move = vi.hoisted(() => ({ before: async () => {}, after: async () => {} }));
vi.mock(import('../../src/platform/git.server.ts'), async (load) => {
	const real = await load();
	return {
		...real,
		moveBranch: async (...args: Parameters<typeof real.moveBranch>) => {
			await move.before();
			await real.moveBranch(...args);
			await move.after();
		}
	};
});

// 줄을 선 조회는 저장을 놓아줄 때까지 답하지 않는다. 그런 실패를 오래 붙잡지 않는다.
vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
	move.before = move.after = async () => {};
});

/** 닿으면 알리고, 열어 줄 때까지 멈추는 자리다. 시험이 실패해도 열어 두어 서버를 닫을 수 있게 한다. */
function gate() {
	const reached = Promise.withResolvers<void>();
	const open = Promise.withResolvers<void>();
	onTestFinished(() => open.resolve());
	const wait = async () => {
		reached.resolve();
		await open.promise;
	};
	return { wait, reached: reached.promise, open: open.resolve };
}

/** 본문을 읽은 저장이 큐에 들어갈 때까지 준비 단계의 약속을 모두 흘려보낸다. */
const queued = () => new Promise((resolve) => setTimeout(resolve, 20));

/** 앞의 일이 끝나지 않으면 답할 수 없는 요청인지 본다. */
async function waits(response: Promise<Response>) {
	let done = false;
	void response.then(() => { done = true; });
	await new Promise((resolve) => setTimeout(resolve, 300));
	return !done;
}

async function open() {
	const repo = await fixture();
	const scenes = async () => ({ scenes: [sceneMeta(title)] });
	const hold = { validate: async () => {}, build: async () => {}, publish: async () => {} };
	const start = () => {
		const service = createWriteService({ hubRoot: HUB, contentRoot: repo.root }, {
			readCheckout, listWorkspaces, recoveryClock: () => () => {},
			validate: async () => { await hold.validate(); return true; },
			decks: {
				...deckSaveApi(scenes, scenes), workspaceChanged() {}, workspaceSaved() {},
				media: { hashes: () => [], prepare: async () => ({ added: [], files: [] }), keep: async () => [], unusable: async (_, _files, hashes) => [...hashes] }
			},
			library: { ...libraryApi, eventRevision: () => 'arrived', workspaceEventRevision: () => undefined, changed() {}, workspaceChanged() {} },
			requests: { ...requestApi(HUB), eventRevision: () => 'arrived', changed() {}, workspaceChanged() {}, workspaceListChanged() {} },
			landing: {
				withCandidate: async (commit, use) => {
					await hold.build();
					await use({ commit });
					return true;
				},
				publish: async (_, apply) => {
					await hold.publish();
					return await apply() === true;
				}
			}
		}, { testResources: false });
		repo.close.push(service.close);
		return service;
	};
	const service = start();
	expect(await service.ready).toEqual({});
	const get = (url: string) => new Request(origin + url);
	const read = {
		deck: (id: string) => service.decks(get('/api/decks/' + id), { id }),
		media: (id: string) => service.decks(get('/api/decks/' + id + '/media?ref=' + ref), { id, media: true }),
		library: () => service.library(get('/api/library'), {}),
		themes: () => service.themes(get('/api/themes'), {}),
		requests: () => service.requests(get('/api/requests'), {}),
		access: () => service.access(get('/api/access'), {})
	};
	const text = format({ ...book, title: '고친 책' });
	const save = () => service.decks(new Request(origin + '/api/decks/book', {
		method: 'PUT', body: text, headers: { origin, 'content-type': 'application/json', 'if-match': tagOf(original) }
	}), { id: 'book' });
	const land = () => service.land(new Request(origin + '/api/hub/land', {
		method: 'POST', body: JSON.stringify({ branch: 'proposal' }),
		headers: { origin, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION }
	}));
	/** 책의 제목만 고친 커밋을 라이브 밖의 브랜치에 만든다. */
	const propose = async () => {
		await repo.git('switch', '-qc', 'proposal');
		await writeFile(join(repo.root, path), text);
		await repo.git('commit', '-qam', '후보');
		await repo.git('switch', '-q', 'main');
	};
	const journal = join(repo.root, '.git/hub-write.json');
	return { ...repo, service, start, hold, read, save, land, propose, text, journal };
}

it('저장하는 동안 다른 자료는 시작 전 커밋에서 바로 읽고, 저장 중인 덱을 물으면 그 결과를 기다린다', async () => {
	const { hold, read, save, text, git } = await open();
	expect(await (await read.access()).json()).toEqual({ writable: true, held: false });
	const checking = gate();
	hold.validate = checking.wait;
	const saving = save();
	await checking.reached;

	// 여기서 줄을 서면 저장을 놓아줄 때까지 답이 오지 않아 시험이 시간을 넘긴다.
	const other = await read.deck('article');
	expect(other.status).toBe(200);
	expect(other.headers.get('etag')).toBe(tagOf(format(article)));
	expect(other.headers.get('x-deck-writable')).toBe('1');
	const media = await read.media('article');
	expect(await media.json()).toEqual({ missing: [ref] });
	for (const list of [await read.library(), await read.themes(), await read.requests()]) {
		expect(list.status).toBe(200);
		expect(list.headers.get('x-hub-event-revision')).toBe('arrived');
		expect(await list.json()).toMatchObject({ writable: true, held: false });
	}
	expect(await (await read.access()).json()).toEqual({ writable: true, held: false });

	// 저장의 응답을 잃은 편집기는 이 답으로 저장됐는지 판단한다. 시작 전의 판을 주면 저장되지 않았다고 오인한다.
	const same = read.deck('book');
	const paste = read.media('book');
	expect(await waits(Promise.race([same, paste]))).toBe(true);
	checking.open();
	expect((await saving).status).toBe(204);
	expect((await same).headers.get('etag')).toBe(tagOf(text));
	expect((await paste).status).toBe(200);
	expect((await read.deck('book')).headers.get('etag')).toBe(tagOf(text));
	expect(await git('status', '--porcelain')).toBe('');
});

it('차례를 기다리는 저장도 같은 덱의 조회보다 먼저다', async () => {
	const { read, save, text } = await open();
	expect((await read.access()).status).toBe(200);
	const front = gate();
	const turn = inWriteQueue(front.wait);
	const saving = save();
	await queued();
	expect((await read.deck('article')).status).toBe(200);
	const same = read.deck('book');
	expect(await waits(same)).toBe(true);
	front.open();
	await turn;
	expect((await saving).status).toBe(204);
	expect((await same).headers.get('etag')).toBe(tagOf(text));
});

it('실험을 반영하는 동안 조회는 커밋 하나만 보여 주고, 쓰는 도중의 기록을 중단으로 알리지 않는다', async () => {
	const { root, hold, read, land, propose, text, journal, git } = await open();
	await propose();
	expect((await read.deck('book')).headers.get('etag')).toBe(tagOf(original));
	const [building, before, after] = [gate(), gate(), gate()];
	hold.build = building.wait;
	move.before = before.wait;
	move.after = after.wait;
	const landing = land();
	const seen = async (content: string) => {
		const deck = await read.deck('book');
		expect(deck.status).toBe(200);
		expect(deck.headers.get('etag')).toBe(tagOf(content));
		expect(deck.headers.get('x-deck-writable')).toBe('1');
		expect(await deck.text()).toBe(content);
		expect(await (await read.library()).json()).toMatchObject({ writable: true, held: false });
	};

	await building.reached;
	await seen(original);
	building.open();
	await before.reached;
	expect(existsSync(journal)).toBe(true);
	await seen(original);
	before.open();
	await after.reached;
	// 브랜치는 옮겼고 파일은 아직 옮기기 전이다. 폴더가 아니라 커밋에서 읽어야 새 판이 온전하다.
	expect(existsSync(journal)).toBe(true);
	expect(await readFile(join(root, path), 'utf8')).toBe(original);
	await seen(text);
	after.open();
	expect(await (await landing).json()).toMatchObject({ state: 'landed' });
	expect(existsSync(journal)).toBe(false);
	await seen(text);
	expect(await git('status', '--porcelain')).toBe('');
});

it('반영이 끊겨 기록이 남으면 503으로 답하고, 이어 가는 쓰기가 끝날 때까지 기다린다', async () => {
	const { root, hold, read, land, save, propose, text, journal } = await open();
	await propose();
	expect((await read.access()).status).toBe(200);
	const lock = join(root, '.git/index.lock');
	hold.publish = () => writeFile(lock, '다른 쓰기');
	expect((await land()).status).toBe(503);
	expect(existsSync(journal)).toBe(true);
	for (const response of [await read.deck('article'), await read.library(), await read.themes(), await read.requests(), await read.access()]) {
		expect(response.status).toBe(503);
	}

	await rm(lock);
	hold.publish = async () => {};
	const building = gate();
	hold.build = building.wait;
	// 다음 쓰기가 끊긴 반영부터 이어 간다. 끝나기 전에는 어느 쪽이 라이브가 될지 모른다.
	const saving = save();
	await building.reached;
	const deck = read.deck('article');
	const list = read.library();
	expect(await waits(Promise.race([deck, list]))).toBe(true);
	building.open();
	expect((await saving).status).toBe(412);
	expect((await deck).status).toBe(200);
	expect((await list).status).toBe(200);
	expect((await read.deck('book')).headers.get('etag')).toBe(tagOf(text));
	expect(existsSync(journal)).toBe(false);
});

it('중단 기록이 남은 채 켠 서버는 쓰기가 기다리는 동안에도 라이브를 읽어 주지 않는다', async () => {
	const { service, start, journal, save } = await open();
	await service.close();
	await writeFile(journal, '끊긴 기록');
	const restarted = start();
	expect(await restarted.ready).toEqual({ startBlocked: true });
	const front = gate();
	const turn = inWriteQueue(front.wait);
	void save();
	const get = (url: string) => new Request(origin + url);
	for (const response of [
		await restarted.decks(get('/api/decks/article'), { id: 'article' }), await restarted.library(get('/api/library'), {}),
		await restarted.requests(get('/api/requests'), {}), await restarted.access(get('/api/access'), {})
	]) expect(response.status).toBe(503);
	front.open();
	await turn;
	expect(await readFile(journal, 'utf8')).toBe('끊긴 기록');
});

it('외부 변경을 본 뒤에는 쓸 수 있다고 넘겨짚지 않고, 거절된 저장 바로 뒤에는 그 까닭을 읽는다', async () => {
	const { root, read, save } = await open();
	expect(await (await read.access()).json()).toEqual({ writable: true, held: false });
	const stray = join(root, 'decks/article/memo.json');
	await writeFile(stray, '{}');
	// 마지막으로 확인한 뒤에 바뀌었어도 저장은 스스로 다시 대조해 거절한다. 그 답을 받은 화면은 잠긴 까닭을 읽는다.
	expect((await save()).status).toBe(409);
	const deck = await read.deck('book');
	expect(deck.headers.get('x-deck-writable')).toBe('0');
	expect(deck.headers.get('x-deck-held')).toBe('live');

	const front = gate();
	const turn = inWriteQueue(front.wait);
	const saving = save();
	await queued();
	const access = read.access();
	expect(await waits(access)).toBe(true);
	front.open();
	await turn;
	expect((await saving).status).toBe(409);
	expect(await (await access).json()).toEqual({ writable: false, held: true });
	await rm(stray);
	expect(await (await read.access()).json()).toEqual({ writable: true, held: false });
});

it('저장하는 동안 쓰기 허가가 사라지면 쓸 수 있다고 답하지 않는다', async () => {
	const { root, hold, read, save } = await open();
	expect((await read.access()).status).toBe(200);
	const checking = gate();
	hold.validate = checking.wait;
	const saving = save();
	await checking.reached;
	const marker = join(root, '.git/presentation-hub-writer');
	await rename(marker, marker + '.saved');
	const access = read.access();
	expect(await waits(access)).toBe(true);
	checking.open();
	expect((await saving).status).toBe(403);
	expect(await (await access).json()).toEqual({ writable: false, held: false });
	await rename(marker + '.saved', marker);
});
