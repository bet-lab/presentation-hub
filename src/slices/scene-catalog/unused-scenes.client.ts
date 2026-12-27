/** 덱에 없는 슬라이드의 목록을 읽고, 함께 삭제할 것까지 고른다. */
import * as v from 'valibot';

const Row = v.object({ id: v.string(), name: v.string(), with: v.array(v.string()), tag: v.string() });
/** scenes가 null이면 지금 가릴 수 없다. unread는 고쳐야 풀리는 파일이고, 그것도 null이면 빌드가 끝나면 풀린다. */
const Listing = v.object({ writable: v.boolean(), held: v.boolean(), unread: v.nullable(v.string()), scenes: v.nullable(v.array(Row)) });
/** with는 이 슬라이드를 바탕으로 만들어 함께 삭제해야 하는 것이고, tag는 화면이 본 판이다. */
export type UnusedRow = v.InferOutput<typeof Row>;
export type UnusedListing = v.InferOutput<typeof Listing>;

/** 꼴이 틀리면 null이다. */
export function readUnusedListing(raw: unknown): UnusedListing | null {
	const parsed = v.safeParse(Listing, raw);
	return parsed.success ? parsed.output : null;
}

/** 아직 고르지 않은 것만 더한다. 이미 고른 것은 고를 때 본 판 그대로 둔다. */
export const pickAll = (rows: readonly UnusedRow[], picked: readonly UnusedRow[]): UnusedRow[] =>
	[...picked, ...rows.filter(({ id }) => !picked.some((entry) => entry.id === id))];

/** 함께 삭제할 것을 이름으로 적는다. 한 줄에는 하나만 적고 나머지는 세며, all은 모두 적은 글이다. 함께 삭제할 것이 없으면 null이다. */
export function togetherText(rows: readonly UnusedRow[], { with: ids }: UnusedRow): { line: string; all: string } | null {
	if (!ids.length) return null;
	const names = ids.map((id) => rows.find((row) => row.id === id)?.name ?? id);
	return { line: `함께 삭제: ${names[0]}${names.length > 1 ? ` 외 ${names.length - 1}장` : ''}`, all: `함께 삭제: ${names.join(', ')}` };
}

/**
 * 고르면 함께 삭제해야 하는 것도 고르고, 풀면 그것을 바탕으로 둔 것도 푼다. 그래서 고른 것은 늘 그대로 삭제할 수 있다. 고른 것은 그때 본 판을
 * 간직한다. 목록을 새로 받아도 새 판을 고른 것이 되지 않는다.
 */
export function togglePick(rows: readonly UnusedRow[], picked: readonly UnusedRow[], id: string): UnusedRow[] {
	const row = rows.find((entry) => entry.id === id);
	if (!row) return [...picked];
	if (!picked.some((entry) => entry.id === id)) return pickAll(rows.filter((entry) => entry === row || row.with.includes(entry.id)), picked);
	return picked.filter((other) => other.id !== id && !other.with.includes(id));
}
