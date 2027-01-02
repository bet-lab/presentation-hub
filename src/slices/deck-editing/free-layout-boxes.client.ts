/**
 * 자유 배치의 상자를 복제하고 클립보드로 옮긴다. 상자에는 id가 없어 목록의 번호로 고르고, 여러 개를 함께 다룰 수 있게 번호의 목록을 받는다.
 * 상자마다 덧씌운 값(글꼴, 크기 등)은 상자가 아니라 구간에 상자의 자리와 함께 적혀 있으므로 같이 옮긴다.
 */
import { boxGroups, copyGroups, withoutSingles } from './box-groups.client.ts';
import { validateDeck } from './deck.wire.ts';
import { transferredLinks, type EditJson, type Overlays } from './edit.client.ts';
import { clipSource, LIMIT, shortcut, unsavedMedia, type Taken } from './editor-clipboard.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import type { DeckJson, JsonValue, SegmentJson } from './format.wire.ts';
import { corners, isBox, sceneSpace, step, type Box, type Point } from './free-layout.client.ts';
import { submit } from './inspector.client.ts';
import { isJsonObject } from './props.values.ts';

const prefix = 'presentation-hub/boxes@1\n';
const LIST = '/boxes';

type Size = { w: number; h: number };
/** 담은 상자. canvas는 담은 구간의 장면이 받던 크기이고, 덧씌운 값의 자리는 담은 차례의 번호로 적는다 */
export type BoxClip = Overlays & { deckId: string; canvas: Size; boxes: Box[] };
type SetProps = Extract<EditJson, { kind: 'setProps' }>;

const boxesOf = (segment: SegmentJson | null): JsonValue[] | null =>
	segment?.scene === 'free-layout' && Array.isArray(segment.props.boxes) ? segment.props.boxes : null;

/** 그 자리가 든 상자의 번호를 바꾼다. 옮기지 않는 상자의 것이면 뺀다 */
function renumbered<T extends { at: string }>(items: readonly T[] | undefined, to: (index: number) => number): T[] | undefined {
	const kept = (items ?? []).flatMap((item) => {
		const [, list, index, ...rest] = item.at.split('/');
		const next = '/' + list === LIST && /^\d+$/.test(index ?? '') ? to(Number(index)) : -1;
		return next < 0 ? [] : [{ ...item, at: [LIST, next, ...rest].join('/') }];
	});
	return kept.length ? kept : undefined;
}

/** 매체를 셀 때 구간처럼 읽는다 */
export const asSegments = ({ boxes }: Pick<BoxClip, 'boxes'>) => [{ props: { boxes } }];

function clipOf({ deck, segment }: Pick<EditorView, 'deck' | 'segment'>, indexes: readonly number[]): BoxClip | null {
	const source = boxesOf(segment);
	// 겹친 순서를 지키도록 고른 차례가 아니라 목록의 차례로 담는다.
	const chosen = [...new Set(indexes)].sort((a, b) => a - b);
	const boxes = chosen.map((index) => source?.[index]).filter(isBox);
	if (!segment || !boxes.length || boxes.length !== chosen.length) return null;
	const { w, h } = sceneSpace(deck.canvas, segment);
	const to = (index: number) => chosen.indexOf(index);
	const { adjust, links, marks } = segment;
	return { deckId: deck.id, canvas: { w, h }, boxes, adjust: renumbered(adjust, to), links: renumbered(links, to), marks: renumbered(marks, to) };
}

/**
 * 한 축에서 상자들을 옮길 수 있는 범위. 회전한 모양의 끝이 화면을 넘지 않게 하고, 이미 넘어가 있는 쪽으로는 더 보내지 않는다. 크기가 다른
 * 화면에서 왔으면 화면 안으로 들인 자리에서 센다.
 */
