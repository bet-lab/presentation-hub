import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { present, presenter } from '../../src/apps/hub-server/compose.ts';
import { openMediaShelf } from '../../src/slices/media/index.server.ts';
import { createGenerations, createPresenterCards } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { BUILDER, HUB, tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { deviceMedia, metaAt, metaPath, objectAt, sha256, tempContentRepo, type Cleanups } from '../helpers/media-add.ts';

// 이미 연 발표 문서는 덱이 바뀐 뒤에도 그때의 매체를 늦게 읽는다. 자동 정리는 그 매체를 서버가 바뀌어도 남기고, 결국은 지워야 한다.

const cleanups: Cleanups = [];
afterEach(async () => {
	for (const clean of cleanups.splice(0).reverse()) await clean();
});

const INTERVAL = '400';
const OLD = 1_000;

/** 오래전에 넣은 그림과 포스터를 기기 저장소에 두고, 내용 폴더에 메타와 관계를 적는다. */
async function putMedia(repo: string, content: string, label: string) {
	const original = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><title>' + label + '</title></svg>');
	const poster = Buffer.from([255, 216, 255, 224, ...Buffer.from(label)]);
	const files: string[] = [];
	for (const [bytes, type] of [[original, 'image/svg+xml'], [poster, 'image/jpeg']] as const) {
		const sha = sha256(bytes);
		const path = objectAt(deviceMedia(repo), sha);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, bytes);
		await utimes(path, OLD, OLD);
		await mkdir(dirname(metaAt(content, sha)), { recursive: true });
		await writeFile(metaAt(content, sha), JSON.stringify({ sha256: sha, size: bytes.length, type }) + '\n');
		files.push(path);
	}
	const relations = join(content, 'media/derived', sha256(original));
	await mkdir(relations, { recursive: true });
	await writeFile(join(relations, 'poster.v1.' + sha256(poster) + '.json'), '{}\n');
	const forget = async (root: string) => {
		await rm(join(root, 'media/derived', sha256(original)), { recursive: true });
		for (const bytes of [original, poster]) await unlink(join(root, metaPath(sha256(bytes))));
	};
	return { sha: sha256(original), poster: sha256(poster), files, forget };
}

const title = { id: 'first', scene: 'title', sceneVersion: 1, seed: 0, props: { title: '열린 발표' }, beats: [] };
const image = (sha: string) => ({
	id: 'last', scene: 'full-image', sceneVersion: 3, seed: 1, props: { image: 'media:' + sha, caption: '마지막 장', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }, beats: []
});

