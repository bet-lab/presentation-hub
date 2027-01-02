/** 실제 빌더와 저장소를 함께 돌린다. 브라우저 비교 결과만 고정해 저장과 게시 순서를 제어한다. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, readlink, realpath, rename, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi, type TestContext } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/apps/decks.server.ts';
import { bakeCandidates, objectHomes, openMediaShelf } from '../../src/slices/media/index.server.ts';
import * as watcher from '../../src/slices/stage-build/bake-watch.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

const id = 'test';
const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;
const image = 'fffa7f97b54be645c45ec17f6dc9815413e777d6950e68372ca0dfcf6de50946';
const wait = { timeout: 40_000 };

/** 한 자리의 통과 기록을 브라우저 설치와 무관하게 돌려준다. */
const compare: LiveVerifier['compare'] = async ({ segmentIds }) => ({
	ok: true, version, failures: [],
	checks: segmentIds.flatMap((segmentId, stop) => {
		const check = { segmentId, stop, pixels: 0, channel: 0 };
		return [
			{ ...check, format: 'hub', phase: 'repaint' }, { ...check, format: 'inline', phase: 'repaint' },
			{ ...check, format: 'folder', phase: 'repaint' }, { ...check, format: 'inline', phase: 'compare' },
			{ ...check, format: 'folder', phase: 'compare' }
		];
	})
});

/** 한 덱의 제목을 바꿔 구운 파일과 실제 덱을 구분한다. */
const deck = (title: string) => deckJson({
	id, title, segments: [{ id: 'Intro', scene: 'full-image', sceneVersion: 3, seed: 1, props: { image: 'media:' + image, caption: title, fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }, beats: [] }]
});

/** 새 내용·보관 폴더에서 시작해 통과한 뒤에만 호출자에게 넘긴다. */
async function start({ onTestFinished }: TestContext) {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-live-publication-');
	onTestFinished(tmp.cleanup);
	const roots = { hubRoot: HUB, contentRoot: content.root };
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	const dir = join(dataDir, 'bakes', id);
	const file = join(content.root, 'decks', id, 'deck.json');
	await rename(join(content.root, 'decks'), join(content.root, 'unused'));
	await putDeck(content.root, id, deck('A'));
	const shelf = openMediaShelf(roots, { readCheckout });
	const revisions: string[] = [];
	const media = { check: async () => {} };
	const open = () => createLiveBakes({
		...roots, ...bakePorts, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir, origin: 'http://localhost',
		skipBake: false, watchMode: 'poll',
		objectHomes: () => objectHomes(roots, readCheckout),
		list: (scenes) => listDecks({ contentRoot: content.root, scenes }),
		candidates: (uses) => bakeCandidates(content.root, uses),
		select: (uses) => shelf.selectForBake({ contentRoot: content.root, uses }),
		derived: (uses) => shelf.derived({ contentRoot: content.root, uses }),
		verified: async (hash) => {
			const result = await shelf.verified(hash);
			await media.check();
			return result;
		},
		verifier: { version: async () => version, compare, close: async () => {} },
		publish: (notice) => { if (notice.event === 'decks') revisions.push(notice.data.revision); }
	});
	let live = open();
	onTestFinished(() => live.close());
	const restart = async () => {
		await live.close();
		live = open();
	};
	const status = async () => (await live.decks()).decks[0]?.bake;
	await expect.poll(async () => (await status())?.state, wait).toBe('ready');
	return { file, dir, media, status, revisions, roots, cacheDir, dataDir, restart };
}

