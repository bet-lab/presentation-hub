import { tick } from 'svelte';
import { openDeckText } from './deck.wire.ts';
import { copySegments, type EditJson } from './edit.client.ts';
import { clipChosen, placeClip, type Clipped, type Taken } from './editor-clipboard.client.ts';
import { noEntrance } from './editor-position.client.ts';
import type { EditorActions, EditorPart, EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import { deckUrl } from './save-api.wire.ts';
import { readPositions } from './segment-list.wire.ts';
import { restIndex, unchangedDrop } from './segment-order.client.ts';
import { segmentTitle } from './segment-title.wire.ts';
import { shotOf, type Shot } from './take-view.client.ts';
import { lookName } from './picture-look.client.ts';
import type { Slide } from './slide-find.client.ts';
import { entrances } from './timeline-controls.client.ts';

export type Row = {
	id: string;
	title: string;
	scene: string;
	missing: boolean;
	index: number;
	first: number;
	segment: SegmentJson;
};

/** 덱의 원래 순서로 그림 주소를 부여한 뒤 검색한다. 시간과 전환의 짝은 무대에서 받는다. */
export function segmentRows({ deck, generation }: Pick<EditorView, 'deck' | 'generation'>) {
	const metas = new Map(generation.sceneMetas.scenes.map((meta) => [meta.id, meta]));
	let count = 0;
	const rows = deck.segments.map((segment, index): Row => {
		const { id } = segment;
		const first = count;
		count += 1 + segment.beats.length;
		const meta = metas.get(segment.scene);
		return { id, title: segmentTitle(segment, meta), index, first, segment, missing: !meta, scene: meta?.name ?? segment.scene };
	});
	return { rows, count };
}

export function matchesSearch(query: string, ...values: string[]) {
	const find = query.trim().normalize().toLocaleLowerCase();
	return values.some((value) => value.normalize().toLocaleLowerCase().includes(find));
}

export function entrance({ preview, generation, deck }: EditorView, segment: SegmentJson) {
	const { id, enter } = segment;
	const kind = enter?.kind ?? 'cut';
	const result = preview?.result;
	const current = result?.generation === generation.id ? result : null;
	const report = current?.transition?.segment === id && current.transition.requested === kind ? current.transition : null;
	const issues = current?.warnings.filter((warning) => warning.segment === id).map((warning) => warning.message) ?? [];
	// 덱의 맨 앞 장에 남은 전환과 그 경고는 목록에서 고칠 수 있게 둔다.
	const unavailable = (segment.skip || deck.segments[0]?.id !== id) && noEntrance(deck, segment);
	const warning = unavailable ? '' : report?.reason || issues.join('\n');
	const crossfade = report ? report.actual === 'crossfade' : !!warning && (kind === 'morph' || kind === 'continue');
	const name = entrances.get(kind) ?? kind;
	return { kind, visible: !unavailable && (kind !== 'cut' || !!warning), title: crossfade ? name + ' · 교차로 재생' : name, warning };
}

type Insertion = Extract<EditJson, { kind: 'insert' }>;

/** 견본에서 올 때도 같은 기본값과 난수로 미리 보고 그대로 넣는다. */
export function sceneInsertion({ view, actions }: EditorPart, scene: string, index: number): Insertion | null {
	if (!view.writable || !Object.hasOwn(view.previews, scene) || !view.generation.sceneMetas.scenes.some((meta) => meta.id === scene)) return null;
	const props = view.previews[scene];
	if (!props || index < 0 || index > view.deck.segments.length) return null;
	const id = actions.freshId();
	const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
	return { kind: 'insert', scene, id, index, seed, props };
}

export function commitScene(actions: EditorActions, op: Insertion) {
	return actions.commit(op, { segment: op.id, beat: 0 }, true);
}

export function insertScene(part: EditorPart, scene: string, index: number) {
	const op = sceneInsertion(part, scene, index);
	return !!op && commitScene(part.actions, op);
}

export function afterSelection(view: EditorView) {
	const index = view.deck.segments.findIndex(({ id }) => id === view.segment?.id);
	return index < 0 ? view.deck.segments.length : index + 1;
}

const layer = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-slot="command"]';
// 체크박스에는 쓰는 중인 글이 없다. 켜고 끈 것을 바로 되돌릴 수 있게 편집기의 키를 받는다.
const editable = 'input:not([type="checkbox"]),textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';

