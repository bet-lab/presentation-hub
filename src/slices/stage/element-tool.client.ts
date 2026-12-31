import { readAdjust, readPlace } from './deck-plan.wire.ts';
import { linkedElements, placeOf, pointer } from './element-place.client.ts';
import {
	columnsNear, createRuler, elementAt, firstText, groupOf, haveMoved, isPair, lettersOf, nameOf, readSight, splitOf, textLines, tracksOf, widthOf,
	type Ruler, type Sight
} from './element-read.client.ts';
import type { BoxJson, ColumnsJson, ElementAnswerJson, ElementCommandJson, ElementWarningJson, PickedJson, PlaceJson } from './element-tool.wire.ts';
import type { SegmentPlanJson } from './ports.ts';
import type { StageFrame } from './mount.client.ts';
import { letterItems, type Worn } from './overlay.client.ts';
import { createFinder, currentPath, valueAt, type Seen } from './overlay-find.client.ts';
import { FieldPlace } from './overlay.model.ts';
import { InvalidValue, type SceneProps } from './scene-input.values.ts';

// 편집기가 무대의 요소를 고르고, 재고, 값을 잠깐 걸어 보는 도구. 무대의 틀 하나에 붙고, 걷으면 화면은 도구를 쓰기 전과 같다.

export type ElementTool = {
	/** 명령 하나를 하고 답을 낸다. 답하지 않을 명령이면 null 이다 */
	run(command: ElementCommandJson): Promise<ElementAnswerJson | null>;
	/** 잠깐 건 값과 감시를 걷는다. 기다리던 명령은 답하지 않는다 */
	close(): void;
};

type Lines = readonly BoxJson[];

