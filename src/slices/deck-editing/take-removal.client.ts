/** 삭제하려고 골라 둔 버전으로 무엇이 달라지는지를 셈하고, 보인 그대로일 때만 한 번에 삭제한다. */
import type { EditJson } from './edit.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import type { SegmentJson, TakeJson } from './format.wire.ts';
import { drawing, sceneIn, undrawable } from './take-view.client.ts';
import { partnersOf, removeTakes, unpaired, usedId, type TakeAt } from './takes.client.ts';

/** next는 쓰는 버전을 고른 슬라이드에서 대신 쓰기로 한 버전이다. 나중에 정한 것이 뒤에 온다 */
export type TakeMarks = { gone: readonly TakeAt[]; next: readonly TakeAt[] };
/** 고른 버전의 짝인데 고르지 않은 버전 */
export type SplitTake = TakeAt & {
	/** 슬라이드의 번호 */
	number: number;
	name: string;
	/** 그 슬라이드에 남길 버전이라 함께 고를 수 없다 */
	stays: boolean;
	/** 삭제하고 나면 다른 짝도 없다. 셋 이상이 짝이면 남은 것끼리는 그대로 함께 바뀐다 */
	lone: boolean;
};

export type RemovalRow = {
	/** 이 슬라이드에서 삭제할 버전의 id */
	gone: string[];
	/** 삭제하면 쓸 버전. 지금과 같으면 null이다 */
	next: string | null;
	/** 쓰는 버전을 골랐는데 대신 쓸 버전을 아직 정하지 않았다 */
	open: boolean;
	/** 삭제한 뒤에도 남아 있어 쓸 수 있는 버전 */
	left: string[];
	/** 함께 바뀌는 짝의 번호 */
	with: number[];
	/** 고른 버전과 짝인데 고르지 않아 짝이 풀리는 버전 */
	split: SplitTake[];
};
export type Removal = {
	rows: ReadonlyMap<string, RemovalRow>;
	gone: TakeAt[];
	next: TakeAt[];
	/** 삭제하고 나면 버전이 하나만 남는 슬라이드의 수 */
	alone: number;
};

const at = (rows: readonly TakeAt[], segment: string, take: string) => rows.some((row) => row.segment === segment && row.take === take);

export function planRemoval({ deck, generation }: Pick<EditorView, 'deck' | 'generation'>, marks: TakeMarks): Removal {
	const { segments } = deck;
	const code = { sceneOf: sceneIn(generation), commit: null };
	const home = new Map(segments.map((segment) => [segment.id, segment]));
	const takesOf = (id: string): TakeJson[] => home.get(id)?.takes ?? [];
	// 그사이 없어진 버전은 뺀다. 다른 곳에서 고친 덱을 받아 모두 고른 셈이 되었으면 쓰는 것은 남긴다.
	const gone = marks.gone.filter(({ segment, take }) => {
		const found = takesOf(segment).find(({ id }) => id === take);
		return found && !(found.use && takesOf(segment).every(({ id }) => at(marks.gone, segment, id)));
	});
	/** 삭제한 뒤에 쓸 수 있는 버전. 함께 삭제할 짝은 그릴 수 없어도 막지 않는다 */
	const apart = unpaired(segments, gone);
	const left = (id: string) => {
		const segment = apart.find((row) => row.id === id);
		return (segment?.takes ?? []).filter((take) =>
			segment && !at(gone, id, take.id) && undrawable({ deck: { ...deck, segments: apart }, generation }, segment, take) === null);
	};
	const losing = segments.filter((segment) => at(gone, segment.id, usedId(segment)));
	// 하나만 남으면 물을 것이 없다. 사람이 정한 것을 뒤에 두어 짝끼리 어긋나면 그것을 따른다.
	const picked = marks.next.filter(({ segment, take }) => losing.some(({ id }) => id === segment) && left(segment).some(({ id }) => id === take));
	let next = [
		...losing.flatMap(({ id }): TakeAt[] => {
			const [only, ...others] = left(id);
			return only && !others.length ? [{ segment: id, take: only.id }] : [];
		}).filter(({ segment }) => !picked.some((row) => row.segment === segment)), ...picked
	];
	const open = new Set<string>();
	let after: SegmentJson[] | null = null;
	while (!after) {
		const done = removeTakes(segments, gone.filter(({ segment, take }) => !open.has(segment) || !takesOf(segment).some(({ id, use }) => use && id === take)), next, code);
		if (!('refused' in done)) after = done;
		else if (done.refused === 'in-use') open.add(done.segment);
		else next = [];
	}
	return summarize(after);

	function summarize(done: SegmentJson[]): Removal {
		const changed = new Map(done.flatMap((segment, index) => {
			const now = usedId(segment);
			return now === usedId(segments[index]) ? [] : [[segment.id, now] as const];
		}));
		/** 쓰지 않는 버전부터 세어, 슬라이드마다 하나는 남긴다 */
		const splitOf = (id: string, mine: readonly string[]): SplitTake[] => {
			const room = new Map<string, number>();
			return mine.flatMap((take) => partnersOf(segments, id, take)).filter(({ segment, take }) => !at(gone, segment, take))
				.map(({ segment, take, index }) => ({ segment, take, number: index + 1, found: takesOf(segment).find((other) => other.id === take) }))
				.sort((a, b) => Number(!!a.found?.use) - Number(!!b.found?.use))
				.map(({ found, ...split }) => {
					const { segment, take } = split;
					const count = room.get(segment) ?? takesOf(segment).filter((other) => !at(gone, segment, other.id)).length;
					const stays = changed.get(segment) === take || count <= 1;
					room.set(segment, stays ? count : count - 1);
					return { ...split, name: found?.name ?? '', stays, lone: !partnersOf(done, segment, take).length };
				})
				.sort((a, b) => a.number - b.number);
		};
		const rows = new Map(segments.flatMap(({ id }) => {
			const mine = gone.filter(({ segment }) => segment === id).map(({ take }) => take);
			const to = changed.get(id) ?? null;
			if (!mine.length && to === null) return [];
			const row: RemovalRow = {
				gone: mine, next: to, open: open.has(id), left: left(id).map((take) => take.id),
				with: to === null ? [] : partnersOf(segments, id, to).filter(({ segment, take }) => changed.get(segment) === take).map(({ index }) => index + 1),
				split: splitOf(id, mine)
			};
			return [[id, row] as const];
		}));
		return { rows, gone, next, alone: done.filter(({ takes }, index) => !takes && segments[index].takes).length };
	}
}

