/** 목록에서는 이름을 먼저 확인하고 항목의 나머지는 기존 v1 파일 경계가 검사한다. */
import * as v from 'valibot';

const id = v.pipe(v.string(), v.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/));
const files = v.array(v.looseObject({ id }));
const canvasVersions = v.record(
	v.pipe(v.string(), v.regex(/^taste-[a-z0-9]+(-[a-z0-9]+)*$/)),
	v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))
);
const tag = v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/));
const listing = v.object({
	writable: v.boolean(), held: v.optional(v.boolean(), false), items: files, reasons: v.unknown(), sets: files, statements: files,
	statementTags: v.array(v.strictObject({ id, tag })), fileTags: v.optional(v.array(v.object({ path: v.string(), tag })), []),
	canvasVersions: v.optional(canvasVersions)
});

const themeId = v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/));
/** 열지 못한 테마의 것도 있어 id의 꼴을 따지지 않는다. */
const cited = v.array(v.object({ item: v.string() }));
const links = v.object({
	usage: v.array(v.object({
		item: id, decks: v.array(id),
		themes: v.array(v.object({ id: themeId, direct: v.boolean(), via: v.array(id) }))
	})),
	themes: v.array(v.object({
		id: themeId, name: v.pipe(v.string(), v.trim(), v.nonEmpty()), set: v.optional(id),
		status: v.picklist(['candidate', 'adopted', 'retired']),
		sources: v.optional(v.array(v.object({ item: v.string(), took: v.string() })), [])
	})),
	/** 테마와 허브 토큰이 출처로 적은 참고다. 테마 목록에 없는, 다른 칸이 틀린 테마의 것도 있다. */
	origins: v.object({ themes: v.array(v.object({ name: v.string(), set: v.optional(v.string()), sources: cited })), tokens: cited }),
	decks: v.array(v.object({ id, theme: themeId, title: v.optional(v.string(), '') })),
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
	const { items, sets, statements, statementTags, fileTags } = parsed.output;
	if (statements.length !== statementTags.length) return null;
	const groups = [...[items, sets, statements, statementTags].map((group) => group.map(({ id }) => id)), fileTags.map(({ path }) => path)];
	return groups.every((names) => new Set(names).size === names.length) ? parsed.output : null;
}

const group = v.object({
	name: v.string(), members: v.array(v.object({ item: v.string(), piece: v.optional(v.string()), note: v.optional(v.string()) }))
});

/** 묶음에서 넣고 뺄 자리를 찾는 데 쓰는 칸만 읽는다. 나머지는 서버가 저장할 때 검사한다. */
export function readMembers(raw: unknown) {
	const parsed = v.safeParse(group, raw);
	return parsed.success ? parsed.output : null;
}

const memo = v.object({ text: v.string(), from: v.optional(v.string()), scope: v.optional(v.string()) });

/** 취향 메모가 어느 참고와 묶음에서 나왔는지에 쓰는 칸만 읽는다. */
export function readMemo(raw: unknown) {
	const parsed = v.safeParse(memo, raw);
	return parsed.success ? parsed.output : null;
}

/** 강한 태그 하나만 원래 따옴표와 함께 돌려준다. */
export function readTag(text: string | null) {
	return text && /^"[^"\s]+"$/.test(text) ? text : null;
}

/** 긴 실패 응답은 앞 다섯 건만 보인다. 파일과 JSON 포인터는 글로만 쓰고 주소로 만들지 않는다. */
export function errorMessage(raw: unknown, fallback: string) {
	const parsed = v.safeParse(v.object({ message: v.string(), issues: v.optional(v.unknown()) }), raw);
	if (!parsed.success || !parsed.output.message.trim()) return fallback;
	const { message, issues } = parsed.output;
	if (!Array.isArray(issues)) return message;
	const lines = [message];
	for (const entry of issues.slice(0, 5)) {
		const issue = v.safeParse(v.object({ file: v.string(), path: v.string(), rule: v.string(), message: v.string() }), entry);
		if (!issue.success) continue;
		const value = issue.output;
		lines.push(value.file + (value.path ? '#' + value.path : '') + ' [' + value.rule + '] ' + value.message);
	}
	if (issues.length > 5) lines.push('외 ' + (issues.length - 5) + '건');
	return lines.join('\n');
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