/** 대화창·메뉴·목록 상자 안이다. */
export const layered = (at: Element) => !!at.closest(layer);

/** 입력 칸에서 쓰는 중이거나, 대화창·메뉴·목록 상자가 열려 있다. */
export const writing = (at: Element) => !!at.closest(editable) || layered(at) ||
	!!document.querySelector(':is(' + layer + '):not([data-state="closed"]):not([hidden])');

export const lifted = () => !!document.querySelector('[data-lifted]');

const calm = (at: Element, now: EditorView, then: (EditorView | null)[]) =>
	then.some((view) => view?.acts === now.acts) && !lifted() && !writing(at);

/**
 * 늦게 끝난 일이 고른 구간과 초점을 옮겨도 되는지 본다. then 가운데 하나의 뒤로 사용자가 고르거나 고친 것이 없고,
 * 구간을 집거나 다른 일을 시작하지 않았다. 허브 밖에서 덱이 바뀌어 고른 구간이 옮겨 간 것은 사용자가 한 일이 아니다.
 */
export function untouched(now: EditorView, ...then: (EditorView | null)[]) {
	const focus = document.activeElement;
	// 닫히는 중인 메뉴에 남은 초점은 다른 일이 아니다
	return calm(!focus || focus.closest('[role="menu"][data-state="closed"]') ? document.body : focus, now, then);
}

/** 「슬라이드 추가」 목록에서 일을 시킨 뒤에 사용자가 무엇을 했는지 답한다 */
export type InsertWatch = {
	/** 넣은 뒤에도 남을 목록에서 다른 것을 찾고 있다. 찾는 말이나 묶음을 바꿨거나, 목록 안의 다른 곳으로 초점을 옮겼다 */
	searching(): boolean;
	/** 위 untouched와 같다. 일을 시킨 검색 칸에 그대로 있는 초점은 쓰는 중으로 보지 않고, 다른 것을 찾고 있으면 거짓이다 */
	untouched: typeof untouched;
};

/**
 * 지금의 초점과 찾는 것을 기억해 두고, 일이 끝났을 때 견준다. sought는 그 목록이 지금 찾는 말과 묶음이다. 목록이 닫혔거나, 빈 덱의 가운데
 * 목록처럼 첫 슬라이드가 들어오면 사라져 남겨 둘 것이 없으면 undefined다
 */
export function watchInsert(sought: () => string | undefined = () => undefined): InsertWatch {
	const textOf = (at: Element | null) => at instanceof HTMLInputElement ? at.value : null;
	const held = document.activeElement;
	const text = textOf(held);
	const first = sought();
	const still = () => document.activeElement === held && textOf(held) === text && !!held?.closest('[data-scene-browser]');
	const searching = () => {
		const now = sought();
		return now !== undefined && now !== first || !still() && !!document.activeElement?.closest('[data-editor-list] [data-scene-browser]');
	};
	return { searching, untouched: (now, ...then) => !searching() && (still() ? calm(document.body, now, then) : untouched(now, ...then)) };
}

/** 쪽 번호가 바뀐 복사본도 자기 그림이 올 때까지 원본을 보인다. 다른 덱이나 내용이 달라진 원본은 쓰지 않는다. */
export const copiedPicture = new WeakMap<SegmentJson, Shot>();

/** 놓은 구간들을 고르고 첫 구간으로 간다. */
export function placeSegments(actions: EditorActions, op: EditJson & { kind: 'duplicate' }) {
	const before = actions.current();
	if (!actions.commit(op, { segment: op.ids[0], beat: 0 }, true)) return false;
	if (before.deck.id === op.clip.deckId && !op.redraw) {
		const after = actions.current();
		for (const [offset, segment] of op.clip.segments.entries()) {
			const index = before.deck.segments.findIndex((item) => item.id === segment.id);
			const original = before.deck.segments[index];
			const copy = after.deck.segments[op.index + offset];
			if (!original || copy?.id !== op.ids[offset] ||
				lookName(before, { segment, index }) !== lookName(before, { segment: original, index })) continue;
			const shot = shotOf(before, original);
			if (shot) copiedPicture.set(copy, shot);
		}
	}
	actions.choose(op.ids);
	return true;
}

