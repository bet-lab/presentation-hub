import { readPlace } from './deck-plan.wire.ts';
import type { PlaceJson } from './element-tool.wire.ts';
import {
	createFinder, leavesOf, listStep, mentions, valueAt, type Leaf, type Pointer, type ScreenReading, type Seen
} from './overlay-find.client.ts';
import type { SegmentPlanJson } from './ports.ts';
import { ElementText } from './overlay.values.ts';
import { keyOf } from './same-text.values.ts';
import { InvalidValue, type SceneProps } from './scene-input.values.ts';

// 화면의 요소에서 덱에 적을 자리를 만든다. 값을 걸 때 쓰는 찾기로 되짚어, 그 요소 하나만 나오는 자리만 쓴다.

/** 장면이 같은 자리에 다른 글을 그릴 수 있어 편집과 발표에서 같은 찾기로 한 요소만 고른다. */
export function linkedElements(links: SegmentPlanJson['links'], props: SceneProps, screen: ScreenReading) {
	if (!links?.length) return [];
	const items = links.flatMap((item, index) => {
		const place = readPlace(item);
		return place instanceof InvalidValue ? [] : [{ place, index, to: item.to }];
	});
	const found = createFinder(items, props)(screen);
	return items.flatMap(({ index, to }, i) => {
		const [one, more] = found[i] ?? [];
		return one && !more ? [{ element: one.element, index, to }] : [];
	});
}

/** 요소의 자리. 글 목록의 항목이면 그 목록의 자리와, 지금 그 목록의 다른 항목을 보이는 요소도 낸다 */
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

/** 요소가 보이는 글. 번호를 글 곁에 붙여 그렸으면 사이를 띄워 적는다. 붙여 적으면 「2」와 「5%」가 「25%」로 읽혀 어느 칸의 글인지 알 수 없다 */
function shownText({ full, spaced }: Seen, leaves: readonly Leaf[]): ElementText | null {
	const [, badge = '', rest = ''] = /^(\p{N}+)\s+(.*)$/su.exec(spaced.trim()) ?? [];
	const isBeside = badge !== '' && leaves.some((leaf) => leaf.keys.includes(keyOf(rest)));
	return ElementText.of(isBeside ? `${badge} ${full.trim().slice(badge.length)}` : full);
}

/** 글이나 수의 목록에 든 항목의 칸인지 */
const isListed = (props: SceneProps, path: Pointer): boolean =>
	path.length > 1 && listStep(props, path) === path.length - 1 && typeof valueAt(props, path) !== 'object';

/**
 * 이 요소 하나만 가리키는 자리. 장면이 적어 둔 자리, 글이 하나뿐인 칸, 자식 차례의 순서로 만들고, 가리킬 수 없으면 null 이다. isText 는
 * 묶음이나 그림이 아니라 글 하나를 보이는 요소인지다
 */
export function placeOf(screen: ScreenReading, seen: Seen, props: SceneProps, isText: boolean): PlacedElement | null {
	const keys = [keyOf(seen.own), keyOf(seen.full)];
	const leaves = leavesOf(props.entries);
	const paths = [
		...(seen.declares && seen.from !== null ? [seen.from] : []),
		...leaves.filter((leaf) => !leaf.isNumber && leaf.keys.some((key) => keys.includes(key))).map(({ path }) => path)
	];
	const order = orderPlace(screen, seen);
	const fields = paths.map((path) => fieldPlace(props, path, seen.full));
	// 글이면 그 글을 함께 적어, 다음 멈춤점에 같은 자리에 선 다른 글에 걸리지 않게 한다. 묶음의 글은 안의 글이 나타나며 달라지므로 적지 않는다
	const places = [...fields, isText ? withText(order, shownText(seen, leaves)) : order];
	const lists = [...new Set(paths.filter((path) => isText && isListed(props, path)).map((path) => pointer(path.slice(0, -1))))];
	const read = [...places, ...lists.map((at): PlaceJson => ({ at }))].flatMap((json) => {
		const place = readPlace(json);
		return place instanceof InvalidValue ? [] : [{ json, place }];
	});
	const all = createFinder(read, props)(screen);
	const found = read.flatMap(({ json }, index) => {
		const elements = (all[index] ?? []).map(({ element }) => element);
		return elements.includes(seen.element) ? [{ json, elements }] : [];
	});
	const place = found.find(({ json, elements }) => places.includes(json) && elements.length === 1);
	if (place === undefined) return null;
	const list = found.find(({ json }) => !places.includes(json));
	// 여러 줄인 글을 줄마다 그린 것처럼, 한 항목을 요소 여럿으로 보일 수 있다
	const same = new Set(found.flatMap(({ json, elements }) => (fields.includes(json) ? elements : [])).concat(seen.element));
	return { place: place.json, list: list === undefined ? null : { at: list.json.at, others: list.elements.filter((element) => !same.has(element)) } };
}
