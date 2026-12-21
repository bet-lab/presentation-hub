import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { extname, join, resolve, sep } from 'node:path';

// 플레이어 문서를 찍는 동안만 뜨는 작은 서버. 허브 서버 없이 캡처 문서를 브라우저로 여는 일(그려 보는 검사, PDF)이 함께 쓴다.
// 이 기기(127.0.0.1)의 빈 포트에서 세 가지를 내준다.
// - /g/<세대 id>/<경로>: 세대 폴더의 파일. 플레이어 문서의 <base> 가 이 자리를 가리킨다.
// - /media/<sha256>: serveMedia 가 연 매체의 바이트 흐름. 없는 해시와 꼴이 틀린 주소는 404 다.
// - /capture/<번호>: 부른 쪽이 올려 둔 캡처 문서(덱 하나를 실은 플레이어 문서).
// 그 밖의 주소는 404 다. 답은 저장해 두지 않게 한다. 덱과 장면은 모른다: 문서의 글과 매체의 바이트를 받은 그대로 낸다.

const TYPES: Readonly<Record<string, string>> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.ttf': 'font/ttf',
	'.otf': 'font/otf',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.wasm': 'application/wasm'
};
const FALLBACK_TYPE = 'application/octet-stream';
const HTML = 'text/html; charset=utf-8';
// 매체 주소의 끝 조각. 64자 소문자 sha256 이다
const MEDIA_HASH = /^[0-9a-f]{64}$/;

/** 매체 창구가 결정한 상태, 머리와 요청 범위의 바이트 흐름만 넘긴다. */
export type ServeCaptureMedia = (sha256: string, range: string | null) => Promise<{
	status: number;
	headers: Record<string, string>;
	body: ReadableStream<Uint8Array> | null;
}>;

export const captureMedia = (serve: (sha: string, range: string | null) => Promise<Response>): ServeCaptureMedia =>
	async (sha, range) => {
		const { status, headers, body } = await serve(sha, range);
		return { status, headers: Object.fromEntries(headers), body };
	};

export type CaptureServer = {
	/** 캡처 문서 하나를 올리고 그 주소를 돌려준다 */
	add(html: string): string;
	close(): Promise<void>;
};

const head = (type: string, length: number): Record<string, string | number> => ({
	'content-type': type,
	'content-length': length,
	'cache-control': 'no-store',
	'x-content-type-options': 'nosniff'
});

function notFound(res: ServerResponse): void {
	const body = Buffer.from('없는 주소다\n', 'utf8');
	res.writeHead(404, head('text/plain; charset=utf-8', body.length)).end(body);
}

function send(res: ServerResponse, type: string, bytes: Uint8Array): void {
	res.writeHead(200, head(type, bytes.length)).end(bytes);
}

/** 허브와 같은 범위 판정과 흐름을 쓴다. HEAD나 여는 사이 끊긴 요청은 한 조각도 읽지 않는다. */
async function sendMedia(
	req: IncomingMessage, res: ServerResponse, media: Awaited<ReturnType<ServeCaptureMedia>>, onFirstBytes?: () => void
): Promise<void> {
	const { status, headers, body } = media;
	if (res.destroyed) return body?.cancel();
	res.writeHead(status, { ...headers, 'cache-control': 'no-store' });
	if (req.method === 'HEAD' || body === null) {
		res.end();
		await body?.cancel();
		return;
	}
	// 쓰는 쪽의 속도에 맞춰 읽고, 연결이 끊기면 바이트 흐름도 취소한다.
	const reader = body.getReader();
	const closed = new AbortController();
	const cancel = (): void => {
		closed.abort();
		void reader.cancel().catch(() => {});
	};
	res.once('close', cancel);
	try {
		while (!res.destroyed) {
			const chunk = await reader.read();
			if (res.destroyed) return;
			if (chunk.done) {
				res.end();
				return;
			}
			const ready = res.write(chunk.value);
			if (onFirstBytes && chunk.value.byteLength) {
				onFirstBytes();
				onFirstBytes = undefined;
			}
			if (!ready) await once(res, 'drain', { signal: closed.signal });
		}
	} finally {
		res.off('close', cancel);
		await reader.cancel().catch(() => {});
		reader.releaseLock();
	}
}

