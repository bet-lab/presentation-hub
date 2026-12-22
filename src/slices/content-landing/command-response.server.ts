import { fieldCount } from './write-request.wire.ts';

/** 크기를 먼저 제한하고 중복 필드를 JSON.parse가 조용히 덮어쓴 경우에도 거절한다. */
export async function readCommandBody<T>(response: Response, limit: number, read: (value: unknown) => T | null) {
	if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) return null;
	const decoder = new TextDecoder('utf-8', { fatal: true });
	let text = '';
	let bytes = 0;
	for await (const chunk of response.body) {
		bytes += chunk.byteLength;
		if (bytes > limit) return null;
		text += decoder.decode(chunk, { stream: true });
	}
	text += decoder.decode();
	const raw: unknown = JSON.parse(text);
	const result = read(raw);
	return result && fieldCount(text) === fieldCount(JSON.stringify(raw)) ? result : null;
}
