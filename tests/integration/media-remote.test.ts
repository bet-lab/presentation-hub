/** 매체를 Git 원격으로 옮기고 되돌리는 명령을 빌드한 파일로 돌려 본다. 커밋과 기기의 매체 폴더가 그대로인지도 함께 본다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { HUB, listFiles } from '../helpers/build.ts';
import { run } from '../helpers/hub-commands.ts';
import { syncRepos } from '../helpers/sync-repos.ts';

/** 그림 셋을 등록하고 커밋한 내용 저장소다. */
async function content() {
	const { first, second, a, bare } = await syncRepos();
	const objects = join(first, '.git/hub/media/objects');
	const hashes: string[] = [];
	for (const width of [1, 2, 3]) {
		const bytes = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="5"/>`);
		const sha256 = createHash('sha256').update(bytes).digest('hex');
		const [object, meta] = [join(objects, sha256.slice(0, 2), sha256), join(first, 'media/meta', sha256.slice(0, 2), sha256 + '.json')];
		for (const path of [object, meta]) await mkdir(dirname(path), { recursive: true });
		await writeFile(object, bytes);
		await writeFile(meta, JSON.stringify({ sha256, size: bytes.length, type: 'image/svg+xml' }));
		hashes.push(sha256);
	}
	await a('add', 'media');
	await a('commit', '-qm', '그림 셋');
	const command = (...args: string[]) => run(process.execPath, [
		join(HUB, 'build/media-remote.js'), '--content', first, '--remote', 'origin', ...args
	], HUB);
	const refs = async () => (await bare('for-each-ref', '--format=%(refname)', 'refs/hub')).split('\n').filter(Boolean);
	/** 옮기는 동안 바뀌면 안 되는 것이다. */
	const kept = async () => ({
		head: await a('rev-parse', 'HEAD'), status: await a('status', '--porcelain'), branches: await a('for-each-ref'),
		remote: await bare('for-each-ref', 'refs/heads'), files: await listFiles(objects)
	});
	return { first, second, a, bare, objects, hashes, command, refs, kept };
}

it('먼저 세어 보여 주기만 하고, 시키면 올려 모두 확인하며, 개수를 맞게 적어야만 원격에서 지운다', async () => {
	const { bare, hashes, command, refs, kept } = await content();
	const before = await kept();
	const preview = await command();
	expect(preview.code, preview.output).toBe(0);
	expect(preview.output).toMatch(/등록한 매체: 3개[^]*원격에 있는 매체: 0개[^]*올릴 매체: 3개[^]*아무것도 바꾸지 않았습니다/);
	expect(await refs()).toEqual([]);

	const uploaded = await command('--upload');
	expect(uploaded.code, uploaded.output).toBe(0);
	expect(uploaded.output).toMatch(/등록한 매체 3개가 모두 원격에 있습니다[^]*파일 3개와 대조해/);
	expect(await refs()).toEqual(hashes.map((hash) => 'refs/hub/media/' + hash).sort());
	expect(await bare('cat-file', 'blob', 'refs/hub/media/' + hashes[0])).toContain('width="1"');
	expect((await command('--upload')).output).toContain('올릴 매체: 0개');

	const refused = await command('--remove', '2');
	expect(refused.code).toBe(1);
	expect(refused.output).toContain('원격에 있는 매체는 3개');
	expect(await refs()).toHaveLength(3);
	const removed = await command('--remove', '3');
	expect(removed.code, removed.output).toBe(0);
	expect(await refs()).toEqual([]);
	expect(await kept()).toEqual(before);
}, 120_000);

it('100 MiB를 넘거나 원격에도 이 기기에도 없는 매체는 이름과 크기를 알리고, 나머지만 올린 뒤 마치지 못했다고 답한다', async () => {
	const { first, a, objects, hashes, command, refs } = await content();
	const [absent, large, ready] = hashes;
	await rm(join(objects, absent.slice(0, 2), absent));
	const meta = join(first, 'media/meta', large.slice(0, 2), large + '.json');
	await writeFile(meta, (await readFile(meta, 'utf8')).replace(/"size":\d+/, '"size":104857601'));
	await a('commit', '-qam', '큰 매체');
	const named = new RegExp(`올릴 매체: 1개[^]*100 MiB를 넘어 올릴 수 없는 매체: 1개[^]*${large}[^]*원격에도 이 기기에도 없는 매체: 1개[^]*${absent}`);
	const preview = await command();
	expect(preview.code).toBe(1);
	expect(preview.output).toMatch(named);
	expect(await refs()).toEqual([]);
	const result = await command('--upload');
	expect(result.code).toBe(1);
	expect(result.output).toMatch(named);
	expect(result.output).toContain('올릴 수 있는 1개는 올렸고, 위의 2개는 올리지 못했습니다.');
	expect(await refs()).toEqual(['refs/hub/media/' + ready]);
}, 120_000);

it('이 기기의 파일이 기록과 다른 매체는 보기만 할 때도 알리고, 나머지만 올린다', async () => {
	const { objects, hashes, command, refs } = await content();
	const [differing, ...ready] = hashes;
	const file = join(objects, differing.slice(0, 2), differing);
	await writeFile(file, Buffer.alloc((await readFile(file)).length, 65));
	const named = new RegExp(`올릴 매체: 2개[^]*이 기기의 파일이 기록과 다른 매체: 1개[^]*${differing}`);
	const preview = await command();
	expect(preview.code).toBe(1);
	expect(preview.output).toMatch(named);
	const result = await command('--upload');
	expect(result.code).toBe(1);
	expect(result.output).toMatch(named);
	expect(result.output).toContain('올릴 수 있는 2개는 올렸고, 위의 1개는 올리지 못했습니다.');
	expect(await refs()).toEqual(ready.map((hash) => 'refs/hub/media/' + hash).sort());
}, 60_000);

it('원격에는 있고 이 기기에 없는 매체는 실패로 보지 않고, 대조하지 못했다고 알린다', async () => {
	const { objects, hashes, command, refs } = await content();
	expect((await command('--upload')).code).toBe(0);
	await rm(join(objects, hashes[0].slice(0, 2), hashes[0]));
	const result = await command('--upload');
	expect(result.code, result.output).toBe(0);
	expect(result.output).toMatch(/올릴 매체: 0개[^]*대조하지 못한 매체: 1개[^]*파일 2개와 대조해/);
	expect(await refs()).toHaveLength(3);
}, 120_000);

it('커밋이 파일까지 담은 매체는 이 기기의 매체 폴더에 없어도 옮길 것으로 세지 않는다', async () => {
	const { first, a, objects, hashes, command, refs } = await content();
	const [tracked, ...rest] = hashes;
	const path = join(tracked.slice(0, 2), tracked);
	await mkdir(join(first, 'media/objects', tracked.slice(0, 2)), { recursive: true });
	await rename(join(objects, path), join(first, 'media/objects', path));
	await a('add', 'media');
	await a('commit', '-qm', '파일까지 담은 그림');
	const result = await command('--upload');
	expect(result.code, result.output).toBe(0);
	expect(result.output).toMatch(/등록한 매체: 2개[^]*옮기지 않는 매체: 1개[^]*매체 2개가 모두 원격에 있습니다/);
	expect(await refs()).toEqual(rest.map((hash) => 'refs/hub/media/' + hash).sort());
}, 120_000);

it('쓰는 법과 다르거나 라이브가 아닌 폴더, 없는 원격이면 원격을 바꾸지 않고 까닭을 알린다', async () => {
	const { second, a, command, refs } = await content();
	const build = join(HUB, 'build/media-remote.js');
	const raw = (...args: string[]) => run(process.execPath, [build, ...args], HUB);
	const wrong = await Promise.all([
		raw(), raw('--content', second), command('--upload', '--remove', '3'), command('--remove'), command('--remove', '0'), command('--force')
	]);
	for (const { code, output } of wrong) {
		expect(code, output).toBe(2);
		expect(output).toContain('쓰는 법');
	}
	const [missing, inside] = await Promise.all([
		raw('--content', second, '--remote', 'upstream'), raw('--content', join(second, 'media'), '--remote', 'origin')
	]);
	expect([missing.code, inside.code]).toEqual([1, 1]);
	expect(missing.output).toContain('한 곳을 가리키는 원격이 필요합니다.');
	expect(inside.output).toContain('맨 위 폴더');
	await a('checkout', '-q', '-b', 'draft');
	const draft = await command('--upload');
	expect(draft.code).toBe(1);
	expect(draft.output).toContain('main 브랜치');
	expect(await refs()).toEqual([]);
}, 120_000);
