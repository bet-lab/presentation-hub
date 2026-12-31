import { checkRequestTarget, type MarkJson, type RequestTargetJson } from './request.wire.ts';
import { canCreateRequest, type RequestState } from './request.client.ts';
import { marksInText, nextMarkNumber } from './point-label.client.ts';
import { markedName, markName, objectName } from './object.values.ts';
import type { RegionJson } from './target.values.ts';

export type Region = RegionJson;
export type Canvas = { w: number; h: number };
export type Position = { segment: string; beat: number };
export type PinTarget = Extract<RequestTargetJson, { segment: string } | { scene: string }>;
/** 요청 목록의 상태 가운데 쓸 수 있는지를 정하는 칸이다. */
type Access = Pick<RequestState, 'writable' | 'canCreate' | 'held' | 'loading' | 'error'>;
export type Saving = { writable: boolean; readOnly: boolean; error: string | null; conflict: number | null; hold: string | null; label: string };
/** `waits`는 목록과 덱 저장이 스스로 다시 확인하는 까닭이다. 보내기로 한 요청은 풀릴 때까지 기다린다. */
type Block = { message: string; waits: boolean };
type Segment = { id: string; scene: string; beats: { at: number }[]; range?: [number, number] };
export type Layout = { s: number; ox: number; oy: number; width: number; height: number; dpr: number; batch: number };
export type Picture = {
	layout: Layout; segment: string; generation: string; document: string; progress: number; seq: number;
};

/** 편집기가 이미 확인한 문서와 선택을 받는다. 편집 명령이나 프레임 내부의 장면은 읽지 않는다. */
export type PinView = {
	workspace?: string;
	deck: { id: string; canvas: Canvas; segments: Segment[]; theme?: string; type?: object; pageFrame?: boolean; footer?: object; firstPage?: number };
	segment: Segment | null;
	target: Position | { segment: string; progress: number } | { segment: string; t: number } | null;
	generation: { id: string; sceneMetas: { scenes: { id: string }[] } };
	preview: { result: Picture | null } | null;
	savedTag: string | null;
};

/** 훑는 중간 값과 전환 그림은 정지 자리가 아니다. 번호를 파일에 기록하지 않는다. */
export function stopOf({ segment, target }: PinView) {
	if (!segment || !target || 't' in target || segment.id !== target.segment) return null;
	const arrival = segment.range?.[0] ?? 0;
	const index = 'beat' in target ? target.beat : target.progress === arrival ? 0 :
		segment.beats.findIndex(({ at }) => at === target.progress) + 1;
	if ('progress' in target && index === 0 && target.progress !== arrival) return null;
	if (index === 0) return { segment: segment.id, at: arrival, beat: undefined };
	const beat = segment.beats[index - 1]?.at;
	return beat === undefined ? null : { segment: segment.id, at: beat, beat };
}

export function pinIssue(view: PinView, target: RequestTargetJson) {
	const workspace = view.workspace ?? null;
	return checkRequestTarget({ workspace, deck: view.deck.id }, target, {
		workspace, decks: [view.deck], scenes: view.generation.sceneMetas.scenes.map(({ id }) => id),
		items: [], sets: [], themes: []
	})?.message ?? null;
}

/** 처음 읽는 동안에는 아직 모르므로 까닭을 대지 않는다. */
export function pinLock(list: Access | undefined, save: Saving): Block | null {
	if (!list || list.loading) return null;
	if (list.error) return { message: list.error, waits: list.held };
	// 다른 덱과 함께 저장하는 동안은 곧 풀린다. 까닭을 대지 않는다.
	if (!save.hold && canCreateRequest(list, !save.readOnly)) return null;
	return list.held || save.hold
		? { message: '허브 밖에서 바뀐 파일을 확인한 뒤 남길 수 있습니다.', waits: true }
		: { message: '읽기 전용이라 요청을 남길 수 없습니다.', waits: false };
}

/** 기다리면 풀릴 까닭보다 사람이 풀어야 하는 까닭을 먼저 알린다. */
export function pinBlock(lock: Block | null, save: Saving, offline: boolean, draft: string | null): Block | null {
	if (offline) return { message: '연결을 확인한 뒤 다시 시도해 주세요.', waits: false };
	if (lock && !lock.waits) return lock;
	// 덱 저장은 잠긴 까닭을 오류로도 알리지만, 풀리면 스스로 이어서 저장한다.
	const failed = save.error === save.hold ? null : save.error;
	const conflict = save.conflict !== null || (save.label === '저장 못 함' && !save.error);
	const message = failed ?? (conflict ? '다른 곳에서 바뀐 내용을 먼저 확인해 주세요.' : draft);
	return message ? { message, waits: false } : lock;
}

/** 구간과 진행도만으로 이동한다. 예전 영역이나 글은 이동을 막지 않으며 없어진 멈춤점을 이웃으로 보정하지 않는다. */
export function positionOfPin(view: PinView, target: RequestTargetJson): Position | null {
	if ('scene' in target) {
		if (pinIssue(view, target)) return null;
		const segment = view.segment?.scene === target.scene ? view.segment :
			view.deck.segments.find((row) => row.scene === target.scene);
		return segment ? { segment: segment.id, beat: 0 } : null;
	}
	if (!('segment' in target)) return null;
	const row = view.deck.segments.find(({ id }) => id === target.segment);
	if (!row) return null;
	if (target.beat === undefined) return { segment: row.id, beat: 0 };
	const index = row.beats.findIndex(({ at }) => at === target.beat);
	return index < 0 ? null : { segment: row.id, beat: index + 1 };
}

