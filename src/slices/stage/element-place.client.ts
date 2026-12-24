import { readPlace } from './deck-plan.wire.ts';
import type { PlaceJson } from './element-tool.wire.ts';
import {
	createFinder, hasOwnText, keyOf, leavesOf, listStep, mentions, valueAt, type Pointer, type ScreenReading, type Seen
} from './overlay-find.client.ts';
import { ElementText } from './overlay.values.ts';
import { InvalidValue, type SceneProps } from './scene-input.values.ts';

// 화면의 요소에서 덱에 적을 자리를 만든다. 값을 걸 때 쓰는 찾기로 되짚어, 그 요소 하나만 나오는 자리만 쓴다.

/** 요소의 자리. 글 목록의 항목이면 그 목록의 자리와, 지금 그 목록의 글을 보이는 다른 요소도 낸다 */
export type PlacedElement = {
	readonly place: PlaceJson;
	readonly list: { readonly at: string; readonly others: readonly Element[] } | null;
};

export const pointer = (path: Pointer): string => path.map((part) => `/${part.replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
const withText = (place: PlaceJson, text: ElementText | null): PlaceJson => (text === null ? place : { ...place, text: text.text });

/** 내용 칸을 가리키는 자리. 목록 안이면 항목이 옮겨져도 따라가게 그 글을 함께 적는다 */
function fieldPlace(props: SceneProps, path: Pointer, shown: string): PlaceJson {
	const at = { at: pointer(path) };
	if (listStep(props, path) === -1) return at;
	const value = valueAt(props, path);
	const text = ElementText.of(typeof value === 'string' || typeof value === 'number' ? String(value) : shown);
	return withText(at, text !== null && mentions(value, text) ? text : null);
}

/** 장면 자리에서 세어 내려온 자식 차례 */
function orderPlace(screen: ScreenReading, { element, tag }: Seen): PlaceJson {
	const row = [...(element.parentElement?.children ?? [])];
	const steps: number[] = [];
	const outermost = new Set(screen.children.map((child) => child.element));
	for (let at: Element | null = element; at !== null; at = outermost.has(at) ? null : at.parentElement) {
		steps.unshift([...(at.parentElement?.children ?? [])].indexOf(at) + 1);
	}
	return { at: steps.join('/'), tag, of: row.filter((other) => other.localName.toLowerCase() === tag).length };
}

/** 이 요소 하나만 가리키는 자리. 장면이 적어 둔 자리, 글이 하나뿐인 칸, 자식 차례의 순서로 만들고, 가리킬 수 없으면 null 이다 */
export function placeOf(screen: ScreenReading, seen: Seen, props: SceneProps): PlacedElement | null {
	const keys = [keyOf(seen.own), keyOf(seen.full)];
	const leaves = leavesOf(props.entries).filter((leaf) => !leaf.isNumber && leaf.keys.some((key) => keys.includes(key)));
	const order = orderPlace(screen, seen);
	const places = [
		...(seen.declares && seen.from !== null ? [fieldPlace(props, seen.from, seen.full)] : []),
		...leaves.map(({ path }) => fieldPlace(props, path, seen.full)),
		// 묶음의 글은 멈춤점마다 안의 글이 나타나며 달라지므로 적지 않는다
		...(hasOwnText(seen) ? [withText(order, ElementText.of(seen.full))] : []),
		order
	];
	const lists = [...new Set(
		leaves.filter(({ path }) => path.length > 1 && listStep(props, path) === path.length - 1).map(({ path }) => pointer(path.slice(0, -1)))
	)];
	const read = [...places, ...lists.map((at): PlaceJson => ({ at }))].flatMap((json) => {
		const place = readPlace(json);
		return place instanceof InvalidValue ? [] : [{ json, place }];
	});
	const found = createFinder(read, props)(screen);
	const mine = (index: number): boolean => found[index]?.some(({ element }) => element === seen.element) ?? false;
	const place = read.find(({ json }, index) => places.includes(json) && found[index]?.length === 1 && mine(index));
	if (place === undefined) return null;
	const list = read.findIndex(({ json }, index) => !places.includes(json) && mine(index));
	const at = read[list]?.json.at;
	return {
		place: place.json,
		list: at === undefined ? null : { at, others: (found[list] ?? []).flatMap(({ element }) => (element === seen.element ? [] : [element])) }
	};
}
