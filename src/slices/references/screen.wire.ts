/** 목록에서는 이름을 먼저 확인하고 항목의 나머지는 기존 v1 파일 경계가 검사한다. */
import * as v from 'valibot';

const id = v.pipe(v.string(), v.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/));
const files = v.array(v.looseObject({ id }));
const listing = v.object({ writable: v.boolean(), items: files, reasons: v.unknown(), sets: files, statements: files });

const themeId = v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/));
const links = v.object({
	usage: v.array(v.object({
		item: id, decks: v.array(id),
		themes: v.array(v.object({ id: themeId, direct: v.boolean(), via: v.array(id) }))
	})),
	themes: v.array(v.object({
		id: themeId, name: v.pipe(v.string(), v.trim(), v.nonEmpty()), set: v.optional(id),
		status: v.picklist(['candidate', 'adopted', 'retired'])
	})),
	decks: v.array(v.object({ id, theme: themeId })),
	themeIssues: v.array(v.object({ file: v.string(), path: v.string(), rule: v.string(), message: v.string() }))
});

/** 사용처를 읽지 못해도 항목 판정은 기존 목록과 권한을 따른다. */
export function readLinks(raw: unknown) {
	const parsed = v.safeParse(links, raw);
	return parsed.success ? parsed.output : null;
}

/** 같은 이름을 두 파일에 붙인 목록은 키와 태그를 안전하게 연결할 수 없다. */
export function envelope(raw: unknown) {
	const parsed = v.safeParse(listing, raw);
	if (!parsed.success) return null;
	const groups = [parsed.output.items, parsed.output.sets, parsed.output.statements];
	return groups.every((group) => new Set(group.map(({ id }) => id)).size === group.length) ? parsed.output : null;
}

/** 강한 태그 하나만 원래 따옴표와 함께 돌려준다. */
export function readTag(text: string | null) {
	return text && /^"[^"\s]+"$/.test(text) ? text : null;
}

/** 서버의 진단만 보여 주고 파싱할 수 없는 응답은 공통 안내로 바꾼다. */
export function errorMessage(raw: unknown, fallback: string) {
	const parsed = v.safeParse(v.object({ message: v.string() }), raw);
	return parsed.success && parsed.output.message.trim() ? parsed.output.message : fallback;
}

/** 실패한 빌드는 이전 장면 그림을 계속 쓴다. */
export function builtGeneration(text: string) {
	try {
		const parsed = v.safeParse(v.object({ ok: v.literal(true), generation: v.string() }), JSON.parse(text));
		return parsed.success ? parsed.output.generation : null;
	} catch {
		return null;
	}
}
