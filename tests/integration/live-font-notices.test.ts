/** 글꼴 링크가 읽는 고지의 원문과 실제 게시된 두 파일을 대조한다. */
import { readlinkSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, readlink, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { expect, it, vi, type TestContext } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import { createLiveBakes, runBuilderProcess, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import * as tree from '../../src/slices/stage-build/tree-watch.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { themeCss } from '../helpers/theme.ts';

const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;
const wait = { timeout: 30_000 };

/** 실제 빌더와 게시 경로를 쓰고 화면 대조가 끝나는 순간만 제어한다. */
async function start({ onTestFinished }: TestContext, { initial, sibling, recover }: { initial?: string; sibling: boolean; recover?: boolean }) {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-notices-');
	onTestFinished(tmp.cleanup);
	const contentRoot = content.root;
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	const dir = join(dataDir, 'bakes/test');
	const pointer = join(dir, '.current');
	const folder = join(contentRoot, 'themes/_fonts');
	const ink = join(contentRoot, 'themes/ink');
	await mkdir(folder);
	await mkdir(ink);
	await copyFile(join(HUB, 'src/themes/default/fonts/Pretendard-Regular.subset.woff2'), join(folder, 'face.woff2'));
	await symlink('../_fonts/face.woff2', join(ink, 'brand.woff2'));
	await writeFile(join(ink, 'theme.css'), themeCss('ink', '@font-face { font-family: ink__Brand; src: url(brand.woff2); }'));
	const notice = join(folder, 'NOTICE.txt');
	if (initial) await writeFile(notice, initial);
	await rename(join(contentRoot, 'decks'), join(contentRoot, 'unused'));
	const save = (title: string, id = 'test', theme = 'ink') => putDeck(contentRoot, id, deckJson({
		id, title, segments: [{ id: 'one', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title }, beats: [] }]
	}).replace('"theme": "default"', `"theme": "${theme}"`));
	await save('A');
	if (sibling) await save('Z', 'sibling', 'default');

	const passed: LiveVerifier['compare'] = async () => {
		const at = { stop: 0, segmentId: 'one', pixels: 0, channel: 0 };
		return { version, ok: true, failures: [], checks: [
			{ ...at, format: 'hub', phase: 'repaint' }, { ...at, format: 'inline', phase: 'repaint' },
			{ ...at, format: 'folder', phase: 'repaint' }, { ...at, format: 'inline', phase: 'compare' },
			{ ...at, format: 'folder', phase: 'compare' }
		] };
	};
	const compare = vi.fn(passed);
	const live = createLiveBakes({
		...bakePorts, hubRoot: HUB, contentRoot, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir,
		origin: 'http://localhost', skipBake: false, watchMode: 'poll', startBlocked: recover, publish() {},
		objectHomes: async () => [], candidates: async () => [], derived: async () => [],
		select: async () => ({ media: [], aliases: {} }), verified: async () => true,
		verifier: { version: async () => version, compare, close: async () => {} },
		list: (scenes) => listDecks({ contentRoot, scenes })
	});
	onTestFinished(live.close);
	if (recover) {
		await expect(live.decks()).rejects.toMatchObject({ status: 503 });
		const built = await runBuilderProcess({ hubRoot: HUB, contentRoot, cacheDir: join(tmp.dir, 'candidate') }, {
			builderJs: BUILDER, timeoutMs: 25_000
		});
		if (!built.ok) throw new Error(JSON.stringify(built.errors));
		expect(built.fontNoticeFolders).toContainEqual(['content', 'themes/_fonts', 'ink']);
		expect(await live.publishValidated(built, async () => true)).toBe(true);
	}
	const ready = async () => (await live.decks()).decks.map((deck) => deck.bake.state);
	await expect.poll(ready, wait).toEqual(sibling ? ['ready', 'ready'] : ['ready']);
	const next = async (change: () => Promise<unknown>) => {
		const before = await readlink(pointer);
		await change();
		await expect.poll(() => readlink(pointer), wait).not.toBe(before);
	};
	const notices = async () => {
		const html = await readFile(join(dir, 'latest/deck.html'), 'utf8');
		const zip = unzipSync(await readFile(join(dir, 'latest/deck.zip')));
		return [html, new TextDecoder().decode(zip['index.html'])].map((text) =>
			JSON.parse(text.match(/id="ph-font-notices">([^<]*)</)?.[1] ?? 'null'));
	};
	return { folder, notice, compare, passed, pointer, save, next, notices, siblingPointer: join(dataDir, 'bakes/sibling/.current') };
}

it('실제 글꼴 옆 고지의 변경·추가·삭제를 두 형식에 반영하고 다른 테마는 다시 대조하지 않는다', async (ctx) => {
	const { folder, notice, compare, next, notices, siblingPointer } = await start(ctx, { initial: 'A', sibling: true });
	const before = await readlink(siblingPointer);
	expect(await notices()).toEqual([['A'], ['A']]);
	await next(() => writeFile(notice, 'B'));
	expect(await notices()).toEqual([['B'], ['B']]);
	await next(() => writeFile(join(folder, 'COPYRIGHT-extra'), 'C'));
	const [html, zip] = await notices();
	expect(html.toSorted()).toEqual(['B', 'C']);
	expect(zip).toEqual(html);
	await next(() => unlink(notice));
	expect(await notices()).toEqual([['C'], ['C']]);
	expect(await readlink(siblingPointer)).toBe(before);
	expect(compare).toHaveBeenCalledTimes(5);
});

it('시작 복구로 인수한 세대도 글꼴 링크의 실제 폴더에 생긴 첫 고지를 두 형식에 싣는다', async (ctx) => {
	const { notice, next, notices } = await start(ctx, { sibling: false, recover: true });
	expect(await notices()).toEqual([[], []]);
	await next(() => writeFile(notice, 'E'));
	expect(await notices()).toEqual([['E'], ['E']]);
});

it('감시 알림이 오기 전 대조 끝에 첫 고지가 생기면 중간 판을 게시하지 않는다', async (ctx) => {
	const watch = vi.spyOn(tree, 'watchTree').mockReturnValue({ checkpoint() {}, close() {} });
	ctx.onTestFinished(() => watch.mockRestore());
	const { notice, compare, passed, pointer, save, next, notices } = await start(ctx, { sibling: false });
	const before = await readlink(pointer);
	const seen: string[] = [];
	compare.mockImplementation(async (...args) => {
		const result = await passed(...args);
		seen.push(readlinkSync(pointer));
		if (seen.length === 1) writeFileSync(notice, 'D');
		return result;
	});
	await next(() => save('B'));
	expect(seen).toEqual([before, before]);
	expect(await notices()).toEqual([['D'], ['D']]);
});