/** 세대 폴더 안의 파일 경로. 폴더 밖으로 나가는 경로는 null 이다 */
function fileIn(dir: string, relative: string): string | null {
	const root = resolve(dir);
	const file = resolve(join(root, relative));
	return file.startsWith(root + sep) ? file : null;
}

/** 주소의 경로를 % 풀이한다. 풀지 못하는 주소는 null 이다 */
function decoded(pathname: string): string | null {
	try {
		return decodeURIComponent(pathname);
	} catch {
		return null;
	}
}

/**
 * 서버를 띄운다. generationId 는 세대 목록의 id 이고 generationDir 는 그 세대의 폴더다. 매체를 읽다 던져진 오류는 그 요청의
 * 500 으로 답한다
 */
export async function startCaptureServer(o: {
	generationDir: string;
	generationId: string;
	serveMedia: ServeCaptureMedia;
	/** 미리 받기를 제외하고 전체·범위 응답에서 첫 바이트를 내보낸 매체만 알린다. */
	onMediaSent?: (sha: string) => void;
}): Promise<CaptureServer> {
	const documents: string[] = [];
	const generationPrefix = `/g/${o.generationId}/`;
	const MEDIA_PREFIX = '/media/';
	const CAPTURE_PREFIX = '/capture/';

	async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const path = decoded(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
		if (path === null || (req.method !== 'GET' && req.method !== 'HEAD')) return notFound(res);
		if (path.startsWith(CAPTURE_PREFIX)) {
			const html = /^\d+$/.test(path.slice(CAPTURE_PREFIX.length)) ? documents[Number(path.slice(CAPTURE_PREFIX.length))] : undefined;
			return html === undefined ? notFound(res) : send(res, HTML, Buffer.from(html, 'utf8'));
		}
		if (path.startsWith(MEDIA_PREFIX)) {
			const hash = path.slice(MEDIA_PREFIX.length);
			const media = MEDIA_HASH.test(hash) ? await o.serveMedia(hash, req.headers.range ?? null) : null;
			if (!media) return notFound(res);
			const notify = o.onMediaSent;
			const prefetch = /\bprefetch\b/i.test([req.headers['sec-purpose'], req.headers.purpose].join(' '));
			return sendMedia(req, res, media, notify && !prefetch && (media.status === 200 || media.status === 206)
				? () => notify(hash) : undefined);
		}
		if (path.startsWith(generationPrefix)) {
			const file = fileIn(o.generationDir, path.slice(generationPrefix.length));
			const bytes = file === null ? null : await readFile(file).catch(() => null);
			return file === null || bytes === null ? notFound(res) : send(res, TYPES[extname(file).toLowerCase()] ?? FALLBACK_TYPE, bytes);
		}
		return notFound(res);
	}

	const server = createServer((req, res) => {
		answer(req, res).catch((error: unknown) => {
			const body = Buffer.from(`${error instanceof Error ? error.message : String(error)}\n`, 'utf8');
			if (res.headersSent) res.destroy();
			else res.writeHead(500, head('text/plain; charset=utf-8', body.length)).end(body);
		});
	});
	await new Promise<void>((done, fail) => {
		server.once('error', fail);
		server.listen(0, '127.0.0.1', () => done());
	});
	const address = server.address();
	if (address === null || typeof address === 'string') throw new Error('캡처 서버가 포트를 얻지 못했다');
	const origin = `http://127.0.0.1:${address.port}`;

	return {
		add(html) {
			documents.push(html);
			return `${origin}${CAPTURE_PREFIX}${documents.length - 1}`;
		},
		close: () =>
			new Promise<void>((done, fail) => {
				server.close((error) => (error === undefined ? done() : fail(error)));
				// 브라우저가 붙들고 있는 연결을 기다리지 않는다
				server.closeAllConnections();
			})
	};
}
