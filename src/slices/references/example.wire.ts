/** 예제와 내 자료가 같은 것인지 가린다. 가져오기와 화면의 안내가 함께 쓴다. */

/** 들인 뒤에 고쳐 적어도 같은 자료로 보는 칸이다. 매체, 값, 출처와 이용 조건은 여기에 넣지 않는다. */
const EDITABLE = new Set(['title', 'tags', 'notes', 'favorite', 'marks']);

/** 열쇠를 적은 차례는 견주지 않는다. */
const material = (item: object) => JSON.stringify(
	Object.fromEntries(Object.entries(item).filter(([key]) => !EDITABLE.has(key))),
	(_, value: unknown) => value !== null && typeof value === 'object' && !Array.isArray(value)
		? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value
);

/** id만 같고 다른 자료가 있으면 그 항목을, 애셋과 원본이 모두 있으면 kept를, 아니면 new를 돌려준다. */
export function placeExample<Item extends { id: string }>(mine: readonly Item[], asset: { id: string }, source: { id: string }): 'new' | 'kept' | Item {
	const [keptAsset, keptSource] = [asset, source].map((example) => {
		const kept = mine.find(({ id }) => id === example.id);
		return { kept, other: kept && material(kept) !== material(example) ? kept : undefined };
	});
	return keptAsset.other ?? keptSource.other ?? (keptAsset.kept ? 'kept' : 'new');
}
