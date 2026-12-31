import { TOOL } from './annotation.client.ts';
import { CanvasBox, CanvasPoint, Offset, Fit, InvalidViewSize, Scale, ViewSize, type LogicalCanvas, type ZoomRegion } from './canvas.values.ts';
import type { StageEffects } from './effects.client.ts';
import { stagePlacement, type ViewSource } from './mount.client.ts';
import type { ZoomJson } from './ports.ts';
import { moveRegion, regionAt, regionOver } from './zoom.decide.ts';

// 발표 화면의 확대. 보는 자리만 바꾸고 재생은 건드리지 않는다: 멈춤점과 시계와 장면의 움직임은 그대로이고, 자동 진행의 대기만 붙들어 둔다.
// 확대를 켜면 그림 위에 투명한 층을 덮고, 누른 점이나 끌어 두른 네모를 확대한다. 확대한 동안의 끌기는 보이는 자리를 옮기는 데만 쓴다.
// 끌기의 주인은 늘 하나다. 확대를 켜면 요청 칸이 그림을 내주고(take), 요청 칸을 열면 원래 크기로 돌아온다(present.client.ts 가 잇는다).
// 앱의 주석 도구가 켜져 있으면 끌기는 그 도구의 것이라, 확대한 그림은 그대로 두고 옮기지 않는다.
// 끌지 않고 누른 것은 장면의 것이다. 확대하지 않았을 때처럼 장면의 단추가 받는다. 값을 끌어 정하는 입력 칸과 영상의 조작 막대도 그대로다.
// 발표자 보기에서 고르는 동안에도 대기를 붙든다. 창마다 따로 세고, 소식 없이 사라진 창의 것은 스스로 놓는다(aim).
// 확대하거나 되돌리거나 다른 도구가 그림을 받아 가면 차례(turn)를 올린다. 발표자 보기는 앞 차례에 시작한 고르기와 옮기기를 버리고, 이 화면은
// 그사이 길에 있던 앞 차례의 명령을 받지 않는다.
// 슬라이드나 멈춤점이 바뀌면 원래 크기로 돌아온다(began, seen). 문서를 다시 불러와도 원래 크기로 연다.

/** 발표자 보기의 이름. 이름 없이 온 명령은 한 창의 것으로 친다 */
type Win = string | undefined;
/** 명령을 보낸 창이 보고 있던 차례. 차례를 모르는 앞 문서의 명령에는 없다 */
type Turn = number | undefined;

/** 이보다 적게 움직이고 떼면 누른 것이다(화면 px) */
const STILL = 4;
/** 끄는 동안 발표자 보기에 알리는 간격(ms) */
const TELL_MS = 50;
/** 발표자 보기가 고르고 있다는 알림이 이만큼 끊기면 그만둔 것으로 친다(ms). 그 창은 1초마다 알린다 */
const AIM_LEFT_MS = 3500;

/** 확대한 동안에도 제 끌기를 갖는 것: 발표 화면의 도구와, 장면 안에서 끌어서 다루는 것 */
const OWN_DRAG = '.ph-controls, .ph-request-dock, .ph-missing-notice, .ph-cover, .ph-pointing, input, select, textarea, video[controls], audio[controls], [contenteditable], [role="slider"]';

/** 화면의 단추가 그릴 것. zoom 은 배율(1.5 면 150%)이고, 원래 크기면 null 이다 */
export type ZoomLook = { readonly picking: boolean; readonly zoom: number | null };

