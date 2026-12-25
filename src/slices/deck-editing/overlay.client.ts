// 구간의 adjust 목록에 요소 하나나 목록 칸 전체의 값을 얹는다. 화면이 고른 값을 편집 연산(setAdjust)에 넘길 목록으로 만든다.
import type { AdjustPlace, AdjustValues } from './edit.client.ts';
import type { AdjustJson } from './format.wire.ts';
import { covers, isLost, pathOf } from './overlay.values.ts';

/** null 은 그 값을 지운다 */
export type AdjustPatch = { [K in keyof AdjustValues]?: AdjustValues[K] | null };

const PLACE = ['at', 'text', 'tag', 'of'];
const isEmpty = (item: AdjustJson): boolean => Object.keys(item).every((key) => PLACE.includes(key));
const patched = (item: AdjustJson, patch: AdjustPatch): AdjustJson => {
	const next = { ...item };
	for (const [key, value] of Object.entries(patch)) {
		if (value === null) Reflect.deleteProperty(next, key);
		else if (value !== undefined) Reflect.set(next, key, value);
	}
	return next;
};
const listed = (items: readonly AdjustJson[]): AdjustJson[] | null => {
	const left = items.filter((item) => !isEmpty(item));
	return left.length > 0 ? left : null;
};
const isSamePlace = (item: AdjustJson, place: AdjustPlace): boolean => item.at === place.at && item.text === place.text;

/** 요소 하나의 항목에 얹는다. index는 지금 그 요소의 항목(없으면 null), place는 새로 적을 자리다. 값이 남지 않은 항목은 빼고, 목록이 비면 null이다 */
export function patchAdjust(
	list: readonly AdjustJson[] | undefined,
	to: { place: AdjustPlace; index: number | null },
	patch: AdjustPatch
): AdjustJson[] | null {
	const items = list ?? [];
	const at = to.index ?? items.findIndex((item) => isSamePlace(item, to.place) && !isLost(item));
	const now = items[at];
	const next = patched({ ...now, ...to.place }, patch);
	for (const key of ['text', 'tag', 'of'] as const) if (to.place[key] === undefined) delete next[key];
	// 자리를 새로 적어 다른 항목과 겹치면 고른 요소의 것만 남긴다. 같은 자리의 항목 둘은 덱이 받지 않는다. 적은 값이 없으면 잃은 값은 둔다
	const isReplaced = (item: AdjustJson): boolean => isSamePlace(item, to.place) && !(isLost(item) && isEmpty(next));
	const rest = items.map((item, index) => (index === at ? next : item)).filter((item) => item === next || !isReplaced(item));
	return listed(now ? rest : [...rest, next]);
}

/** 목록 칸 전체에 얹는다. 그 칸의 항목마다 적은 같은 속성은 지운다 */
export function patchList(list: readonly AdjustJson[] | undefined, at: string, patch: AdjustPatch): AdjustJson[] | null {
	const outer = pathOf(at);
	const same = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined).map(([key]) => [key, null]));
	const items = (list ?? []).map((item) => {
		const path = pathOf(item.at);
		return outer && path && path.length > outer.length && covers(outer, path) ? patched(item, same) : item;
	});
	const index = items.findIndex((item) => item.at === at);
	return patchAdjust(items, { place: items[index] ?? { at }, index: index === -1 ? null : index }, patch);
}
