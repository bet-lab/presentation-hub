import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, readdir, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { runJsonChild } from '../../src/platform/child-json.server.ts';
import { bakePair, type BakedMediaJson } from '../../src/slices/bake/index.server.ts';
import { autoBake } from '../../src/slices/stage-build/auto-bake.server.ts';
import {
	bakeInputHashes, runAutoBake, runBuilderProcess, sceneMetasOf,
	type AutoBakeRequestJson, type BakedDeckDataJson
} from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { contentRepo } from '../helpers/content-repo.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup(repo = false): Promise<AutoBakeRequestJson> {
	const tmp = await tempDir('ph-auto-bake-');
	cleanups.push(tmp.cleanup);
	const content = repo ? await contentRepo() : await copyExampleContent();
	cleanups.push(content.cleanup);
	const stagingDir = join(tmp.dir, 'stage');
	await mkdir(stagingDir);
	return { hubRoot: HUB, contentRoot: content.root, cacheDir: join(tmp.dir, 'cache'), id: 'demo', stagingDir };
}

const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const deckFile = (req: AutoBakeRequestJson) => join(req.contentRoot, 'decks', req.id, 'deck.json');
const objectFile = (root: string, hash: string) => join(root, 'media/objects', hash.slice(0, 2), hash);

function decode(html: string): { data: BakedDeckDataJson; media: BakedMediaJson } {
	const match = /<script type="application\/json" id="ph-data">(.*?)<\/script>/s.exec(html);
	if (!match) throw new Error('구운 파일에 덱이 없다');
	return JSON.parse(match[1]);
}

async function files(dir: string) {
	const html = await readFile(join(dir, 'deck.html'));
	const zip = await readFile(join(dir, 'deck.zip'));
	const entries = unzipSync(zip);
	const folder = new TextDecoder().decode(entries['index.html']);
	const inline = html.toString('utf8');
	// 두 문서가 함께 쓰는 코드와 글꼴·테마는 그대로이고 ph-data 의 매체 표만 다르다.
	const shell = (doc: string) => doc.replace(/<script type="application\/json" id="ph-data">.*?<\/script>/s, '');
	expect(shell(inline) === shell(folder)).toBe(true);
	expect(folder.includes('data:font/woff2;base64,')).toBe(true);
	expect(decode(inline).data).toEqual(decode(folder).data);
	return { entries, inline: decode(inline), folder: decode(folder), htmlHash: sha(html), zipHash: sha(zip) };
}

