import { open, realpath } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';

// 구운 파일을 127.0.0.1 에서 내주는 정적 서버. Safari 는 WebDriver 로 file:// 문서를 열지 않으므로(docs/checks/inline-video.md)
// 실제 Safari 시험은 이 서버로 연다. Safari 의 <video> 는 범위 요청에 206 으로 답하는 서버에서만 재생하므로 Range 를 받는다.
// root 밖의 파일(.. 이나 링크로 나가는 경로)은 내주지 않는다.

const TYPES: Readonly<Record<string, string>> = {
	'.html': 'text/html; charset=utf-8',
	'.mp4': 'video/mp4',
	'.png': 'image/png',
	'.json': 'application/json'
};

export type StaticServer = { origin: string; close(): Promise<void> };

export async function serveStatic(root: string): Promise<StaticServer> {
	const base = await realpath(root);
	const server = createServer((req, res) => {
		void respond(base, req, res).catch(() => {
			if (!res.headersSent) res.writeHead(500);
			res.end();
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve());
	});
	const address = server.address();
	if (typeof address !== 'object' || !address) throw new Error('정적 서버의 주소를 얻지 못했다');
	return {
		origin: `http://127.0.0.1:${address.port}`,
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.closeAllConnections();
				server.close((e) => (e ? reject(e) : resolve()));
			})
	};
}

async function respond(base: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
	if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
	const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
	let file: string;
	try {
		file = await realpath(join(base, path));
	} catch {
		return void res.writeHead(404).end();
	}
	if (file !== base && !file.startsWith(base + sep)) return void res.writeHead(403).end();
	// 머리를 보내기 전에 연다. 열 수 없는 파일(권한 등)은 serveStatic 이 500 으로 답한다.
	const handle = await open(file, 'r');
	try {
		const info = await handle.stat();
		if (!info.isFile()) return void res.writeHead(404).end();

		const headers: Record<string, string | number> = {
			'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
			'Accept-Ranges': 'bytes',
			'Cache-Control': 'no-store'
		};
		const range = parseRange(req.headers.range, info.size);
		if (range === 'invalid') return void res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end();
		const [start, end] = range ?? [0, info.size - 1];
		headers['Content-Length'] = info.size === 0 ? 0 : end - start + 1;
		if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
		res.writeHead(range ? 206 : 200, headers);
		if (req.method === 'HEAD' || info.size === 0) return void res.end();
		// 읽다 실패하거나 받는 쪽이 끊으면(Safari 는 영상의 범위 요청을 자주 끊는다) 두 쪽을 함께 닫고 이 요청만 실패한다.
		await pipeline(handle.createReadStream({ start, end, autoClose: false }), res);
	} finally {
		await handle.close();
	}
}

// 범위 하나(bytes=a-b, bytes=a-, bytes=-n)만 받는다. 헤더가 없으면 null 이다.
function parseRange(header: string | undefined, size: number): [number, number] | null | 'invalid' {
	if (!header) return null;
	const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
	let start: number;
	let end: number;
	if (m[1] === '') {
		start = Math.max(size - Number(m[2]), 0);
		end = size - 1;
	} else {
		start = Number(m[1]);
		end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
	}
	if (start > end || start >= size) return 'invalid';
	return [start, end];
}
