/** 작업 사본과 커밋에서 기존 그림·영상 메타를 재사용하는 규칙이다. */
import * as v from 'valibot';
import { fieldCount } from './write-request.wire.ts';

const visual = v.strictObject({
	sha256: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)), size: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
	type: v.pipe(v.string(), v.regex(/^(image|video)\//)),
	source: v.exactOptional(v.pipe(v.string(), v.check((text) => !!text.trim())))
});

/** 기기에서 잰 그림·영상과 기존 메타의 필수값을 대조한다. 추가·중복 키나 명시한 출처가 다르면 거절한다. */
export function matchesMediaMeta(stored: string, measured: string): boolean {
	try {
		const prior: unknown = JSON.parse(stored);
		const next: unknown = JSON.parse(measured);
		return v.is(visual, prior) && v.is(visual, next) &&
			fieldCount(stored) === Object.keys(prior).length && fieldCount(measured) === Object.keys(next).length &&
			prior.sha256 === next.sha256 && prior.size === next.size && prior.type === next.type &&
			(next.source === undefined || next.source === prior.source);
	} catch {
		return false;
	}
}

/** 기존 메타의 원문만 돌려준다. 관계 파일과 문서는 여전히 바이트가 같아야 한다. */
export function matchingVisualText(item: { path: string; text: string }, bytes: Uint8Array): string | null {
	if (!item.path.startsWith('media/meta/')) return null;
	try {
		const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
		return matchesMediaMeta(text, item.text) ? text : null;
	} catch {
		return null;
	}
}