/** 슬라이드 번호를 차례로 적는다. 이어진 번호는 21~24번으로 묶는다 */
export function numbers(list: readonly number[]): string {
	const runs: [number, number][] = [];
	for (const number of [...new Set(list)].sort((a, b) => a - b)) {
		const last = runs.at(-1);
		if (last?.[1] === number - 1) last[1] = number;
		else runs.push([number, number]);
	}
	return runs.map(([from, to]) => (from === to ? from : `${from}~${to}`) + '번').join(', ');
}

/** 짝인 버전을 「4번의 「나」」처럼 적는다. 이름이 같으면 번호를 모은다 */
export const pairNames = (rows: readonly SplitTake[]): string => [...new Set(rows.map(({ name }) => name))]
	.map((name) => `${numbers(rows.filter((other) => other.name === name).map(({ number }) => number))}의 「${name}」`).join(', ');

/** 고른 버전을 삭제하면 그 슬라이드의 짝에 생기는 일. 누르기 전에 메뉴에 적는다 */
export function pairEffects(view: Pick<EditorView, 'deck' | 'generation'>, marks: TakeMarks, segment: string): string[] {
	const row = planRemoval(view, marks).rows.get(segment);
	return [
		...row?.with.length ? [`${numbers(row.with)}도 함께 바뀝니다`] : [],
		...row?.split.length ? [`${pairNames(row.split)} 버전과 짝이 풀립니다`] : []
	];
}

/**
 * 버전들을 한꺼번에 삭제한다. next는 쓰는 버전을 삭제하는 슬라이드에서 대신 쓸 버전이다. 누른 뒤에 덱이 바뀌어 보인 것과 다른 일이 생기거나
 * 삭제할 버전의 내용이 달라졌으면 삭제하지 않고 stale을 부른다. done은 그 삭제 하나만 되돌리는 데 쓸 연산을 받는다
 */
export function removeAll({ view, actions }: EditorPart, { gone, next }: TakeMarks, { done, stale }: { done?(op: EditJson): void; stale(): void }): void {
	const outcome = (now: EditorView) => {
		const plan = planRemoval(now, { gone, next });
		return JSON.stringify([plan.gone, plan.next, [...plan.rows], now.deck.segments.filter(({ id }) => plan.rows.has(id))]);
	};
	const shown = outcome(view);
	const remove = () => {
		const now = actions.current();
		if (!now.writable) return;
		if (outcome(now) !== shown) {
			stale();
			return;
		}
		const apart = { ...now.deck, segments: unpaired(now.deck.segments, gone) };
		const wanted = next.flatMap((row) => {
			const segment = apart.segments.find(({ id }) => id === row.segment);
			const take = segment?.takes?.find(({ id }) => id === row.take);
			return segment && take ? [{ segment, take }] : [];
		});
		const op: EditJson = { kind: 'removeTake', gone: [...gone], next: [...next], ...drawing({ ...now, deck: apart }, wanted) };
		if (actions.commit(op)) done?.(op);
	};
	// 물러나는 짝에는 장면의 커밋을 적는다.
	if (next.length) actions.withCommit(remove);
	else remove();
}