it('마지막 매체 확인에서 C로 저장하면 B를 게시하지 않고 A를 지키다가 C만 게시한다', async (ctx) => {
	const { file, dir, media, status } = await start(ctx);
	const pointer = join(dir, '.current');
	const first = await readlink(pointer);
	const paused = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	let saved = false;
	const seen = new Set<string>();
	media.check = async () => {
		if (saved) seen.add(readlinkSync(pointer));
		else if (readdirSync(dir).some((name) => name.startsWith('.next-'))) {
			paused.resolve();
			await resume.promise;
		}
	};
	try {
		writeFileSync(file, deck('B'));
		await paused.promise;
		writeFileSync(file, deck('C'));
		saved = true;
	} finally {
		resume.resolve();
	}
	await expect.poll(() => seen.size, wait).toBeGreaterThan(0);
	expect([...seen]).toEqual([first]);
	expect(await readlink(pointer)).toBe(first);
	expect(await readFile(join(dir, 'last-passed/deck.html'), 'utf8')).toContain('"title":"A"');
	await expect.poll(async () => (await status())?.state, wait).toBe('ready');
	const final = await readlink(pointer);
	expect(final).not.toBe(first);
	expect([...seen].every((name) => name === first || name === final)).toBe(true);
	expect(await readFile(join(dir, 'latest/deck.html'), 'utf8')).toContain('"title":"C"');
});

it('마지막 확인 뒤 같은 파일이 매체 뿌리를 벗어나면 감시 알림 전에도 B 대신 A를 지킨다', async (ctx) => {
	const watch = watcher.watchBakeInputs;
	let hold = true;
	const delayed = vi.spyOn(watcher, 'watchBakeInputs').mockImplementation((o) => watch({
		...o, onChange(change) {
			if (!hold || change.kind !== 'media') o.onChange(change);
		}
	}));
	ctx.onTestFinished(() => { delayed.mockRestore(); });
	const { file, dir, media, status, roots } = await start(ctx);
	const first = await readlink(join(dir, '.current'));
	const bytes = '<svg xmlns="http://www.w3.org/2000/svg" width="21" height="21"/>';
	const hash = createHash('sha256').update(bytes).digest('hex');
	const group = join(roots.contentRoot, 'media/objects', hash.slice(0, 2));
	const outside = join(roots.contentRoot, 'outside');
	await mkdir(group, { recursive: true });
	await writeFile(join(group, hash), bytes);
	let moved = false;
	media.check = async () => {
		if (moved || !readdirSync(dir).some((name) => name.startsWith('.next-'))) return;
		renameSync(group, outside);
		symlinkSync(outside, group, 'dir');
		moved = true;
	};
	writeFileSync(file, deck('B').replace(image, hash));
	await expect.poll(() => moved, wait).toBe(true);
	await expect.poll(async () => (await status()).state, wait).toBe('failed');
	expect(await readlink(join(dir, '.current'))).toBe(first);
	expect(await readFile(join(dir, 'last-passed/deck.html'), 'utf8')).toContain('"title":"A"');
	hold = false;
	await unlink(group);
	await rename(outside, group);
	writeFileSync(file, deck('C').replace(image, hash));
	await expect.poll(async () => (await status()).state, wait).toBe('ready');
	expect(await readFile(join(dir, 'last-passed/deck.html'), 'utf8')).toContain('"title":"C"');
});

it('운영 중 같은 크기로 손상된 ZIP을 목록 요청 없이 알리고 누락 파일도 다시 굽는다', async (ctx) => {
	const { dir, revisions, status } = await start(ctx);
	const pointer = join(dir, '.current');
	const zip = join(dir, 'latest/deck.zip');
	const first = await readlink(pointer);
	const before = await status();
	const bytes = await readFile(zip);
	const attrs = await stat(zip);
	bytes[0] ^= 1;
	const lastNotice = revisions.at(-1);
	await writeFile(zip, bytes);
	await utimes(zip, attrs.atime, attrs.mtime);
	await expect.poll(() => revisions.at(-1), { timeout: 5000 }).not.toBe(lastNotice);
	expect((await status())?.state).toBe('checking');
	await expect.poll(status, wait).toEqual(before);
	const second = await readlink(pointer);
	expect(second).not.toBe(first);
	expect((await readFile(zip))[0]).toBe(0x50);
	await unlink(zip);
	expect((await status())?.state).toBe('checking');
	await expect.poll(status, wait).toEqual(before);
	expect(await readlink(pointer)).not.toBe(second);
	expect((await readFile(zip))[0]).toBe(0x50);
});