/** 고른 것의 마지막 구간 뒤에 놓는다. */
export function duplicateSelection({ view, actions }: EditorPart) {
	const copied = view.writable && copySegments(view.deck, view.chosen);
	if (!copied || !copied.ok) return false;
	const last = view.deck.segments.findIndex(({ id }) => id === view.chosen.at(-1));
	return placeSegments(actions, placeClip(view.deck, copied.clip, last + 1, actions.freshId));
}

/** 구간들을 뺀 뒤에 갈 자리. 다음 구간이고 없으면 앞 구간이다. */
export function afterRemoval({ segments }: DeckJson, ids: readonly string[]) {
	const next = segments[segments.findLastIndex(({ id }) => ids.includes(id)) + 1] ?? segments.findLast(({ id }) => !ids.includes(id));
	return next && { segment: next.id, beat: 0 };
}

/** 지운 자리의 이웃으로 간다. 지웠으면 그 연산을, 지우지 못했으면 null을 준다. */
export function removeSelection({ view, actions }: EditorPart): EditJson | null {
	const { deck, chosen } = view;
	if (!view.writable || !chosen.length) return null;
	const op: EditJson = { kind: 'remove', ids: [...chosen] };
	return actions.commit(op, afterRemoval(deck, chosen), true) ? op : null;
}

/**
 * 이 탭에서 넣은 그림은 덱을 저장할 때 서버에 올라간다. 그 전에 원본을 지우면 저장에서 그림이 빠져 붙인 곳에서도 잃으므로, 그런 그림이
 * 든 구간은 잘라내지 않고 까닭을 알린다. 알렸으면 true다. what은 잘라내려던 것이다. 편집마다 자동 저장이 걸려 있어 여기서 저장을 시작하지는 않는다.
 */
export function cutTooEarly(actions: EditorActions, { unsaved }: Taken, what = '슬라이드를') {
	if (!unsaved.length) return false;
	const problem = actions.saveProblem?.();
	const tell = actions.tell ?? actions.notify;
	if (!problem) tell('그림을 저장하는 중이라 아직 잘라낼 수 없습니다. 저장이 끝나면 다시 잘라내세요.');
	else if (problem.kind === 'unknown') tell('그림 저장 결과를 확인하지 못해 ' + what + ' 잘라내지 않았습니다. 서버에 연결된 뒤 다시 시도하세요.', problem);
	else tell('그림을 저장하지 못해 ' + what + ' 잘라내지 않았습니다. ' + problem.reason, problem);
	return true;
}

/**
 * 메뉴에서 담는다. 클립보드에 다 쓴 것을 확인한 뒤에만 지운다. 그사이 덱이 바뀌었거나 사용자가 다른 일을 시작했거나 창을 떠났으면,
 * 담은 것과 달라졌거나 하던 일을 끊을 수 있어 지우지 않는다.
 * 클립보드에 쓰지 못했으면 그 까닭을 돌려준다. 담을 수 없는 구간이면 여기서 알린다.
 */
export async function clipSelection({ view, actions }: EditorPart, cut: boolean): Promise<Clipped | string | null> {
	const clipped = view.writable || !cut ? clipChosen(view, cut, actions.unstored) : null;
	if (typeof clipped === 'string') actions.notify(clipped);
	if (!clipped || typeof clipped === 'string' || (cut && cutTooEarly(actions, clipped))) return null;
	try {
		await navigator.clipboard.writeText(clipped.text);
	} catch {
		return cut ? '클립보드에 담지 못해 슬라이드를 삭제하지 않았습니다.' : '클립보드에 담지 못했습니다.';
	}
	// 클립보드가 곧바로 답하면 명령을 고른 메뉴가 화면에는 아직 열려 있다. 닫힌 것을 그린 뒤에 다른 일을 시작했는지 본다.
	await tick();
	const now = actions.current();
	if (cut && (now.deck !== view.deck || !document.hasFocus() || !untouched(now, view) || !removeSelection({ view: now, actions }))) {
		const why = now.deck === view.deck ? '다른 작업을 해서' : '덱이 바뀌어';
		return { message: `슬라이드 ${view.chosen.length}장을 복사했습니다. 그사이 ${why} 삭제하지는 않았습니다.`, all: null };
	}
	return clipped;
}

