/** 들이기와 전송·복원에서 같은 메타 원문을 읽는다. 필수값은 호출자가 실제 바이트나 등록 경로와 대조한다. */
import { isDocument } from './document.server.ts';

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** JSON.parse가 합치는 중복 키와 정해지지 않은 칸은 받지 않는다. 그림·영상에만 예제 출처를 허용한다. */
export function readMetaFields(bytes: Uint8Array): Map<string, unknown> | null {
	try {
		const text = decoder.decode(bytes);
		const value: unknown = JSON.parse(text);
		if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
		const fields = new Map<string, unknown>(Object.entries(value));
		const count = text.match(/"(?:[^"\\]|\\.)*"(?:\s*:)?/g)?.filter((token) => token.endsWith(':')).length ?? 0;
		if (count !== fields.size || !fields.has('sha256') || !fields.has('size') || !fields.has('type')) return null;
		if (!fields.has('source')) return fields.size === 3 ? fields : null;
		const source = fields.get('source');
		const type = fields.get('type');
		if (fields.size !== 4 || typeof source !== 'string' || !source.trim()) return null;
		// 형식 자체가 틀린 경우에는 바이트를 잰 쪽에서 불일치한 칸(type)을 알린다.
		return typeof type === 'string' && isDocument(type) ? null : fields;
	} catch {
		return null;
	}
}