it('완료 기록과 게시 링크를 교체하면 바로 판정을 거두고, 원상복구하면 같은 판을 다시 검증한다', async (ctx) => {
	const { dir, status, media } = await start(ctx);
	const pointer = join(dir, '.current');
	const first = await readlink(pointer);
	const before = await status();
	const record = join(dir, 'latest/completion.json');
	const original = await readFile(record);
	const unchanged = new Set<string>();
	media.check = async () => { unchanged.add('매체 재검사'); };
	for (let i = 0; i < 3; i++) expect(await status()).toEqual(before);
	expect(unchanged.size).toBe(0);
	await writeFile(record, '{}');
	expect((await status())?.state).toBe('checking');
	await writeFile(record, original);
	await expect.poll(status, wait).toEqual(before);
	const latest = join(dir, 'latest');
	await unlink(latest);
	await symlink('unknown', latest);
	expect((await status())?.state).toBe('checking');
	await unlink(latest);
	await symlink('.current/latest', latest);
	await expect.poll(status, wait).toEqual(before);
	expect(await readlink(pointer)).toBe(first);
});

it.for(['compare', 'ready', 'font'])('다른 서버의 %s 실패를 덮지 않고 재시작·재검사 때 일시적 실패만 다시 시도한다', async (phase, ctx) => {
	const { file, dir, roots, cacheDir, dataDir, status, revisions, restart } = await start(ctx);
	const latest = join(dir, 'latest');
	const passed = await realpath(latest);
	const stored = JSON.parse(await readFile(join(latest, 'completion.json'), 'utf8'));
	const url = new URL('../../src/slices/stage-build/bake-store.server.ts', import.meta.url);
	const lastNotice = revisions.at(-1);
	const other = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import { restoreBake, withBakeStaging } from '${url.href}';
		import { copyFile, readFile } from 'node:fs/promises';
		import { join } from 'node:path';
		const dir = ${JSON.stringify(passed)};
		const { inputHash, segmentIds, htmlHash, zipHash, verdict } = JSON.parse(await readFile(join(dir, 'completion.json'), 'utf8'));
		const { comparison } = verdict;
		comparison.ok = false;
		comparison.failures = [{
			format: 'folder', stop: 0, segmentId: segmentIds[0], phase: ${JSON.stringify(phase)},
			message: '화면 차이', pixels: 1, channel: 255, evidence: null
		}];
		const input = {
			...${JSON.stringify({ ...roots, id, cacheDir, dataDir })},
			sources: [], inputHash, segmentIds, hasPlaceholder: false, version: comparison.version
		};
		const result = await withBakeStaging(input, async (out) => {
			for (const name of ['deck.html', 'deck.zip']) await copyFile(join(dir, name), join(out, name));
			return { htmlHash, zipHash, verdict };
		}, () => true);
		if (!result) throw new Error('게시하지 못했다');
		const restored = await restoreBake(input);
		if (restored?.verdict.comparison.failures[0]?.phase !== ${JSON.stringify(phase)}) throw new Error('실패 기록을 읽지 못했다');
	`], { encoding: 'utf8', timeout: 10_000 });
	expect(other.status, other.stderr).toBe(0);
	const failed = await realpath(latest);
	expect(failed).not.toBe(passed);
	await expect.poll(() => revisions.at(-1), { timeout: 5000 }).not.toBe(lastNotice);
	const reason = phase === 'compare' ? 'different' : 'unchecked';
	const failure = {
		input: stored.inputHash, state: 'failed', different: [], [reason]: [1],
		places: [{ reason, segment: 'Intro', beat: 0, label: '1번 슬라이드' }]
	};
	await expect.poll(status, wait).toEqual(failure);
	expect(await realpath(latest)).toBe(failed);
	expect(await realpath(join(dir, 'last-passed'))).toBe(passed);
	if (phase === 'font') {
		await writeFile(file, deck('A'));
		expect((await status())?.state).toBe('checking');
	} else await restart();
	await expect.poll(async () => (await status())?.state, wait).not.toBe('checking');
	if (phase === 'compare') {
		expect(await status()).toEqual(failure);
		expect(await realpath(latest)).toBe(failed);
	} else {
		expect(await status()).toEqual({ input: stored.inputHash, state: 'ready', different: [] });
		expect(await realpath(latest)).not.toBe(failed);
		expect(await realpath(latest)).toBe(await realpath(join(dir, 'last-passed')));
	}
});