export type ScreenZoom = {
	/** 확대해 보는 영역. 원래 크기면 null 이다 */
	region(): ZoomJson | null;
	/** 확대의 차례. 바뀌면 그 전에 시작한 고르기와 옮기기는 끝난 것이다 */
	turn(): number;
	look(): ZoomLook;
	/** 고르거나 확대하는 중이다 */
	active(): boolean;
	/** 원래 크기면 확대할 곳을 고르게 하고, 고르거나 확대하는 중이면 원래 크기로 되돌린다 */
	toggle(): void;
	/** 고르기를 그만두고 원래 크기로 되돌린다. 화면을 가린 동안에는 걷을 때까지 그대로 둔다 */
	restore(): void;
	/** 덱이 움직이기 시작했다. 원래 크기로 돌아온다 */
	end(): void;
	/** 다른 도구가 그림을 받아 간다. 원래 크기로 돌아오고, 발표자 보기에서 고르던 것도 끝났다고 알린다 */
	yield(): void;
	/** 발표자 보기 win 이 자리 at 을 보며 확대할 곳을 고르고 있다. 자동 진행만 멈추고 화면에는 드러내지 않는다 */
	aim(win: Win, at: number, turn: Turn): void;
	/** 발표자 보기 win 이 고르기를 그만두었거나 원래 크기로 되돌린다. 이 화면이나 다른 창에서 고르던 것은 그대로다 */
	cancel(win: Win, turn: Turn): void;
	/** 발표자 보기 win 이 자리 at 을 보고 고른 영역. 그사이 자리가 바뀌었으면 버린다 */
	order(win: Win, at: number, box: ZoomJson, turn: Turn): void;
	/** 청중이 보는 자리가 바뀌었을 수 있다. 앞 그림에서 고른 확대면 되돌린다 */
	seen(): void;
	/** 화면을 가렸다. 고르기와 끌기를 그만둔다. 확대한 자리는 걷을 때까지 그대로다 */
	covered(): void;
	/** 마지막으로 누른 손가락이 그림을 끌었다. 넘기는 쓸기나 누름이 아니다 */
	dragged(): boolean;
	close(): void;
};

type Client = Pick<PointerEvent, 'clientX' | 'clientY'>;
type Placed = { readonly canvas: LogicalCanvas; readonly view: ViewSize; readonly fit: Fit };
/** 누른 채로 있는 포인터 */
type Press = { readonly id: number; readonly from: Client; moved: boolean };
/** 그림을 옮기려고 누른 것. 끌기 시작한 때의 영역과 자리에서 센다 */
type Grip = Press & { readonly target: EventTarget | null; readonly focused: Element | null; readonly region: ZoomRegion; readonly placed: Placed };

