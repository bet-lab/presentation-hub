/**
 * 큰 JSON과 화면 HTML만 gzip으로 줄여 보낸다. 알림 연결과 매체는 종류로, 범위로 나눠 보내는 응답과 바꾸지 말라고(no-transform) 적은 응답은
 * 머리로 가려 그대로 둔다. 보관한 최종본이 그렇다. 몇 MB를 줄이는 데 0.1초 안팎이 걸리는데, 바뀌지 않는 파일이라 다시 열 때는 304로 답한다.
 */
import { Duplex } from 'node:stream';
import { promisify } from 'node:util';
import { constants, createGzip, gzip } from 'node:zlib';

/** 이보다 작은 JSON은 줄여도 오가는 묶음 수가 거의 같다. */
const MIN_JSON_BYTES = 4096;
const squeeze = promisify(gzip);

/** q=0은 받지 않겠다는 뜻이다. */
function acceptsGzip(request: Request): boolean {
	return (request.headers.get('accept-encoding') ?? '').split(',').some((entry) => {
		const [name, ...options] = entry.toLowerCase().split(';').map((part) => part.trim());
		return name === 'gzip' && !options.some((option) => /^q=0(?:\.0*)?$/.test(option));
	});
}

/**
 * 태그는 줄이기 전의 원문으로 만든 값을 그대로 보낸다. 저장이 그 값을 If-Match로 돌려보내고, 받은 쪽에는 언제나 푼 원문이 보인다.
 * HTML은 서버가 나중에 채우는 부분이 있을 수 있어 받는 대로 줄여 내보낸다.
 */
export async function compressed(request: Request, response: Response): Promise<Response> {
	const { headers, status } = response;
	const [type] = (headers.get('content-type') ?? '').split(';', 1);
	if ((type !== 'application/json' && type !== 'text/html') || headers.has('accept-ranges') || headers.has('content-encoding') ||
		/\bno-transform\b/.test(headers.get('cache-control') ?? '')) return response;
	headers.append('vary', 'accept-encoding');
	const tag = headers.get('etag');
	if (request.method !== 'GET' || status !== 200 || !response.body || request.headers.has('range') || !acceptsGzip(request) ||
		(tag !== null && tag === request.headers.get('if-none-match'))) return response;

	const smaller = new Headers(headers);
	if (type === 'text/html') {
		smaller.set('content-encoding', 'gzip');
		smaller.delete('content-length');
		const encoder = Duplex.toWeb(createGzip({ flush: constants.Z_SYNC_FLUSH })) as ReadableWritablePair<Uint8Array, Uint8Array>;
		return new Response(response.body.pipeThrough(encoder), { status, headers: smaller });
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	if (bytes.length < MIN_JSON_BYTES) return new Response(bytes, { status, headers });
	const body = await squeeze(bytes);
	smaller.set('content-encoding', 'gzip');
	smaller.set('content-length', String(body.length));
	return new Response(new Uint8Array(body), { status, headers: smaller });
}
