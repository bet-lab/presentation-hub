/** 버전 고르기 화면에서 삭제하려고 골라 둔 버전. 덱은 삭제를 누를 때 한 번에 바뀐다. 컴포넌트를 만들 때 부른다. */
import type { EditorView } from './editor.client.ts';
import { planRemoval, type TakeMarks } from './take-removal.client.ts';
import type { TakeAt } from './takes.client.ts';

type Port = {
	view(): EditorView | null;
	/** 새로 고쳐도 고른 것이 남게 이 창에 적어 둘 이름 */
	key: string;
};

const isRow = (row: unknown): row is TakeAt =>
	typeof row === 'object' && row !== null && 'segment' in row && typeof row.segment === 'string' && 'take' in row && typeof row.take === 'string';

/** 적어 둔 것이 없거나 읽을 수 없으면 아무것도 고르지 않은 것이다 */
function recall(key: string): TakeMarks {
	const none = { gone: [], next: [] };
	try {
		const kept: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
		if (typeof kept !== 'object' || kept === null || !('gone' in kept) || !('next' in kept)) return none;
		return Array.isArray(kept.gone) && Array.isArray(kept.next) ? { gone: kept.gone.filter(isRow), next: kept.next.filter(isRow) } : none;
	} catch {
		return none;
	}
}

export function createTakeMarks({ view, key }: Port) {
	let marks = $state.raw<TakeMarks>(recall(key));
	const now = $derived(view());
	const plan = $derived(now && planRemoval(now, marks));

	function put(next: TakeMarks) {
		marks = next;
		try {
			sessionStorage.setItem(key, JSON.stringify(next));
		} catch { /* 적어 두지 못해도 이 화면에서는 그대로 쓴다 */ }
	}
	const without = (rows: readonly TakeAt[], segment: string, take?: string) =>
		rows.filter((row) => row.segment !== segment || (take !== undefined && row.take !== take));

	return {
		/** 고른 대로 삭제하면 달라지는 것. 덱을 아직 읽지 못했으면 null이다 */
		get plan() { return plan; },
		has: (segment: string, take: string) => plan?.rows.get(segment)?.gone.includes(take) ?? false,
		toggle(segment: string, take: string) {
			const on = plan?.rows.get(segment)?.gone.includes(take);
			const rest = without(marks.gone, segment, take);
			put({ ...marks, gone: on ? rest : [...rest, { segment, take }] });
		},
		/** 쓰는 버전만 두고 그 슬라이드의 나머지를 모두 고른다 */
		others(segment: string) {
			const takes = now?.deck.segments.find(({ id }) => id === segment)?.takes ?? [];
			put({ gone: [...without(marks.gone, segment), ...takes.flatMap(({ id, use }) => use ? [] : [{ segment, take: id }])], next: without(marks.next, segment) });
		},
		/** 쓰는 버전을 삭제하면 이것을 쓴다 */
		instead(segment: string, take: string) {
			put({ ...marks, next: [...without(marks.next, segment), { segment, take }] });
		},
		clear() { put({ gone: [], next: [] }); }
	};
}
export type TakeMarking = ReturnType<typeof createTakeMarks>;
