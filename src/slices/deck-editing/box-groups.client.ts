/** 묶음 번호는 이 상자 목록 안에서만 쓴다. 0과 혼자 남은 번호는 묶음이 아니다. */
import type { JsonValue } from './format.wire.ts';
import { isBox, type Box } from './free-layout.client.ts';

export type GroupAction = 'group' | 'ungroup';
const numberOf = (item: JsonValue) => isBox(item) && typeof item.group === 'number' ? item.group : 0;

function groups(items: readonly JsonValue[]) {
	const members = new Map<number, number[]>();
	items.forEach((item, index) => {
		const id = numberOf(item);
		if (!id) return;
		const list = members.get(id);
		if (list) list.push(index);
		else members.set(id, [index]);
	});
	return members;
}

/** 같은 자료에서 따로 만든 두 묶음이 합친 뒤에도 갈리도록 임의의 번호에서 시작한다. */
function fresh(used: Set<number>) {
	let id = crypto.getRandomValues(new Uint32Array(1))[0];
	while (!id || used.has(id)) id++;
	used.add(id);
	return id;
}

/** 마지막으로 누른 상자가 속성에 열린다. */
export function boxGroups(items: readonly JsonValue[]) {
	const all = groups(items);
	const members = (index: number) => all.get(numberOf(items[index])) ?? [index];
	function expand(indexes: readonly number[]) {
		const picks = new Set<number>();
		for (const index of indexes) {
			if (!picks.has(index)) for (const member of members(index)) picks.add(member);
		}
		const last = indexes.at(-1);
		if (last !== undefined) {
			picks.delete(last);
			picks.add(last);
		}
		return [...picks];
	}
	/** 묶음이 섞였으면 먼저 풀고 다시 묶는다. 일부만 골랐을 때 나머지 상자의 소속을 바꾸지 않는다. */
	function action(indexes: readonly number[]): GroupAction | null {
		if (indexes.length < 2) return null;
		if (indexes.every((index) => members(index).length === 1)) return 'group';
		const first = members(indexes[0]);
		return first.length === indexes.length && indexes.every((index) => members(index) === first) ? 'ungroup' : null;
	}
	function change(indexes: readonly number[], how: GroupAction) {
		if (action(indexes) !== how) return null;
		const id = how === 'group' ? fresh(new Set(all.keys())) : 0;
		const selected = new Set(indexes);
		return items.map((item, index) => selected.has(index) && isBox(item) ? { ...item, group: id } : item);
	}
	return { members, expand, action, change };
}

export function withoutSingles(items: JsonValue[]) {
	const all = groups(items);
	return items.map((item) => isBox(item) && all.get(numberOf(item))?.length === 1 ? { ...item, group: 0 } : item);
}

/** 복사한 쪽과 붙이는 쪽 모두에 없는 번호를 묶음마다 하나씩 준다. 하나만 가져온 상자는 따로 놓는다. */
export function copyGroups(boxes: Box[], there: JsonValue[]) {
	const incoming = groups(boxes);
	const used = new Set([...groups(there).keys(), ...incoming.keys()]);
	const ids = new Map<number, number>();
	for (const [id, members] of incoming) ids.set(id, members.length > 1 ? fresh(used) : 0);
	return boxes.map((box) => {
		const group = ids.get(numberOf(box));
		return group === undefined ? box : { ...box, group };
	});
}