export function createScreenZoom(o: {
	root: HTMLElement;
	effects: Pick<StageEffects, 'after'>;
	view: ViewSource;
	canvas(): LogicalCanvas | null;
	/** 청중이 보는 자리. 연 덱이 없으면 null 이다 */
	at(): number | null;
	/** 그 영역에 맞춰 무대를 다시 놓는다 */
	show(region: ZoomRegion | null): void;
	/** 자동 진행의 대기를 붙들거나 잇는다 */
	pause(on: boolean): void;
	/** 화면을 가렸다. 가린 동안에는 확대하지 않는다 */
	blocked(): boolean;
	/** 그림 위의 누름과 끌기를 이제 확대가 받는다 */
	took(): void;
	/** 고르기나 확대가 바뀌었다. here 는 이 화면에서 한 일인지다 */
	changed(here: boolean): void;
	/** 확대한 영역이 바뀌었다고 발표자 보기에 알린다 */
	tell(): void;
}): ScreenZoom {
	const { root } = o;
	const doc = root.ownerDocument;
	const page = doc.documentElement;
	const layer = doc.createElement('div');
	layer.className = 'ph-zoom-pick';
	const hint = doc.createElement('p');
	hint.className = 'ph-zoom-hint';
	hint.setAttribute('role', 'status');
	const frame = doc.createElement('div');
	frame.className = 'ph-zoom-frame';
	frame.hidden = true;
	layer.append(frame, hint);

	let region: ZoomRegion | null = null;
	let turn = 0;
	const late = (seen: Turn): boolean => seen !== undefined && seen !== turn;
	/** 확대한 때 청중이 보던 자리 */
	let stood: number | null = null;
	let picking = false;
	/** 고르고 있는 발표자 보기마다의 자리와, 알림이 끊기면 놓는 타이머 */
	const aims = new Map<Win, { readonly at: number; readonly cancel: () => void }>();
	let press: Press | null = null;
	let grip: Grip | null = null;
	/** 방금 뗀 것이 끌기였다. 그 뒤에 따라오는 누름(click)을 장면에 넘기지 않는다 */
	let pulled = false;
	let telling: (() => void) | null = null;
	/** 장면에 끌기를 가져간다고 알리는 중이다. 그 알림은 이 끌기를 끝내지 않는다 */
	let taking = false;

	const placement = (): Placed | null => {
		const canvas = o.canvas();
		const placed = canvas && stagePlacement(o.view, canvas);
		const view = placed && ViewSize.parse(placed.width, placed.height);
		if (!canvas || !placed || !view || view instanceof InvalidViewSize) return null;
		return { canvas, view, fit: new Fit(Scale.of(placed.s), Offset.of(placed.ox, placed.oy)) };
	};
	/** 화면의 점을 캔버스 안의 점으로 */
	const logical = ({ canvas, fit: { scale, offset } }: Placed, { clientX, clientY }: Client): CanvasPoint => CanvasPoint.of(
		Math.max(0, Math.min(canvas.width, (clientX - offset.x) / scale.value)),
		Math.max(0, Math.min(canvas.height, (clientY - offset.y) / scale.value))
	);
	const mark = (): void => {
		if (picking) page.dataset.zoom = 'pick';
		else if (region === null) delete page.dataset.zoom;
		else page.dataset.zoom = grip?.moved === true ? 'drag' : 'on';
	};
	const tell = (): void => {
		telling?.();
		telling = null;
		o.tell();
	};
	const tellSoon = (): void => {
		telling ??= o.effects.after(TELL_MS, tell);
	};
	const hold = (): void => o.pause(picking || region !== null || aims.size > 0);
	/** 고르던 창을 놓는다. 마지막 창이면 대기를 잇는다 */
	const unaim = (wins: Iterable<Win>): void => {
		for (const win of wins) {
			aims.get(win)?.cancel();
			aims.delete(win);
		}
		hold();
	};
	const unaimAll = (): void => unaim([...aims.keys()]);
	/** 고르는 중인지와 영역을 한꺼번에 바꾼다. 대기는 고르기 시작할 때부터 붙든다 */
	const set = (next: { picking: boolean; region: ZoomRegion | null }, here: boolean): void => {
		if (next.picking === picking && next.region === region) return;
		const before = region;
		picking = next.picking;
		region = next.region;
		// 확대한 그림을 옮기는 것은 같은 차례다
		if ((before === null) !== (region === null)) turn += 1;
		stood = region === null && !picking ? null : o.at();
		press = grip = null;
		frame.hidden = true;
		if (picking) {
			root.append(layer);
			hint.textContent = '확대할 곳을 누르거나 끌어서 고르세요';
		} else {
			layer.remove();
			hint.textContent = '';
		}
		mark();
		if (before !== region) o.show(region);
		// 확대하면 고르던 창도 모두 그 영역을 보인다
		if (region === null) hold();
		else unaimAll();
		o.changed(here);
		if (before !== region) tell();
	};
	const restore = (here: boolean): void => set({ picking: false, region: null }, here);
	const end = (): void => {
		turn += 1;
		restore(false);
		unaimAll();
	};

	const down = (event: PointerEvent): void => {
		if (event.button !== 0 || !event.isPrimary || press !== null) return;
		press = { id: event.pointerId, from: { clientX: event.clientX, clientY: event.clientY }, moved: false };
	};
	const move = (event: PointerEvent): void => {
		if (press === null || event.pointerId !== press.id) return;
		const { from } = press;
		press.moved ||= Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) >= STILL;
		if (!press.moved) return;
		frame.hidden = false;
		Object.assign(frame.style, {
			left: `${Math.min(from.clientX, event.clientX)}px`, top: `${Math.min(from.clientY, event.clientY)}px`,
			width: `${Math.abs(event.clientX - from.clientX)}px`, height: `${Math.abs(event.clientY - from.clientY)}px`
		});
	};
	const up = (event: PointerEvent): void => {
		if (press === null || event.pointerId !== press.id) return;
		const { from, moved } = press;
		press = null;
		frame.hidden = true;
		const placed = placement();
		if (placed === null) return;
		const [a, b] = [logical(placed, from), logical(placed, event)];
		const picked = moved
			? regionOver(CanvasBox.of(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y)), placed.canvas)
			: regionAt(b, placed.canvas);
		// 거의 전체를 둘렀으면 확대할 것이 없다. 다시 고르게 둔다
		if (picked !== null) set({ picking: false, region: picked }, true);
	};
	const cancelPress = (): void => {
		press = null;
		frame.hidden = true;
	};
	// 층을 걷은 뒤 브라우저가 만들어 내는 누름이 그 아래 장면의 단추에 닿지 않게 한다
	const keep = (event: Event): void => event.preventDefault();

	const swallow = (event: Event): void => {
		event.preventDefault();
		event.stopImmediatePropagation();
	};
	const grab = (event: PointerEvent): void => {
		if (event.isPrimary) pulled = false;
		if (region === null || picking || grip !== null || event.button !== 0 || !event.isPrimary || o.blocked() || page.hasAttribute(TOOL)) return;
		if (event.composedPath().some((node) => node instanceof Element && node.matches(OWN_DRAG))) return;
		const placed = placement();
		if (placed === null) return;
		grip = { id: event.pointerId, from: { clientX: event.clientX, clientY: event.clientY }, moved: false, target: event.target, focused: doc.activeElement, region, placed };
	};
	const pull = (event: PointerEvent): void => {
		if (grip === null || event.pointerId !== grip.id) return;
		const { from, placed, region: first, target, focused } = grip;
		const by = { x: event.clientX - from.clientX, y: event.clientY - from.clientY };
		if (!grip.moved) {
			if (Math.hypot(by.x, by.y) < STILL) return;
			grip.moved = pulled = true;
			mark();
			// 이 누름이 준 초점을 거둔다. 장면의 단추에 남으면 넘기는 키가 그 단추의 것이 된다
			const active = doc.activeElement;
			if (active !== focused && active instanceof HTMLElement) active.blur();
			// 누름을 먼저 받은 장면의 것에는 브라우저가 끌기를 가져갔을 때처럼 알린다
			taking = true;
			target?.dispatchEvent(new PointerEvent('pointercancel', { pointerId: event.pointerId, pointerType: event.pointerType, isPrimary: true, bubbles: true }));
			taking = false;
		}
		swallow(event);
		region = moveRegion(first, Offset.of(by.x, by.y), placed.canvas, placed.view, placed.fit);
		o.show(region);
		tellSoon();
	};
	const drop = (event: PointerEvent): void => {
		if (taking || grip === null || event.pointerId !== grip.id) return;
		const { moved } = grip;
		grip = null;
		mark();
		if (!moved) return;
		swallow(event);
		tell();
		o.changed(true);
	};
	/** 끄는 동안과 뗀 뒤의 마우스 사건. 키보드로 누른 단추(detail 이 0)는 끌기에 딸린 것이 아니다 */
	const trailing = (event: MouseEvent): void => {
		if (!pulled || (event.type === 'click' ? event.detail === 0 : event.type === 'mousemove' && grip === null)) return;
		swallow(event);
		if (event.type === 'click') pulled = false;
	};
	/** 그림이나 링크를 끌어내는 브라우저의 동작이 자리 옮기기를 끊지 않게 한다 */
	const dragstart = (event: DragEvent): void => {
		if (grip !== null) event.preventDefault();
	};
	const blur = (): void => {
		cancelPress();
		grip = null;
		mark();
	};

	layer.addEventListener('pointerdown', down);
	layer.addEventListener('mousedown', keep);
	layer.addEventListener('touchend', keep, { passive: false });
	doc.addEventListener('pointermove', move);
	doc.addEventListener('pointerup', up);
	doc.addEventListener('pointercancel', cancelPress);
	doc.addEventListener('pointerdown', grab, true);
	doc.addEventListener('pointermove', pull, true);
	doc.addEventListener('pointerup', drop, true);
	doc.addEventListener('pointercancel', drop, true);
	doc.addEventListener('mousemove', trailing, true);
	doc.addEventListener('mouseup', trailing, true);
	doc.addEventListener('click', trailing, true);
	doc.addEventListener('dragstart', dragstart, true);
	doc.defaultView?.addEventListener('blur', blur);

	return {
		region: () => region && { x: region.x, y: region.y, w: region.w, h: region.h },
		turn: () => turn,
		look: () => {
			const canvas = o.canvas();
			return { picking, zoom: region && canvas && canvas.width / region.w };
		},
		active: () => picking || region !== null,
		toggle: () => {
			if (o.blocked() || o.canvas() === null) return;
			if (picking || region !== null) return restore(true);
			if (page.hasAttribute(TOOL)) return;
			o.took();
			set({ picking: true, region: null }, true);
		},
		restore: () => {
			if (!o.blocked()) restore(true);
		},
		end,
		yield: () => {
			const enlarged = region !== null;
			end();
			if (!enlarged) tell();
		},
		aim: (win, at, seen) => {
			if (late(seen) || at !== o.at() || o.blocked() || region !== null) return;
			o.took();
			aims.get(win)?.cancel();
			aims.set(win, { at, cancel: o.effects.after(AIM_LEFT_MS, () => unaim([win])) });
			hold();
		},
		cancel: (win, seen) => {
			if (region !== null && !o.blocked() && !late(seen)) restore(true);
			unaim([win]);
		},
		order: (win, at, box, seen) => {
			const canvas = o.canvas();
			if (canvas === null || late(seen) || at !== o.at() || o.blocked()) return;
			const next = regionOver(CanvasBox.of(box.x, box.y, box.w, box.h), canvas);
			// 거의 전체를 둘렀으면 확대할 것이 없다. 이 창의 고르기만 끝나고, 이 화면에서 고르던 것과 요청 칸은 그대로다
			if (next === null && region === null) return unaim([win]);
			o.took();
			set({ picking: false, region: next }, false);
		},
		seen: () => {
			if (stood !== null && stood !== o.at()) restore(false);
			unaim([...aims].filter(([, { at }]) => at !== o.at()).map(([win]) => win));
		},
		covered: () => {
			turn += 1;
			if (picking) restore(false);
			unaimAll();
			grip = null;
			mark();
		},
		dragged: () => pulled,
		close: () => {
			telling?.();
			for (const { cancel } of aims.values()) cancel();
			layer.remove();
			delete page.dataset.zoom;
			doc.removeEventListener('pointermove', move);
			doc.removeEventListener('pointerup', up);
			doc.removeEventListener('pointercancel', cancelPress);
			doc.removeEventListener('pointerdown', grab, true);
			doc.removeEventListener('pointermove', pull, true);
			doc.removeEventListener('pointerup', drop, true);
			doc.removeEventListener('pointercancel', drop, true);
			doc.removeEventListener('mousemove', trailing, true);
			doc.removeEventListener('mouseup', trailing, true);
			doc.removeEventListener('click', trailing, true);
			doc.removeEventListener('dragstart', dragstart, true);
			doc.defaultView?.removeEventListener('blur', blur);
			if (region !== null) o.show(null);
		}
	};
}
