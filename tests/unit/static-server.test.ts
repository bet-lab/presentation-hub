import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { serveStatic, type StaticServer } from '../safari/static-server.ts';

// 실제 Safari 시험이 구운 파일을 여는 정적 서버. Safari 없이 Node 의 fetch 로 본다.
let root: string;
let server: StaticServer;

beforeEach(async () => {
	root = mkdtempSync(join(tmpdir(), 'ph-static-'));
	writeFileSync(join(root, 'index.html'), '<p>ok</p>');
	writeFileSync(join(root, 'clip.mp4'), Buffer.from('0123456789'));
	server = await serveStatic(root);
});

afterEach(async () => {
	await server.close();
	rmSync(root, { recursive: true, force: true });
});

const get = (path: string, headers?: Record<string, string>) => fetch(`${server.origin}${path}`, { headers });

it('serves a file and a byte range', async () => {
	const page = await get('/index.html');
	expect(page.status).toBe(200);
	expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
	expect(await page.text()).toBe('<p>ok</p>');

	const part = await get('/clip.mp4', { range: 'bytes=2-5' });
	expect(part.status).toBe(206);
	expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
	expect(await part.text()).toBe('2345');
});

it('refuses a link that points out of the root', async () => {
	const outside = mkdtempSync(join(tmpdir(), 'ph-static-out-'));
	try {
		writeFileSync(join(outside, 'deck.json'), '{"secret":1}');
		symlinkSync(join(outside, 'deck.json'), join(root, 'deck.json'));
		const res = await get('/deck.json');
		expect(res.status).toBe(403);
		expect(await res.text()).not.toContain('secret');
	} finally {
		rmSync(outside, { recursive: true, force: true });
	}
});

// 읽을 수 없는 파일은 서버를 멈추지 않고 그 요청만 실패한다. 다음 요청은 그대로 받는다.
it.skipIf(process.getuid?.() === 0)('fails only the request for a file it cannot read', async () => {
	const locked = join(root, 'locked.mp4');
	writeFileSync(locked, Buffer.from('secret'));
	chmodSync(locked, 0o000);
	// 머리를 보내기 전에 열어 보므로 500 으로 답한다.
	const res = await get('/locked.mp4');
	expect(res.status).toBe(500);
	expect(await res.text()).toBe('');
	expect(await (await get('/index.html')).text()).toBe('<p>ok</p>');
});