/** 이어진 구간을 모두 고른다. 그사이 없어진 구간은 빠지고, 지금 구간이 그대로면 보던 멈춤점을 둔다. */
export function chooseAll(actions: EditorActions, ids: readonly string[]) {
	const { deck, segment } = actions.current();
	const rows = deck.segments.filter(({ id }) => ids.includes(id));
	const at = rows.find(({ id }) => id === segment?.id) ?? rows[0];
	if (at) actions.choose(ids, at.id === segment?.id ? undefined : { segment: at.id, beat: 0 }, true);
}

/** id는 집은 줄이고 ids는 함께 움직이는 묶음이다 */
export type MoveLift = { kind: 'move'; side?: 'before' | 'after'; id: string; ids: readonly string[]; revision: number };
export type Lift = { kind: 'insert'; id: string; revision: number } | MoveLift;
/**
 * 「만든 슬라이드」에서 집은 것. 끄는 동안 목록이 새로워져도 집은 때의 모습과 견주도록 슬라이드를 들고 간다. 원본 덱을 읽은 뒤에 넣으므로
 * drop이 아니라 insertSlide로 놓는다
 */
export type MadeLift = { kind: 'reuse'; id: string; slide: Slide; revision: number };

/** 고른 줄을 집으면 고른 것이 함께, 고르지 않은 줄을 집으면 그 하나만 움직인다. */
export const liftRow = ({ chosen, revision }: EditorView, id: string): MoveLift =>
	({ kind: 'move', id, ids: chosen.includes(id) ? chosen : [id], revision });

/** 가리킨 줄에 놓을 틈. 집은 줄보다 아래면 그 뒤, 위면 그 앞이다. 묶음 안을 가리키면 null이다. */
export function gapOver({ deck: { segments } }: EditorView, { id, ids }: MoveLift, index: number): number | null {
	const from = segments.findIndex((row) => row.id === id);
	const over = segments[index];
	return from < 0 || !over || ids.includes(over.id) ? null : index + (index > from ? 1 : 0);
}

/** 가리킨 줄에 놓을 때 묶음을 뺀 목록에서의 자리. */
export function landing(view: EditorView, lift: MoveLift, index: number) {
	const gap = gapOver(view, lift, index);
	return gap === null ? null : restIndex(view.deck.segments, lift.ids, gap);
}

type Shown = readonly { id: string }[];

/** 그 자리에서 step 쪽으로 처음 만나는, 검색에 가려지지 않았고 wanted에 맞는 줄. 더 없으면 null이다. */
function seek(segments: Shown, shown: Shown, from: number, step: number, wanted: (id: string) => boolean) {
	for (let index = from + step; segments[index]; index += step) {
		const id = segments[index]?.id ?? '';
		if (wanted(id) && shown.some((row) => row.id === id)) return index;
	}
	return null;
}

/** 묶음을 한 칸 옮길 때 넘어갈 줄. 더 없으면 -1이다. */
export function neighbor({ deck: { segments } }: EditorView, ids: readonly string[], step: number, shown: Shown = segments) {
	const moving = (row: { id: string }) => ids.includes(row.id);
	const edge = step < 0 ? segments.findIndex(moving) : segments.findLastIndex(moving);
	return seek(segments, shown, edge, step, (id) => !ids.includes(id)) ?? -1;
}

/** 집은 채 한 칸 움직일 줄. 함께 집은 다른 줄은 건너뛰고 집은 줄은 제자리로 친다. 더 없으면 null이다. */
export function nextStep(
	{ deck: { segments } }: EditorView, { id, ids }: MoveLift, from: number, step: number, shown: Shown = segments
) {
	return seek(segments, shown, from, step, (row) => row === id || !ids.includes(row));
}

