/** 읽기 전용 폴더에서는 테마 하나를 읽지 못해도 다른 원문과 두 목록을 그대로 내준다. */
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { checkLibraryMedia } from '../../src/apps/library.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

async function get(hub: Hub, path: string, status = 200) {
	const response = await fetch(hub.url + '/api/' + path);
	const text = await response.text();
	expect(response.status, path + text + hub.output()).toBe(status);
	expect(text).not.toContain('LINK_TARGET_DO_NOT_RETURN');
	return { tag: response.headers.get('etag'), text, body: JSON.parse(text) };
}

it('테마 메타 자리에 폴더나 링크가 있어도 정상 행·쓰인 곳·개별 원문을 보존하고 손상된 파일을 진단한다', async ({ onTestFinished }) => {
	const { root, cleanup } = await copyExampleContent();
	onTestFinished(cleanup);
	const hub = await startHub({ content: root, env: { pnpm_config_offline: 'true' } });
	onTestFinished(hub.close);
	const theme = 'themes/paper-register';
	const item = 'library/items/site-cellular-patterns';
	const before = await get(hub, theme);
	const reference = await get(hub, item);
	const themes = (await get(hub, 'themes')).body;
	const library = (await get(hub, 'library')).body;
	expect(themes).toMatchObject({ writable: false, issues: [] });
	expect(library).toMatchObject({ writable: false, themeIssues: [] });
	expect(before.tag).toMatch(/^"[a-f0-9]{64}"$/);

	const bad = 'themes/bad/theme.json';
	await mkdir(join(root, bad), { recursive: true });
	const one = (await get(hub, 'themes')).body;
	expect(one.issues).toMatchObject([{ file: bad, path: '', rule: 'theme-path' }]);
	expect(one).toEqual({ ...themes, issues: one.issues });
	expect((await get(hub, 'library')).body).toEqual({ ...library, themeIssues: one.issues });
	expect(await get(hub, theme)).toEqual(before);
	expect(await get(hub, item)).toEqual(reference);
	expect((await get(hub, 'themes/bad', 422)).body.issues).toEqual(one.issues);
	await get(hub, 'themes/absent', 404);
	const checked = await checkLibraryMedia({ hubRoot: HUB, contentRoot: root }, { readCheckout });
	expect(checked.issues).toContainEqual(one.issues[0]);

	// CSS가 있어도 링크를 메타 없는 구형 테마로 취급하지 않는다.
	for (const id of ['linked', 'broken']) {
		await mkdir(join(root, 'themes', id));
		await writeFile(join(root, 'themes', id, 'theme.css'), '');
	}
	const outside = join(dirname(root), 'outside.json');
	await writeFile(outside, JSON.stringify({
		v: 1, id: 'linked', name: 'LINK_TARGET_DO_NOT_RETURN', status: 'candidate', sources: [], reinterpret: []
	}));
	await symlink(outside, join(root, 'themes/linked/theme.json'));
	await symlink(join(root, theme), join(root, 'themes/alias'));
	await writeFile(join(root, 'themes/broken/theme.json'), '{');
	const mixed = (await get(hub, 'themes')).body;
	expect(mixed.issues.map(({ file }: { file: string }) => file).sort()).toEqual([
		'themes/alias', bad, 'themes/broken/theme.json', 'themes/linked/theme.json'
	]);
	expect(mixed).toEqual({ ...themes, issues: mixed.issues });
	expect((await get(hub, 'library')).body).toEqual({ ...library, themeIssues: mixed.issues });
	expect(await get(hub, theme)).toEqual(before);
	for (const id of ['alias', 'broken', 'linked']) {
		expect((await get(hub, 'themes/' + id, 422)).body.issues).toEqual(mixed.issues);
	}
}, 60_000);
