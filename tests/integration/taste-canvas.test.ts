/** 수집 전 입력·커밋의 파일 집합·브라우저 읽기에서 같은 취향 조각과 그림을 찾는다. */
import { mkdir, readFile, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { editLibrary, readLibrary, readLibraryAt } from '../../src/apps/library.server.ts';
import { collectCanvas } from '../../src/slices/references/index.server.ts';
import { HUB, listFiles, tempDir } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';
import { syncRepos } from '../helpers/sync-repos.ts';
import {
	canvasPath, collectCoast, directory, html, itemPath, original, originalText, script, sitePath, sourceFolder
} from '../helpers/taste-canvas.ts';

const text = (path: string, raw: string) => ({ path, bytes: Buffer.from(raw) });
const source = text(sitePath, originalText);
const indexPath = directory + '/index.html';
const scriptPath = directory + '/canvas.js';
const hash = 'a'.repeat(64);
const media = '/media/' + hash;
const normalized = html.replace('./images/sea.png', media);
const item = { ...original, id: 'taste-coast', kind: 'taste', from: original.id, media: ['media:' + hash],
	detail: { folder: directory, pieces: ['heading', 'sea'] } };
const record = text(itemPath, JSON.stringify(item));
const index = text(indexPath, normalized);
const program = text(scriptPath, script);

it('고정한 입력에서 파일 쌍·조각 차례·그림 해시와 원본을 대조한다. 깨진 판은 다른 판정 저장도 막는다', () => {
	const files = [source, record, index, program];
	expect(readLibrary(files)).toMatchObject({ ok: true, value: { hashes: [hash], targets: [
		{ id: original.id, pieces: [] }, { id: item.id, pieces: ['heading', 'sea'] }
	] } });
	const change = (fields: object) => text(itemPath, JSON.stringify({ ...item, ...fields }));
	for (const candidate of [
		[source, record], [source, record, index], [source, record, program], [source, index, program], [record, index, program],
		[...files, program], [...files, text(directory + '/sea.png', 'x')], [...files, text(directory + '/../canvas.js', script)],
		[source, change({ detail: undefined }), index, program],
		[source, change({ detail: { ...item.detail, pieces: ['sea', 'heading'] } }), index, program],
		[source, change({ media: [] }), index, program], [source, change({ media: [...item.media, ...item.media] }), index, program],
		[source, record, text(indexPath, normalized.replace(media, '/media/' + 'b'.repeat(64))), program],
		[source, record, text(indexPath, html), program], [source, record, index, text(scriptPath, 'let bad =')],
		[source, record, index, { path: scriptPath, bytes: Uint8Array.of(0xff) }]
	]) {
		const result = readLibrary(candidate);
		expect(result.ok).toBe(false);
		expect(editLibrary(candidate, sitePath, Buffer.from('{"favorite":true}'))).toEqual(result);
	}
});

it('없는 원본·중복·미완성 입력·외부 주소·링크를 그림 준비 전 거절하고 HTML과 JS를 실행하지 않는다', async () => {
	const tmp = await tempDir('ph-canvas-input-');
	onTestFinished(tmp.cleanup);
	const { folder } = await sourceFolder(tmp.dir);
	const snapshot = { root: tmp.dir, files: [source] };
	const options = { folder, from: original.id };
	const noMedia = { library: readLibrary, prepare: async () => { throw new Error('기기 매체를 호출했다'); } };
	const collect = () => collectCanvas(options, snapshot, noMedia);
	await expect(collectCanvas({ ...options, from: 'site-gone' }, snapshot, noMedia)).rejects.toThrow('from');
	await expect(collectCanvas({ ...options, slug: '../name' }, snapshot, noMedia)).rejects.toThrow('이름');
	await expect(collectCanvas(options, { ...snapshot, files: [source, record, index, program] }, noMedia)).rejects.toThrow('이미');
	await writeFile(join(folder, 'canvas.js'), 'throw new Error("실행하면 안 됨")');
	for (const broken of [
		html.replace('id="heading"', ''), html.replace('id="heading"', 'id="sea"'),
		html.replace('id="heading"', 'id="a" id="b"'), html.replace('id="heading"', 'id="A"'),
		html.replace('</h1></template>', '</h1>'), html.replace('canvas.js', 'index.js'), html.replace('<script', '<script>1</script><script'),
		...['file:///sea.png', '//outside/sea', '../sea.png', '%2e%2e/sea', 'a/./sea.png', 'images\\sea.png', 'images/absent.png']
			.map((name) => html.replace('./images/sea.png', name))
	]) {
		await writeFile(join(folder, 'index.html'), broken);
		await expect(collect(), broken).rejects.toMatchObject({ name: 'CanvasError' });
	}
	await writeFile(join(folder, 'index.html'), html);
	await rename(join(folder, 'images'), join(tmp.dir, 'images'));
	await symlink(join(tmp.dir, 'images'), join(folder, 'images'));
	await expect(collect()).rejects.toThrow('sea.png');
	await writeFile(join(folder, 'index.html'), '<template id="title">바다</template><script src="canvas.js"></script>');
	expect((await collect()).plan).not.toHaveProperty('media');
	await unlink(join(folder, 'canvas.js'));
	await expect(collect()).rejects.toThrow('canvas.js');
	await mkdir(join(tmp.dir, directory), { recursive: true });
	await symlink(join(folder, 'index.html'), join(tmp.dir, indexPath));
	expect(await readLibraryAt(tmp.dir)).toMatchObject({ ok: false, issues: [{ file: indexPath }] });
});

it('HTML·CSS·srcset의 같은 그림을 하나로 모으고 입력 바이트와 다른 해시나 그림이 아닌 형식은 받지 않는다', async () => {
	const tmp = await tempDir('ph-canvas-css-');
	onTestFinished(tmp.cleanup);
	const { folder, bytes, hash } = await sourceFolder(tmp.dir);
	const input = html.replace('<img ', '<img srcset="images/sea.png 1x" style="background:url(images/sea.png)" ')
		.replace('<style>', '<style>main{background-image:url("images/sea.png")}');
	await writeFile(join(folder, 'index.html'), input);
	const prepare = async (type: string, ref: string) => collectCanvas({ folder, from: original.id }, { root: tmp.dir, files: [source] }, {
		library: readLibrary,
		prepare: async (_, inputs) => {
			expect(inputs).toHaveLength(1);
			return { added: [{ type, ref, size: bytes.length, name: 'sea.png' }], files: [] };
		}
	});
	const { plan } = await prepare('image/png', 'media:' + hash);
	expect(plan.files.find((file) => file.path === indexPath)?.text.split('/media/' + hash)).toHaveLength(5);
	expect(await readFile(join(folder, 'index.html'), 'utf8')).toBe(input);
	await expect(prepare('application/pdf', 'media:' + hash)).rejects.toThrow('형식');
	await expect(prepare('image/png', 'media:' + 'a'.repeat(64))).rejects.toThrow('해시');
});

/** 기존 허브 명령을 실제 두 서버의 포트로 실행한다. */
async function cli(hub: Hub, cwd: string, code: number, ...args: string[]) {
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
	expect(result.code, result.output + hub.output()).toBe(code);
	return result.output;
}

async function machine(repos: Awaited<ReturnType<typeof syncRepos>>, content: string) {
	const hub = await startHub({ content, env: {
		HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: repos.store, HUB_AUTOSAVE_MS: '120000',
		HUB_SYNC_INTERVAL_MS: '120000', HUB_SYNC_QUIET_MS: '120000', pnpm_config_offline: 'true'
	} });
	repos.close.push(hub.close);
	// 첫 빌드가 만드는 의존성 파일과 라이브 점검을 겹치지 않는다.
	expect((await fetch(hub.url + '/decks.json')).status).toBe(200);
	return hub;
}

async function readCanvas(url: string, hash: string) {
	const response = await fetch(url);
	expect(response.status).toBe(200);
	expect(response.headers.get('content-type')).toContain('text/html');
	expect(response.headers.get('cache-control')).toBe('no-store');
	const body = await response.text();
	expect(body).toContain('/media/' + hash);
	expect(body).not.toContain('images/sea.png');
	const src = /src="(canvas\.js\?v=[a-f0-9]{64})"/.exec(body)?.[1];
	if (!src) throw new Error('문서 판이 없습니다.');
	const scriptUrl = new URL(src, url);
	const js = await fetch(scriptUrl);
	expect(js.headers.get('content-type')).toContain('text/javascript');
	expect(await js.text()).toBe(script);
	return scriptUrl;
}

describe('취향 캔버스의 고정 판', { timeout: 150_000 }, () => {
	it('그림·두 글 파일·항목이 한 커밋에 담기고 새 기기에서 동기화한 뒤에만 열린다', async () => {
		const repos = await syncRepos();
		const { first, second, dir, a, b, base } = repos;
		const hub = await machine(repos, first);
		await cli(hub, dir, 0, 'try', 'ocean');
		const draft = first + '.workspaces/ocean';
		const { hash, bytes, commit, parent, folder } = await collectCoast(dir, draft, hub.url);
		expect((await a('show', '-s', '--format=%P', commit)).trim()).toBe(parent);
		const paths = (await a('diff', '--name-only', parent, commit)).trim().split('\n');
		expect(paths).toEqual(expect.arrayContaining([itemPath, indexPath, scriptPath, metaPath(hash)]));
		expect(await listFiles(join(draft, directory))).toEqual(['canvas.js', 'index.html']);
		expect(await readFile(join(folder, 'index.html'), 'utf8')).toBe(html);
		const url = hub.url + '/api/w/ocean' + canvasPath;
		const jsUrl = await readCanvas(url, hash);
		expect((await fetch(url, { method: 'HEAD' })).status).toBe(200);
		expect((await fetch(url, { method: 'PUT', headers: { origin: hub.url, 'content-type': 'application/json' } })).status).toBe(405);
		expect((await fetch(hub.url + '/api' + canvasPath)).status).toBe(404);
		for (const path of ['/' + indexPath, '/w/ocean/' + scriptPath, '/' + itemPath, '/api/w/ocean/library/taste/coast/item.json',
			'/api/w/ocean/library/taste/coast/images/sea.png', '/api/w/gone' + canvasPath]) {
			expect((await fetch(hub.url + path)).status, path).toBe(404);
		}
		expect((await fetch(new URL('canvas.js', url))).status).toBe(412);
		const js = join(draft, scriptPath);
		await writeFile(js, script + '\n');
		expect((await fetch(jsUrl)).status).toBe(412);
		await writeFile(js, script);
		const index = join(draft, indexPath);
		const saved = await readFile(index, 'utf8');
		await writeFile(index, saved.replace('해안의 색', '겨울 바다'));
		expect((await fetch(jsUrl)).status).toBe(412);
		await writeFile(index, saved.replace('id="sea"', 'id="sky"'));
		expect((await fetch(url)).status).toBe(422);
		expect((await fetch(jsUrl)).status).toBe(422);
		expect(await cli(hub, draft, 1, 'check')).toContain(itemPath + '#/detail/pieces');
		expect(await cli(hub, draft, 1, 'share')).toContain('metadata');
		expect(await repos.bare('branch', '--list', 'ocean')).toBe('');
		expect(await cli(hub, draft, 1, 'land')).toContain(itemPath + '#/detail/pieces');
		expect((await a('rev-parse', 'HEAD')).trim()).toBe(base);
		await writeFile(index, saved);
		await cli(hub, draft, 0, 'check');
		await cli(hub, draft, 0, 'land');
		const landed = (await a('rev-parse', 'HEAD')).trim();
		expect(await cli(hub, dir, 0, 'sync')).toContain(landed);
		const fresh = await machine(repos, second);
		expect(await listFiles(deviceMedia(second))).toEqual([]);
		expect((await fetch(fresh.url + '/media/' + hash)).status).toBe(404);
		const remoteFile = objectAt(repos.store, hash);
		expect(await readFile(remoteFile)).toEqual(bytes);
		await writeFile(remoteFile, Buffer.alloc(bytes.length));
		expect(await cli(fresh, dir, 1, 'sync')).toContain('transfer');
		expect((await b('rev-parse', 'HEAD')).trim()).toBe(base);
		expect((await fetch(fresh.url + '/api' + canvasPath)).status).toBe(404);
		await writeFile(remoteFile, bytes);
		expect(await cli(fresh, dir, 0, 'sync')).toContain(landed);
		expect((await b('rev-parse', 'HEAD')).trim()).toBe(landed);
		expect(await readFile(objectAt(deviceMedia(second), hash))).toEqual(bytes);
		const image = await fetch(fresh.url + '/media/' + hash);
		expect(sha256(new Uint8Array(await image.arrayBuffer()))).toBe(hash);
		await readCanvas(fresh.url + '/api' + canvasPath, hash);
		const listing = await (await fetch(fresh.url + '/api/library')).json();
		expect(listing.items).toContainEqual(expect.objectContaining({
			id: item.id, from: original.id, media: ['media:' + hash], detail: item.detail
		}));
		expect(listing.targets).toContainEqual({ id: item.id, pieces: item.detail.pieces });
	});
});
