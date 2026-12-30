// 덱 이력의 답을 읽는다. 서버가 늘린 종류는 허브 밖의 변경으로, 모르는 설정은 없는 것으로 본다.
import * as v from 'valibot';

const KINDS = ['save', 'restore', 'files', 'create', 'copy', 'rename', 'move', 'unmove', 'delete', 'undelete', 'merge', 'other'] as const;
const setting = v.picklist(['title', 'canvas', 'theme', 'derivedFrom', 'pageFrame', 'type', 'language', 'sections', 'runs', 'footer', 'firstPage']);
const commit = v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/));
const time = v.pipe(v.number(), v.finite());
const ids = v.array(v.string());

const page = v.object({
	versions: v.array(v.object({
		commit, tag: v.string(), at: time, from: time, count: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
		// 허브를 앞 판으로 되돌리면 열어 둔 새 화면이 이름 없는 답을 받는다.
		by: v.optional(v.nullable(v.string()), null),
		kind: v.fallback(v.picklist(KINDS), 'other'),
		difference: v.nullable(v.object({
			added: ids, removed: ids, changed: ids, moved: ids,
			settings: v.pipe(ids, v.transform((names) => names.filter((name) => v.is(setting, name)))),
			takes: v.exactOptional(v.array(v.object({ id: v.string(), look: v.boolean() })))
		}))
	})),
	more: v.nullable(commit)
});

export type HistoryPage = v.InferOutput<typeof page>;
/** 이어진 저장을 묶은 판 하나. 덱이 지워진 판의 tag는 빈 글이다 */
export type DeckVersion = HistoryPage['versions'][number];

export function readHistory(value: unknown): HistoryPage | null {
	const parsed = v.safeParse(page, value);
	return parsed.success ? parsed.output : null;
}
