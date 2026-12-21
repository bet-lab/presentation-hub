// 시험용 허브의 node --import 훅. 브라우저 캐시를 건드리지 않고 각 범위 응답에 실제로 쓴 바이트를 기록한다.
import { channel } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';
import { IncomingMessage, ServerResponse } from 'node:http';

const log = process.env.PH_TEST_TRANSFERS;
if (log) channel('http.server.request.start').subscribe((event) => {
	if (!event || typeof event !== 'object' || !('request' in event) || !('response' in event)) return;
	const { request, response } = event;
	if (!(request instanceof IncomingMessage) || !(response instanceof ServerResponse) || !request.url?.startsWith('/media/')) return;
	let bytes = 0;
	for (const key of ['write', 'end'] as const) {
		const original = response[key];
		Reflect.set(response, key, (...args: unknown[]) => {
			const data = args[0];
			if (typeof data === 'string' || data instanceof Uint8Array) bytes += Buffer.byteLength(data);
			return Reflect.apply(original, response, args);
		});
	}
	response.once('close', () => appendFileSync(log, JSON.stringify({
		path: request.url, method: request.method, range: request.headers.range, status: response.statusCode,
		contentRange: response.getHeader('content-range'), bytes, complete: response.writableFinished
	}) + '\n'));
});
