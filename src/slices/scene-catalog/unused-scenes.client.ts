/** 덱에 없는 슬라이드의 목록을 읽고, 함께 삭제할 것까지 고른다. */
import * as v from 'valibot';

const Row = v.object({ id: v.string(), name: v.string(), with: v.array(v.string()), tag: v.string() });
const Listing = v.object({ writable: v.boolean(), held: v.boolean(), message: v.nullable(v.string()), scenes: v.nullable(v.array(Row)) });
/** with는 이 슬라이드를 바탕으로 만들어 함께 삭제해야 하는 것이고, tag는 화면이 본 판이다. */
export type UnusedRow = v.InferOutput<typeof Row>;
export type UnusedListing = v.InferOutput<typeof Listing>;

/** 꼴이 틀리면 null이다. */
export function readUnusedListing(raw: unknown): UnusedListing | null {
	const parsed = v.safeParse(Listing, raw);
	return parsed.success ? parsed.output : null;
}

/** 고르면 함께 삭제해야 하는 것도 고르고, 풀면 그것을 바탕으로 둔 것도 푼다. 그래서 고른 것은 늘 그대로 삭제할 수 있다. */
export function togglePick(rows: readonly UnusedRow[], picked: readonly string[], id: string): string[] {
	const row = rows.find((entry) => entry.id === id);
	if (!row) return [...picked];
	if (!picked.includes(id)) return [...new Set([...picked, id, ...row.with])];
	return picked.filter((other) => other !== id && !rows.some((entry) => entry.id === other && entry.with.includes(id)));
}