it('연 발표·발표자 보기·작업 공간 발표의 매체는 서버를 다시 띄워도 남기고, 그 뒤 보관 기한이 지나면 지운다', async () => {
	const repo = await tempContentRepo(cleanups);
	const { root, git } = repo;
	// 장면 미리보기를 검사할 브라우저가 필요 없게 한다.
	await unlink(join(root, 'scenes/sample-card/preview.json'));
	const live = {
		present: await putMedia(root, root, 'present'),
		presenter: await putMedia(root, root, 'presenter'),
		unopened: await putMedia(root, root, 'unopened')
	};
	for (const [id, media] of Object.entries(live)) await putDeck(root, id, deckJson({ id, title: id, segments: [title, image(media.sha)] }));
	await git('add', '-A');
	await git('commit', '-qm', 'media and decks');
	const manual = await repo.addWorktree('manual', 'manual');
	const draft = await putMedia(root, manual, 'draft');
	await putDeck(manual, 'draft', deckJson({ id: 'draft', title: 'draft', segments: [title, image(draft.sha)] }));
	const worktree = gitIn(manual);
	await worktree('add', '-A');
	await worktree('commit', '-qm', 'draft');

	let hub: Hub | undefined;
	cleanups.push(async () => hub?.close());
	const restart = async (env: Record<string, string> = {}) => {
		await hub?.close();
		// 기기의 전역 git 설정에 있는 훅 경로가 반영을 막지 않게 한다.
		hub = await startHub({ content: root, env: { HOME: dirname(root), XDG_CONFIG_HOME: dirname(root), HUB_CLEANUP_INTERVAL_MS: INTERVAL, ...env } });
		return hub;
	};
	const opened = [...live.present.files, ...live.presenter.files, ...draft.files];
	const remaining = () => opened.filter((path) => existsSync(path));
	/** 새로 넣은 오래된 고아가 지워지면 그 뒤에 시작한 회차가 끝까지 돈 것이다. */
	const round = async (label: string) => {
		const orphan = await putMedia(root, manual, label);
		await orphan.forget(manual);
		await expect.poll(() => orphan.files.some((path) => existsSync(path)), { timeout: 90_000, message: hub?.output() }).toBe(false);
	};

	const first = await restart();
	for (const [path, media] of [
		['/decks/present/present', live.present], ['/w/manual/decks/draft/present', draft]
	] as const) {
		const page = await fetch(first.url + path);
		const html = await page.text();
		expect(page.status, first.output()).toBe(200);
		expect(html).toContain(media.sha);
		expect(html).toContain(media.poster);
	}
	expect((await fetch(first.url + '/decks/presenter/presenter')).status).toBe(200);
	await rm(join(manual, 'decks/draft'), { recursive: true });
	await draft.forget(manual);
	for (const [id, media] of Object.entries(live)) {
		await putDeck(manual, id, deckJson({ id, title: id, segments: [title] }));
		await media.forget(manual);
	}
	await worktree('add', '-A');
	await worktree('commit', '-qm', 'remove last slides');
	const landed = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', first.url, 'land'], manual);
	expect(landed.code, landed.output).toBe(0);

	await expect.poll(() => live.unopened.files.some((path) => existsSync(path)), { timeout: 90_000, message: first.output() }).toBe(false);
	await round('while open');
	expect(remaining()).toEqual(opened);
	expect((await fetch(first.url + '/media/' + live.present.sha)).status).toBe(200);

	// 기한보다 오래 켜 둔 서버를 다시 띄운 경우다. 표식이 오래됐다는 까닭으로 아직 열린 문서의 매체를 지우면 안 된다.
	await first.close();
	const marks = join(deviceMedia(root), 'open');
	for (const name of await readdir(marks)) await utimes(join(marks, name), OLD, OLD);
	const second = await restart();
	await round('after restart');
	await round('one more round');
	expect(remaining()).toEqual(opened);
	expect((await fetch(second.url + '/media/' + draft.sha)).status).toBe(200);

	const third = await restart({ HUB_TEST_CLEANUP_RETENTION_MS: '1000' });
	await expect.poll(remaining, { timeout: 90_000, message: third.output() }).toEqual([]);
	await expect.poll(() => readdir(marks), { timeout: 60_000 }).toEqual([]);
	expect((await fetch(third.url + '/media/' + live.present.sha)).status).toBe(404);
}, 480_000);

it.each(['present', 'presenter'] as const)('덱을 읽은 뒤 다른 허브가 매체를 지웠으면 바뀐 덱으로 다시 연다 (%s)', async (kind) => {
	const repo = await tempContentRepo(cleanups);
	const { root } = repo;
	const media = await putMedia(root, root, 'raced');
	await putDeck(root, 'raced', deckJson({ id: 'raced', title: '예전 제목', segments: [title, image(media.sha)] }));
	const cache = await tempDir('ph-raced-');
	cleanups.push(cache.cleanup);
	const live = createGenerations({ settings: { hubRoot: HUB, contentRoot: root, cacheDir: cache.dir }, builderJs: BUILDER, onBuild: () => {} });
	cleanups.push(() => live.close());
	const generations = await live.current();
	const shelf = openMediaShelf({ contentRoot: root, hubRoot: HUB }, { readCheckout });
	let reads = 0;
	const input = async () => {
		if (++reads === 1) {
			await putDeck(root, 'raced', deckJson({ id: 'raced', title: '새 제목', segments: [title] }));
			for (const path of media.files) await unlink(path);
		}
		return { derived: [], cards: createPresenterCards() };
	};
	const page = { contentRoot: root, generations, id: 'raced', shelf, base: '/decks/raced' };
	const html = await (await (kind === 'present' ? present(page, input) : presenter(page, input))).text();
	expect(reads).toBe(2);
	expect(html).toContain('새 제목');
	expect(html).not.toContain(media.sha);
}, 120_000);
