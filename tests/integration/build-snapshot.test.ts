/** 같은 세대 키에는 탐색·검사 때 읽은 장면과 테마만 들어가야 한다. */
import { spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, readdir, readFile, realpath, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it, type TestContext } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { scenePathKey } from '../../src/slices/stage-build/scene-source.server.ts';
import { affected, sourceChanges } from '../../src/slices/stage-build/source-check.server.ts';
import { themeLinks } from '../../src/slices/stage-build/theme-links-watch.server.ts';
import { copyExampleContent, HUB, HUB_SCENES, listFiles, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT, themeCss, themeRoot } from '../helpers/theme.ts';

/** 각 시험이 독립된 콘텐츠와 캐시를 쓰며 빌드가 실패해도 둘 다 치운다. */
async function fixture({ onTestFinished }: TestContext) {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-cache-');
	onTestFinished(cache.cleanup);
	const req = { contentRoot: content.root, hubRoot: HUB, cacheDir: cache.dir };
	const path = (rel: string) => join(content.root, rel);
	const put = async (rel: string, text: string) => {
		await mkdir(dirname(path(rel)), { recursive: true });
		await writeFile(path(rel), text);
	};
	const build = (afterHash?: () => Promise<void>) => buildGeneration(req, scanScenes, HUB_THEME_CONTRACT, quietLog, afterHash);
	const cold = async () => {
		const fresh = await tempDir('ph-cold-');
		onTestFinished(fresh.cleanup);
		return buildGeneration({ ...req, cacheDir: fresh.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
	};
	return { path, put, build, cold, req };
}

/** 성공한 경우만 산출물을 열고, 거절되면 그 이유를 보인다. */
function success(result: BuildJson) {
	if (!result.ok) throw new Error(JSON.stringify(result.errors));
	return result;
}

const card = 'scenes/sample-card';
const definition = `${card}/scene.ts`;
const entry = `${card}/Scene.svelte`;
const kit = "import { defineScene } from '@presentation-hub/scene-kit';\n";

/** 실제로 묶인 장면에서 링크를 따라 읽은 값을 확인한다. */
async function cardCode({ dir, manifest }: Extract<BuildJson, { ok: true }>) {
	const scene = manifest.scenes['sample-card'];
	if (!scene) throw new Error('sample-card 장면이 없다.');
	return readFile(join(dir, scene.js), 'utf8');
}

describe('세대를 만드는 동안의 입력', () => {
	it('한글·대소문자와 폴더 링크 뒤의 ..를 운영체제와 같이 풀고 실제 장면과 테마의 저장만 찾는다', async (ctx) => {
		const { build, req, path, put } = await fixture(ctx);
		await mkdir(path(`${card}/assets/parts`), { recursive: true });
		await symlink('assets/parts', path(`${card}/components`), 'dir');
		const hero = `${card}/assets/Hero.svelte`;
		await rename(path(entry), path(hero));
		await symlink('components/../Hero.svelte', path(entry));
		const sheet = 'themes/_shared/장면.css';
		await put(sheet, themeCss('ink'));
		await mkdir(path('themes/ink'));
		for (const [from, to, alias] of [
			[hero, `${card}/assets/hero.svelte`, `${card}/alternate.svelte`],
			[sheet, sheet.normalize('NFD'), 'themes/ink/theme.css']
		]) {
			// 두 이름이 다른 파일시스템이면 실제로 두 파일을 두고 링크가 고른 쪽만 확인한다.
			if (!await realpath(path(to)).catch(() => null)) await cp(path(from), path(to));
			await symlink(path(to), path(alias));
		}
		const built = success(await build());
		if (!built.sourcePins) throw new Error('원본 상태가 없다');
		const compare = sourceChanges(req, built.sourcePins);
		expect(compare()).toEqual([]);
		expect(compare()).toEqual([]);
		await put(hero, '<h1>다음</h1>');
		expect(compare().map(({ path }) => path)).toEqual([hero]);
		await put(sheet.normalize('NFD'), 'body {}');
		expect(compare().map(({ path }) => path)).toContain('themes/ink/theme.css');
	});

	it('중간 링크를 거친 테마의 파일과 상위 링크가 교체되거나 사라져도 해당 테마에만 한 번씩 알린다', async (ctx) => {
		const { build, req, path, put } = await fixture(ctx);
		const sheet = 'themes/_shared/ink.css';
		await put(sheet, themeCss('ink'));
		await put('themes/_next/ink.css', themeCss('ink'));
		await mkdir(path('themes/_base'));
		await symlink('_base', path('themes/ink'), 'dir');
		await symlink(sheet, path('style.css'));
		await symlink('../../style.css', path('themes/_base/theme.css'));
		const built = success(await build());
		expect(built.manifest.themes.ink).toBeDefined();
		if (!built.sourcePins) throw new Error('원본 상태가 없다');
		const compare = sourceChanges(req, built.sourcePins);
		const changes = () => compare().map(({ path }) => path).sort();
		expect(changes()).toEqual([]);
		await put(sheet, 'body {}');
		const expected = [sheet, 'themes/_base/theme.css', 'themes/ink'].sort();
		expect(changes()).toEqual(expected);
		await unlink(path(sheet));
		expect(changes()).toEqual(expected);
		await symlink('themes/_next/ink.css', path('next'));
		await rename(path('next'), path('style.css'));
		expect(changes()).toEqual(expected);
		// 빌드 성공 전까지는 교체 전의 늦은 알림과 새 대상의 알림이 모두 같은 테마에 닿는다.
		const aliases = themeLinks(req.contentRoot, 'content', compare.links('content'));
		for (const name of [sheet, 'themes/_next/ink.css']) {
			expect(aliases(name).sort()).toEqual(['themes/_base/theme.css', 'themes/ink']);
		}
		expect(aliases('themes/_next/theme.json')).toEqual([]);
		await unlink(path('themes/ink'));
		expect(changes()).toEqual(expected);
	});

	it('복사 뒤 강제 종료된 빌더의 사본만 다음 빌드가 캐시 적중 때도 지운다', async (ctx) => {
		const { build, req, path } = await fixture(ctx);
		const first = success(await build());
		// 목록을 읽으러 왔을 때는 복사와 설치가 모두 끝났다. 자식 빌더만 그 자리에서 끝낸다.
		// 이 글 안의 호출은 타입 검사가 보지 않는다. buildGeneration 의 인자 자리가 바뀌면 함께 고친다(목록, 테마 계약)
		const script = `
			import { runnerImport } from 'vite';
			const { module: { buildGeneration } } = await runnerImport('./src/slices/stage-build/index.server.ts');
			const contract = JSON.parse(process.argv[2]);
			await buildGeneration(JSON.parse(process.argv[1]), async () => process.kill(process.pid, 'SIGKILL'), contract);
		`;
		const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(req), JSON.stringify(HUB_THEME_CONTRACT)], {
			cwd: HUB, encoding: 'utf8', timeout: 30_000
		});
		expect(child.signal, child.stderr).toBe('SIGKILL');
		const leftovers = (await readdir(req.cacheDir)).filter((name) => name.startsWith('.sources-'));
		expect(leftovers).toHaveLength(1);
		const leftover = leftovers[0];
		expect.soft(leftover.startsWith(`.sources-${child.pid}-`)).toBe(true);
		expect(await readFile(join(req.cacheDir, leftover, 'content', entry))).toEqual(await readFile(path(entry)));

		const keep = [`.sources-${process.pid}-active`, '.sources-unknown', '.sources-99999999999999999999-unknown'];
		for (const name of keep) await mkdir(join(req.cacheDir, name));
		const file = `.sources-${child.pid}-file`;
		const alias = `.sources-${child.pid}-alias`;
		await writeFile(join(req.cacheDir, file), '');
		await symlink(req.contentRoot, join(req.cacheDir, alias));
		expect(success(await build()).manifest).toEqual(first.manifest);
		const remaining = (await readdir(req.cacheDir)).filter((name) => name.startsWith('.sources-'));
		expect(remaining.sort()).toEqual([...keep, file, alias].sort());
	});

	it('죽은 빌더의 사본을 지우지 못해도 빌드와 캐시 적중은 그대로 되고, 사본은 다음에 다시 지운다', async (ctx) => {
		const { build, req } = await fixture(ctx);
		const first = success(await build());
		// 끝난 프로세스의 PID 를 빌려 죽은 빌더의 사본을 흉내 낸다. 안쪽 폴더를 읽기 전용으로 두어 지우기가 실패하게 한다
		const dead = spawnSync(process.execPath, ['-e', '']).pid;
		const stuck = join(req.cacheDir, `.sources-${dead}-stuck`, 'content');
		await mkdir(stuck, { recursive: true });
		await writeFile(join(stuck, 'file.txt'), '');
		await chmod(stuck, 0o500);
		try {
			expect(success(await build()).manifest).toEqual(first.manifest);
			expect(await readdir(req.cacheDir)).toContain(`.sources-${dead}-stuck`);
		} finally {
			await chmod(stuck, 0o700);
		}
		expect(success(await build()).manifest).toEqual(first.manifest);
		expect(await readdir(req.cacheDir)).not.toContain(`.sources-${dead}-stuck`);
	});

	it('진입점이 둘이거나 id가 겹치면 건너뛴 항목과 구분해 장면별로 거절한다', async (ctx) => {
		const { build, put, req } = await fixture(ctx);
		await put(`${card}/mount.ts`, '');
		await put('scenes/title/scene.ts', '');
		await put('scenes/title/Scene.svelte', '');
		await put('scenes/half/scene.ts', '');
		const result = await build();
		expect(result).toMatchObject({
			ok: false,
			errors: [
				{ rule: 'catalog-invalid', scene: 'sample-card', message: expect.stringContaining('mount.ts') },
				{ rule: 'catalog-invalid', scene: 'title', message: expect.stringContaining('두 곳') }
			],
			skipped: [{ path: 'half' }]
		});
		expect(JSON.stringify(result)).not.toContain(req.cacheDir);
		expect(JSON.stringify(result)).not.toContain(req.contentRoot);
	});

	it('무관한 파일과 바깥 링크를 건너뛴 사유는 같은 세대의 캐시에서도 이번 빌드 것을 준다', async (ctx) => {
		const { build, cold, path, put, req } = await fixture(ctx);
		const before = success(await build());
		await put(`${card}/bad\\file`, '');
		await symlink('../../outside', path(`${card}/link`));
		await symlink('scenes/sample-card', path('outside'));
		const after = success(await build());
		expect(after.manifest).toEqual(before.manifest);
		if (!after.sourcePins) throw new Error('원본 상태가 없다');
		expect(sourceChanges(req, after.sourcePins)()).toEqual([]);
		expect(after.skipped).toEqual(expect.arrayContaining([
			{ root: 'content', path: 'sample-card/bad\\file', reason: expect.stringContaining('백슬래시') },
			{ root: 'content', path: 'sample-card/link', reason: expect.stringContaining('밖') }
		]));
		expect(success(await cold()).skipped).toEqual(after.skipped);
		if (!after.sourcePins) throw new Error('원본 상태가 없다');
		expect(sourceChanges(req, after.sourcePins)()).toEqual([]);
		expect(JSON.stringify(after.skipped)).not.toContain(path(''));
	});

	it.for([
		{ folder: 'sample-card', owner: 'sample-card' },
		{ folder: '_common', owner: null }
	])('컴파일러가 가리킨 $folder 파일만 장면에 귀속한다', async ({ folder, owner }, ctx) => {
		const { build, put, req } = await fixture(ctx);
		await put(entry, `<script>import { label } from '../${folder}/label.ts';</script><p>{label}</p>`);
		await put(`scenes/${folder}/label.ts`, 'export const label = ;');
		const result = await build();
		expect(result).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed', scene: owner }] });
		expect(JSON.stringify(result)).not.toContain(req.cacheDir);
		expect(JSON.stringify(result)).not.toContain(req.contentRoot);
	});

	it('공통 파일 검사에서 빠진 폴더 이름을 장면 id로 보내지 않는다', async (ctx) => {
		const { build, put } = await fixture(ctx);
		await put(entry, "<script>import { label } from '../_common/label.ts';</script><p>{label}</p>");
		await put('scenes/_common/label.ts', 'export const label = Date.now();');
		expect(await build()).toMatchObject({ ok: false, errors: [{ rule: 'forbidden-api', scene: null }] });
	});

	it('이름에 백슬래시가 든 링크는 세대에 넣지 않고, 캐시와 새 빌드가 함께 거절한다', async (ctx) => {
		const { build, cold, path, put } = await fixture(ctx);
		await put(entry, "<script>import { label } from './back/label.ts';</script><p>{label}</p>");
		await put(`${card}/label.ts`, "export const label = 'ALPHA';");
		await symlink('.', path(`${card}/back`));
		success(await build());
		// POSIX 에서 back\ 는 back 과 다른 이름이지만, 다른 기기에서는 경로 구분자로 읽힌다
		await rename(path(`${card}/back`), path(`${card}/back\\`));
		const fresh = await cold();
		// 이름이 바뀐 링크는 빠지고, 이제 대상을 찾지 못하는 import 자체가 거절된다.
		expect(fresh).toMatchObject({
			ok: false, errors: [{ rule: 'import-outside-scene-root', scene: 'sample-card' }],
			skipped: [{ path: 'sample-card/back\\', reason: expect.stringContaining('백슬래시') }]
		});
		expect(await build()).toEqual(fresh);
	});

	it('캐시를 써도 이번 사본의 파일·링크를 기준으로 게시 전의 변경과 새 이름을 찾는다', async (ctx) => {
		const { build, req, put, path } = await fixture(ctx);
		const sheet = 'scenes/_shared/nested.css';
		const font = 'themes/_fonts/a.woff2';
		await put(entry, `<script>import '../_shared/base.css';</script><p>card</p>`);
		await put('scenes/_shared/base.css', "@import './nested.css';");
		await put(sheet, '.card { padding: 12px; }');
		await put('themes/_base/theme.css', themeCss('plain',
			"@font-face { font-family: plain__a; src: url('./fonts/a.woff2') format('woff2'); }"));
		await put(font, 'font');
		await symlink('../_fonts', path('themes/_base/fonts'), 'dir');
		await symlink('_base', path('themes/plain'), 'dir');
		await put('scenes/_shared/scene.ts', (await readFile(path(definition), 'utf8')).replace('sample-card', 'title'));
		await symlink('_shared', path('scenes/title'), 'dir');
		const first = success(await build());
		expect(first.manifest.themes.plain).toBeDefined();
		expect(new Map(first.manifest.sceneInputs).get(scenePathKey('content', sheet))).toEqual(['sample-card']);
		await put('replacement', await readFile(path(sheet), 'utf8'));
		await rename(path('replacement'), path(sheet));
		const cached = success(await build(async () => {
			// 이 저장은 목록·해시를 읽은 다음이고 빌더가 답하기 전이다.
			await put(font, 'edit');
		}));
		expect(cached.manifest).toEqual(first.manifest);
		if (!cached.sourcePins) throw new Error('원본 상태가 없다');
		const compare = sourceChanges(req, cached.sourcePins);
		const owners = new Map(cached.manifest.sceneInputs);
		const paths = () => compare().map(({ path }) => path);
		const stale = (scene: string, theme = 'default') => compare().some((change) => affected(change, owners)({ scenes: [scene], theme }));
		expect(stale('title', 'plain')).toBe(true);
		expect(stale('sample-card')).toBe(false);
		expect(paths().sort()).toEqual([font, 'themes/_base/fonts', 'themes/plain'].sort());
		await put('scenes/sample-card/.ignored', '임시');
		await put('scenes/node_modules/x/scene.ts', '설치');
		await put('themes/_base/theme.json', '설명');
		await put('other.txt', '기타');
		expect(paths()).toHaveLength(3);
		await put(sheet, '.card { padding: 13px; }');
		expect(stale('sample-card')).toBe(true);
		expect(stale('title')).toBe(false);
		await put('scenes/_shared/Scene.svelte', '<p>title</p>');
		expect(stale('title')).toBe(true);
		expect(stale('section')).toBe(false);
		await unlink(path(entry));
		await unlink(path('themes/_base/fonts'));
		await symlink('..', path('themes/_base/fonts'), 'dir');
		expect(paths()).toEqual(expect.arrayContaining([sheet, 'scenes/_shared/Scene.svelte', entry, 'themes/_base/fonts', 'themes/plain']));
	});

	it('목록을 읽은 직후 원본이 바뀌어도 검사와 빌드가 같은 장면 파일을 본다', async (ctx) => {
		const { req, put, cold } = await fixture(ctx);
		const expected = success(await cold());
		const built = success(await buildGeneration(req, async (roots) => {
			const list = await scanScenes(roots);
			await put(definition, kit + "export default defineScene({ id: 'renamed' });");
			await put(entry, '<p>{</p>');
			return list;
		}, HUB_THEME_CONTRACT, quietLog));
		expect(built.manifest.id).toBe(expected.manifest.id);
		expect(Object.keys(built.manifest.scenes)).toEqual(Object.keys(expected.manifest.scenes));
	});

	it('해시 뒤 수정과 복원에도 첫 세대와 캐시·새 빌드 모두 처음 읽은 바이트를 묶는다', async (ctx) => {
		const { build, cold, put, req } = await fixture(ctx);
		const write = async (mark: string) => {
			await put(entry, `<script>import './a.css';import text from './label.txt?raw';</script><p>{text} svelte-${mark}</p>`);
			await put(definition, `${kit}export default defineScene({ id: 'sample-card', name: 'ts-${mark}', version: 1, kind: 'slide', props: {} });`);
			await put(`${card}/label.txt`, `raw-${mark}`);
			await put(`${card}/a.css`, "@import './b.css';");
			await put(`${card}/b.css`, `.p { --name: 'css-${mark}'; background: url('./image.svg?inline'); }`);
			await put(`${card}/image.svg`, `<svg xmlns="http://www.w3.org/2000/svg"><title>svg-${mark}</title></svg>`);
			await put(`${card}/preview.json`, JSON.stringify({ title: `preview-${mark}` }));
			await put('themes/plain/theme.css', themeCss('plain', `${themeRoot('plain')} { --name: 'theme-${mark}'; }`));
		};
		await write('before');
		const first = success(await build(() => write('after')));
		await write('before');
		const warm = success(await build());
		const fresh = success(await cold());
		expect(warm.dir).toBe(first.dir);
		expect(fresh.manifest).toEqual(first.manifest);
		expect((await readdir(req.cacheDir)).filter((name) => name.startsWith('.sources-'))).toEqual([]);
		for (const { dir } of [first, warm, fresh]) {
			const text = (await Promise.all((await listFiles(dir)).map((file) => readFile(join(dir, file), 'utf8')))).join('\n');
			for (const part of ['svelte', 'ts', 'raw', 'css', 'svg', 'preview', 'theme']) {
				expect.soft(text.includes(`${part}-before`), part).toBe(true);
				expect.soft(text.includes(`${part}-after`), part).toBe(false);
			}
		}
	});

	it('해시 뒤에 생긴 파일은 import 할 수 없다', async (ctx) => {
		const { build, put } = await fixture(ctx);
		await put(entry, `<script>import { value } from './new.ts';</script><p>{value}</p>`);
		expect(await build(() => put(`${card}/new.ts`, 'export const value = 1;'))).toMatchObject({ ok: false });
		expect((await build()).ok).toBe(true);
	});

	it('장면 폴더 링크를 지우면 순환 링크가 있어도 캐시와 새 빌드의 장면 목록이 같다', async (ctx) => {
		const { build, cold, path } = await fixture(ctx);
		await rename(path(card), path('scenes/_base'));
		await symlink('_base', path(card));
		await symlink('.', path('scenes/_base/back'));
		const first = success(await build());
		expect(Object.keys(first.manifest.scenes)).toContain('sample-card');
		await unlink(path(card));
		const warm = success(await build());
		const fresh = success(await cold());
		expect(warm.manifest.id).not.toBe(first.manifest.id);
		expect(warm.manifest.id).toBe(fresh.manifest.id);
		expect(Object.keys(warm.manifest.scenes).sort()).toEqual(HUB_SCENES);
	});

	it('순환 링크의 대상을 바꾸고 지울 때 캐시와 새 빌드가 같은 코드를 묶고 함께 거절한다', async (ctx) => {
		const { build, cold, path, put } = await fixture(ctx);
		await put(entry, "<script>import { label } from './sub/back/label.ts';</script><p>{label}</p>");
		await put(`${card}/sub/label.ts`, "export const label = 'ALPHA';");
		await put(`${card}/label.ts`, "export const label = 'BRAVO';");
		const back = path(`${card}/sub/back`);
		await symlink('.', back);
		const first = success(await build());
		expect(await cardCode(first)).toContain('ALPHA');

		await unlink(back);
		await symlink('..', back);
		const warm = success(await build());
		const fresh = success(await cold());
		expect.soft(warm.manifest.id).not.toBe(first.manifest.id);
		expect.soft(warm.manifest).toEqual(fresh.manifest);
		expect.soft((await cardCode(warm)).includes('BRAVO')).toBe(true);
		expect((await cardCode(fresh)).includes('BRAVO')).toBe(true);

		await unlink(back);
		const missing = await cold();
		expect(missing).toMatchObject({ ok: false, errors: [{ rule: 'import-outside-scene-root' }] });
		expect(await build()).toEqual(missing);
	});

	it('쓰지 않는 순환 링크도 현재 폴더, 부모 폴더, 삭제의 세대 키가 모두 다르다', async (ctx) => {
		const { build, path } = await fixture(ctx);
		const back = path(`${card}/sub/back`);
		await mkdir(dirname(back));
		await symlink('.', back);
		const here = success(await build());
		await unlink(back);
		await symlink('..', back);
		const parent = success(await build());
		await unlink(back);
		const gone = success(await build());
		expect(new Set([here, parent, gone].map((result) => result.manifest.id)).size).toBe(3);
	});

	it('장면 뿌리 자체를 가리키는 링크로 공통 파일을 불러온다', async (ctx) => {
		const { build, path, put } = await fixture(ctx);
		await put(entry, "<script>import { label } from './root/_common/label.ts';</script><p>{label}</p>");
		await put('scenes/_common/label.ts', "export const label = 'COMMON';");
		await symlink('..', path(`${card}/root`));
		const first = success(await build());
		expect(await cardCode(first)).toContain('COMMON');
		const owners = new Map(first.manifest.sceneInputs);
		expect(owners.get(scenePathKey('content', 'scenes/_common/label.ts'))).toEqual(['sample-card']);
		expect(owners.get(scenePathKey('content', card + '/root'))).toContain('sample-card');
		// 장면 폴더 밖의 의존 파일도 이 진입점이 내보낸 바이트에 들어간다.
		await put('scenes/_common/label.ts', "export const label = 'CHANGED';");
		const second = success(await build());
		const before = new Map(first.manifest.signatures?.scenes);
		const after = new Map(second.manifest.signatures?.scenes);
		expect(after.get('sample-card')).not.toBe(before.get('sample-card'));
		expect(after.get('title')).toBe(before.get('title'));
		expect(first.manifest.signatures?.player).toBe(second.manifest.signatures?.player);
	});

	it('끊긴 장면 이름 링크의 대상을 바꾸면 캐시에서도 새 대상만 감시하고 장면 서명은 유지한다', async (ctx) => {
		const { build, path } = await fixture(ctx);
		const link = path('scenes/title');
		await symlink('_first', link, 'dir');
		const first = success(await build()).manifest;
		await unlink(link);
		await symlink(path('scenes/_second'), link, 'dir');
		const second = success(await build()).manifest;
		expect(second.id).not.toBe(first.id);
		expect(second.signatures).toEqual(first.signatures);
		const owners = new Map(second.sceneInputs);
		expect(owners.has(scenePathKey('content', 'scenes/_first'))).toBe(false);
		expect(owners.get(scenePathKey('content', 'scenes/_second'))).toEqual(['title']);
		expect(owners.get(scenePathKey('content', 'scenes/title'))).toEqual(['title']);
		expect(owners.get(scenePathKey('content', 'scenes'))).toEqual(['sample-card']);
		expect(JSON.stringify(second)).not.toContain('_second');
	});

	it('두 진입점이 함께 쓰는 CSS 모듈의 composes, :import와 자산을 두 장면 모두에 귀속한다', async (ctx) => {
		const { build, put, path } = await fixture(ctx);
		const declaration = await readFile(path(definition), 'utf8');
		await put('scenes/peer/scene.ts', declaration.replace('sample-card', 'peer'));
		for (const file of [entry, 'scenes/peer/Scene.svelte']) {
			await put(file, `<script>import styles from '../_shared/main.module.css';</script><p class={styles.card}>x</p>`);
		}
		await put('scenes/_shared/main.module.css', `
			:import("./names.css") { label: name; }
			.card { composes: base from './base.css'; }
		`);
		await put('scenes/_shared/names.css', '.name { padding: 23px; }');
		await put('scenes/_shared/base.css', ".base { background-image: url('./icon.svg'); }");
		await put('scenes/_shared/icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"><desc>image-set(missing.png)</desc></svg>');
		// 여기에 진입 파일이 생기면 링크 이름이 기본 장면 title과 충돌한다. CSS의 사용자는 그대로다.
		await put('scenes/_shared/scene.ts', declaration.replace('sample-card', 'title'));
		await symlink('_shared', path('scenes/title'), 'dir');
		const { manifest } = success(await build());
		const owners = new Map(manifest.sceneInputs);
		expect(owners.get(scenePathKey('content', 'scenes/_shared'))).toEqual(['peer', 'sample-card', 'title']);
		for (const file of ['main.module.css', 'base.css', 'names.css', 'icon.svg', 'missing.png']) {
			expect(owners.get(scenePathKey('content', 'scenes/_shared/' + file)), file).toEqual(['peer', 'sample-card']);
		}
	});

	it('다른 폴더의 빈 glob과 동적 import가 볼 자리도 기록하고 이미 쓰는 파일은 구별한다', async (ctx) => {
		const { build, put, path } = await fixture(ctx);
		const declaration = await readFile(path(definition), 'utf8');
		await put('scenes/peer/scene.ts', declaration.replace('sample-card', 'peer'));
		await put('scenes/peer/Scene.svelte', `<script>import label from './items/sub/label.txt?raw';</script><p>{label}</p>`);
		await put('scenes/peer/items/sub/label.txt', 'peer');
		await put(entry, `<script>import { list } from '../shared';</script><p>{Object.keys(list).length}</p>`);
		await put('scenes/shared.ts', [
			"export const list = import.meta.glob('./peer/items/**/*.ts', { eager: true });",
			"export const options = import.meta.glob('./*.ts', { base: './peer/options' });",
			"export const load = (name: string) => import(`./peer/parts/${name}.ts`);"
		].join('\n'));
		const owners = new Map(success(await build()).manifest.sceneInputs);
		const users = (file: string) => owners.get(scenePathKey('content', 'scenes/peer/' + file));
		expect(users('options')).toEqual(['sample-card']);
		expect(users('parts')).toEqual(['sample-card']);
		expect(users('items/sub')).toEqual(['peer', 'sample-card']);
		expect(users('items/sub/label.txt')).toEqual(['peer']);
		expect(users('Scene.svelte')).toEqual(['peer']);
	});

	it('glob의 base가 장면 뿌리 위여도 고정 경로가 뿌리를 포함할 때만 그 뿌리와 하위 폴더에 기록한다', async (ctx) => {
		const { build, put, path } = await fixture(ctx);
		const declaration = await readFile(path(definition), 'utf8');
		await put('scenes/peer/scene.ts', declaration.replace('sample-card', 'peer'));
		await put('scenes/peer/Scene.svelte', `<script>
			import label from './items/sub/label.txt?raw';
			const local = import.meta.glob('./scenes/collection/**/*.ts', { base: '../..' });
			const player = import.meta.glob('./**/item.txt', { base: '/' });
		</script><p>{label} {Object.keys(local).length} {Object.keys(player).length}</p>`);
		await put('scenes/peer/items/sub/label.txt', 'peer');
		await put(entry, `<script>
			const all = import.meta.glob('./**/item.txt', { base: '../..', eager: true, query: '?raw' });
		</script><p>{Object.keys(all).length}</p>`);
		const { manifest } = success(await build());
		expect(manifest.sceneRootGlobs).toEqual({ content: ['sample-card'], 'hub-src': [] });
		const owners = new Map(manifest.sceneInputs);
		expect(owners.get(scenePathKey('content', 'scenes/collection'))).toEqual(['peer', 'sample-card']);
		expect(owners.get(scenePathKey('content', 'scenes/peer/items/sub'))).toEqual(['peer', 'sample-card']);
		expect(owners.get(scenePathKey('content', 'scenes/peer/items/sub/label.txt'))).toEqual(['peer']);
	});

	it('같은 내용의 다른 폴더로 링크를 바꿔도 세대 키가 달라진다', async (ctx) => {
		const { build, path } = await fixture(ctx);
		await rename(path(card), path('scenes/_a'));
		await cp(path('scenes/_a'), path('scenes/_b'), { recursive: true });
		await symlink('_a', path(card));
		const first = success(await build());
		await unlink(path(card));
		await symlink('_b', path(card));
		expect(success(await build()).manifest.id).not.toBe(first.manifest.id);
	});

	it.for(['폴더', '파일'])('테마 %s 링크가 테마 뿌리 밖을 가리키면 거절한다', async (what, ctx) => {
		const { put, path, build } = await fixture(ctx);
		await put('outside/theme.css', ':root { color: red; }');
		const theme = path('themes/plain');
		if (what === '폴더') await symlink(path('outside'), theme);
		else {
			await mkdir(theme);
			await symlink(path('outside/theme.css'), join(theme, 'theme.css'));
		}
		expect(await build()).toMatchObject({ ok: false, errors: [{ rule: 'theme-outside-root' }] });
	});

	it('테마 뿌리 안이라도 감시하지 않는 파일에 연결하면 거절한다', async (ctx) => {
		const { put, path, build } = await fixture(ctx);
		await put('themes/.local/theme.css', ':root { color: red; }');
		await symlink('.local', path('themes/plain'));
		expect(await build()).toMatchObject({ ok: false, errors: [{ rule: 'theme-outside-root' }] });
	});

	it('theme.css 링크가 폴더를 가리키면 테마를 조용히 빼지 않고 거절한다', async (ctx) => {
		const { path, build, req } = await fixture(ctx);
		await mkdir(path('themes/plain'));
		await symlink('.', path('themes/plain/theme.css'));
		expect(await build()).toMatchObject({ ok: false, errors: [{ rule: 'theme-outside-root' }] });
		expect(await readdir(req.cacheDir)).toEqual([]);
	});

	it('감시하는 같은 테마 뿌리 안의 폴더 링크와 파일 링크는 묶는다', async (ctx) => {
		const { put, path, build } = await fixture(ctx);
		// 링크로 plain 이 되는 테마라 뿌리 선택자는 plain 의 것이다
		await put('themes/_base/style.css', themeCss('plain', `${themeRoot('plain')} { --test: same-root; }`));
		await symlink('style.css', path('themes/_base/theme.css'));
		await symlink('_base', path('themes/plain'));
		const { dir, manifest } = success(await build());
		expect(await readFile(join(dir, manifest.themes.plain?.css ?? ''), 'utf8')).toContain('same-root');
	});

	it('목록에서 빠진 폴더의 깨진 Svelte 와 금지 API 는 장면이 부를 때만 검사한다', async (ctx) => {
		const { put, build } = await fixture(ctx);
		await put('scenes/Not A Scene/X.svelte', '<p>{</p>');
		await put('scenes/incomplete/clock.ts', 'export const now = Date.now();');
		expect((await build()).ok).toBe(true);
		await put(entry, "<script>import { now } from '../incomplete/clock.ts';</script><p>{now}</p>");
		expect(await build()).toMatchObject({ ok: false, errors: [{ rule: 'forbidden-api' }] });
		await put(entry, "<script>import X from '../Not A Scene/X.svelte';</script><X />");
		expect(await build()).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed' }] });
	});

	it('먼저 불러온 CSS 와 관계없이 두 단계 아래에서 동적으로 불러온 CSS 는 거절한다', async (ctx) => {
		const { put, build } = await fixture(ctx);
		await put(`${card}/late.css`, '.late { color: red; }');
		await put(`${card}/next.ts`, "import './late.css'; export const next = 1;");
		await put(`${card}/late.ts`, "export const start = () => import('./next.ts');");
		await put(entry, `<script>void import('./late.ts').then(m => m.start());</script><p>late</p><style>p{color:blue}</style>`);
		expect(await build()).toMatchObject({ ok: false, errors: [{ rule: 'async-css', scene: 'sample-card' }] });
	});

	it.for(['./late.ts', './late.css'])('동적 import(%s) 로 오는 CSS 는 정적 import 를 안내하며 거절한다', async (spec, ctx) => {
		const { put, build } = await fixture(ctx);
		await put(`${card}/late.css`, '.p { color: red; }');
		await put(`${card}/late.ts`, "import './late.css'; export const value = 1;");
		await put(entry, `<script>void import('${spec}');</script><p>late</p>`);
		expect(await build()).toMatchObject({
			ok: false,
			errors: [{ rule: 'async-css', scene: 'sample-card', message: expect.stringMatching(/정적.*import/) }]
		});
	});

	it.for([
		"export default defineScene({ id: 'sample-card', ...{ id: 'other' } });",
		"export default defineScene({ id: 'sample-card', ['id']: 'other' });",
		"defineScene({ id: 'sample-card' }); export default defineScene({ id: 'other' });",
		"defineScene({ id: 'sample-card' }); const scene = defineScene({ id: 'other' }); export { scene as default };"
	])('실제로 내보낸 id 를 보장할 수 없으면 거절한다 — %s', async (body, ctx) => {
		const { put, build } = await fixture(ctx);
		await put(definition, kit + body);
		expect(await build()).toMatchObject({ ok: false, errors: [{ rule: 'scene-id-mismatch' }] });
	});

	it('계산한 이름이 다른 속성으로 확정되면 그 앞의 id 는 유효하다', async (ctx) => {
		const { put, build } = await fixture(ctx);
		await put(definition, kit + "export default defineScene({ id: 'sample-card', ['name']: 'Card', version: 1, kind: 'slide', props: {} });");
		expect((await build()).ok).toBe(true);
	});

	it('앞에서 부른 defineScene 대신 기본으로 내보낸 상수의 id 를 확인한다', async (ctx) => {
		const { put, build } = await fixture(ctx);
		// 빌드가 scene.ts 를 평가해 선언의 꼴도 보므로, 두 선언 모두 온전하게 적는다
		const declare = (id: string): string => `defineScene({ id: '${id}', version: 1, name: 'Card', kind: 'slide', props: {} })`;
		await put(definition, kit + `${declare('other')}; const card = ${declare('sample-card')}; export default card;`);
		expect((await build()).ok).toBe(true);
	});
});
