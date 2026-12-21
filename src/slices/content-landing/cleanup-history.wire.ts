/** 삭제자가 확인한 상대 식별자와 UTC 시각만 디스크와 화면으로 보낸다. */
import * as v from 'valibot';

/** 큰 회차는 파일 여러 개로 나눈다. 너무 큰 파일은 항목별 검사 전에 거절한다. */
export const CLEANUP_BATCH_SIZE = 1024;

/** 시각이 정규화되면서 다른 날짜로 바뀌는 입력도 거절한다. */
function utc(value: string) {
	if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return false;
	const time = Date.parse(value);
	return Number.isFinite(time) && new Date(time).toISOString() === value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z');
}

/** 관리 실험의 이름과 보관 시각, 무작위 접미사까지 있는 보관 ref만 허용한다. */
function archive(name: string) {
	const match = /^refs\/hub\/trash\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(0|[1-9]\d{0,15})-[0-9a-f]{32}$/.exec(name);
	return !!match && match[1] !== 'main' && match[1].length <= 64 && Number(match[2]) <= 8_640_000_000_000_000;
}

const deletedAt = v.pipe(v.string(), v.check(utc));
const entry = v.variant('category', [
	v.strictObject({ category: v.literal('trash-ref'), name: v.pipe(v.string(), v.maxLength(150), v.check(archive)), deletedAt }),
	v.strictObject({ category: v.literal('generation'), name: v.pipe(v.string(), v.regex(/^[0-9a-f]{16}$/)), deletedAt }),
	v.strictObject({ category: v.literal('cache'), name: v.pipe(v.string(), v.regex(/^thumbnails\/[0-9a-f]{64}\.png$/)), deletedAt }),
	v.strictObject({ category: v.literal('media'), name: v.pipe(v.string(), v.regex(/^objects\/([0-9a-f]{2})\/\1[0-9a-f]{62}$/)), deletedAt })
]);
const batch = v.strictObject({ version: v.literal(1), entries: v.array(entry) });

/** 기록과 재시작 후 조회에 같은 이름 검사를 쓴다. 범주가 다른 식별자를 대신 받아들이지 않는다. */
export function deletion(raw: unknown) {
	const parsed = v.safeParse(entry, raw);
	return parsed.success ? parsed.output : null;
}

/** 파일 하나는 완성된 묶음 하나다. 누락된 항목이나 다른 판이 있으면 그 파일을 건너뛴다. */
export function readDeletions(text: string) {
	try {
		const raw: unknown = JSON.parse(text);
		if (!raw || typeof raw !== 'object' || !('entries' in raw) || !Array.isArray(raw.entries) ||
			raw.entries.length > CLEANUP_BATCH_SIZE) return [];
		const result = v.safeParse(batch, raw, { abortEarly: true });
		if (result.success && JSON.stringify(result.output) === text) return result.output.entries;
	} catch {
		// 잘린 파일이나 알 수 없는 판의 내용을 응답에 넣지 않는다.
	}
	return [];
}
