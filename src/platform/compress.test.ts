import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { compressed } from './compress.server.ts';

const request = (init: RequestInit = {}) =>
	new Request('https://hub.example/api', { ...init, headers: { 'accept-encoding': 'gzip, deflate, br', ...init.headers as Record<string, string> } });
const text = '한 줄의 목록입니다. '.repeat(1000);
const json = (headers: Record<string, string> = {}) =>
	new Response(JSON.stringify({ text }), { headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

it('큰 JSON은 줄여 보내고 강한 태그와 다른 머리는 원문의 것 그대로 둔다', async () => {
	const tag = '"' + 'a'.repeat(64) + '"';
	const response = await compressed(request(), json({ etag: tag, 'cache-control': 'no-store', 'x-deck-writable': '1' }));
	const body = Buffer.from(await response.arrayBuffer());
	expect(response.headers.get('content-encoding')).toBe('gzip');
	expect(response.headers.get('vary')).toBe('accept-encoding');
	expect(response.headers.get('content-length')).toBe(String(body.length));
	expect(response.headers.get('etag')).toBe(tag);
	expect(response.headers.get('cache-control')).toBe('no-store');
	expect(response.headers.get('x-deck-writable')).toBe('1');
	expect(body.length).toBeLessThan(text.length / 5);
	expect(JSON.parse(gunzipSync(body).toString())).toEqual({ text });
});

it.each<[string, Request, Response]>([
	['gzip을 받지 않는 요청', new Request('https://hub.example/api'), json()],
	['gzip을 거절한 요청', request({ headers: { 'accept-encoding': 'br, gzip;q=0' } }), json()],
	['범위 요청', request({ headers: { range: 'bytes=0-9' } }), json()],
	['이미 같은 판을 가진 요청', request({ headers: { 'if-none-match': '"v1"' } }), json({ etag: '"v1"' })],
	['저장 응답', request({ method: 'PUT', body: '{}' }), json()],
	['범위로 나눠 보내는 매체', request(), json({ 'accept-ranges': 'bytes' })],
	['이미 줄인 응답', request(), json({ 'content-encoding': 'br' })],
	['바꾸지 말라고 적은 HTML', request(), new Response(text, {
		headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable, no-transform' }
	})],
	['알림 연결', request(), new Response(text, { headers: { 'content-type': 'text/event-stream' } })],
	['그림', request(), new Response(text, { headers: { 'content-type': 'image/png' } })],
	['실패 응답', request(), Response.json({ text }, { status: 503 })]
])('%s은 받은 그대로 보낸다', async (_, asked, response) => {
	expect(await compressed(asked, response)).toBe(response);
});

it('작은 JSON은 줄이지 않는다', async () => {
	const response = await compressed(request(), Response.json({ writable: true }));
	expect(response.headers.has('content-encoding')).toBe(false);
	expect(await response.json()).toEqual({ writable: true });
});

it('나눠 만드는 HTML은 뒤의 부분을 기다리지 않고 앞부분부터 풀 수 있게 보낸다', async () => {
	let late: ReadableStreamDefaultController<Uint8Array> | undefined;
	const source = new ReadableStream<Uint8Array>({
		start(controller) {
			late = controller;
			controller.enqueue(new TextEncoder().encode('<p>먼저 온 틀</p>'));
		}
	});
	const response = await compressed(request(), new Response(source, {
		headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': '99' }
	}));
	expect(response.headers.get('content-encoding')).toBe('gzip');
	expect(response.headers.has('content-length')).toBe(false);
	const reader = response.body!.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()).getReader();
	expect((await reader.read()).value).toBe('<p>먼저 온 틀</p>');
	late?.enqueue(new TextEncoder().encode('<p>나중 부분</p>'));
	late?.close();
	expect((await reader.read()).value).toBe('<p>나중 부분</p>');
	expect((await reader.read()).done).toBe(true);
});