describe('자동 굽기 자식', { timeout: 120_000 }, () => {
	it('세대 빌드와 같은 사본의 덱과 선택한 파생본을 두 파일에 싣고 해시·자리·캔버스를 돌려준다', async () => {
		const req = await setup();
		const { hubRoot, contentRoot, cacheDir, stagingDir, id } = req;
		const original = JSON.parse(await readFile(deckFile(req), 'utf8')).segments[0].props.clip.slice(6);
		const clip = await readFile(objectFile(contentRoot, original));
		const play = Buffer.concat([clip, Buffer.from([0, 0, 0, 8, 102, 114, 101, 101])]);
		const hash = sha(play);
		const relation = join(contentRoot, 'media/derived', original);
		await mkdir(relation, { recursive: true });
		await mkdir(dirname(objectFile(contentRoot, hash)), { recursive: true });
		await writeFile(objectFile(contentRoot, hash), play);
		await writeFile(join(relation, `play.v2.${hash}.json`), '{}\n');
		const built = await runBuilderProcess({ hubRoot, contentRoot, cacheDir }, { builderJs: BUILDER, timeoutMs: 120_000 });
		if (!built.ok) throw new Error(JSON.stringify(built.errors));
		const scenes = sceneMetasOf({ generation: built, lastBuild: null });
		const { opened, uses } = await bakePorts.openDeck({ contentRoot, id, scenes });
		if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
		const selection = await bakePorts.selectMedia({ hubRoot, contentRoot }, uses);
		expect(selection.aliases[original]).toBe(hash);
		const result = await runAutoBake(req);
		if (!result.ok) throw new Error(result.message);
		expect((await readdir(stagingDir)).sort()).toEqual(['deck.html', 'deck.zip']);
		for (const name of ['deck.html', 'deck.zip']) expect((await stat(join(stagingDir, name))).mode & 0o777).toBe(0o600);
		const { inline, folder, entries, htmlHash, zipHash } = await files(stagingDir);
		expect(result).toEqual({
			ok: true, id, title: inline.data.deck.title, theme: 'default', generationId: built.manifest.id,
			canvas: { w: 1280, h: 720 }, hasPlaceholder: false,
			segmentIds: ['board-rules', 'local-rule', 'rule-30', 'board-life'],
			stopSegmentIds: [...Array(4).fill('board-rules'), 'local-rule', 'rule-30', ...Array(3).fill('board-life')],
			...selection, ...bakeInputHashes(opened.deck, selection), htmlHash, zipHash
		});
		expect(result.deckHash).toBe(sha(JSON.stringify(inline.data.deck)));
		expect(result.mediaHash).toBe(sha(JSON.stringify(selection)));
		expect(inline.data.aliases).toEqual(selection.aliases);
		expect(Object.keys(entries)).toHaveLength(1 + result.media.length);
		for (const { ref } of result.media) {
			const key = ref.slice(6);
			const embedded = inline.media[key];
			const side = folder.media[key];
			if (!('url' in side)) throw new Error('옆 매체의 주소가 없다');
			const bytes = Buffer.from('url' in embedded ? embedded.url.split(',')[1] : embedded.base64, 'base64');
			expect(sha(bytes)).toBe(key);
			expect(sha(entries[side.url])).toBe(key);
		}
		expect(await readdir(cacheDir)).not.toContain('exports');
	});

	it('빌드 중 덱·매체가 바뀌어도 한 번 연 입력과 한 번 만든 번들·글꼴을 양쪽에 쓴다', async () => {
		const req = await setup();
		const path = deckFile(req);
		const text = await readFile(path, 'utf8');
		const clip = JSON.parse(text).segments[0].props.clip.slice(6);
		const listScenes = vi.fn(bakePorts.listScenes);
		const openDeck = vi.fn(bakePorts.openDeck);
		const selectMedia = vi.fn(bakePorts.selectMedia);
		const subsetFonts = vi.fn(async (input: Parameters<typeof bakePorts.subsetFonts>[0]) => {
			await writeFile(path, '{}');
			await writeFile(objectFile(req.contentRoot, clip), 'changed');
			return bakePorts.subsetFonts(input);
		});
		const result = await autoBake(req, { ...bakePorts, listScenes, openDeck, selectMedia, subsetFonts });
		if (!result.ok) throw new Error(result.message);
		for (const port of [listScenes, openDeck, selectMedia, subsetFonts]) expect(port).toHaveBeenCalledTimes(1);
		const { inline, entries } = await files(req.stagingDir);
		expect(inline.data.deck).toEqual(JSON.parse(text));
		expect(sha(entries[`media/${clip}.mp4`])).toBe(clip);
	});

	it('반복 참조와 픽셀 읽기가 섞여도 해시마다 한 번만 읽고 한 번만 묶는다', async () => {
		const { cacheDir } = await setup();
		const png = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
		const ref = `media:${sha(png)}`;
		const readMedia = vi.fn(async () => ({ bytes: png, type: 'image/png' }));
		const build = vi.fn(async () => ({ ok: true as const, css: '', js: 'export {};', leftovers: [] }));
		const input = {
			entry: '/entry', sceneIds: ['one'], data: {}, inlineDir: join(cacheDir, 'inline'), folderDir: join(cacheDir, 'folder'),
			media: [{ ref, pixels: false }, { ref, pixels: true }]
		};
		const result = await bakePair(input, { build, readMedia });
		expect(result).toEqual({ ok: true, inline: ['index.html'], folder: ['index.html'] });
		expect(build).toHaveBeenCalledTimes(1);
		expect(readMedia).toHaveBeenCalledTimes(1);
		expect(await readFile(join(input.inlineDir, 'index.html'), 'utf8')).toEqual(await readFile(join(input.folderDir, 'index.html'), 'utf8'));
	});
});

