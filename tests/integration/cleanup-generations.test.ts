import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { link, mkdir, mkdtemp, readdir, readFile, rename, rmdir, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { expect, it, type TestContext } from 'vitest';
import { thumbnailCache } from '../../src/slices/capture/thumbnail-cache.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration } from '../../src/slices/stage-build/builder.server.ts';
import { cleanupGenerations } from '../../src/slices/stage-build/cleanup-generations.server.ts';
import { installGeneration } from '../../src/slices/stage-build/generation-files.server.ts';
import { usageDir } from '../../src/slices/stage-build/generation-use.server.ts';
import { createGenerationPool } from '../../src/slices/stage-build/generation-pool.server.ts';
import { sourceStamp } from '../../src/slices/stage-build/scene-source.server.ts';
import { serveGenerationFile } from '../../src/slices/stage-build/serve.server.ts';
import { withPreparedGeneration } from '../../src/slices/stage-build/validated-generation.server.ts';
import { BUILDER, copyExampleContent, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const DAY = 86_400_000;
const key = (letter: string) => letter.repeat(64);
const id = (letter: string) => letter.repeat(16);
const png = PNG.sync.write(new PNG({ width: 4, height: 3 }));

async function setup(ctx: TestContext) {
	const tmp = await tempDir('ph-generation-cleanup-');
	ctx.onTestFinished(tmp.cleanup);
	const root = tmp.dir;
	const cacheDir = join(root, 'cache');
	const content = join(root, 'source');
	execFileSync('git', ['init', '-q', content]);
	const data = join(root, 'data');
	const protectedPaths = [HUB, content, data];
	const generations = join(cacheDir, 'generations');
	await mkdir(generations, { recursive: true });
	const home = usageDir(cacheDir);
	const clock = Date.now() + 31 * DAY;
	const clean = (other: Partial<Parameters<typeof cleanupGenerations>[0]> = {}) =>
		cleanupGenerations({ cacheDir, protectedPaths, now: () => clock, ...other });
	const build = async (letter: string) => {
		const name = id(letter);
		const stage = await mkdtemp(join(generations, '.tmp-'));
		await mkdir(join(stage, 'chunks'));
		await writeFile(join(stage, 'chunks', 'player.js'), 'player');
		await writeFile(join(stage, 'manifest.json'), JSON.stringify({ id: name }));
		await installGeneration(cacheDir, name, stage);
		return join(generations, name);
	};
	return { root, content, cacheDir, data, generations, home, clock, clean, build };
}

/** 실제로 다른 프로세스에서 등록한다. 등록을 끝낸 뒤 종료 신호가 올 때까지 표식을 잡는다. */
async function reader(ctx: TestContext, cache: string, code: string) {
	const child = spawn(process.execPath, ['--input-type=module', '-e', `
		import { withGenerationJob, rememberGeneration, holdGeneration } from './src/slices/stage-build/generation-use.server.ts';
		const cache = process.argv[1];
		const wait = () => new Promise(resolve => { process.stdin.once('data', resolve); console.log('ready'); });
		${code}
	`, cache], { cwd: HUB, stdio: ['pipe', 'pipe', 'inherit'] });
	const exited = once(child, 'exit');
	ctx.onTestFinished(async () => {
		if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
		await exited;
	});
	const ready = await Promise.race([once(child.stdout, 'data').then(([bytes]) => String(bytes).trim()), exited]);
	expect(ready).toBe('ready');
	return async () => {
		child.kill('SIGKILL');
		await exited;
	};
}

it('기본 30일의 경계와 관리 밖 항목은 남기고 실제 지운 것만 한 번 보고한다', async (ctx) => {
	const { build, cacheDir, clean, clock, data, generations } = await setup(ctx);
	const old = await build('a');
	const edge = await build('b');
	const boundary = (clock - 30 * DAY) / 1000;
	await utimes(edge, boundary, boundary);
	const thumbnails = thumbnailCache(cacheDir);
	await thumbnails.publish(key('c'), png, async () => true);
	const preserved = [
		join(cacheDir, 'thumbnails', key('d') + '.png'), join(cacheDir, 'exports', 'talk.pdf'),
		join(cacheDir, 'bake-diagnostics', 'talk', 'details.json'), join(data, 'bakes', 'latest', 'talk.zip'),
		join(generations, id('e'), 'manifest.json'), join(generations, '.validated-work', 'file')
	];
	for (const file of preserved) {
		await mkdir(join(file, '..'), { recursive: true });
		await writeFile(file, png);
	}
	expect(await clean({ now: () => clock - 2 * DAY })).toEqual({ entries: [], skipped: false });
	expect(await clean()).toEqual({ skipped: false, entries: [
		{ category: 'generation', name: id('a'), deletedAt: new Date(clock).toISOString() },
		{ category: 'cache', name: 'thumbnails/' + key('c') + '.png', deletedAt: new Date(clock).toISOString() }
	] });
	expect(existsSync(old)).toBe(false);
	expect(existsSync(edge)).toBe(true);
	expect(await thumbnails.read(key('c'), { w: 4, h: 3 })).toBeNull();
	expect((await clean()).entries).toEqual([]);
	for (const file of preserved) expect(await readFile(file)).toEqual(png);
	expect((await clean({ retentionMs: 29 * DAY })).entries.map((item) => item.name)).toEqual([id('b')]);
});

it('작업 공간별 두 판과 다른 프로세스가 내주는 앞 판, 그 사이 끊긴 작업을 구별한다', async (ctx) => {
	const { build, clean, cacheDir } = await setup(ctx);
	for (const letter of 'abcdef') await build(letter);
	const stop = await reader(ctx, cacheDir, `
		for (const letter of 'abc') await rememberGeneration(cache, 'live', letter.repeat(16));
		for (const letter of 'de') await rememberGeneration(cache, 'work', letter.repeat(16));
		await wait();
	`);
	const close = await reader(ctx, cacheDir, `await holdGeneration(cache, '${id('a')}'); await wait();`);
	const crash = await reader(ctx, cacheDir, 'await withGenerationJob(cache, wait);');
	expect(await clean()).toEqual({ entries: [], skipped: true });
	await crash();
	expect((await clean()).entries.map((item) => item.name)).toEqual([id('f')]);
	await stop();
	expect((await clean()).entries).toEqual([]);
	await close();
	expect((await clean()).entries.map((item) => item.name)).toEqual([id('a')]);
});

it('실제 빌드·캐시 적중과 검증 후 저장 도중에는 정리를 미루고, 감시 중단 뒤에도 발표 청크를 읽는다', async (ctx) => {
	const { clean, cacheDir } = await setup(ctx);
	const content = await copyExampleContent();
	ctx.onTestFinished(content.cleanup);
	const input = { hubRoot: HUB, contentRoot: content.root, cacheDir };
	const built = await buildGeneration(input, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!built.ok) throw new Error(JSON.stringify(built.errors));
	const checkBusy = async () => { expect(await clean()).toEqual({ entries: [], skipped: true }); };
	// 그림 서명은 묶은 자리에서만 안다. 캐시에서 찾은 세대의 답에는 싣지 않는다.
	expect(await buildGeneration(input, scanScenes, HUB_THEME_CONTRACT, quietLog, checkBusy)).toEqual({ ...built, drawing: undefined });
	await withPreparedGeneration(cacheDir, built, async (_, install) => {
		await checkBusy();
		await install();
		return true;
	});
	const pool = createGenerationPool({ settings: input, builderJs: BUILDER });
	ctx.onTestFinished(pool.close);
	const name = 'work';
	await pool.start({ name, contentRoot: content.root });
	expect((await pool.current({ name })).generation?.manifest.id).toBe(built.manifest.id);
	await pool.stop({ name });
	expect((await clean()).entries).toEqual([]);
	const file = await serveGenerationFile(cacheDir, built.manifest.id, built.manifest.player.js);
	expect(file.status).toBe(200);
	expect(Buffer.from(await file.arrayBuffer())).toEqual(await readFile(join(built.dir, built.manifest.player.js)));
});

it('쓰기 중인 그림, 링크·같은 바이트로 바꾼 그림, 추가 파일이 든 세대와 교체된 세대를 남긴다', async (ctx) => {
	const { clean, build, cacheDir, root } = await setup(ctx);
	const extra = join(await build('a'), 'personal');
	await writeFile(extra, 'user');
	const changed = await build('b');
	await rename(changed, join(root, 'saved'));
	await mkdir(changed);
	await writeFile(join(changed, 'user'), 'user');
	const linked = join(await build('c'), 'linked');
	await symlink(root, linked);
	const thumbs = thumbnailCache(cacheDir);
	const path = (letter: string) => join(cacheDir, 'thumbnails', key(letter) + '.png');
	for (const letter of 'def') await thumbs.publish(key(letter), png, async () => true);
	await link(path('d'), join(root, 'user.png'));
	await rename(path('e'), join(root, 'replaced.png'));
	await writeFile(path('e'), png);
	await thumbs.publish(key('f'), png, async () => {
		expect((await clean()).entries).toEqual([]);
		return true;
	});
	await unlink(path('f'));
	await symlink(path('e'), path('f'));
	expect((await clean()).entries).toEqual([]);
	expect(await readFile(extra, 'utf8')).toBe('user');
	expect(await readFile(join(changed, 'user'), 'utf8')).toBe('user');
	for (const letter of 'def') expect(await readFile(path(letter))).toEqual(png);
});

it('캐시가 보호 폴더 위아래이거나 경로의 대상·중간 폴더가 바뀌면 건너뛴다', async (ctx) => {
	const { clean, build, content, cacheDir, root, generations, home } = await setup(ctx);
	const folder = await build('a');
	const alias = join(root, 'alias');
	await symlink(folder, alias);
	for (const path of [alias, root, cacheDir, join(folder, 'chunks', 'not-created')]) {
		expect(await clean({ protectedPaths: [path] })).toEqual({ entries: [], skipped: true });
	}
	expect((await clean({ cachePath: content })).skipped).toBe(true);
	await rename(generations, join(root, 'original'));
	await symlink(join(root, 'original'), generations);
	expect((await clean()).skipped).toBe(true);
	expect(existsSync(folder)).toBe(true);
	await unlink(generations);
	await rename(join(root, 'original'), generations);
	await rename(home, join(root, 'records'));
	await symlink(join(root, 'records'), home);
	expect((await clean()).skipped).toBe(true);
	expect(existsSync(folder)).toBe(true);
});

it('이름을 떼고 일부만 지운 상태에서 재개해도 같은 id로 다시 만든 세대는 건드리지 않는다', async (ctx) => {
	const { clean, build, home, clock } = await setup(ctx);
	const folder = await build('a');
	const record = (await readdir(home)).find((name) => name.endsWith('.json'));
	if (!record) throw new Error('정리 기록이 없다');
	const retired = join(home, record.replace('.json', '.retired'));
	await rename(folder, retired);
	await unlink(join(retired, 'chunks', 'player.js'));
	await rmdir(join(retired, 'chunks'));
	await build('a');
	await utimes(folder, clock / 1000, clock / 1000);
	const before = await stat(folder);
	const runs = await Promise.all([clean(), clean()]);
	expect(runs.flatMap((run) => run.entries).map((item) => item.name)).toEqual([id('a')]);
	expect(existsSync(retired)).toBe(false);
	expect((await stat(folder)).ino).toBe(before.ino);
});

it('실제 다운로드의 세대, 깨진 게시 기록, 미완료 정리로 위장한 사용자 파일을 보존한다', async (ctx) => {
	const { clean, cacheDir, home, build } = await setup(ctx);
	await build('a');
	const other = await build('b');
	const response = await serveGenerationFile(cacheDir, id('a'), 'chunks/player.js');
	expect(response.ok).toBe(true);
	const record = join(home, 'heads-' + key('c'));
	await writeFile(record, 'wrong');
	expect(await clean()).toEqual({ entries: [], skipped: true });
	await unlink(record);
	const thumb = thumbnailCache(cacheDir);
	await thumb.publish(key('d'), png, async () => true);
	const marks = join(cacheDir, '.hub-thumbnails-v1');
	const name = (await readdir(marks)).find((file) => file.startsWith(key('d')));
	if (!name) throw new Error('그림 정리 기록이 없다');
	const retired = join(marks, name + '.retired');
	await writeFile(retired, 'user');
	const result = await clean();
	expect(result.skipped).toBe(true);
	expect(result.entries.map((item) => item.name)).toEqual([id('b')]);
	expect(existsSync(other)).toBe(false);
	expect(await readFile(retired, 'utf8')).toBe('user');
	expect(await response.text()).toBe('player');
	expect((await serveGenerationFile(cacheDir, id('a'), 'chunks/player.js')).status).toBe(200);
});

it('큰 그림은 적중 때 디스크에 복사하지 않고, 해시 뒤 원본이 바뀌어도 컴파일과 검사는 고정한 입력을 쓴다', async (ctx) => {
	const { cacheDir } = await setup(ctx);
	const content = await copyExampleContent();
	ctx.onTestFinished(content.cleanup);
	const input = { hubRoot: HUB, contentRoot: content.root, cacheDir };
	const scene = 'scenes/sample-card';
	const file = join(content.root, scene, 'large.png');
	const original = Buffer.concat([png, Buffer.alloc(1024 * 1024, 1)]);
	const changed = Buffer.from(original);
	changed[changed.length - 1] = 2;
	await writeFile(file, original);
	await writeFile(join(content.root, scene, 'Scene.svelte'), "<script>import './a.css';</script><p>picture</p>");
	await writeFile(join(content.root, scene, 'a.css'), ".p { background: url('./large.png?inline'); }");
	// 검사가 직접 여는 이름이 큰 자산의 별칭이면 미리 채운다.
	await writeFile(join(content.root, scene, 'preview.bin'), JSON.stringify({ title: 'linked' }) + ' '.repeat(300_000));
	await unlink(join(content.root, scene, 'preview.json'));
	await symlink('preview.bin', join(content.root, scene, 'preview.json'));
	const build = () => buildGeneration(input, scanScenes, HUB_THEME_CONTRACT, quietLog, async () => {
		const snapshot = (await readdir(cacheDir)).find((name) => name.startsWith('.sources-'));
		if (!snapshot) throw new Error('사본이 없다');
		const dir = join(cacheDir, snapshot, 'content', scene);
		expect((await stat(join(dir, 'large.png'))).size).toBe(0);
		expect((await stat(join(dir, 'preview.json'))).size).toBeGreaterThan(300_000);
		await writeFile(file, changed);
	});
	// 해시 뒤에 파일을 다시 쓰므로 각 빌드가 읽기 전의 상태를 기대한다.
	const digest = createHash('sha256').update(original).digest('hex');
	const picturePin = async () => ['content', scene + '/large.png', sourceStamp(await stat(file, { bigint: true })), digest] as const;
	const first = await picturePin();
	const cold = await build();
	if (!cold.ok) throw new Error(JSON.stringify(cold.errors));
	expect(cold.sourcePins).toContainEqual(first);
	const sample = cold.manifest.scenes['sample-card'];
	expect(sample.preview).toEqual({ title: 'linked' });
	const sheets = await Promise.all(sample.css.map((path) => readFile(join(cold.dir, path), 'utf8')));
	expect(sheets.some((text) => text.includes(original.toString('base64')))).toBe(true);
	const before = await stat(cold.dir);
	await writeFile(file, original);
	await utimes(file, 1, 1);
	const restored = await picturePin();
	// 같은 바이트를 다시 써도 세대는 재사용하고, 그 그림의 파일 상태만 이번 사본에서 가져온다.
	expect(await build()).toEqual({
		...cold,
		drawing: undefined,
		sourcePins: cold.sourcePins?.map((pin) => pin[0] === restored[0] && pin[1] === restored[1] ? restored : pin)
	});
	expect((await stat(cold.dir)).ino).toBe(before.ino);
	const fresh = await build();
	if (!fresh.ok) throw new Error(JSON.stringify(fresh.errors));
	expect(fresh.manifest.id).not.toBe(cold.manifest.id);
	const next = await Promise.all(fresh.manifest.scenes['sample-card'].css.map((path) => readFile(join(fresh.dir, path), 'utf8')));
	expect(next.some((text) => text.includes(changed.toString('base64')))).toBe(true);
});

it('재시작 없이도 열지 않은 옛 판은 만료되고 다른 서버의 감시 두 판은 남는다', async (ctx) => {
	const { clean, build, cacheDir } = await setup(ctx);
	for (const letter of 'abcde') await build(letter);
	const first = await reader(ctx, cacheDir, `
		for (const letter of 'abc') await rememberGeneration(cache, 'live', letter.repeat(16));
		await wait();
	`);
	await reader(ctx, cacheDir, `
		for (const letter of 'de') await rememberGeneration(cache, 'live', letter.repeat(16));
		await wait();
	`);
	expect((await clean()).entries.map((item) => item.name)).toEqual([id('a')]);
	await first();
	expect((await clean()).entries.map((item) => item.name).sort()).toEqual([id('b'), id('c')]);
});

it('서버가 끝난 뒤에도 마지막 청크를 읽은 시각부터 기한을 센다', async (ctx) => {
	const { build, cacheDir, home, clean, clock } = await setup(ctx);
	await build('a');
	const close = await reader(ctx, cacheDir, `await holdGeneration(cache, '${id('a')}'); await wait();`);
	await close();
	const pin = (await readdir(home)).find((name) => name.startsWith('open-'));
	if (!pin) throw new Error('파일 요청 표식이 없다');
	const recent = (clock - 29 * DAY) / 1000;
	await utimes(join(home, pin), recent, recent);
	expect((await clean()).entries).toEqual([]);
	expect((await clean({ now: () => clock + 2 * DAY })).entries.map((item) => item.name)).toEqual([id('a')]);
});
