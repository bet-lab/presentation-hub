import { roleFont } from './deck-type.client.ts';
import { leavesView } from './deck-merge.client.ts';
import type { AdjustPlace } from './edit.client.ts';
import type { EditorActions, EditorView } from './editor.client.ts';
import { commitSpread, elementPoint, spreadEdit } from './element-summary.client.ts';
import { dragTo, movePatch, type Drag, type Guides, type Move } from './element-drag.client.ts';
import {
	elementMessage, isAbout, readElementState, type BoxJson, type ColumnsJson, type ElementActJson, type PickedJson, type PlaceJson
} from './element-tool.wire.ts';
import { hitBox, shownBoxes } from './free-layout.client.ts';
import type { AdjustJson, DeckJson } from './format.wire.ts';
import { propAt, stepsOf, submit, textField } from './inspector.client.ts';
import { patchAdjust, patchList, type AdjustPatch } from './overlay.client.ts';
import type { PreviewResultJson } from './preview.client.ts';
import { lookOwner } from './take-view.client.ts';
import { nearestWeight, type ThemeFonts } from './theme-fonts.client.ts';

// 무대에서 고른 요소의 상태. 무대 위의 층(ElementLayer)과 속성 칸(ElementPanel, ColumnPanel, AdjustList)이 함께 쓴다.
// 끌거나 적는 동안은 무대에만 걸어 보고, 저장은 놓거나 칸을 떠날 때 한 번이다. 그사이 덱이 바깥에서 바뀌면 걸어 본 값을 걷는다.

type Point = { x: number; y: number };
/** 값을 적을 곳: 고른 글(「이 칸의 글 모두」면 그 칸), 고른 요소 하나, 단 묶음 */
type Target = 'letters' | 'own' | 'columns';
/** 그림이 바뀌어도 따라갈 요소. size는 고른 때 그 목록의 항목 수다 */
type Wanted = { place: PlaceJson; list: string | null; size: number | null };
type Hold = { drag: Drag; by: Point; patch: AdjustPatch | null };

/** 무대가 답하지 않으면 고르기를 그만둘 때까지의 시간 */
const WAIT_MS = 2000;
const HOVER_MS = 300;
/** 이 안에 이어 누른 화살표는 편집 한 단계다 */
const NUDGE_MS = 600;
const LETTERS = ['font', 'size', 'weight', 'align'] as const;
const LABEL = { font: '글꼴', size: '크기', weight: '굵기', align: '정렬' };
const NO_LETTERS = { font: null, size: null, weight: null, align: null } as const;
const NO_GUIDES: Guides = { x: null, y: null };
const NO_MOVE: Move = [0, 0];
const MOVED = '요소를 다시 확인하는 중입니다. 잠시 뒤에 다시 시도하세요.';
const AWAY = '멈춘 장면으로 돌아오면 고칠 수 있습니다.';

// 플레이어 문서가 그대로인 채 편집기만 다시 연결돼도 번호를 되감지 않는다.
let serial = 0;

const isSame = (a: AdjustPlace, b: AdjustPlace): boolean => a.at === b.at && a.text === b.text && a.tag === b.tag && a.of === b.of;
/** 자리만 남긴다. 무대는 값이 undefined인 칸도 적힌 것으로 보고 거절하므로 없는 칸은 싣지 않는다 */
const placeOnly = ({ at, text, tag, of }: AdjustPlace): PlaceJson =>
	({ at, ...(text !== undefined && { text }), ...(tag !== undefined && { tag }), ...(of !== undefined && { of }) });
const find = (list: readonly AdjustJson[] | undefined, place: AdjustPlace | null) => place ? list?.find((item) => isSame(item, place)) : undefined;
const hasLetters = (item: AdjustJson | undefined): boolean => LETTERS.some((key) => item?.[key] !== undefined);

function lengthOf({ segment }: EditorView, at: string | null): number | null {
	const path = at === null ? null : stepsOf(at);
	const value = path && segment && propAt(segment.props, path);
	return Array.isArray(value) ? value.length : null;
}

/** 「이 칸의 글 모두」로 시작하는지. 이미 적힌 값이 있으면 그쪽이고, 없으면 같은 칸의 다른 글이 함께 보이지 않을 때다 */
export function startsWithList({ list, own, all }: PickedJson, adjust: readonly AdjustJson[]): boolean {
	if (!list || hasLetters(adjust[own ?? -1])) return false;
	return hasLetters(adjust[all ?? -1]) || list.shown === 0;
}