function room(points: number[], size: number, other: boolean) {
	const low = Math.min(...points), high = Math.max(...points);
	const base = !other ? 0 : low < 0 ? -low : high > size ? Math.max(-low, size - high) : 0;
	return { base, low: Math.min(0, -(low + base)), high: Math.max(0, size - high - base) };
}

/** 비키는 걸음. 큰 것부터 쓴다 */
const steps = [step, step / 2, step / 4, step / 8, 1];

/**
 * 놓을 자리까지의 거리. 똑같은 자리에 다른 상자가 있으면 빈 자리가 나올 때까지 비스듬히 비키고, 화면 끝에 닿으면 방향을 돌린다. 한 걸음도 남지
 * 않은 축에서는 남은 만큼 비키고, 빈 자리가 없으면 걸음을 줄인다. 그래도 없으면 한 축씩, 그다음 남은 자리를 모두 본다.
 */
function offset(boxes: readonly Box[], there: readonly JsonValue[], space: Size, from: Size): Point {
	const points = boxes.flatMap((box) => Object.values(corners(box)));
	const other = space.w !== from.w || space.h !== from.h;
	const across = room(points.map(({ x }) => x), space.w, other), down = room(points.map(({ y }) => y), space.h, other);
	const taken = new Set(there.filter(isBox).map(({ x, y }) => x + ',' + y));
	const turned = (at: number, by: number, { low, high }: typeof across) => at + by > high || at + by < low ? -by : by;
	const inside = (at: number, { low, high }: typeof across) => at <= high && at >= low;
	const blocked = ({ x, y }: Point) => boxes.some((box) => taken.has((box.x + x) + ',' + (box.y + y)));
	const still = { x: across.base, y: down.base };
	// 비키는 거리는 정수다. 소수로 비키면 눈에 띄지도 않고 덱에 소수 자리만 남는다.
	const most = ({ low, high }: typeof across) => Math.floor(Math.max(high, -low));
	for (const [sideways, downward] of [[1, 1], [1, 0], [0, 1]]) {
		for (const size of steps) {
			let x = 0, y = 0, dx = sideways * Math.min(size, most(across)), dy = downward * Math.min(size, most(down));
			// 한 자리는 두 대각선을 오가며 많아야 네 번 지난다.
			for (let tries = 4 * (taken.size + 1); tries >= 0; tries--) {
				const at = { x: still.x + x, y: still.y + y };
				if (!blocked(at)) return at;
				dx = turned(x, dx, across);
				dy = turned(y, dy, down);
				if (inside(x + dx, across)) x += dx;
				if (inside(y + dy, down)) y += dy;
			}
		}
	}
	// 막힌 자리는 많아야 놓을 상자와 있는 상자의 수를 곱한 만큼이라, 그보다 하나 더 보기 전에 찾거나 자리가 끝난다.
	let tries = boxes.length * taken.size + 1;
	for (let y = Math.ceil(down.low); y <= down.high; y++) {
		for (let x = Math.ceil(across.low); x <= across.high; x++) {
			const at = { x: still.x + x, y: still.y + y };
			if (!blocked(at)) return at;
			if (--tries <= 0) return still;
		}
	}
	// 화면을 채운 상자처럼 옮길 곳이 없으면 제자리에 놓는다.
	return still;
}

function withoutGroup(box: Box): Box {
	const copy: Box = { ...box };
	delete copy.group;
	return copy;
}

