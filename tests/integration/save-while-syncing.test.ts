/** 검사 콜백만 멈춘다. 두 체크아웃, 덱 저장과 원격 전송은 실제 Git을 쓴다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sceneMeta } from '@presentation-hub/scene-kit/core';
import { expect, it, vi } from 'vitest';
import { queueTurn } from '../../src/platform/write-queue.server.ts';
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
	function start(firstBuild?: () => Promise<void>) {
		const service = createWriteService({ hubRoot, contentRoot: first }, {
			readCheckout, firstBuild, validate: () => hold.validate(), sync: { ...ports(), quietMs: 120_000 },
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

it.each(['작업 파일', '인덱스'])('검사 중 바뀐 %s을 보존하고 재시작 뒤 다시 검사한다', async (kind) => {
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