export function atPin(view: PinView, target: RequestTargetJson) {
	if ('scene' in target) return view.segment?.scene === target.scene;
	const stop = stopOf(view);
	return 'segment' in target && stop?.segment === target.segment && stop.beat === target.beat;
}

/**
 * 대상과 그 안의 자리. 이름이 길면 이름만 줄여 적을 수 있게 나눈다. name은 사람이 알아볼 구간의 이름을 준다. 덱에 없는 구간처럼 이름을 모르면
 * id로 부른다.
 */
export function pinParts(target: RequestTargetJson, name: (segment: string) => string | undefined, mode?: 'heading'): string[] {
	if ('scene' in target) return ['컴포넌트', target.scene];
	if (!('segment' in target)) return [];
	const { segment, beat, region, object, marks } = target;
	const stop = beat === undefined ? '첫 장면' : Number((100 * beat).toFixed(4)) + '%에서 멈춘 장면';
	const inside = marks && mode !== 'heading' ? marks.map(markedName).join(' · ') : object ? objectName(object) : region && '영역';
	return [name(segment) ?? segment, [stop, inside].filter(Boolean).join(' · ')];
}

type Point = { x: number; y: number };
type Bounds = { left: number; top: number; width: number; height: number };
const clip = (value: number, high: number) => Math.min(high, Math.max(0, value));

/** iframe 안쪽 좌표에서 실제 그림 원점을 뺀다. 여백에서 시작한 누름은 무시한다. */
export function pointInPin(canvas: Canvas, layout: Layout, bounds: Bounds, p: Point, start: boolean) {
	const x = ((p.x - bounds.left) * layout.width / bounds.width - layout.ox) / layout.s;
	const y = ((p.y - bounds.top) * layout.height / bounds.height - layout.oy) / layout.s;
	if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
	if (start && (x < 0 || x > canvas.w || y < 0 || y > canvas.h)) return null;
	return { x: clip(x, canvas.w), y: clip(y, canvas.h) };
}

/** 배율·스크롤과 무관하도록 덮개 너비·높이의 백분율로 그린다. 원점이 음수이면 그대로 자른다. */
export function projection({ s, ox, oy, width, height }: Layout, box: Region) {
	return {
		x: (ox + box.x * s) * 100 / width, y: (oy + box.y * s) * 100 / height,
		w: box.w * s * 100 / width, h: box.h * s * 100 / height
	};
}

export function adjust(canvas: Canvas, box: Region, dx: number, dy: number, resize: boolean) {
	const { x, y, w, h } = box;
	if (resize) return { x, y, w: Math.min(canvas.w - x, Math.max(1, w + dx)), h: Math.min(canvas.h - y, Math.max(1, h + dy)) };
	const left = clip(x + dx, canvas.w - w), top = clip(y + dy, canvas.h - h);
	// 끝까지 옮긴 소수 폭은 뺄셈의 반올림 때문에 남은 폭보다 커질 수 있다.
	return { x: left, y: top, w: Math.min(w, canvas.w - left), h: Math.min(h, canvas.h - top) };
}

export function dragPin(canvas: Canvas, box: Region, action: 'draw' | 'resize' | 'move', start: Point, p: Point) {
	const dx = p.x - start.x, dy = p.y - start.y;
	if (action !== 'draw') return adjust(canvas, box, dx, dy, action === 'resize');
	if (!dx && !dy) return adjust(canvas, box, start.x - box.x - box.w / 2, start.y - box.y - box.h / 2, false);
	if (!dx || !dy) return null;
	return { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(dx), h: Math.abs(dy) };
}


/** 현재 그림의 내용과 정지 자리다. 창의 크기나 무관한 다른 슬라이드의 편집은 포함하지 않는다. */
export function pinPictureKey(view: PinView) {
	const { deck, segment, workspace, generation } = view;
	return JSON.stringify([workspace, deck.id, deck.canvas, deck.theme, deck.type, deck.pageFrame, deck.footer, deck.firstPage, generation.id, segment, stopOf(view)]);
}

/** 커서의 선택 글을 번호로 바꾼다. 같은 물체를 거듭 가리키면 번호를 되쓰고, 다시 고르기는 글을 유지한다. */
export function insertPin(
	{ text, marks }: { text: string; marks: readonly MarkJson[] }, place: Omit<MarkJson, 'n'>, start: number, end: number, replace?: number
) {
	if (replace && marks.some(({ n }) => n === replace && text.includes(markName(n)))) {
		return { text, caret: end, n: replace, marks: marks.map((mark) => mark.n === replace ? { ...place, n: replace } : mark) };
	}
	const before = text.slice(0, start), after = text.slice(end);
	const rest = before + after;
	const same = place.object && marksInText(text, marks).find(({ object, region }) =>
		JSON.stringify([object, region]) === JSON.stringify([place.object, place.region]));
	const n = same?.n ?? nextMarkNumber(rest);
	if (n === null) return null;
	const other = marksInText(rest, marks).filter((one) => one.n !== n);
	return {
		text: before + markName(n) + after, caret: start + 1, n,
		marks: [...other, { ...place, n }].sort((a, b) => a.n - b.n)
	};
}
