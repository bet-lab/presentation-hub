/** 계약의 파일 이름과 운영체제가 푸는 링크 대상을 같은 테마 사본에서 구별한다. */
import { copyFile, mkdir, realpath, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { withBakeSources } from '../../src/slices/stage-build/builder.server.ts';
import { buildGeneration } from '../../src/slices/stage-build/index.server.ts';
import { sourceChanges } from '../../src/slices/stage-build/source-check.server.ts';
import { copyExampleContent, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT, themeCss } from '../helpers/theme.ts';

it('CSS의 파일·폴더·링크 이름은 철자까지 확인하고 링크 대상은 파일시스템을 따른다', async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-theme-names-');
	onTestFinished(cache.cleanup);
	const req = { contentRoot: content.root, hubRoot: HUB, cacheDir: cache.dir };
	const root = join(content.root, 'themes');
	const font = join(HUB, 'src/themes/default/fonts/Pretendard-Regular.subset.woff2');
	const theme = async (id: string, path: string, sheet = 'theme.css') => {
		const dir = join(root, id);
		await mkdir(dir);
		const css = themeCss(id, `@font-face { font-family: ${id}__Brand; src: url(./${path}); }`);
		await writeFile(join(dir, sheet), css);
		return dir;
	};
	const file = await theme('file', 'brand.woff2');
	await copyFile(font, join(file, 'Brand.woff2'));
	const folder = await theme('folder', 'fonts/brand.woff2');
	await mkdir(join(folder, 'Fonts'));
	await copyFile(font, join(folder, 'Fonts/brand.woff2'));
	const alias = await theme('alias', 'brand.woff2');
	await symlink('../file/Brand.woff2', join(alias, 'Brand.woff2'));
	const parent = await theme('parent', 'fonts/brand.woff2');
	await symlink('../folder/Fonts', join(parent, 'Fonts'), 'dir');
	const child = await theme('child', 'fonts/Brand.woff2');
	await symlink('../folder/Fonts', join(child, 'fonts'), 'dir');
	await theme('sheet', 'brand.woff2', 'Theme.css');

	// 물리 대상의 철자는 OS가 고른다. 다른 파일시스템에서는 그 이름으로도 파일을 둔다.
	const shared = join(root, '_shared');
	await mkdir(shared);
	await copyFile(font, join(shared, '글꼴-Brand.woff2'));
	const spelling = '글꼴-brand.woff2'.normalize('NFD');
	if (!await realpath(join(shared, spelling)).catch(() => null)) await copyFile(font, join(shared, spelling));
	await writeFile(join(shared, 'OFL.txt'), 'license');
	const valid = await theme('valid', 'fonts/brand.woff2');
	await symlink('../_shared', join(valid, 'fonts'), 'dir');
	await symlink(spelling, join(shared, 'brand.woff2'));
	await writeFile(join(valid, 'Tokens.ts'), "export const tokens = { '--font-heading': 'wrong' };");

	const built = await buildGeneration(req, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!built.ok) throw new Error(JSON.stringify(built.errors));
	expect(built.themeErrors.map(({ theme, rule }) => [theme, rule])).toEqual(
		['alias', 'child', 'file', 'folder', 'parent'].map((id) => [id, 'theme-font-file'])
	);
	expect(built.manifest.themes.sheet).toBeUndefined();
	expect(built.manifest.themes.valid?.fonts).toEqual(['themes/valid/fonts/brand.woff2']);
	if (!built.sourcePins) throw new Error('원본 상태가 없다');
	expect(sourceChanges(req, built.sourcePins)()).toEqual([]);
	const metadata = await withBakeSources(req, scanScenes, HUB_THEME_CONTRACT, async ({ themes, metadata }) => {
		const selected = themes.passed.find(({ id }) => id === 'valid');
		if (!selected) throw new Error('링크가 가리키는 글꼴을 찾지 못했다');
		return metadata(selected);
	});
	expect(metadata).toEqual({ tokens: {}, fontNotices: ['license'] });
});