describe('자동 굽기의 실패와 회수', { timeout: 120_000 }, () => {
	it('자식이 비정상 종료하거나 다른 꼴로 답하면 경합으로 재시도하지 않는다', async () => {
		const req = await setup();
		const hubRoot = join(dirname(req.stagingDir), 'hub');
		await mkdir(join(hubRoot, 'build'), { recursive: true });
		for (const script of ['process.exit(1)', 'console.log(JSON.stringify({ ok: true }))']) {
			await writeFile(join(hubRoot, 'build/auto-bake.js'), script);
			expect(await runAutoBake({ ...req, hubRoot })).toMatchObject({ ok: false, reason: 'failed' });
		}
	});

	it('명령과 같은 캐시에서 경합을 구별하고 실행 중 신호로 중단한 뒤 다음 덱이 잠금을 회수한다', async () => {
		const req = await setup();
		const { cacheDir, stagingDir, contentRoot } = req;
		const lock = join(cacheDir, '.bake.lock');
		const cli = spawn(process.execPath, [join(HUB, 'build/bake.js'), 'pages', '--content', contentRoot], {
			stdio: 'ignore', env: { ...process.env, HUB_CACHE_DIR: cacheDir }
		});
		const finished = once(cli, 'close');
		try {
			await vi.waitFor(async () => {
				expect((await readdir(lock))[0]).toMatch(new RegExp(`^${cli.pid}-`));
			}, { interval: 10, timeout: 20_000 });
			cli.kill('SIGSTOP');
			expect(await runAutoBake(req)).toMatchObject({ ok: false, reason: 'busy' });
			expect(await readdir(stagingDir)).toEqual([]);
		} finally {
			cli.kill('SIGKILL');
			await finished;
		}

		const controller = new AbortController();
		const task = runAutoBake(req, controller.signal);
		try {
			await vi.waitFor(async () => {
				const [owner] = await readdir(lock);
				expect(owner).toBeTruthy();
				expect(owner.startsWith(`${cli.pid}-`)).toBe(false);
			}, { interval: 10, timeout: 20_000 });
		} finally {
			controller.abort();
			expect(await task).toMatchObject({ ok: false, reason: 'aborted' });
		}
		expect(await runAutoBake(req, controller.signal)).toMatchObject({ ok: false, reason: 'aborted' });
		expect(await readdir(stagingDir)).toEqual([]);
		const next = await runAutoBake({ ...req, id: 'pages' });
		if (!next.ok) throw new Error(next.message);
		expect(next.stopSegmentIds).toHaveLength(11);
		expect(await readdir(cacheDir)).toEqual([]);
	});

	it('깨진 요청과 없는 덱·빈 덱·손상된 매체는 실패하고, 자리 표시는 메타에 남는다', async () => {
		const req = await setup();
		const { contentRoot, stagingDir } = req;
		const bad = await runJsonChild({
			command: process.execPath, args: [join(HUB, 'build/auto-bake.js')], input: {}, timeoutMs: 20_000
		});
		expect(bad).toMatchObject({ ok: true, value: { ok: false, reason: 'failed' } });
		for (const id of ['nonexistent', '../demo']) {
			expect(await runAutoBake({ ...req, id })).toMatchObject({ ok: false, reason: 'failed' });
		}
		const path = deckFile(req);
		const deck = JSON.parse(await readFile(path, 'utf8'));
		const clip = objectFile(contentRoot, deck.segments[0].props.clip.slice(6));
		await writeFile(clip, Buffer.concat([await readFile(clip), Buffer.of(1)]));
		expect(await runAutoBake(req)).toMatchObject({ ok: false, reason: 'failed', message: expect.stringContaining('media-hash-mismatch') });
		await writeFile(path, JSON.stringify({ ...deck, segments: [] }));
		expect(await runAutoBake(req)).toMatchObject({ ok: false, reason: 'failed', message: expect.stringContaining('deck-empty') });
		expect(await readdir(stagingDir)).toEqual([]);
		const placeholder = { ...deck.segments[1], scene: 'placeholder', props: { name: '사진', note: '설명' } };
		await writeFile(path, JSON.stringify({ ...deck, segments: [placeholder] }));
		expect(await runAutoBake(req)).toMatchObject({ ok: true, hasPlaceholder: true, stopSegmentIds: [placeholder.id] });
	});

	it('다른 덱·기기 원본과 캐시, 두 단계 링크로 소스를 거치는 경로와 기존 결과를 보호한다', async () => {
		const req = await setup(true);
		const { contentRoot, cacheDir, stagingDir } = req;
		const dir = dirname(stagingDir);
		const other = join(dir, 'other-deck');
		const device = join(dir, 'device');
		const pages = join(contentRoot, 'decks/pages');
		await rename(pages, other);
		await symlink(other, pages);
		const before = await readFile(join(other, 'deck.json'), 'utf8');
		await mkdir(join(contentRoot, '.git/hub'));
		await mkdir(device);
		await symlink(device, join(contentRoot, '.git/hub/media'));
		await symlink(dir, join(contentRoot, 'exit'));
		const via = join(dir, 'via');
		await symlink(join(contentRoot, 'exit'), via);
		const stageLink = join(dir, 'stage-link');
		await symlink(stagingDir, stageLink);
		const forbidden = [join(other, 'empty'), join(device, 'objects'), join(cacheDir, 'exports/new')];
		for (const path of forbidden) await mkdir(path, { recursive: true });
		for (const path of [...forbidden, join(via, 'stage'), join(dir, 'absent'), stageLink, stageLink + '/']) {
			const result = await runAutoBake({ ...req, stagingDir: path });
			expect(result).toMatchObject({ ok: false, reason: 'failed' });
		}
		for (const path of [other, device, via]) {
			const denied = await runAutoBake({ ...req, cacheDir: join(path, 'new-cache') });
			expect(denied).toMatchObject({ ok: false, reason: 'failed' });
			expect(await readdir(path)).not.toContain('new-cache');
		}
		expect(await readdir(dir)).not.toContain('absent');
		for (const path of [...forbidden, stagingDir]) expect(await readdir(path)).toEqual([]);
		await writeFile(join(stagingDir, 'deck.html'), 'previous');
		expect(await runAutoBake(req)).toMatchObject({ ok: false, reason: 'failed' });
		expect(await readFile(join(stagingDir, 'deck.html'), 'utf8')).toBe('previous');
		expect(await readFile(join(other, 'deck.json'), 'utf8')).toBe(before);
	});
});