/** 줄을 눌러 고를 것. 검색으로 가려진 구간은 넣지 않는다. anchor는 이어서 고를 때 처음 고른 구간이다. */
export function pickRow(
	{ chosen, segment }: EditorView, shown: readonly { id: string }[], id: string, anchor: string | null,
	by: 'one' | 'toggle' | 'range'
) {
	const ids = shown.map((row) => row.id);
	const kept = chosen.filter((row) => ids.includes(row));
	if (by === 'range') {
		const start = [anchor, segment?.id].find((row) => !!row && kept.includes(row)) ?? id;
		const [from, to] = [ids.indexOf(start), ids.indexOf(id)];
		return { ids: ids.slice(Math.min(from, to), Math.max(from, to) + 1), now: id, anchor: start };
	}
	if (by === 'one' || !kept.includes(id)) return { ids: by === 'one' ? [id] : [...kept, id], now: id, anchor: id };
	const rest = kept.filter((row) => row !== id);
	if (!rest.length) return { ids: kept, now: id, anchor: id };
	// 지금 구간을 뺐으면 가까운 고른 구간으로 간다
	const near = rest.find((row) => ids.indexOf(row) > ids.indexOf(id)) ?? rest.at(-1) ?? id;
	const now = segment && rest.includes(segment.id) ? segment.id : near;
	return { ids: rest, now, anchor: now };
}

export function drop({ view, actions }: EditorPart, lift: Lift, index: number, side?: 'before' | 'after') {
	if (!view.writable || lift.revision !== view.revision || !Number.isSafeInteger(index) || index < 0) return false;
	if (lift.kind === 'insert') {
		const op = sceneInsertion({ view, actions }, lift.id, index);
		return !!op && commitScene(actions, side ? { ...op, side } : op);
	}
	const gap = gapOver(view, lift, index);
	return gap !== null && dropInGap({ view, actions }, lift, gap);
}

/** 집은 것을 덱의 그 틈에 놓고 집은 구간으로 간다. 이어지지 않은 여러 구간도 차례를 지켜 모인다. */
export function dropInGap({ view, actions }: EditorPart, lift: MoveLift, gap: number) {
	if (!view.writable || lift.revision !== view.revision) return false;
	return actions.commit({ kind: 'move', ids: [...lift.ids], index: restIndex(view.deck.segments, lift.ids, gap), ...(lift.side && { side: lift.side }) }, { segment: lift.id, beat: 0 }, true);
}

/** 목록과 격자가 옮기기를 맡기는 말. 이어진 구간이 끊기면 LinkedMove가 먼저 묻는다 */
export type MoveRequest = {
	lift: MoveLift;
	/** 그 덱에서 이 구간들이 갈 틈. 함께 옮길 구간이 늘거나 확정할 때 다시 센다. 갈 자리가 없으면 null이다 */
	gapOf(ids: readonly string[], now: EditorView): number | null;
	/** 옮긴 구간이다. 옮기지 않았으면 null이다 */
	done(ids: readonly string[] | null): void;
	/** 묻는 창을 닫은 뒤 초점을 되돌린다 */
	back(): void;
};

/** 집은 것을 position에 놓으면 이 줄의 앞과 뒤 가운데 어디에 들어가는지. 삽입선을 그을 줄이 아니면 null이다. */
export function dropMark(lift: Lift | MadeLift, position: number | null, row: Row, shown: readonly Row[], rows: readonly Row[]): 'before' | 'after' | null {
	if (position === null) return null;
	if (lift.kind !== 'move') {
		if (row.index === position) return 'before';
		return row.index + 1 === position && !shown.some(({ index }) => index === position) ? 'after' : null;
	}
	if (row.index !== position || lift.ids.includes(row.id)) return null;
	return rows.findIndex(({ id }) => id === lift.id) < position ? 'after' : 'before';
}

/** 구간 이동의 목적지는 뺀 뒤의 차례다. 새 장면은 가리킨 구간의 위·아래 중 가까운 틈에 넣는다. */
export function destination(lift: Lift | MadeLift, node: HTMLElement, point: { x: number; y: number }): number | null {
	const { left, right, top, bottom } = node.getBoundingClientRect();
	if (point.x < left || point.x >= right || point.y < top || point.y >= bottom) return null;
	for (const element of node.querySelectorAll<HTMLElement>('[data-segment-index]')) {
		const rect = element.getBoundingClientRect();
		if (point.y < rect.top || point.y >= rect.bottom) continue;
		const index = Number(element.dataset.segmentIndex);
		return lift.kind !== 'move' && point.y >= (rect.top + rect.bottom) / 2 ? index + 1 : index;
	}
	return lift.kind !== 'move' && node.hasAttribute('data-empty') ? 0 : null;
}

