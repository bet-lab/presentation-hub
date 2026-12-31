/**
 * 자유 배치에서 고른 상자들. 상자에는 id가 없어 목록의 번호로 적고, 목록이 바뀔 때마다 그 번호에 같은 상자가 있는지 맞춰 본다. 마지막에 고른
 * 것이 끝에 오고 속성에는 그 상자가 열린다. 고른 것은 덱에 저장하지 않는다.
 */
import type { JsonValue, SegmentJson } from './format.wire.ts';
import { sameItem, sameValue } from './inspector.client.ts';
import { lookOwner } from './take-view.client.ts';

/**
 * 무대에서 고른 상자들과, 그 번호가 가리키는 목록. 상자 도구는 재생이나 서식 복사처럼 내려가 있는 동안 목록을 맞춰 보지 못한다. 번호만 남기면 그사이
 * 바뀐 목록의 다른 상자를 가리키므로 쓸 때마다 heldBoxes로 견준다
 */
export type HeldBoxes = {
	segment: string;
	/** 이 목록이 든 버전 */
	owner: string;
	indexes: readonly number[]; items: readonly JsonValue[]; outside: number | undefined;
};

/** 고른 상자 가운데 지금 목록에서도 같은 상자인 것. 이 탭의 편집을 거치지 않고 바뀌었으면 내용까지 같아야 한다 */
export function heldBoxes(held: HeldBoxes | null, segment: SegmentJson | null, outside: number | undefined): number[] {
	const boxes = segment?.props.boxes;
	if (!held || !segment || segment.id !== held.segment || lookOwner(segment) !== held.owner || !Array.isArray(boxes)) return [];
	const same = held.outside === outside ? sameItem : sameValue;
	return held.indexes.filter((index) => same([...held.items], boxes, index));
}

/** 하나를 더하거나 뺀 목록 */
export const toggled = (picks: readonly number[], index: number): number[] =>
	picks.includes(index) ? picks.filter((pick) => pick !== index) : [...picks, index];

export function createBoxChoice() {
	/** 무대에 보이는 고른 상자 */
	let picks: number[] = [];
	/** 다시 그리는 동안 고른 상자. 새 그림이 오면 고른다. */
	let wanted: number[] | undefined;
	/** 골랐지만 지금 무대에는 표시하지 못한 상자. 하나만 골랐을 때는 나타나면 무대에서도 고른다 */
	let resting: number[] = [];
	/** 고른 번호가 가리키던 목록 */
	let base: JsonValue[] = [];
	/** 되돌리거나 항목을 더하고 빼서 하나 고른 그 번호에 다른 상자가 왔을 수 있다. 새 그림에 보일 때만 고르고, 그때까지는 고른 것이 없다고 알린다 */
	let loose = false;
	/** 그 상자를 찾지 못해 놓은 번호. 한 번만 알린다 */
	let lost: number | null = null;
	/** 키보드로 마지막에 들른 상자. 고른 것에서 빼도 그다음 상자로 이어 간다 */
	let visited: number | null = null;
	/** 대조하기 전의 고른 번호 */
	const numbers = () => wanted ?? (picks.length ? picks : resting);
	/** 고른 것 가운데 맞는 번호만 남긴다 */
	function keep(fits: (index: number) => boolean) {
		const now = numbers();
		const kept = now.filter(fits);
		const last = now.at(-1);
		if (last !== undefined && !kept.includes(last)) lost = last;
		if (wanted) wanted = kept;
		else if (picks.length) picks = kept;
		else resting = kept;
	}
	return {
		get picks() { return picks; },
		get waiting() { return wanted !== undefined; },
		/** 고른 번호가 가리키는 목록 */
		get items() { return base; },
		get visited() { return visited ?? numbers().at(-1) ?? null; },
		numbers,
		/** 어느 상자인지 분명한 번호 */
		chosen: () => loose ? [] : numbers(),
		takeLost() {
			const was = lost;
			lost = null;
			return was;
		},
		/** 지금 그림에 보이는 상자로 바꾼다 */
		set(indexes: readonly number[]) { picks = [...indexes]; },
		visit(index: number) { visited = index; },
		/** 고르겠다고 한 상자를 새 그림이 올 때까지 적어 둔다 */
		want(indexes: readonly number[], items: JsonValue[]) {
			wanted = [...indexes];
			base = items;
			loose = false;
			visited = null;
		},
		/** 기다리던 그림이 왔다 */
		arrive() {
			if (!wanted) return;
			picks = wanted;
			resting = [];
			wanted = undefined;
		},
		/** 무대의 표시만 거둔다. 다른 구간이나 버전으로 갔으면 고른 것도 잊는다. 그림을 기다리던 선택이 있으면 그것이 고른 것이다 */
		park(forget: boolean) {
			resting = forget ? [] : numbers();
			picks = [];
			wanted = undefined;
		},
		/**
		 * 목록이 바뀌었다. 여럿을 골랐으면 같은 상자라고 할 수 있는 것만 남긴다. 바깥에서 바뀌었으면(outside) 하나를 골랐어도 내용까지 그대로인
		 * 것만 남긴다. 그 번호에 온 다른 상자를 지우지 않게 한다
		 */
		follow(items: JsonValue[], different: boolean, outside = false) {
			const same = outside ? sameValue : sameItem;
			const now = numbers();
			if (different) loose = false;
			else if (outside || now.length > 1) keep((index) => same(base, items, index));
			else if (now.length) loose ||= !sameItem(base, items, now[0]);
			if (visited !== null && (different || !same(base, items, visited))) visited = null;
			base = items;
		},
		/** 편집기가 스스로 고친 목록이다. 어느 상자인지 안다 */
		committed(items: JsonValue[], indexes: readonly number[]) {
			picks = [...indexes];
			wanted = undefined;
			base = items;
			loose = false;
			visited = null;
		},
		/** 새 그림에 맞춘다. 보이지 않는 상자는 무대에 표시하지 않고, 하나만 골랐을 때만 번호를 기억한다. 여럿이면 보이지 않는 채로 함께 옮겨지지 않게 놓는다 */
		mark(indexes: readonly number[], isShown: (index: number) => boolean) {
			const sure = !loose;
			loose = false;
			picks = indexes.filter(isShown);
			resting = [];
			const last = indexes.at(-1);
			if (last === undefined || picks.includes(last)) return;
			if (sure && indexes.length === 1 && last < base.length) resting = [last];
			else lost = last;
		},
		/** 다른 그림을 기다리는 동안 보이지 않게 된 것만 놓는다 */
		stay(isShown: (index: number) => boolean) { picks = picks.filter(isShown); },
		/** 새 그림에 보이지 않을 줄 이미 아는 상자를 놓는다. 하나만 골랐으면 mark처럼 번호를 기억하게 둔다 */
		leave(isShown: (index: number) => boolean) { if (numbers().length > 1) keep(isShown); }
	};
}
