/** 검사 콜백만 멈춘다. 두 체크아웃, 덱 저장과 원격 전송은 실제 Git을 쓴다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sceneMeta } from '@presentation-hub/scene-kit/core';
import { expect, it, vi } from 'vitest';
import { inWriteQueue, queueTurn } from '../../src/platform/write-queue.server.ts';
import title from '../../src/scenes/title/scene.ts';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { origin, post, syncService } from '../helpers/sync-service.ts';
import { article, book, format, path } from './deck-save-fixture.ts';

vi.setConfig({ testTimeout: 60_000 });

async function setup() {
	const repo = await syncService();
	const { a, b, first, second, hubRoot, ports, close } = repo;
	for (const deck of [book, article]) {
		await mkdir(join(first, 'decks', deck.id), { recursive: true });
		await writeFile(join(first, 'decks', deck.id, 'deck.json'), format(deck));
	}
	await a('add', 'decks');
	await a('commit', '-qm', '덱 둘');
	await a('push', '-q', 'origin', 'main');
	await b('pull', '-q', '--ff-only');
	const scenes = async () => ({ scenes: [sceneMeta(title)] });
	const checks: string[] = [];
	const published: string[] = [];
	const hold = { check: async () => true, validate: async () => true };
	function start(firstBuild?: () => Promise<void>, installed?: () => Promise<boolean>, prepare?: () => Promise<void>, readyForDeck?: () => Promise<boolean>) {
		const service = createWriteService({ hubRoot, contentRoot: first }, {
			readCheckout, firstBuild, installed, prepare, readyForDeck, validate: () => hold.validate(), sync: { ...ports(), quietMs: 120_000 },
			decks: { ...deckSaveApi(scenes, scenes), workspaceChanged() {}, workspaceSaved() {} },
			landing: {
				withCandidate: async (commit, use) => {
					checks.push(commit);
					if (!await hold.check()) return false;
					await use({ commit });
					return true;
				},
				publish: async ({ commit }, apply) => {
					if (await apply() !== true) return false;
					published.push(commit);
					return true;
				}
			}
		}, { testResources: false, localOrigin: origin });
		close.push(service.close);
		const save = async (id: string, title: string) => {
			const bytes = await readFile(join(first, 'decks', id, 'deck.json'));
			const tag = '"' + createHash('sha256').update(bytes).digest('hex') + '"';
			return service.decks(new Request(origin + '/api/decks/' + id, {
				method: 'PUT', headers: { origin, 'content-type': 'application/json', 'if-match': tag },
				body: format({ ...JSON.parse(bytes.toString()), title })
			}), { id });
		};
		const sync = async () => (await (await service.transfer(post({ action: 'sync' }))).json()).report;
		return { service, save, sync };
	}
	async function change(overlap = false) {
		const deck = overlap ? { ...book, title: '저쪽' } : { ...book, segments: [{ ...book.segments[0], props: { title: '저쪽' } }] };
		await writeFile(join(second, path), format(deck));
		await b('commit', '-qam', '다른 쪽 편집');
		await b('push', '-q', 'origin', 'main');
		return (await b('rev-parse', 'HEAD')).trim();
	}
	return { ...repo, checks, published, hold, start, change };
}

it('라이브와 원격, 추적 목록이 같으면 쓰기 차례를 잡지 않는다', async () => {
	const { start } = await setup();
	const { service, sync } = start();
	await service.ready;
	const before = queueTurn();
	expect(await sync()).toMatchObject({ state: 'synced' });
	expect(queueTurn()).toBe(before);
});

it.each(['sync', 'land', 'conflict', 'limit'] as const)('%s 검사 중 저장한 덱을 덮지 않고 다시 합친 판만 게시한다', async (mode) => {
	const { a, bare, start, change, hold, checks, published, head } = await setup();
	const source = await change(mode === 'conflict');
	if (mode === 'land') await a('fetch', '-q', 'origin', 'main:refs/heads/draft');
	const { service, sync, save } = start();
	const stops = Array.from({ length: mode === 'limit' ? 2 : 1 }, () => ({
		started: Promise.withResolvers<void>(), release: Promise.withResolvers<void>()
	}));
	hold.check = async () => {
		const stop = stops[checks.length - 1];
		if (stop) {
			stop.started.resolve();
			await stop.release.promise;
		}
		return true;
	};
	const result = mode === 'land' ? service.land(post({ branch: 'draft' })).then((r) => r.json()) : sync();
	try {
		for (const [i, stop] of stops.entries()) {
			await stop.started.promise;
			const saved = await Promise.race([
				Promise.all([save('article', '글' + i), save('book', '이쪽' + i)]),
				new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000))
			]);
			expect(saved?.map((r) => r.status)).toEqual([204, 204]);
			expect(published).toEqual([]);
			stop.release.resolve();
		}
	} finally {
		for (const stop of stops) stop.release.resolve();
	}
	const answer = await result;
	expect(await a('show', 'HEAD:decks/article/deck.json')).toContain('글' + (stops.length - 1));
	const bytes = await a('show', 'HEAD:' + path);
	expect(bytes).toContain('이쪽' + (stops.length - 1));
	if (mode === 'conflict') {
		expect(answer).toMatchObject({ stage: 'conflict' });
		expect(published).toEqual([]);
		expect(await bare('rev-parse', 'main')).toContain(source);
	} else {
		expect(answer.state).toBe(mode === 'land' ? 'landed' : 'synced');
		expect(bytes).toContain('저쪽');
		expect(checks).toHaveLength(stops.length + 1);
		expect(published).toEqual([checks.at(-1)]);
		expect(await head()).toBe(checks.at(-1));
		if (mode !== 'land') expect(await bare('rev-parse', 'main')).toContain(await head());
	}
	expect(await a('status', '--porcelain')).toBe('');
});

it('검사 도중 원격이 나아가면 옛 판의 거절을 기록하지 않고 새 원격을 검사한다', async () => {
	const { b, second, start, change, hold, checks, published, head } = await setup();
	const old = await change();
	const { sync } = start();
	let latest = '';
	hold.check = async () => {
		if (latest) return true;
		await writeFile(join(second, 'article.txt'), '검사하는 동안');
		await b('commit', '-qam', '한 번 더');
		await b('push', '-q', 'origin', 'main');
		latest = (await b('rev-parse', 'HEAD')).trim();
		return false;
	};
	expect(await sync()).toMatchObject({ state: 'synced' });
	expect(checks).toEqual([old, latest]);
	expect(published).toEqual([latest]);
	expect(await head()).toBe(latest);
});

it.each(['작업 파일', '인덱스'])('검사 중 %s에 생긴 편집을 보존하고 재시작 뒤 다시 검사한다', async (kind) => {
	const { a, first, start, change, hold, checks, published, head } = await setup();
	const old = await head();
	const source = await change();
	const { service, sync } = start();
	const file = join(first, 'article.txt');
	hold.check = async () => {
		await writeFile(file, '외부 편집');
		if (kind === '인덱스') await a('add', 'article.txt');
		return true;
	};
	await sync();
	expect(await head()).toBe(old);
	expect(published).toEqual([]);
	expect(await readFile(file, 'utf8')).toBe('외부 편집');
	if (kind === '인덱스') expect(await a('show', ':article.txt')).toBe('외부 편집');
	await service.close();
	await a('restore', '--source=HEAD', '--staged', '--worktree', 'article.txt');
	hold.check = async () => true;
	expect(await start().sync()).toMatchObject({ state: 'synced', head: source });
	expect(checks).toEqual([source, source]);
	expect(published).toEqual([source]);
});

it('설치 파일은 사라질 때까지 기다리고, 설치 표식이 생기면 첫 빌드 중에도 검사한 덱만 저장한다', async () => {
	const { start, first, hold, head, a } = await setup();
	const built = Promise.withResolvers<void>();
	const marker = Promise.withResolvers<void>();
	let installed = false;
	const { service, save } = start(() => built.promise, async () => { marker.resolve(); return installed; });
	await service.ready;
	const file = join(first, '설치 중');
	await writeFile(file, '임시');
	const before = queueTurn();
	const initial = await head();
	try {
		const saving = save('book', '첫 저장');
		await marker.promise;
		expect(queueTurn()).toBe(before);
		await unlink(file);
		installed = true;
		expect((await saving).status).toBe(204);
		expect((await a('rev-parse', 'HEAD^')).trim()).toBe(initial);
		const saved = await head();
		hold.validate = async () => false;
		expect((await save('book', '거절')).ok).toBe(false);
		expect(await head()).toBe(saved);
	} finally {
		built.resolve();
	}
});

it('첫 빌드의 설치 확인에 실패하면 저장으로 답하지 않고 커밋하지 않는다', async () => {
	const { start, head, a } = await setup();
	const initial = await head();
	const { save } = start(async () => { throw new Error('첫 빌드 실패'); }, async () => false);
	expect((await save('book', '거절')).status).toBe(503);
	expect(await head()).toBe(initial);
	expect(await a('status', '--porcelain')).toBe('');
});

it('설치가 끝나도 두 장면 목록이 모두 준비 중이면 덱 저장은 큐 밖에서 기다린다', async () => {
	const { start } = await setup();
	const live = Promise.withResolvers<void>();
	const preparing = Promise.withResolvers<void>();
	const marked = Promise.withResolvers<void>();
	const { service, save } = start(() => live.promise, async () => { marked.resolve(); return true; }, () => preparing.promise);
	await service.ready;
	const before = queueTurn();
	const saving = save('book', '첫 저장');
	try {
		await marked.promise;
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(queueTurn()).toBe(before);
		preparing.resolve();
		expect((await saving).status).toBe(204);
	} finally {
		live.resolve();
		preparing.resolve();
		await saving;
	}
});

it('장면 입력이 바뀌면 첫 빌드를 기다리는 동안 다른 쓰기가 차례를 얻는다', async () => {
	const { start, head, a } = await setup();
	const live = Promise.withResolvers<void>();
	const checked = Promise.withResolvers<void>();
	const initial = await head();
	const { save } = start(() => live.promise, async () => true, async () => {}, async () => {
		checked.resolve();
		return false;
	});
	const saving = save('book', '새 장면으로 저장');
	try {
		await checked.promise;
		expect(await inWriteQueue(head)).toBe(initial);
	} finally {
		live.resolve();
	}
	expect((await saving).status).toBe(204);
	expect((await a('rev-parse', 'HEAD^')).trim()).toBe(initial);
});
