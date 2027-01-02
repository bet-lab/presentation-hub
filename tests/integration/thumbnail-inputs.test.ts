import { readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { segmentMediaUses } from '../../src/slices/deck-catalog/index.server.ts';
import { previewDeck, scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, sceneMetasOf, thumbnailSource } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { HUB, quietLog, tempDir } from '../helpers/build.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { HUB_THEME_CONTRACT, themeCss } from '../helpers/theme.ts';

it('검사 뒤 원본이 바뀌어도 사본에 있는 글꼴을 서명하고 다음 세대에서 새 글꼴을 구별한다', async ({ onTestFinished }) => {
	const content = await copyFixtureContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-thumbnail-theme-');
	onTestFinished(cache.cleanup);
	const plain = join(content.root, 'themes/plain');
	const file = join(content.root, 'themes/shared.woff2');
	await symlink('..', join(plain, 'root'));
	await writeFile(join(plain, 'theme.css'), themeCss('plain', '@font-face { font-family: plain__face; src: url(root/shared.woff2); }'));
	const font = (weight: string) => readFile(join(HUB, 'src/themes/default/fonts/Pretendard-' + weight + '.subset.woff2'));
	const regular = await font('Regular');
	const bold = await font('Bold');
	await writeFile(file, regular);
	const build = async (afterHash?: () => Promise<void>) => {
		const result = await buildGeneration(
			{ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog, afterHash
		);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		expect(result.themeErrors).toEqual([]);
		const path = 'themes/plain/root/shared.woff2';
		expect(result.manifest.themes.plain?.fonts).toEqual([path]);
		const signatures = new Map(result.manifest.signatures?.themes);
		return { font: await readFile(join(result.dir, path)), plain: signatures.get('plain'), other: signatures.get('default') };
	};
	const first = await build(() => writeFile(file, bold));
	const second = await build();
	expect(first.font).toEqual(regular);
	expect(second.font).toEqual(bold);
	expect(second.plain).not.toBe(first.plain);
	expect(second.other).toBe(first.other);
	await writeFile(join(plain, 'tokens.ts'), "export const tokens = { '--font-heading': 'plain__face' };\n");
	const withTokens = await build();
	expect(withTokens.plain).not.toBe(second.plain);
	expect(withTokens.other).toBe(second.other);
});

it('첫 대기와 목표 대기에서 실제 그리는 앞뒤 자리의 시각과 파생본만 서명한다', async ({ onTestFinished }) => {
	const content = await copyFixtureContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-thumbnail-stops-');
	onTestFinished(cache.cleanup);
	const generation = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!generation.ok) throw new Error(JSON.stringify(generation.errors));
	const current = { generation, lastBuild: null };
	const scenes = sceneMetasOf(current);
	const original = '1'.repeat(64);
	const base = { scene: 'title', sceneVersion: 1, seed: 1, props: { title: '첫 장' }, beats: [] };
	const signature = async (last: number, next: number, play: string, poster: string, language?: 'ko' | 'en' | 'mixed') => {
		const deck = {
			v: 1, id: 'jump', title: '제목', theme: 'default', canvas: { w: 1280, h: 720 }, ...(language && { language }),
			segments: [
				{ ...base, id: 'start' },
				{ ...base, id: 'image', scene: 'full-image', sceneVersion: 3, props: { image: 'media:' + original, caption: '', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } },
				{ ...base, id: 'prev', beats: [{ at: 1, dur: last }] },
				{ ...base, id: 'target' },
				{ ...base, id: 'next', beats: [{ at: 1, dur: next }] }
			]
		};
		const seen: string[] = [];
		const result = await thumbnailSource(current, { deck: 'jump', stop: '4' }, new URLSearchParams(), false, {
			open: async () => ({ opened: { ok: true, deck, warnings: [] }, derived: [{ original, play, poster }] }),
			expand: (input) => expandDeck(input, scenes),
			preview: previewDeck,
			hashes: (segment) => segmentMediaUses([segment], scenes).map(({ ref }) => ref.slice('media:'.length)),
			hasMedia: async (hash) => { seen.push(hash); return true; }
		});
		if ('status' in result) throw new Error(result.message);
		expect.soft(seen).toEqual([play, poster]);
		return result.signature;
	};
	const play = '2'.repeat(64);
	const poster = '3'.repeat(64);
	const initial = await signature(400, 400, play, poster);
	expect.soft(await signature(800, 400, play, poster)).not.toBe(initial);
	expect.soft(await signature(400, 800, play, poster)).toBe(initial);
	expect.soft(await signature(400, 400, '4'.repeat(64), poster)).not.toBe(initial);
	expect.soft(await signature(400, 400, play, '5'.repeat(64))).not.toBe(initial);
	// 문서의 lang이 같으면 전에 찍은 그림을 그대로 쓴다
	expect.soft(await signature(400, 400, play, poster, 'ko')).toBe(initial);
	expect.soft(await signature(400, 400, play, poster, 'mixed')).toBe(initial);
	expect.soft(await signature(400, 400, play, poster, 'en')).not.toBe(initial);
});

it('옮기기 전 매체의 파생본 변경도 감지하되 같은 판의 구간이 함께 쓸 때만 파일을 요구한다', async ({ onTestFinished }) => {
	const content = await copyFixtureContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-thumbnail-media-');
	onTestFinished(cache.cleanup);
	const file = join(content.root, 'scenes/media-card/scene.ts');
	await writeFile(file, (await readFile(file, 'utf8')).replace('version: 1', 'version: 2, migrate: (props) => props'));
	const generation = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!generation.ok) throw new Error(JSON.stringify(generation.errors));
	const current = { generation, lastBuild: null };
	const scenes = sceneMetasOf(current);
	const original = '1'.repeat(64);
	const old = { id: 'old', scene: 'media-card', sceneVersion: 1, seed: 1, props: { title: '그림', image: 'media:' + original }, beats: [] };
	const latest = { ...old, id: 'latest', sceneVersion: 2 };
	/** 원본과 파생본이 모두 없을 때 구간 순서와 선택한 파생본만 바꾼다. */
	const source = (segments: typeof old[], play: string) => thumbnailSource(current, { deck: 'image', stop: '0' }, new URLSearchParams(), false, {
		open: async () => ({
			opened: { ok: true, deck: { v: 1, id: 'image', title: '그림', theme: 'default', canvas: { w: 1280, h: 720 }, segments }, warnings: [] },
			derived: [{ original, play, poster: null }]
		}),
		expand: (input) => expandDeck(input, scenes),
		preview: previewDeck,
		hashes: (segment) => segmentMediaUses([segment], scenes).map(({ ref }) => ref.slice('media:'.length)),
		hasMedia: async () => false
	});
	const play = '2'.repeat(64);
	for (const pair of [[latest, old], [old, latest]]) expect(await source(pair, play)).toMatchObject({ status: 422 });
	const first = await source([old], play);
	const second = await source([old], '3'.repeat(64));
	if ('status' in first || 'status' in second) throw new Error('구판의 매체를 요구했다');
	expect(first.cacheable).toBe(false);
	expect(second.signature).not.toBe(first.signature);
});