export function createElementTool(frame: StageFrame, links?: SegmentPlanJson['links']): ElementTool {
	const { target, scene, values } = frame;
	const { props } = frame.overlay;
	let sight: Sight | null = null;
	/** 마지막으로 누른 자리의 요소와, 그것이나 그 위로 올라가 고른 요소 */
	let touched: Element | null = null;
	let chosen: Element | null = null;
	let tries = 0;
	let closed = false;
	// 포인터를 따라 묻는 동안 화면을 다시 읽지 않는다. 장면이 요소나 글을 바꾸면 버린다
	const observer = new MutationObserver(() => { sight = null; });
	observer.observe(target, { childList: true, characterData: true, subtree: true, attributeFilter: ['data-object-from'] });

	const look = (content: SceneProps): Sight => {
		if (observer.takeRecords().length > 0) sight = null;
		sight ??= readSight(target, content);
		if (chosen !== null && sight.seenOf(chosen) === null) chosen = null;
		return sight;
	};

	const isOutside = ({ x, y, w, h }: BoxJson): boolean => x < -1 || y < -1 || x + w > scene.width + 1 || y + h > scene.height + 1;

	/** 고른 요소의 글과 그림, 그 안팎이 아닌 보이는 글과 그림 */
	const around = ({ choices }: Sight, ruler: Ruler, element: Element) => {
		const shown = choices.filter((choice) => ruler.isShown(choice.element));
		const others = shown.filter((choice) => !choice.element.contains(element) && !element.contains(choice.element));
		return {
			pictures: shown.filter((choice) => choice.picture && element.contains(choice.element)).map((choice) => choice.element),
			others: others.map((choice) => choice.element),
			texts: others.filter((choice) => !choice.picture).map((choice) => choice.element)
		};
	};

	const describe = (content: SceneProps, screen: Sight, ruler: Ruler, seen: Seen, worn: readonly Worn[]): PickedJson | null => {
		const { element } = seen;
		const placed = placeOf(screen.screen, seen, content, screen.isText(seen));
		if (placed === null) return null;
		const { others, texts, pictures } = around(screen, ruler, element);
		const text = firstText(seen, ruler);
		const letters = () => text && lettersOf(frame, text, screen.isText(seen) ? element : screen.wholeOf(text), ruler);
		const now = { letters: letters(), width: widthOf(element, ruler) };
		const mine = worn.filter((one) => one.seen.some((found) => found.element === element));
		const own = mine.findLast((one) => isOwn(content, one)) ?? null;

		const warn: ElementWarningJson[] = [];
		let gone: readonly Element[] = [];
		if (mine.length > 0) {
			const lines = textLines(element, ruler);
			const rest = texts.map((other) => ({ other, lines: textLines(other, ruler) }));
			if ([...lines, ...pictures.map(ruler.boxOf)].some(isOutside)) warn.push('outside');
			if (rest.some((one) => overlaps(lines, one.lines))) warn.push('overlap');
			gone = rest.filter((one) => one.lines.some(isOutside)).map(({ other }) => other);
		}

		// 글자 값은 그 글을 품은 요소에서만 온다. 다른 요소에 건 값뿐이면 빼고 잴 것이 없다
		const isPlain = mine.length === 0 && !worn.some((one) => one.seen.some((found) => found.element.contains(text)));
		const { without, plain, pushes } = isPlain ? { without: now, plain: now.letters, pushes: false } : values.peek((hide) => {
			if (own !== null) hide((one) => one === own);
			const without = own === null ? now : { letters: letters(), width: widthOf(element, ruler) };
			if (gone.length > 0) hide((one) => mine.includes(one));
			const pushes = gone.some((other) => !textLines(other, ruler).some(isOutside));
			hide(() => true);
			return { without, plain: letters(), pushes };
		});
		if (pushes) warn.push('pushes');

		const boxes = others.map(ruler.boxOf);
		const { list } = placed;
		const link = linkedElements(links, content, screen.screen).find(item => item.element === element);
		return {
			place: placed.place, ...(link && { link: link.index }),
			list: list && { at: list.at, shown: list.others.filter(ruler.isShown).length },
			own: own?.index ?? null,
			letterItems: text ? letterItems(worn, text) : [],
			all: worn.find(({ item: { place } }) => place instanceof FieldPlace && place.text === null && pointer(place.path.parts) === list?.at)?.index ?? null,
			name: nameOf(screen, seen), text: screen.wordsOf(seen), top: groupOf(target, ruler, element) === null,
			box: ruler.boxOf(element), unit: ruler.unitOf(element), shift: ruler.shiftOf(element),
			lines: { x: linesAlong(boxes.map(({ x, w }) => [x, w]), scene.width), y: linesAlong(boxes.map(({ y, h }) => [y, h]), scene.height) },
			letters: now.letters && without.letters && plain && { now: now.letters, without: without.letters, scene: plain },
			width: now.width === null || without.width === null ? null : { now: now.width, without: without.width },
			aligns: now.width !== null && now.letters !== null && doesAlign(seen, placed.place, now.letters.align, ruler),
			warn
		};
	};

	/** 지금과 다른 쪽으로 맞춰 보아 글이 움직이는지 */
	const doesAlign = (seen: Seen, place: PlaceJson, side: 'left' | 'center' | 'right', ruler: Ruler): boolean => {
		const adjust = readAdjust([{ ...place, align: side === 'right' ? 'left' : 'right' }]);
		const [item] = adjust instanceof InvalidValue ? [] : adjust;
		if (item === undefined) return false;
		const lines = (): Lines => textLines(seen.element, ruler);
		return haveMoved(lines(), values.trying(seen, item, lines));
	};

	const columnsOf = (content: SceneProps, screen: Sight, ruler: Ruler, element: Element | null, worn: readonly Worn[]): ColumnsJson | null => {
		const seen = screen.seenOf(columnsNear(target, screen, ruler, element));
		const placed = seen && placeOf(screen.screen, seen, content, screen.isText(seen));
		const tracks = seen && tracksOf(seen.element, ruler);
		if (!placed || !tracks) return null;
		const { element: grid } = seen;
		const unit = ruler.unitOf(grid);
		const wide = ([left, right]: readonly [number, number]): readonly [number, number] => [round(left * unit), round(right * unit)];
		const mine = worn.filter((one) => one.seen.some((found) => found.element === grid));
		const own = mine.findLast((one) => isOwn(content, one)) ?? null;
		const base = own === null ? tracks : values.peek((hide) => {
			hide((one) => one === own);
			return tracksOf(grid, ruler);
		});
		return {
			place: placed.place, own: own?.index ?? null, box: ruler.boxOf(grid), split: splitOf(grid, ruler, tracks),
			widths: wide(tracks), base: wide(base ?? tracks), pair: isPair(grid, ruler), swapped: mine.some(({ item }) => item.swap !== null)
		};
	};

	/** 고른 요소와 단 묶음. 요소를 가리킬 자리를 만들지 못하면 고른 것이 없다 */
	const answer = (act: 'look' | 'pick' | 'up' | 'next-text', content: SceneProps, element: Element | null): ElementAnswerJson => {
		chosen = element;
		const worn = values.worn();
		const screen = look(content);
		const ruler = createRuler(frame);
		const seen = screen.seenOf(chosen);
		const picked = seen && describe(content, screen, ruler, seen, worn);
		if (picked === null) chosen = null;
		return { act, picked, columns: columnsOf(content, screen, ruler, chosen, worn) };
	};

	const run = async (command: ElementCommandJson): Promise<ElementAnswerJson | null> => {
		if (closed) return null;
		const { act } = command;
		if (act === 'try') {
			// 빈 목록은 값이 하나도 없는 구간이다. 덱의 파일에는 빈 목록을 적지 않는다
			const adjust = command.adjust?.length ? readAdjust(command.adjust) : command.adjust && [];
			if (adjust instanceof InvalidValue) return null;
			const turn = ++tries;
			values.wear(adjust);
			await frame.settled();
			if (closed || turn !== tries) return null;
			return { act, box: chosen?.isConnected ? createRuler(frame).boxOf(chosen) : null };
		}
		// 장면을 그리지 못해 대신 놓은 상자에는 고를 것이 없다
		if (props === null) return act === 'hover' ? { act, over: null } : { act, picked: null, columns: null };
		const screen = look(props);
		const ruler = createRuler(frame);
		if (act === 'look') {
			const elements = command.place === null ? [] : find(command.place, screen, props);
			if (elements === null) return null;
			touched = null;
			return answer(act, props, elements.find((element) => ruler.isShown(element) && ruler.boxOf(element).w > 0) ?? null);
		}
		if (act === 'next-text') {
			touched = null;
			const words = screen.choices.filter(({ element, picture }) => !picture && ruler.isShown(element));
			const start = words.findIndex(({ element }) => element === chosen) + 1;
			for (const { element } of [...words.slice(start), ...words.slice(0, start)]) {
				const found = answer(act, props, element);
				if (found.act === act && found.picked?.letters) return found;
			}
			return answer(act, props, null);
		}
		if (act === 'up') return answer(act, props, chosen && (groupOf(target, ruler, chosen) ?? chosen));
		const element = elementAt(screen, ruler, command);
		if (act === 'hover') return { act, over: element && ruler.boxOf(element) };
		const again = element !== null && element === touched && chosen !== null;
		touched = element;
		return answer(act, props, again ? groupOf(target, ruler, chosen ?? element) ?? element : element);
	};

	return {
		run,
		close: () => {
			closed = true;
			observer.disconnect();
			values.wear(null);
		}
	};
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** 자리가 가리키는 요소. 덱이 읽지 못하는 자리면 null 이다 */
function find(json: PlaceJson, { screen }: Sight, props: SceneProps): readonly Element[] | null {
	const place = readPlace(json);
	return place instanceof InvalidValue ? null : (createFinder([{ place }], props)(screen)[0] ?? []).map(({ element }) => element);
}

/** 이 요소 하나의 항목인지. 목록 칸 전체를 가리키는 항목은 지금 보이는 글이 하나뿐이어도 그 글의 항목이 아니다 */
function isOwn(props: SceneProps, { item: { place }, seen }: Worn): boolean {
	const [only] = seen;
	if (only === undefined || seen.length > 1) return false;
	if (!(place instanceof FieldPlace) || (only.declares && only.from !== null && pointer(only.from) === pointer(place.path.parts))) return true;
	const path = currentPath(props, place);
	return path !== null && typeof valueAt(props, path) !== 'object';
}

/** 두 글의 줄이 가로 2px, 낮은 줄의 높이 30% 를 넘게 겹치는지 */
const overlaps = (some: Lines, others: Lines): boolean =>
	some.some((a) => others.some((b) =>
		Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 2 &&
		Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > Math.min(a.h, b.h) * 0.3
	));

/** 끌 때 붙을 자리: 요소마다의 처음, 가운데, 끝과 화면의 가운데 */
const linesAlong = (spans: readonly (readonly [number, number])[], size: number): readonly number[] =>
	[...new Set([size / 2, ...spans.flatMap(([start, length]) => [start, round(start + length / 2), round(start + length)])])]
		.filter((line) => line >= 0 && line <= size).sort((a, b) => a - b);