/** 상자들을 목록의 index번째에 끼우는 연산. 없는 멈춤점에서 나타나던 상자는 그 구간의 마지막 멈춤점에서 나타난다 */
function placed(deck: DeckJson, segment: SegmentJson, clip: BoxClip, index: number): { op: SetProps; indexes: number[]; appear: number } | null {
	const boxes = boxesOf(segment);
	if (!boxes) return null;
	const by = offset(clip.boxes, boxes, sceneSpace(deck.canvas, segment), clip.canvas);
	// 매체를 확인하는 동안 받는 판이 바뀔 수 있어 실제로 놓을 때 맞춘다.
	const copied = segment.sceneVersion < 3 ? clip.boxes.map(withoutGroup) : copyGroups(clip.boxes, boxes);
	const fresh = copied.map((box): Box => ({ ...box, x: box.x + by.x, y: box.y + by.y, appear: Math.min(box.appear, segment.beats.length) }));
	const to = (at: number) => at + index;
	const own = {
		adjust: renumbered(clip.adjust, to), marks: renumbered(clip.marks, to),
		// 다른 덱의 같은 id는 다른 슬라이드일 수 있다.
		links: transferredLinks(renumbered(clip.links, to), (id) => clip.deckId === deck.id ? id : undefined)
	};
	return {
		op: {
			kind: 'setProps', id: segment.id, props: { ...segment.props, boxes: boxes.toSpliced(index, 0, ...fresh) },
			list: { at: LIST, insert: index, count: fresh.length }, own
		},
		indexes: fresh.map((_, at) => at + index), appear: Math.max(...fresh.map(({ appear }) => appear))
	};
}

/** 나타나기 전의 자리를 보고 있었으면 나타나는 멈춤점으로 간다. 놓은 상자가 보이지 않으면 무대에서 고를 수 없다 */
function reveal({ current, select }: EditorPart['actions'], id: string, appear: number) {
	const { deck, target } = current();
	const beat = deck.segments.find((row) => row.id === id)?.beats[appear - 1];
	if (!beat || target?.segment !== id) return;
	if ('beat' in target ? target.beat < appear : 'progress' in target && target.progress < beat.at) select({ segment: id, beat: appear });
}

/** 고른 상자들 바로 위에 복제한다. 놓은 상자의 번호나 하지 못한 까닭을 준다 */
export function duplicateBoxes({ view, actions }: EditorPart, indexes: readonly number[]): number[] | string {
	const { deck, segment } = view;
	const clip = clipOf(view, indexes);
	const made = segment && clip && placed(deck, segment, clip, Math.max(...indexes) + 1);
	if (!made) return '복제할 상자를 다시 고르세요.';
	const issue = submit({ view, actions }, made.op);
	if (issue) return issue;
	reveal(actions, segment.id, made.appear);
	return made.indexes;
}

/** 다른 구간이나 탭에서 온 상자는 그 구간의 맨 위에 놓는다 */
export function pasteBoxes({ view, actions }: EditorPart, clip: BoxClip, id: string): number[] | string {
	const segment = view.deck.segments.find((row) => row.id === id) ?? null;
	const boxes = boxesOf(segment);
	const made = segment && boxes && placed(view.deck, segment, clip, boxes.length);
	if (!made) return '붙여넣을 자유 배치 슬라이드가 사라졌습니다.';
	if (!actions.commit(made.op)) return '상자를 붙여넣지 못했습니다. 다시 붙여넣으세요.';
	reveal(actions, id, made.appear);
	if (segment.sceneVersion < 3) {
		const groups = boxGroups(clip.boxes);
		if (clip.boxes.some((_, at) => groups.members(at).length > 1)) actions.notify('이전 판의 슬라이드라 묶음을 풀어 붙여넣었습니다.');
	}
	return made.indexes;
}

/** 상자들을 목록에서 한 번에 빼는 연산. 그 번호에 상자가 없으면 null이다 */
export function boxRemoval(segment: SegmentJson | null, indexes: readonly number[]): SetProps | null {
	const boxes = boxesOf(segment);
	const gone = [...new Set(indexes)].sort((a, b) => a - b);
	if (!segment || !boxes || !gone.length || gone.some((index) => !boxes[index])) return null;
	return {
		kind: 'setProps', id: segment.id, props: { ...segment.props, boxes: withoutSingles(boxes.filter((_, index) => !gone.includes(index))) },
		list: { at: LIST, remove: gone.length > 1 ? gone : gone[0] }
	};
}