export function createElementTool(actions: EditorActions, selectBox?: (index: number) => void) {
	/** 원본이 나중에 바뀌거나 사라져도 복사한 때의 값만 쓴다. */
	let format = $state.raw<{
		owner: string; place: PlaceJson; patch: AdjustPatch; missingFont: boolean; fonts: ThemeFonts | null; theme: string;
	} | null>(null);
	let view = $state.raw<EditorView | null>(null);
	let picked = $state.raw<PickedJson | null>(null);
	/** 무대나 고친 글 목록에서 요소를 새로 고른 횟수. 그림이 바뀌어 같은 요소를 다시 찾은 것은 세지 않는다 */
	let picks = $state(0);
	let columns = $state.raw<ColumnsJson | null>(null);
	let hover = $state.raw<BoxJson | null>(null);
	/** 걸어 본 뒤의 상자. 저장한 뒤에는 새 그림에서 다시 잴 때까지 남긴다 */
	let live = $state.raw<BoxJson | null>(null);
	let guides = $state.raw<Guides>(NO_GUIDES);
	let split = $state<number | null>(null);
	let whole = $state(false);
	let choosing = $state(false);
	let paused = $state(true);
	/** 구간으로 들어오는 전환을 보고 있다. 무대는 멈춤점의 그림에서만 요소를 답한다 */
	let inTransition = $state(false);
	/** 전환을 보는 동안 덱이 바뀌었다. 멈춤점의 그림에서만 요소를 다시 찾으므로 기다려도 풀리지 않는다 */
	let isAway = $state(false);
	let dragging = $state(false);
	/** 걸어 본 값을 바깥 변경이 끊은 횟수. 적던 칸이 이 수로 다시 열려 덱의 값으로 돌아간다 */
	let breaks = $state(0);
	/** 고른 요소와 단 묶음의 항목이 덱에 적힌 자리. 무대가 찾은 항목은 고른 자리와 다른 꼴일 수 있다 */
	let linkPlace = $state.raw<AdjustPlace | null>(null);
	let ownPlace = $state.raw<AdjustPlace | null>(null);
	let columnPlace = $state.raw<AdjustPlace | null>(null);
	const adjust = $derived(view?.segment?.adjust ?? []);
	const own = $derived(find(adjust, ownPlace));
	const list = $derived(picked?.list?.at);
	const all = $derived(list === undefined ? undefined : adjust.find((item) => item.at === list && item.text === undefined));
	/** 고른 글에 옮긴 자리가 없으면 칸 전체에 적힌 자리에 놓인다 */
	const base = $derived<Move>(all?.move ?? NO_MOVE);
	const move = $derived<Move>(own?.move ?? base);
	const editable = $derived(!!view?.writable && !paused);
	/** 자유 배치에서 상자 도구가 고른 글 상자의 칸. 무대는 그 칸을 그린 상자의 자리로 답할 수 있어 wanted와 따로 둔다 */
	let boxAt = $state<string | null>(null);
	/** 고른 글을 고치는 속성의 칸. 없으면 null이다 */
	const field = $derived(view && picked ? textField(view, boxAt === null ? picked.place : { at: boxAt }) : null);
	/** 글을 고치러 갈 칸. 속성이 그 칸을 찾아간 뒤 비운다 */
	let goal = $state.raw<{ readonly at: string } | null>(null);
	/** 글을 고치러 간 횟수 */
	let trips = $state(0);

	let frame: HTMLIFrameElement | null = null;
	let picture = $state.raw<PreviewResultJson | null>(null);
	/** 답을 받은 때의 덱이나 그 뒤에 이 도구가 저장한 덱. 지금 덱이 이것이 아니면 다시 고를 때까지 값을 쓰지 않는다 */
	let trusted: DeckJson | null = null;
	let wanted: Wanted | null = null;
	/** 답이 오면 그 글을 고치러 간다 */
	let writing = false;
	/** 답을 받기 전에 그림이 바뀌면 새 그림에서 다시 할 일 */
	let intent: Point | 'up' | 'next-text' | null = null;
	/** 찾지 못했을 때 이어서 찾아볼 자리 */
	let others: PlaceJson[] = [];
	let again = false;
	let asked = $state(0);
	let hoverAsked = 0;
	let hoverNext: Point | null = null;
	let tried = 0;
	/** 덱의 값 대신 무대에 걸어 볼 목록과, 그것이 지금 무대에 걸려 있는지 */
	let attempt: AdjustJson[] | null = null;
	let worn = false;
	let ticking = 0;
	let hold: Hold | null = null;
	let nudging: { timer: ReturnType<typeof setTimeout>; done(): void } | null = null;
	let askTimer: ReturnType<typeof setTimeout> | undefined;
	let hoverTimer: ReturnType<typeof setTimeout> | undefined;

	const isFree = () => view?.segment?.scene === 'free-layout';
	function send(act: ElementActJson): number {
		const host = frame?.ownerDocument.defaultView;
		if (!picture || !host) return 0;
		frame?.contentWindow?.postMessage(elementMessage(picture, ++serial, act), host.location.origin);
		return serial;
	}

	// ---------- 고르기 ----------

	function ask(act: ElementActJson) {
		clearTimeout(askTimer);
		asked = send(act);
		// 무대가 읽지 못하는 자리에는 답이 없다
		if (asked) askTimer = setTimeout(() => answered(null), WAIT_MS);
	}
	function forget() {
		picked = live = wanted = ownPlace = linkPlace = null;
		whole = false;
		others = [];
	}
	/** grid가 없으면 답을 받지 못한 것이다. 고르기만 그만두고 단 묶음은 둔다 */
	function answered(next: PickedJson | null, grid?: ColumnsJson | null) {
		clearTimeout(askTimer);
		asked = 0;
		const other = next ? undefined : others.shift();
		if (other) {
			ask({ act: 'look', place: other });
			return;
		}
		const paste = format && choosing;
		const climb = again && intent === 'up';
		const same = !!next && !!picked && (again || isSame(next.place, picked.place));
		if (next && !again) picks++;
		others = [];
		again = choosing = false;
		intent = null;
		trusted = view?.deck ?? null;
		if (grid !== undefined) {
			columns = grid;
			columnPlace = adjust[grid?.own ?? -1] ?? null;
		}
		if (!next || !view) forget();
		else {
			if (!same) whole = startsWithList(next, adjust);
			else if (!next.list) whole = false;
			picked = next;
			live = null;
			linkPlace = view.segment?.links?.[next.link ?? -1] ?? null;
			ownPlace = adjust[next.own ?? -1] ?? null;
			wanted = { place: next.place, list: next.list?.at ?? null, size: lengthOf(view, next.list?.at ?? null) };
			if (paste && next.letters) applyFormat();
			else if (climb) up();
			else if (writing) go();
		}
		writing = false;
		if (attempt && !worn && !asked) wear();
	}
	/** 새 그림에서는 무대가 고른 것을 잊는다. 하려던 일이 있으면 그것을 하고, 아니면 같은 요소를 다시 고른다 */
	function look() {
		if (intent === 'next-text') {
			if (isFree()) pickTextBox();
			else ask({ act: 'next-text' });
			return;
		}
		if (intent && intent !== 'up') {
			ask({ act: 'pick', x: intent.x, y: intent.y });
			return;
		}
		others = [];
		again = !!picked;
		// 앞 멈춤점에는 없던 상자도 다시 찾는다
		if (!format && boxAt !== null) wanted ??= { place: { at: boxAt }, list: null, size: null };
		if (wanted && view) {
			const { place, list, size } = wanted;
			// 내용 칸에서 그 글을 적는 동안과 고친 뒤에는 적어 둔 글이 낡는다. 목록의 길이가 그대로면 그 번호가 같은 글이다
			if (place.text !== undefined && lengthOf(view, list) === size) others.push(placeOnly({ ...place, text: undefined }));
			// 멈춤점마다 차례로 서는 글은 지금 보이는 글이 이어받는다
			if (whole && list !== null) others.push({ at: list });
		}
		ask({ act: 'look', place: wanted?.place ?? null });
	}
	/** 누른 자리의 요소를 고른다. 무대는 같은 요소를 다시 누르면 위 묶음으로 올라간다. fresh면 앞의 누르기를 먼저 잊게 한다 */
	function pick(at: Point, fresh = false) {
		// 다시 그리는 중이면 새 그림에서 묻는다. 무대가 그리지 못했으면 물을 그림이 오지 않는다
		writing = false;
		if (paused || inTransition || !(picture ?? view?.preview?.pending)) return;
		if (isFree()) return pickTextBox(at);
		settle();
		choosing = true;
		intent = at;
		others = [];
		again = false;
		if (!picture) return;
		if (fresh || format) send({ act: 'look', place: null });
		ask({ act: 'pick', x: at.x, y: at.y });
	}
	/** 그 칸으로 간다. 자유 배치에서는 상자 도구가 두 번 누른 글 상자의 칸을 준다 */
	function go(at = field) {
		if (!editable || at === null) return;
		goal = { at };
		trips++;
	}
	/** 글을 고치는 칸으로 간다. 자리를 주면 그 자리의 글이고, 앞의 누르기가 묶음으로 올라갔어도 글부터 다시 고른다 */
	function write(at?: Point) {
		if (at) {
			pick(at, true);
			writing = choosing;
			return;
		}
		// 목록 칸에서 다른 항목을 열어 두었어도 이 글의 항목으로 돌아오게 새로 고른 것으로 센다
		if (editable && field !== null) picks++;
		go();
	}
	function up() {
		writing = false;
		if (inTransition) return;
		settle();
		intent = 'up';
		others = [];
		again = false;
		if (picture) ask({ act: 'up' });
	}
	/** 덱에 적힌 항목의 요소를 고른다 */
	function choose(place: AdjustPlace) {
		if (!isFree()) seek(place);
	}
	/** 요소를 찾아 잰다. 자유 배치의 상자도 잰다 */
	function seek(place: AdjustPlace) {
		if (paused) return;
		forget();
		wanted = { place: placeOnly(place), list: null, size: null };
		intent = null;
		if (picture) look();
	}
	function clear() {
		writing = false;
		settle();
		forget();
		intent = null;
		choosing = false;
		if (picture) look();
	}

	/** 답을 받을 때마다 마지막에 가리킨 자리 하나만 묻는다 */
	function point() {
		clearTimeout(hoverTimer);
		hoverAsked = 0;
		const next = hoverNext;
		hoverNext = null;
		if (next && !dragging && !paused && !isFree()) hoverAsked = send({ act: 'hover', x: next.x, y: next.y });
		if (hoverAsked) hoverTimer = setTimeout(point, HOVER_MS);
	}
	function leave() {
		clearTimeout(hoverTimer);
		hoverNext = hover = null;
		hoverAsked = 0;
	}

	function receive(event: MessageEvent<unknown>) {
		if (!frame || !event.source || event.source !== frame.contentWindow || event.origin !== frame.ownerDocument.defaultView?.location.origin) return;
		const reply = readElementState(event.data);
		if (!reply || !picture || !isAbout(reply, picture)) return;
		if (reply.act === 'hover') {
			if (reply.serial !== hoverAsked) return;
			hover = reply.over;
			point();
		} else if (reply.act === 'try') {
			if (reply.serial === tried && worn) live = reply.box;
		} else if (reply.serial === asked) answered(reply.picked, reply.columns);
	}

	// ---------- 걸어 보기와 저장 ----------

	function wear() {
		ticking = 0;
		tried = send({ act: 'try', adjust: attempt });
		worn = attempt !== null && tried > 0;
	}
	/** 걸어 본 값을 걷고 덱의 값으로 돌아온다 */
	function cancel() {
		cancelAnimationFrame(ticking);
		attempt = null;
		if (worn) wear();
		ticking = 0;
		live = null;
	}
	/** 고른 요소와 단의 값을 지금 쓸 수 없는 까닭. 쓸 수 있으면 빈 글이다. 값을 읽어 덱에 적는 일은 모두 이 검사를 먼저 지난다 */
	function refusal(): string {
		if (!editable) return MOVED;
		if (actions.current().deck === trusted) return '';
		return inTransition ? AWAY : MOVED;
	}
	/** 지금 덱에서 그 자리에 얹은 목록 */
	function patched(to: Target, patch: AdjustPatch): AdjustJson[] | null | undefined {
		const { segment } = actions.current();
		if (!segment) return undefined;
		const items = segment.adjust;
		const index = (place: AdjustPlace | null): number | null => {
			const item = find(items, place);
			return item && items ? items.indexOf(item) : null;
		};
		if (to === 'columns') return columns ? patchAdjust(items, { place: columns.place, index: index(columnPlace) }, patch) : undefined;
		if (!picked) return undefined;
		if (to === 'letters' && whole && picked.list) return patchList(items, picked.list.at, patch);
		return patchAdjust(items, { place: picked.place, index: index(ownPlace) }, patch);
	}
	function save(next: AdjustJson[] | null): string {
		const now = actions.current();
		if (!now.segment) return MOVED;
		// 바꾼 것이 없으면 걸어 본 것만 걷는다
		const issue = JSON.stringify(next) === JSON.stringify(now.segment.adjust ?? null) ? '' :
			submit({ view: now, actions }, { kind: 'setAdjust', id: now.segment.id, adjust: next });
		const { deck } = actions.current();
		const isKnown = now.deck === trusted;
		if (deck === now.deck) cancel();
		else {
			// 걸어 본 값을 걷지 않고 새 그림을 기다린다. 먼저 걷으면 옛 자리로 한 번 튄다
			cancelAnimationFrame(ticking);
			ticking = 0;
			attempt = null;
			worn = false;
			trusted = isKnown ? deck : null;
		}
		return issue;
	}
	/** 값을 얹는다. preview면 무대에만 걸어 본다 */
	function change(to: Target, patch: AdjustPatch, preview = false): string {
		const refused = refusal();
		if (refused) return refused;
		const next = patched(to, patch);
		if (next === undefined) return MOVED;
		if (preview) {
			attempt = next ?? [];
			ticking ||= requestAnimationFrame(wear);
			return '';
		}
		const issue = save(next);
		if (!issue && to === 'columns') columnPlace = columns?.place ?? null;
		else if (!issue && (to === 'own' || !whole)) ownPlace = picked?.place ?? null;
		return issue;
	}
	/** 목록과 상위 요소도 한 글에 값을 걸 수 있다. 무대에서 덮은 차례를 따른다. */
	function letterItems(element: PickedJson) {
		const indices = element.letterItems ?? [element.all, element.own];
		return indices.flatMap((index) => index !== null && adjust[index] ? [adjust[index]] : []);
	}
	/** 계산된 크기와 굵기는 고정하지 않는다. 글꼴은 테마의 역할을 가릴 수 있으면 역할로 옮긴다. */
	function copyFormat(fonts: ThemeFonts | null = null): string {
		settle();
		const refused = refusal();
		if (refused || !view?.segment || !picked?.letters || inTransition) return refused || MOVED;
		const items = letterItems(picked);
		const font = items.findLast((one) => one.font !== undefined);
		const index = font ? adjust.indexOf(font) : -1;
		const segment = view.deck.segments.indexOf(view.segment);
		format = {
			owner: lookOwner(view.segment), place: picked.place, fonts, theme: view.deck.theme,
			patch: {
				font: font?.font ?? picked.letters.scene.role ?? null,
				size: items.findLast((one) => one.size !== undefined)?.size ?? null,
				weight: items.findLast((one) => one.weight !== undefined)?.weight ?? null,
				align: items.findLast((one) => one.align !== undefined)?.align ?? null
			},
			missingFont: view.missing?.some((one) => one.segment === segment && one.item === index && one.font !== null) ?? false
		};
		clear();
		frame?.parentElement?.querySelector<HTMLElement>('[data-slot="covered-frame-cover"]')?.focus();
		return '';
	}
	function cancelFormat() {
		format = null;
		intent = null;
		if (isFree()) {
			boxAt = null;
			clear();
		}
	}
	/** 자유 배치의 무대는 좌표 대신 상자 번호로만 묻는다. */
	function pickTextBox(at?: Point) {
		intent = null;
		if (!format || !view?.segment || !picture) return;
		const boxes = shownBoxes(view.segment, picture.progress);
		const words = boxes.filter(({ box }) => box.kind === 'text').reverse();
		const current = words.findIndex(({ index }) => boxAt === '/boxes/' + index + '/text');
		const hit = at ? hitBox(boxes, at, null, 0) : words[current + 1] ?? words[0];
		if (!hit || !words.some(({ index }) => index === hit.index)) return;
		boxAt = '/boxes/' + hit.index + '/text';
		choosing = !!at;
		again = false;
		others = [];
		ask({ act: 'look', place: { at: boxAt } });
	}
	function nextText() {
		if (paused || inTransition || !(picture ?? view?.preview?.pending)) return;
		settle();
		others = [];
		again = choosing = writing = false;
		intent = 'next-text';
		if (picture) look();
	}
	function applyFormat() {
		if (!format || !picked?.letters || asked || inTransition) return;
		const { owner, place, patch, missingFont, fonts, theme } = format;
		const now = actions.current();
		if (!view || now.segment !== view.segment || now.deck !== view.deck || refusal()) return actions.notify(MOVED);
		if (lookOwner(now.segment) === owner && isSame(place, picked.place)) return cancelFormat();
		const skipped: string[] = [];
		const values = { ...patch };
		if (!picked.aligns) {
			if (patch.align) skipped.push('정렬');
			delete values.align;
		}
		if (missingFont) {
			skipped.push('글꼴');
			delete values.font;
		}
		const { without, now: shown } = picked.letters;
		const items = letterItems(picked);
		const inherited = items.filter((item) => item !== own);
		// 새 항목은 같은 순위의 맨 뒤에 붙지만, 자식 차례로 찾은 항목은 칸의 자리보다 항상 나중에 걸린다.
		const above = own ? items.slice(items.indexOf(own) + 1) :
			picked.place.at.startsWith('/') ? items.filter((item) => !item.at.startsWith('/')) : [];
		const kept = LETTERS.filter((key) => {
			if (values[key] === undefined) return false;
			if (!above.some((item) => item[key] !== undefined)) return values[key] === null && inherited.some((item) => item[key] !== undefined);
			// 상위 요소가 덮을 값은 대상에 따로 적어 둔 값까지 바꾸지 않는다.
			delete values[key];
			return true;
		});
		if (values.font && values.font === without.role && values.font !== own?.font) values.font = null;
		if (values.weight) {
			if (!fonts || theme !== now.deck.theme) {
				skipped.push('굵기');
				delete values.weight;
			} else {
				const name = values.font === undefined ? shown.family : without.family;
				const family = values.font ? roleFont(fonts, 'body', values.font).family : fonts.families.find((one) => one.name === name);
				if (family) values.weight = nearestWeight(family, values.weight);
				// 패널에서 고를 때처럼 기본값과 같은 굵기는 따로 적지 않는다.
				if (values.weight === without.weight) values.weight = null;
			}
		}
		// 「이 칸의 글 모두」가 기본인 목록에서도 한 글에만 건다.
		whole = false;
		const issue = change('own', values);
		if (issue) return actions.notify(issue);
		format = null;
		if (boxAt) selectBox?.(Number(boxAt.split('/')[2]));
		const notices = [];
		if (skipped.length) notices.push(skipped.join('·') + (skipped.at(-1) === '굵기' ? '는' : '은') + ' 적용할 수 없어 제외했습니다.');
		if (kept.length) {
			// 목록 전체와 상위 요소에 모두 적힌 값은 나중에 걸린 쪽이 화면에 남는다.
			const inList = (key: keyof typeof LABEL) => all !== undefined && inherited.findLast((item) => item[key] !== undefined) === all;
			const left = [['목록 전체', kept.filter(inList)], ['상위 요소', kept.filter((key) => !inList(key))]] as const;
			notices.push(left.filter(([, keys]) => keys.length)
				.map(([scope, keys]) => scope + '의 ' + keys.map((key) => LABEL[key]).join('·')).join(', ') + ' 설정은 남습니다.');
		}
		if (notices.length) actions.notify(notices.join(' '));
	}
	function resetFormat(): string {
		settle();
		return change('letters', NO_LETTERS);
	}

	/** 고른 요소의 값을 모두 지운다. 「이 칸의 글 모두」면 칸 전체의 값도 지운다 */
	function reset(): string {
		settle();
		const refused = refusal();
		if (refused) return refused;
		const { segment } = actions.current();
		if (!segment || !picked) return MOVED;
		const at = whole ? picked.list?.at : undefined;
		const item = find(segment.adjust, ownPlace);
		let next = segment.adjust?.filter((one) => one !== item) ?? [];
		if (at !== undefined) next = (patchList(next, at, NO_LETTERS) ?? []).filter((one) => one.at !== at || one.text !== undefined);
		return save(next.length ? next : null);
	}

	/** 고른 요소의 값을 같은 장면의 다른 구간에도 적는다. 값이 없는 요소면 그 구간들에서도 지운다. 하지 못했으면 까닭을 낸다 */
	function spread(): { readonly count: number; readonly cleared: boolean } | string {
		settle();
		const refused = refusal();
		if (refused) return refused;
		const now = actions.current();
		const items = now.segment?.adjust;
		const op = picked && spreadEdit(now, picked, whole, {
			own: find(items, ownPlace), all: items?.find((item) => item.at === list && item.text === undefined)
		});
		if (!op) return MOVED;
		const count = commitSpread({ view: now, actions }, op);
		if (typeof count === 'string') return count;
		// 다른 구간만 바뀌었으므로 고른 요소는 그대로다
		trusted = actions.current().deck;
		return { count, cleared: op.items.every(({ values }) => !values) };
	}

	/** 덱에 적힌 항목 하나를 지운다. 고른 요소의 것이 아니어도 된다 */
	function remove(place: AdjustPlace): string {
		settle();
		const items = actions.current().segment?.adjust;
		const item = find(items, place);
		if (!editable || !items || !item) return MOVED;
		const next = items.filter((one) => one !== item);
		return save(next.length ? next : null);
	}

	// ---------- 끌기와 화살표 ----------

	function release() {
		clearTimeout(nudging?.timer);
		nudging?.done();
		nudging = hold = null;
		dragging = false;
		guides = NO_GUIDES;
		split = null;
	}
	/** 끌기를 시작한다. 고른 요소를 아직 재는 중이거나 옮겨지지 않는 요소면 거짓이다 */
	function grab(kind: Drag['kind'], near: number): boolean {
		if (format || hold || refusal() || !picture || asked || isFree()) return false;
		let drag: Drag | null;
		if (kind === 'columns') drag = columns && { kind, from: columns, near };
		else if (kind === 'width') drag = picked?.width ? { kind, from: picked, near } : null;
		else drag = picked?.shift ? { kind, from: picked, move, base, near } : null;
		if (!drag) return false;
		hold = { drag, by: { x: 0, y: 0 }, patch: null };
		dragging = true;
		leave();
		return true;
	}
	function drag(by: Point, straight = false) {
		if (!hold) return;
		const next = dragTo(hold.drag, by, straight);
		hold.by = by;
		hold.patch = next.patch;
		({ guides, split } = next);
		change(hold.drag.kind === 'columns' ? 'columns' : 'own', next.patch, true);
	}
	/** 손을 놓는다. keep이면 저장하고 아니면 걷는다 */
	function drop(keep: boolean) {
		const last = hold;
		release();
		if (!last) return;
		if (!keep || !last.patch) return cancel();
		const issue = change(last.drag.kind === 'columns' ? 'columns' : 'own', last.patch);
		if (issue) actions.notify(issue);
	}
	function nudge(kind: Drag['kind'], x: number, y: number) {
		if (nudging && hold?.drag.kind !== kind) settle();
		if (!nudging) {
			if (!grab(kind, 0)) return;
			nudging = { timer: setTimeout(settle, NUDGE_MS), done: actions.draft() };
		}
		clearTimeout(nudging.timer);
		nudging.timer = setTimeout(settle, NUDGE_MS);
		if (hold) drag({ x: hold.by.x + x, y: hold.by.y + y });
	}
	/** 모으던 화살표를 저장한다. 다른 키나 누르기가 뜻을 갖기 전에 부른다 */
	function settle() {
		if (nudging) drop(true);
	}

	// ---------- 바깥에서 온 변화 ----------

	/** 편집기의 새 상태를 받는다. stopped는 핀을 찍거나 장면을 만지거나 시간축을 훑는 중이고, box는 자유 배치에서 고른 상자다 */
	function sync(next: EditorView, stopped: boolean, box: number | null = null) {
		const last = view;
		const { segment, target, preview } = next;
		const result = preview?.result;
		inTransition = !!target && 't' in target;
		const drawn = !stopped && !inTransition && result && segment && target?.segment === segment.id &&
			result.generation === next.generation.id && result.segment === segment.id ? result : null;
		const redrawn = !drawn || !picture ? drawn !== picture : !isAbout({ ...drawn, batch: drawn.layout.batch }, picture);
		const elsewhere = last?.segment?.id !== segment?.id || last?.workspace !== next.workspace || last?.deck.id !== next.deck.id;
		// 다른 곳의 편집을 얹었어도 지금 구간이 그대로라 다시 그리지 않으면 잰 값과 끌던 손을 이어 간다.
		if (last && last.deck === trusted && last.deck !== next.deck && last.revision === next.revision && !elsewhere && !redrawn &&
			leavesView(last.deck, next.deck, segment?.id ?? null)) trusted = next.deck;
		const foreign = !!last && last.deck !== next.deck && next.deck !== trusted;
		if (format && (!next.writable || last?.workspace !== next.workspace || last?.deck.id !== next.deck.id)) cancelFormat();
		// 누른 뒤 대상이 바뀌면 같은 좌표에 새로 온 다른 글에 적용하지 않는다.
		if (format && foreign) {
			forget();
			boxAt = null;
			clearTimeout(askTimer);
			asked = 0;
		}
		if (format && (foreign || (redrawn && isFree())) && choosing) {
			choosing = false;
			intent = null;
		}
		const isBroken = (hold || attempt) && (elsewhere || foreign || stopped || !next.writable);
		if (isBroken || (hold && redrawn)) {
			release();
			cancel();
		}
		if (isBroken) breaks++;
		// 새 그림을 그리면 무대가 걸어 둔 것을 걷는다. 적던 값은 다시 고른 뒤에 다시 건다
		if (redrawn) worn = false;
		view = next;
		paused = stopped;
		isAway = inTransition && next.deck !== trusted;
		if (elsewhere) {
			forget();
			columns = columnPlace = boxAt = null;
		}
		if (elsewhere || inTransition || preview?.error) {
			writing = false;
			intent = null;
			choosing = false;
		}
		const followed = !format && segment?.scene === 'free-layout' && follow(segment.props.boxes, box);
		if (!redrawn && !followed) return;
		picture = drawn;
		clearTimeout(askTimer);
		asked = 0;
		leave();
		if (picture) look();
	}
	/** 자유 배치에서는 상자 도구가 고른 글과 그림을 따라간다. 다른 것을 골랐으면 참이다 */
	function follow(boxes: unknown, box: number | null): boolean {
		const item: unknown = Array.isArray(boxes) && box !== null ? boxes[box] : null;
		const kind = item && typeof item === 'object' && 'kind' in item ? item.kind : null;
		const at = kind === 'text' ? `/boxes/${box}/text` : kind === 'image' ? `/boxes/${box}` : null;
		if (boxAt === at) return false;
		boxAt = at;
		forget();
		return true;
	}

	return {
		get picked() { return picked; },
		get link() { return view?.segment?.links?.find(item => linkPlace && isSame(item, linkPlace)); },
		get copying() { return format !== null; },
		get hasFormat() {
			return whole && list ? hasLetters(all) || adjust.some((item) => item.at.startsWith(list + '/') && hasLetters(item)) : hasLetters(own);
		},
		copyFormat, applyFormat, cancelFormat, resetFormat, nextText,
		/** 바뀐 그림에서 다시 재기 전이나 움직이는 동안에는 앞 그림의 둘레를 넘기지 않는다. */
		get requestPoint() {
			return view && trusted === view.deck && picture && !asked && !dragging && !paused && !choosing && !live && picked
				? elementPoint(view, picked) : null;
		},
		get picks() { return picks; },
		get columns() { return columns; },
		get hover() { return hover; },
		get box() { return live ?? picked?.box ?? null; },
		get guides() { return guides; },
		get split() { return split; },
		get own() { return own; },
		get all() { return all; },
		/** 화면에 놓인 자리. 고른 글이나 칸 전체에 적힌 이동이다 */
		get move() { return move; },
		moveTo: (next: Move, preview = false) => change('own', movePatch(next, base), preview),
		get whole() { return whole; },
		set whole(next: boolean) { whole = next; },
		/** 요소를 골랐거나 고르는 중이다. 이때의 ⌫, ⌘X, ⌘D는 구간의 일이 아니다 */
		get holding() { return picked !== null || choosing; },
		get paused() { return paused; },
		get inTransition() { return inTransition; },
		get editable() { return editable; },
		/** 고른 요소와 단의 값을 멈춤점으로 돌아올 때까지 고칠 수 없는 까닭. 아니면 빈 글이다 */
		get away() { return isAway ? AWAY : ''; },
		get dragging() { return dragging; },
		get breaks() { return breaks; },
		get field() { return field; },
		get goal() { return goal; },
		/** 글을 고치러 간 횟수. 늘면 접힌 속성을 펼친다 */
		get trips() { return trips; },
		arrive() { goal = null; },
		connect(next: HTMLIFrameElement) {
			frame = next;
			const host = next.ownerDocument.defaultView;
			host?.addEventListener('message', receive);
			return () => {
				settle();
				host?.removeEventListener('message', receive);
				clearTimeout(askTimer);
				clearTimeout(hoverTimer);
				cancelAnimationFrame(ticking);
				ticking = 0;
				if (frame !== next) return;
				frame = picture = null;
				asked = 0;
			};
		},
		sync, pick, write, go, up, choose, seek, clear, leave, change, cancel, reset, spread, remove, grab, drag, drop, nudge, settle,
		point(at: Point) {
			hoverNext = at;
			if (!hoverAsked) point();
		}
	};
}

export type ElementTool = ReturnType<typeof createElementTool>;
