import { existsSync } from 'node:fs';
import { cp, mkdir, realpath, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { expect, it } from 'vitest';
import { resolveLinkInside, resolveLinkInsideSync } from '../../src/platform/resolve-link.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration } from '../../src/slices/stage-build/index.server.ts';
import { sourceChanges } from '../../src/slices/stage-build/source-check.server.ts';
import { copyExampleContent, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

async function resolveBoth(root: string, link: string) {
	const result = await resolveLinkInside(root, link);
	expect(resolveLinkInsideSync(root, link)).toEqual(result);
	return result;
}

it.for(['대소문자', '한글 조합', '상위 폴더'] as const)('절대 링크의 %s 차이는 파일시스템이 같은 폴더로 볼 때만 허용한다', async (kind, ctx) => {
	const tmp = await tempDir('ph-link-');
	ctx.onTestFinished(tmp.cleanup);
	const original = join(tmp.dir, '장면', 'scenes');
	await mkdir(original, { recursive: true });
	const root = await realpath(original);
	const alternate = {
		'대소문자': join(dirname(root), 'SCENES'),
		'한글 조합': root.normalize('NFC') === root ? root.normalize('NFD') : root.normalize('NFC'),
		'상위 폴더': join(tmp.dir, '장면2', 'scenes')
	}[kind];
	// 두 철자를 구분하는 기기에서도 똑같은 이름의 파일이 양쪽에 모두 있게 한다.
	const same = existsSync(alternate);
	const body = join(root, 'body');
	await writeFile(body, 'inside');
	if (!same) {
		await mkdir(alternate, { recursive: true });
		await writeFile(join(alternate, 'body'), 'outside');
	}
	await symlink(join(alternate, 'body'), join(root, 'middle'));
	await symlink('middle', join(root, 'entry'));
	const result = await resolveBoth(root, join(root, 'entry'));
	if (same) expect(result).toEqual({ path: body });
	else expect(result).toEqual({ reason: expect.stringContaining('밖') });
});

it('절대 경로의 중간 링크나 ..로 뿌리 밖을 거쳐 같은 파일로 돌아와도 건너뛴다', async (ctx) => {
	const tmp = await tempDir('ph-link-');
	ctx.onTestFinished(tmp.cleanup);
	const root = join(tmp.dir, 'content', 'scenes');
	await mkdir(root, { recursive: true });
	const body = join(root, 'body');
	await writeFile(body, '');
	await symlink(dirname(root), join(tmp.dir, 'alias'), 'dir');
	await symlink(root, join(tmp.dir, 'back'), 'dir');
	for (const target of [join(tmp.dir, 'alias', 'scenes', 'body'), join(tmp.dir, 'back', 'body'), [root, '..', 'scenes', 'body'].join(sep)]) {
		const link = join(root, 'entry');
		await symlink(target, link);
		expect(await realpath(link)).toBe(body);
		expect(await resolveBoth(root, link)).toEqual({ reason: expect.stringContaining('밖') });
		await unlink(link);
	}
});

it('장면 진입 파일의 절대 링크를 빌더와 게시 직전 대조가 같은 뿌리에서 판정한다', async (ctx) => {
	const content = await copyExampleContent();
	ctx.onTestFinished(content.cleanup);
	const cache = await tempDir('ph-cache-');
	ctx.onTestFinished(cache.cleanup);
	const req = { contentRoot: content.root, hubRoot: HUB, cacheDir: cache.dir };
	const root = join(content.root, 'scenes');
	const body = join(root, 'sample-card', 'body.svelte');
	const entry = join(root, 'sample-card', 'Scene.svelte');
	const alternate = join(content.root, 'SCENES', 'sample-card', 'body.svelte');
	await rename(entry, body);
	const same = existsSync(alternate);
	if (!same) {
		await mkdir(dirname(alternate), { recursive: true });
		await cp(body, alternate);
	}
	await symlink(alternate, entry);
	const built = await buildGeneration(req, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!built.ok || !built.sourcePins) throw new Error('빌드한 원본 상태가 없다');
	expect(Object.hasOwn(built.manifest.scenes, 'sample-card')).toBe(same);
	const compare = sourceChanges(req, built.sourcePins);
	expect(compare()).toEqual([]);
	await symlink(body, join(content.root, 'back'));
	await unlink(entry);
	await symlink(same ? join(content.root, 'back') : body, entry);
	expect(compare().map(({ path }) => path)).toEqual(['scenes/sample-card/Scene.svelte']);
});