/** 상자들을 지운다. 하지 못했으면 까닭을 준다 */
export function removeBoxes({ view, actions }: EditorPart, indexes: readonly number[]) {
	const op = boxRemoval(view.segment, indexes);
	return op ? submit({ view, actions }, op) : '삭제할 상자를 다시 고르세요.';
}

/** 고른 상자를 담은 글과 알림. 담기에 너무 크면 그 까닭을, 담을 것이 없으면 null을 준다 */
export function clipBoxes(view: EditorView, indexes: readonly number[], cut: boolean, unstored?: (ref: string) => boolean): Taken | string | null {
	const clip = clipOf(view, indexes);
	if (!clip) return null;
	const unsaved = unsavedMedia(view, asSegments(clip), unstored);
	const text = prefix + JSON.stringify({ ...clip, source: clipSource(view, unsaved) });
	const what = clip.boxes.length > 1 ? `상자 ${clip.boxes.length}개를` : '상자를';
	if (text.length > LIMIT) return `상자가 너무 커서 ${cut ? '잘라내지' : '복사하지'} 않았습니다.`;
	return { text, unsaved, all: null, message: `${what} ${cut ? '잘라냈습니다' : '복사했습니다'}. ${shortcut('V')}로 붙여넣으세요.` };
}

const isSize = (value: unknown): value is Size => isJsonObject(value) && [value.w, value.h].every((side) => typeof side === 'number' && side > 0);

/** 클립보드의 상자. 상자를 담은 글이 아니면 null이고, 놓을 수 없으면 그 까닭이다. 구간을 읽을 때와 같은 검사를 거친다 */
export function readBoxes(text: string, { deck, segment, generation }: EditorView): BoxClip | string | null {
	if (!text.startsWith(prefix)) return null;
	if (text.length > LIMIT) return '복사한 상자가 너무 큽니다.';
	let value: unknown;
	try {
		value = JSON.parse(text.slice(prefix.length));
	} catch {
		return '복사한 상자를 읽지 못했습니다.';
	}
	if (!isJsonObject(value) || typeof value.deckId !== 'string' || !isSize(value.canvas) || !Array.isArray(value.boxes)) return '복사한 상자를 읽지 못했습니다.';
	if (!segment || !boxesOf(segment)) return '상자는 자유 배치 슬라이드에만 붙여넣을 수 있습니다.';
	const { deckId, canvas, adjust, links, marks } = value;
	// 판 2의 탭에서 복사한 상자에는 묶음 번호가 없다.
	const boxes = segment.sceneVersion === 3
		? value.boxes.map((box) => isJsonObject(box) && !('group' in box) ? { ...box, group: 0 } : box)
		: value.boxes;
	// 나타나는 멈춤점은 놓을 구간에 맞춰 고치므로, 읽을 때는 모두 처음부터 있는 것으로 본다.
	const still = boxes.map((box) => {
		if (!isJsonObject(box)) return box;
		const row = segment.sceneVersion < 3 && isBox(box) ? withoutGroup(box) : box;
		return { ...row, appear: 0 };
	});
	const read = validateDeck({
		...deck, sections: undefined, segments: [{ id: segment.id, scene: segment.scene, sceneVersion: segment.sceneVersion, seed: 0, props: { boxes: still }, beats: [], adjust, links, marks }]
	}, { id: deck.id, scenes: generation.sceneMetas });
	if (!read.ok) return read.errors[0]?.message ?? '붙여넣을 수 없는 상자입니다.';
	const checked = boxes.filter(isBox);
	if (!checked.length || checked.length !== boxes.length || checked.some(({ appear }) => appear < 0 || !Number.isInteger(appear))) return '붙여넣을 수 없는 상자입니다.';
	const [row] = read.deck.segments;
	return { deckId, canvas, boxes: checked, adjust: row?.adjust, links: row?.links, marks: row?.marks };
}
