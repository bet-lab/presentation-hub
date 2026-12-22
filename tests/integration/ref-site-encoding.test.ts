/** Verifies that reference collection renders the same HTML and styles regardless of HTTP content coding. */
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { openWeb, readWebBody, type WebBodyBudget } from '../../src/slices/references/site-network.server.ts';
import { collectSite } from '../../src/slices/references/site.server.ts';

const stylesheet = 'body{margin:0;background:#0a7f5a;color:#fff;font:700 80px Georgia}section{height:900px}';
const encoders = { gzip: gzipSync, br: brotliCompressSync, deflate: deflateSync };

/** Gives the real collector an explicitly permitted anonymous synthetic origin. */
async function withFixture(serve: RequestListener, run: (localOrigin: string) => Promise<void>): Promise<void> {
	const server = createServer(serve);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	try {
		const address = server.address();
		if (!address || typeof address === 'string') throw new Error('TCP 시험 주소가 필요하다.');
		await run(`http://127.0.0.1:${address.port}`);
	} finally {
		server.closeAllConnections();
		server.close();
	}
}

/** Serves HTML or its linked stylesheet, ignoring the collector's identity request. */
const serveStyles: RequestListener = (request, response) => {
	const [, htmlCoding, cssCoding, file] = (request.url ?? '').split('/');
	const isCss = file === 'style.css';
	const coding = isCss ? cssCoding : htmlCoding;
	const content = isCss ? stylesheet :
		'<!doctype html><meta charset="utf-8"><title>Coastal Observatory</title><link rel="stylesheet" href="style.css"><section>Field Station</section>';
	const encoder = Object.entries(encoders).find(([name]) => coding === name)?.[1];
	const gzipped = gzipSync(content);
	const payload = coding === 'truncated' ? gzipped.subarray(0, gzipped.length - 6) : encoder?.(content) ?? Buffer.from(content);
	response.writeHead(200, {
		'content-type': isCss ? 'text/css' : 'text/html; charset=utf-8',
		'content-length': payload.length,
		...(coding === 'identity' ? {} : { 'content-encoding': coding === 'truncated' ? 'gzip' : coding })
	}).end(payload);
};

/** Reads the metadata and actual PNG bytes before disposing the collector's staging files. */
async function capture(localOrigin: string, htmlCoding: string, cssCoding: string) {
	const result = await collectSite(`${localOrigin}/${htmlCoding}/${cssCoding}/index.html`, { localOrigin });
	try {
		const { title, colors, fonts } = result;
		return {
			title, colors, fonts,
			bands: await Promise.all(result.captures.map(async ({ path, height }) => ({ height, png: await readFile(path) })))
		};
	} finally {
		await result.dispose();
	}
}

test('renders gzip HTML and CSS, and Brotli and deflate responses, with the same pixels as plain HTTP', async () => {
	await withFixture(serveStyles, async (origin) => {
		const plain = await capture(origin, 'identity', 'identity');
		expect(plain.title).toBe('Coastal Observatory');
		expect(plain.colors).toEqual(['#0a7f5a', '#ffffff']);
		expect(plain.fonts).toEqual(['Georgia']);
		expect(plain.bands.map(({ height }) => height)).toEqual([720, 180]);
		for (const [html, css] of [['gzip', 'identity'], ['identity', 'gzip'], ['br', 'deflate']]) {
			const captured = await capture(origin, html, css);
			expect(captured.title).toBe(plain.title);
			expect(captured.colors).toEqual(plain.colors);
			expect(captured.fonts).toEqual(plain.fonts);
			expect(captured.bands.map(({ height }) => height)).toEqual([720, 180]);
			expect(captured.bands.every(({ png }, i) => png.equals(plain.bands[i].png))).toBe(true);
		}
	});
});

test('rejects truncated HTML and required CSS with corrupt or unsupported coding', async () => {
	await withFixture(serveStyles, async (origin) => {
		for (const [html, css, error] of [
			['truncated', 'identity', '압축을 풀지 못했다'],
			['identity', 'truncated', '압축을 풀지 못했다'],
			['identity', 'unsupported', '지원하지 않는 HTTP 본문 인코딩']
		]) await expect(capture(origin, html, css)).rejects.toThrow(error);
	});
});

/** A page whose script or refresh leads elsewhere once it has loaded, and the places it can lead. */
const serveNavigation: RequestListener = (request, response) => {
	const path = request.url ?? '';
	const html = (body: string) => response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html>' + body);
	if (path === '/cut') return void response.destroy();
	if (path === '/missing') return void response.writeHead(404).end();
	if (path === '/arrived') return void html(`<title>Arrived</title><style>${stylesheet}</style><section>Field Station</section>`);
	const target = path.slice(path.indexOf('-') + 1);
	if (path.startsWith('/script-')) return void html(`<title>Start</title><script>location.href = '/${target}'</script>`);
	if (path.startsWith('/refresh-')) return void html(`<title>Start</title><meta http-equiv="refresh" content="0;url=/${target}">`);
	html(`<title>Framed</title><style>${stylesheet}</style><iframe src="/${target}"></iframe><section>Field Station</section>`);
};

test('refuses a page that navigates to a failed document, but not one that only frames it', async () => {
	await withFixture(serveNavigation, async (localOrigin) => {
		const collect = async (path: string) => {
			const result = await collectSite(localOrigin + path, { localOrigin });
			await result.dispose();
			return [result.title, result.colors[0]];
		};
		for (const path of ['/script-cut', '/script-missing', '/refresh-cut', '/refresh-missing']) {
			const failure = await collect(path).then((saved) => ({ message: 'saved ' + saved.join(' ') }), (error: Error) => error);
			expect(failure.message, path).not.toMatch(/^saved|Execution context/);
		}
		expect(await collect('/script-arrived')).toEqual(['Arrived', '#0a7f5a']);
		for (const path of ['/frame-cut', '/frame-missing']) expect(await collect(path), path).toEqual(['Framed', '#0a7f5a']);
	});
}, 180_000);

test('enforces per-response and shared transfer and decoded limits for streamed gzip bodies', async () => {
	const plain = Buffer.alloc(16_384, 65);
	const encoded = gzipSync(plain);
	await withFixture((_request, response) => response.writeHead(200, { 'content-encoding': 'gzip' }).end(encoded), async (origin) => {
		const read = async (limit: number, budget: WebBodyBudget) => {
			const { response } = await openWeb(new URL(origin), { localOrigin: origin });
			try {
				return await readWebBody(response, limit, budget);
			} finally {
				response.destroy();
			}
		};
		await expect(read(encoded.length - 1, { transferred: 65_536, decoded: 65_536 })).rejects.toThrow('전송 크기 한도');
		await expect(read(plain.length - 1, { transferred: 65_536, decoded: 65_536 })).rejects.toThrow('해제 크기 한도');

		const transferBudget = { transferred: encoded.length * 2 - 1, decoded: plain.length * 2 };
		expect((await read(plain.length, transferBudget)).equals(plain)).toBe(true);
		expect(transferBudget).toEqual({ transferred: encoded.length - 1, decoded: plain.length });
		await expect(read(plain.length, transferBudget)).rejects.toThrow('전송 크기 한도');

		const decodedBudget = { transferred: encoded.length * 2, decoded: plain.length * 2 - 1 };
		expect((await read(plain.length, decodedBudget)).equals(plain)).toBe(true);
		await expect(read(plain.length, decodedBudget)).rejects.toThrow('해제 크기 한도');
	});
});