it('HTML의 매체만으로 또는 문서까지 합쳐 한도를 넘을 때만 ZIP을 따로 완성한다', async () => {
	const { cacheDir } = await setup();
	const png = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
	const ref = 'media:' + sha(png);
	const readMedia = vi.fn(async () => ({ bytes: png, type: 'image/png' }));
	const build = vi.fn(async () => ({ ok: true as const, css: '', js: 'export {};', leftovers: [] }));
	try {
		for (const limit of [1, 4 * Math.ceil(png.length / 3)]) {
			vi.stubEnv('HUB_TEST_INLINE_LIMIT', String(limit));
			const input = {
				entry: '/entry', sceneIds: ['one'], data: {}, inlineDir: join(cacheDir, 'inline'), folderDir: join(cacheDir, 'folder-' + limit),
				media: [{ ref, pixels: false }]
			};
			const result = await bakePair(input, { build, readMedia });
			expect(result).toMatchObject({ ok: true, inline: 'too-large', folder: ['index.html', 'media/' + sha(png) + '.png'] });
			await expect(stat(input.inlineDir)).rejects.toMatchObject({ code: 'ENOENT' });
			expect(await readFile(join(input.folderDir, 'media', sha(png) + '.png'))).toEqual(png);
		}
		expect(build).toHaveBeenCalledTimes(2);
		expect(readMedia).toHaveBeenCalledTimes(2);
	} finally {
		vi.unstubAllEnvs();
	}
});
