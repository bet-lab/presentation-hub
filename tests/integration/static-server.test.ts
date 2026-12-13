import { chmod, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { serveStatic, type StaticServer } from '../safari/static-server.ts';

// 실제 Safari 시험이 구운 파일을 여는 정적 서버. Safari 없이 Node 의 fetch 로 본다.

let root: string;
let server: StaticServer;

beforeEach(async () => {
	root = await mkdtemp(join(await realpath(tmpdir()), 'ph-static-'));
	await writeFile(join(root, 'index.html'), '<p>ok</p>');
	await writeFile(join(root, 'clip.mp4'), Buffer.from('0123456789'));
	server = await serveStatic(root);
});

afterEach(async () => {
	await server.close();
	await rm(root, { recursive: true, force: true });
});

const get = (path: string, headers?: Record<string, string>): Promise<Response> =>
	fetch(`${server.origin}${path}`, { headers });

it('127.0.0.1 에서 파일과 바이트 범위를 내준다', async () => {
	expect(new URL(server.origin).hostname).toBe('127.0.0.1');
	const page = await get('/index.html');
	expect(page.status).toBe(200);
	expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
	expect(await page.text()).toBe('<p>ok</p>');

	// Safari 의 <video> 는 범위 요청에 206 으로 답하는 서버에서만 재생한다
	const part = await get('/clip.mp4', { range: 'bytes=2-5' });
	expect(part.status).toBe(206);
	expect(part.headers.get('content-type')).toBe('video/mp4');
	expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
	expect(await part.text()).toBe('2345');

	const tail = await get('/clip.mp4', { range: 'bytes=-3' });
	expect(tail.status).toBe(206);
	expect(await tail.text()).toBe('789');

	const outside = await get('/clip.mp4', { range: 'bytes=20-30' });
	expect(outside.status).toBe(416);
	expect(outside.headers.get('content-range')).toBe('bytes */10');
});

// fetch 는 보내기 전에 ..·%2e%2e 를 접어 버리므로, 경로를 그대로 실어 보낸다
function rawGet(path: string): Promise<{ status: number; body: string }> {
	const { hostname, port } = new URL(server.origin);
	return new Promise((resolve, reject) => {
		const req = request({ host: hostname, port, path, method: 'GET' }, (res) => {
			let body = '';
			res.setEncoding('utf8');
			res.on('data', (chunk: string) => (body += chunk));
			res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
		});
		req.on('error', reject);
		req.end();
	});
}

it('뿌리 밖으로 나가는 경로와 링크는 내주지 않는다', async () => {
	// 뿌리 옆 폴더에 실제 파일을 둔다. 뿌리에서 ../<이름>/deck.json 으로 닿는 자리다
	const outside = await mkdtemp(join(await realpath(tmpdir()), 'ph-static-out-'));
	try {
		await writeFile(join(outside, 'deck.json'), '{"secret":1}');
		const name = basename(outside);

		for (const path of [`/../${name}/deck.json`, `/%2e%2e/${name}/deck.json`, `/%2E%2E/${name}/deck.json`]) {
			const res = await rawGet(path);
			expect(res.status, path).not.toBe(200);
			expect(res.body, path).not.toContain('secret');
		}
		// 빗금까지 인코딩하면 URL 이 접지 않는다. 풀린 경로가 뿌리 밖의 실제 파일에 닿아도 403 이다
		const encoded = await rawGet(`/..%2F${name}%2Fdeck.json`);
		expect(encoded.status).toBe(403);
		expect(encoded.body).not.toContain('secret');

		await symlink(join(outside, 'deck.json'), join(root, 'deck.json'));
		const linked = await get('/deck.json');
		expect(linked.status).toBe(403);
		expect(await linked.text()).not.toContain('secret');
	} finally {
		await rm(outside, { recursive: true, force: true });
	}
});

it('없는 파일은 404, 읽기가 아닌 요청은 405 다', async () => {
	expect((await get('/none.html')).status).toBe(404);
	const posted = await fetch(`${server.origin}/index.html`, { method: 'POST', body: 'x' });
	expect(posted.status).toBe(405);
});

// 읽을 수 없는 파일은 서버를 멈추지 않고 그 요청만 실패한다. 다음 요청은 그대로 받는다.
it.skipIf(process.getuid?.() === 0)('읽을 수 없는 파일은 그 요청만 실패한다', async () => {
	const locked = join(root, 'locked.mp4');
	await writeFile(locked, Buffer.from('secret'));
	await chmod(locked, 0o000);
	const res = await get('/locked.mp4');
	expect(res.status).toBe(500);
	expect(await res.text()).toBe('');
	expect(await (await get('/index.html')).text()).toBe('<p>ok</p>');
});