/** stale은 밖에서 덱이나 장면이 바뀌어 읽지 못한 것이다 */
export type Pictures = { state: 'loading' | 'saving' } | { state: 'failed'; stale?: true } | { state: 'ready'; url(index: number): string };

/** 그림과 정지 자리의 답이 밖에서 덱이나 장면이 바뀌었다는(409) 것이나 덱이 지워졌다는(404) 것인지 */
export const isStale = ({ status }: Response): boolean => status === 409 || status === 404;

/** 저장 중에는 서버의 같은 번호가 다른 구간일 수 있다. 세대와 덱 판을 대조하고 촬영 입력까지 고정한다. 지난 판은 바뀌지 않아 커밋만 적는다. */
export async function readPictures(
	view: EditorView, count: number, signal: AbortSignal, request: typeof fetch = fetch
): Promise<Pictures> {
	const { savedTag, deck, generation, workspace, peek } = view;
	if (!savedTag && !peek) return { state: 'saving' };
	const api = deckUrl({ id: deck.id, ...(workspace === undefined ? {} : { workspace }) });
	const failed = { state: 'failed' } as const;
	const stale = { state: 'failed', stale: true } as const;
	if (!api) return failed;
	const path = api.slice('/api'.length);
	const query = '?generation=' + encodeURIComponent(generation.id) + (peek ? '&at=' + peek.commit : '');
	const options = { signal, cache: 'no-store' } as const;
	try {
		const response = await request(path + '/stops' + query, options);
		if (isStale(response)) return stale;
		const input = response.ok ? readPositions(await response.json(), generation.id, count) : null;
		if (signal.aborted) return failed;
		const ready = { state: 'ready', url: (index: number) => path + '/thumbnails/' + index + query + '&comparison=' + input } as const;
		if (peek) return input ? ready : failed;
		// 정지 자리를 읽지 못하거나 그 수가 다른 것도 밖에서 덱이 바뀐 까닭일 수 있어 판부터 본다
		const file = await request(api, options);
		if (isStale(file) || (file.ok && file.headers.get('etag') !== savedTag)) return stale;
		if (!file.ok || !input) return failed;
		const opened = openDeckText({ id: deck.id, text: await file.text() }, generation.sceneMetas);
		if (signal.aborted || !opened.ok || formatDeck(opened.deck) !== formatDeck(deck)) return failed;
		return ready;
	} catch {
		return failed;
	}
}

export type SectionDrop = { gap: number; side: 'before' | 'after'; header?: number; edge?: 'before' | 'after' };

/** 머리줄의 위는 앞 구역 끝, 아래는 이 구역 처음이다. 접혔으면 머리줄 전체가 그 구역 끝이다. */
export function sectionDestination(list: HTMLElement, point: { x: number; y: number }, deck: DeckJson, ids: readonly string[]): SectionDrop | null {
	const spot = pointedSection(list, point);
	if (!spot || !ids.length) return spot;
	const index = spot.gap - (spot.side === 'after' ? 1 : 0);
	const over = deck.segments[index];
	if (spot.header === undefined && over && ids.includes(over.id)) return null;
	return unchangedDrop(deck, ids, spot.gap, spot.side) ? null : spot;
}

function pointedSection(list: HTMLElement, { x, y }: { x: number; y: number }): SectionDrop | null {
	const box = list.getBoundingClientRect();
	if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) return null;
	for (const element of list.querySelectorAll<HTMLElement>('[data-segment-index], [data-section-first]')) {
		const { top, bottom } = element.getBoundingClientRect();
		if (y < top || y >= bottom) continue;
		const below = y > (top + bottom) / 2;
		if (element.dataset.sectionFirst !== undefined) {
			const header = Number(element.dataset.sectionFirst);
			if (element.dataset.foldEnd) return { gap: Number(element.dataset.foldEnd), side: 'after', header, edge: 'after' };
			return { gap: header, side: below ? 'before' : 'after', header, edge: below ? 'after' : 'before' };
		}
		return { gap: Number(element.dataset.segmentIndex) + (below ? 1 : 0), side: below ? 'after' : 'before' };
	}
	return null;
}
