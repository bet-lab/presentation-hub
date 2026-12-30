/**
 * 구간을 옮겨 놓을 틈. 슬라이드 목록과 전체 보기의 격자가 함께 쓴다. 틈은 덱의 차례로 센 0부터 구간 수까지의 번호이고, 옮기는 구간을 빼기 전에 센다.
 */
type Row = { id: string; part?: string };
type Rows = readonly Row[];
/** 어느 구간의 바로 앞이나 뒤. 같은 틈이어도 줄의 끝과 다음 줄의 처음은 다른 자리에 선을 긋는다 */
export type Mark = { id: string; side: 'before' | 'after' };
type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'> & { id: string };

/** 옮기는 구간을 뺀 목록에서 그 틈의 차례. 이동 연산(move)의 index다 */
export const restIndex = (rows: Rows, ids: readonly string[], gap: number): number =>
	rows.slice(0, gap).filter(({ id }) => !ids.includes(id)).length;

/** 옮긴 뒤의 차례. 함께 옮기는 구간끼리는 덱의 차례를 지킨다 */
export function reordered<T extends Row>(rows: readonly T[], ids: readonly string[], gap: number): T[] {
	const moving = rows.filter(({ id }) => ids.includes(id));
	return rows.filter(({ id }) => !ids.includes(id)).toSpliced(restIndex(rows, ids, gap), 0, ...moving);
}

/** 옮겨도 차례가 그대로다 */
export const isSettled = (rows: Rows, ids: readonly string[], gap: number): boolean =>
	reordered(rows, ids, gap).every((row, index) => row === rows[index]);

/** 그 자리의 틈. 덱에 없는 구간이면 null이다 */
export function markGap(rows: Rows, { id, side }: Mark): number | null {
	const index = rows.findIndex((row) => row.id === id);
	return index < 0 ? null : index + (side === 'after' ? 1 : 0);
}

/** 키보드로 멈추는 자리. 보이는 구간의 앞뒤 가운데 놓은 결과가 다른 것만 덱의 차례로 준다 */
export function gapStops(rows: Rows, shown: Rows, ids: readonly string[]): Mark[] {
	const stops = new Map<number, Mark>();
	for (const { id } of shown) for (const side of ['before', 'after'] as const) {
		const gap = markGap(rows, { id, side });
		const at = gap === null ? null : restIndex(rows, ids, gap);
		if (at !== null && !stops.has(at)) stops.set(at, { id, side });
	}
	return [...stops].sort(([a], [b]) => a - b).map(([, mark]) => mark);
}

/** 집은 채 방향키를 눌러 갈 자리의 번호. 좌우는 한 자리, 위아래는 격자의 한 줄이다. 받지 않는 키면 null이다 */
export function stepStop(
	{ deck, shown, ids, stops, columns }: { deck: Rows; shown: Rows; ids: readonly string[]; stops: readonly Mark[]; columns: number }, from: number, key: string
): number | null {
	const last = stops.length - 1;
	switch (key) {
		case 'ArrowLeft': return Math.max(0, from - 1);
		case 'ArrowRight': return Math.min(last, from + 1);
		case 'Home': return 0;
		case 'End': return last;
		case 'ArrowUp':
		case 'ArrowDown': {
			const mark = stops[from];
			const at = shown.findIndex(({ id }) => id === mark?.id) + (key === 'ArrowUp' ? -columns : columns);
			const row = shown[at];
			if (!mark || !row) return key === 'ArrowUp' ? 0 : last;
			const place = (stop: Mark) => restIndex(deck, ids, markGap(deck, stop) ?? 0);
			const wanted = place({ id: row.id, side: mark.side });
			return stops.findIndex((stop) => place(stop) === wanted);
		}
		default: return null;
	}
}

const outside = (from: number, to: number, at: number) => Math.max(from - at, 0, at - to);

/** 포인터에서 가장 가까운 칸의 앞이나 뒤. 줄을 먼저 고르고 그 줄에서 고르므로 줄 끝의 빈 자리는 그 줄의 마지막 칸 뒤다 */
export function nearestMark(boxes: readonly Box[], { x, y }: { x: number; y: number }): Mark | null {
	let near: { box: Box; down: number; across: number } | null = null;
	for (const box of boxes) {
		const [down, across] = [outside(box.top, box.bottom, y), outside(box.left, box.right, x)];
		if (!near || down < near.down || (down === near.down && across < near.across)) near = { box, down, across };
	}
	return near && { id: near.box.id, side: x < (near.box.left + near.box.right) / 2 ? 'before' : 'after' };
}

/** 그 틈이 어디인지 옮기기 전의 번호로 적는다. 바로 옆 구간이 검색에 가려져 보이지 않으면 그것도 알린다 */
export function placeText(rows: Rows, ids: readonly string[], gap: number, shown: Rows): string {
	const stays = ({ id }: Row) => !ids.includes(id);
	const before = rows.slice(0, gap).findLastIndex(stays);
	const next = rows.slice(gap).findIndex(stays);
	const after = next < 0 ? -1 : gap + next;
	const place = before < 0 ? '맨 앞' : after < 0 ? `맨 뒤, ${before + 1}번 다음` : `${before + 1}번과 ${after + 1}번 사이`;
	const hidden = [before, after].filter((index) => index >= 0 && !shown.some(({ id }) => id === rows[index]?.id));
	return `${place}에 놓습니다.` + (hidden.length ? ` ${hidden.map((index) => index + 1 + '번').join('과 ')}은 검색에 가려져 있습니다.` : '');
}

/** 그 구간이 이어받는 앞 구간(같은 묶음의 가장 가까운 것)과, 바로 앞에 붙어 있는지 */
function sourceOf(rows: Rows, { id, part }: Row) {
	const index = rows.findIndex((row) => row.id === id);
	const from = rows.slice(0, index).findLastIndex((row) => row.part === part);
	return { id: rows[from]?.id, near: from >= 0 && from === index - 1 };
}

/**
 * 이어진 구간의 일부만 옮겨 연결이 끊기면, 함께 옮겨야 할 나머지를 덱의 차례로 준다. 끊기지 않으면 비어 있다.
 * 붙어 있던 것이 떨어지거나 이어받는 앞 구간이 달라지면 끊긴 것이다. 남의 구간을 사이에 넣는 것은 세지 않는다
 */
export function linkedRest(rows: Rows, ids: readonly string[], gap: number): string[] {
	const parts = new Set(rows.flatMap(({ id, part }) => part !== undefined && ids.includes(id) ? [part] : []));
	const after = reordered(rows, ids, gap);
	const broken = [...parts].filter((part) => {
		const group = rows.filter((row) => row.part === part);
		return group.some(({ id }) => !ids.includes(id)) && group.some((row) => {
			const [was, now] = [sourceOf(rows, row), sourceOf(after, row)];
			return was.id !== now.id || (was.near && !now.near);
		});
	});
	return rows.filter(({ id, part }) => part !== undefined && broken.includes(part) && !ids.includes(id)).map(({ id }) => id);
}
