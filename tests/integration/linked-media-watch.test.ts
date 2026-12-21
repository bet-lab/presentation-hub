import { createHash } from 'node:crypto';
import { mkdir, readFile, readlink, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import { bakeCandidates, objectHomes, openMediaShelf } from '../../src/slices/media/index.server.ts';
import { watchBakeInputs, type BakeChangeJson } from '../../src/slices/stage-build/bake-watch.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';

const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;

/** 빌더·매체 선택·판정과 보관은 실제 경로다. 화면 비교 결과만 고정한다. */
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

it.each(['native', 'poll'] as const)('%s 감시가 링크된 파생본 폴더의 새 선택으로 판정을 거두고 다시 게시한다', async (watchMode) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-live-linked-media-');
	onTestFinished(tmp.cleanup);
	const contentRoot = content.root;
	await rename(join(contentRoot, 'decks/pages'), join(contentRoot, 'aside'));
	const demo = JSON.parse(await readFile(join(contentRoot, 'decks/demo/deck.json'), 'utf8'));
	const original: string = demo.segments[0].props.clip.slice(6);
	const object = (hash: string) => join(contentRoot, 'media/objects', hash.slice(0, 2), hash);
	const bytes = Buffer.concat([await readFile(object(original)), Buffer.from([0, 0, 0, 8, 102, 114, 101, 101])]);
	const play = createHash('sha256').update(bytes).digest('hex');
	await mkdir(dirname(object(play)), { recursive: true });
	await writeFile(object(play), bytes);
	const outside = join(tmp.dir, 'relations');
	await mkdir(outside);
	await mkdir(join(contentRoot, 'media/derived'), { recursive: true });
	await symlink(outside, join(contentRoot, 'media/derived', original), 'dir');

	const roots = { hubRoot: HUB, contentRoot };
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	const shelf = openMediaShelf(roots, { readCheckout });
	const verified = vi.fn(shelf.verified);
	const live = createLiveBakes({
		...roots, ...bakePorts, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir, origin: 'http://localhost',
		skipBake: false, watchMode, publish() {},
		objectHomes: () => objectHomes(roots, readCheckout),
		list: (scenes) => listDecks({ contentRoot, scenes }),
		candidates: (uses) => bakeCandidates(contentRoot, uses),
		select: (uses) => shelf.selectForBake({ contentRoot, uses }),
		derived: (uses) => shelf.derived({ contentRoot, uses }), verified,
		verifier: { version: async () => version, compare, close: async () => {} }
	});
	onTestFinished(live.close);
	const status = async () => (await live.decks()).decks[0].bake;
	const dir = join(dataDir, 'bakes/demo');
	const pointer = join(dir, '.current');
	const html = () => readFile(join(dir, 'latest/deck.html'), 'utf8');
	const wait = { timeout: 25_000 };
	await expect.poll(async () => (await status()).state, wait).toBe('ready');
	const first = await status();
	const previous = await readlink(pointer);
	expect(await html()).toContain(`"${original}":"${original}"`);
	verified.mockClear();
	await writeFile(join(outside, `play.v2.${play}.json`), '{}\n');
	await expect.poll(() => verified.mock.calls.some(([hash]) => hash === play), { timeout: 5000 }).toBe(true);
	await expect.poll(status, wait).toMatchObject({ state: 'checking', input: expect.not.stringMatching(first.input) });
	await expect.poll(async () => (await status()).state, wait).toBe('ready');
	expect((await status()).input).not.toBe(first.input);
	expect(await readlink(pointer)).not.toBe(previous);
	expect(await html()).toContain(`"${original}":"${play}"`);
});

it.each(['native', 'poll'] as const)('%s 감시가 끊어진 매체 링크 복구와 교체·삭제를 해당 해시로만 알린다', async (watchMode) => {
	const tmp = await tempDir('ph-watch-media-');
	onTestFinished(tmp.cleanup);
	const root = tmp.dir;
	const hash = 'ab'.repeat(32);
	const folder = join(root, 'media/derived', hash);
	const meta = join(root, 'media/meta/ab', hash + '.json');
	const objects = join(root, 'media/objects');
	const target = join(root, 'external');
	const bytes = join(objects, 'source');
	const relation = join(target, 'play.v1.' + 'c'.repeat(64) + '.json');
	for (const dir of [dirname(folder), dirname(meta), join(objects, 'ab')]) await mkdir(dir, { recursive: true });
	await symlink(target, folder, 'dir');
	await symlink(join(root, 'description'), meta);
	await symlink(bytes, join(objects, 'ab', hash));
	const changes: BakeChangeJson[] = [];
	const watch = watchBakeInputs({ contentRoot: root, objectHomes: [objects], watchMode, onChange: (event) => changes.push(event) });
	onTestFinished(watch.close);
	const observe = async (act: () => Promise<unknown>) => {
		changes.length = 0;
		await act();
		await expect.poll(() => changes, { timeout: 4000 }).toEqual([{ kind: 'media', hash }]);
	};
	await mkdir(target);
	await observe(() => writeFile(relation, '{}'));
	await observe(() => rename(relation, join(target, 'side')));
	await observe(() => rename(join(target, 'side'), relation));
	await observe(() => rename(target, join(root, 'away')));
	await observe(() => rename(join(root, 'away'), target));
	await observe(() => unlink(relation));
	// 감시를 설치한 뒤 들어온 폴더 링크도 새 대상에서 계속 읽는다.
	const next = join(root, 'next');
	await mkdir(next);
	const moved = join(next, 'play.v1.' + 'd'.repeat(64) + '.json');
	await writeFile(moved, '{}');
	await symlink(next, join(root, 'replacement'), 'dir');
	await observe(() => rename(join(root, 'replacement'), folder));
	await observe(() => unlink(moved));
	for (const file of [join(root, 'description'), bytes]) {
		await observe(() => writeFile(file, 'first'));
		await writeFile(join(root, 'incoming'), 'other');
		await observe(() => rename(join(root, 'incoming'), file));
		await observe(() => unlink(file));
		await observe(() => writeFile(file, 'back'));
	}
});
