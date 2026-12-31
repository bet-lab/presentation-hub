import type { LinkState } from './view.client.ts';
import { button, element, setTool } from './parts.client.ts';

// 발표자 보기의 확대. 「지금」의 미리보기에서 확대할 곳을 고르고, 청중이 보는 영역을 그 위에 틀로 보인다. 미리보기는 늘 원래 크기다.
// 고르는 동안에는 그렇다고 되풀이해 알린다. 발표 화면이 그동안 자동 진행을 멈추고, 알림이 끊기면 스스로 잇는다.
// 확대했는지와 어디인지는 발표 화면이 보낸 상태로만 그린다. 끄는 동안에만 손을 따라 틀을 먼저 옮긴다.
// 영역은 덱 캔버스의 좌표로 보내고, 비율과 가장자리와 배율의 한도는 발표 화면이 맞춘다.

type Zoom = NonNullable<LinkState['zoom']>;
type Seen = Pick<LinkState, 'at' | 'zoom' | 'zoomTurn' | 'cover'>;
type Point = { readonly x: number; readonly y: number };
type Canvas = { readonly w: number; readonly h: number };

/** 이보다 적게 움직이고 떼면 누른 것이다(화면 px) */
const STILL = 4;
/** 끄는 동안 영역을 보내는 간격(ms) */
const SEND_MS = 50;
/** 고르는 중이라고 다시 알리는 간격(ms) */
const AIM_MS = 1000;
/** 한 점을 눌렀을 때의 배율 */
const TAP = 2;

export type ZoomView = {
	readonly button: HTMLButtonElement;
	/** 고르는 동안의 안내. 고를 그림을 가리지 않게 그림 밖에 둔다 */
	readonly tip: HTMLElement;
	/** 받은 상태를 그린다. 명령을 보낼 수 없는 때면 null 이다 */
	draw(state: Seen | null): void;
	/** 원래 크기면 고르기를 시작하고, 고르거나 확대하는 중이면 원래 크기로 되돌린다 */
	toggle(): void;
	/** 고르거나 확대하는 중이다 */
	active(): boolean;
	stop(): void;
};

export function createZoomView(preview: HTMLElement, canvas: Canvas, o: {
	/** 자리 at 을 보며 확대할 곳을 고르고 있다 */
	aim(at: number): void;
	/** 자리 at 을 보며 고른 영역으로 확대한다. null 이면 고르기를 그만두고 원래 크기로 되돌린다 */
	send(zoom: { readonly at: number; readonly area: Zoom } | null): void;
}): ZoomView {
	const doc = preview.ownerDocument;
	const control = button(doc, 'ph-presenter-zoom', '');
	control.setAttribute('aria-keyshortcuts', 'Z');
	const layer = element(doc, 'div', 'ph-zoom-layer');
	const hint = element(doc, 'p', 'ph-zoom-tip');
	hint.setAttribute('role', 'status');
	const box = element(doc, 'div', 'ph-zoom-box');
	box.hidden = true;
	layer.append(box);
	preview.append(layer);

	let state: Seen | null = null;
	let picking = false;
	/** 누른 채로 있는 포인터. first 는 옮기기 시작한 때의 영역이고, 새로 두르는 중이면 null 이다 */
	let press: { readonly id: number; readonly from: Point; readonly first: Zoom | null; moved: boolean; area: Zoom | null } | null = null;
	let later: ReturnType<typeof setTimeout> | undefined;
	let aiming: ReturnType<typeof setInterval> | undefined;

	const usable = (): boolean => state !== null && state.cover === undefined;
	const place = (area: Zoom | null): void => {
		box.hidden = area === null;
		if (area === null) return;
		Object.assign(box.style, {
			left: `${area.x / canvas.w * 100}%`, top: `${area.y / canvas.h * 100}%`,
			width: `${area.w / canvas.w * 100}%`, height: `${area.h / canvas.h * 100}%`
		});
	};
	const render = (): void => {
		const zoom = usable() ? state?.zoom : undefined;
		layer.dataset.mode = picking ? 'pick' : zoom ? 'move' : '';
		hint.textContent = picking ? '확대할 곳을 누르거나 끌어서 고르세요' : '';
		control.disabled = !usable();
		control.setAttribute('aria-pressed', String(picking || zoom !== undefined));
		// 확대한 동안에는 배율을 아이콘 옆에 남긴다
		if (picking) setTool(control, '확대 취소', 'Z');
		else if (zoom) setTool(control, '원래 크기', 'Z', `${Math.round(canvas.w / zoom.w * 100)}%`);
		else setTool(control, '확대', 'Z');
		if (press?.area == null) place(zoom ?? null);
	};
	const forget = (): void => {
		clearTimeout(later);
		later = undefined;
		press = null;
	};
	const send = (area: Zoom): void => {
		clearTimeout(later);
		later = undefined;
		if (state !== null && usable()) o.send({ at: state.at, area });
	};
	const aim = (): void => {
		if (state !== null && usable()) o.aim(state.at);
	};
	const pick = (on: boolean): void => {
		picking = on;
		clearInterval(aiming);
		aiming = undefined;
		if (!on) return;
		aim();
		aiming = setInterval(aim, AIM_MS);
	};
	const toggle = (): void => {
		if (!usable()) return;
		forget();
		if (picking || state?.zoom) {
			pick(false);
			o.send(null);
		} else pick(true);
		render();
	};

	/** 화면의 점을 캔버스 안의 점으로 */
	const logical = ({ clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>): Point => {
		const { left, top, width, height } = layer.getBoundingClientRect();
		return {
			x: Math.max(0, Math.min(canvas.w, (clientX - left) * canvas.w / width)),
			y: Math.max(0, Math.min(canvas.h, (clientY - top) * canvas.h / height))
		};
	};
	const centered = ({ x, y }: Point, w: number, h: number): Zoom => ({
		x: Math.max(0, Math.min(canvas.w - w, x - w / 2)), y: Math.max(0, Math.min(canvas.h - h, y - h / 2)), w, h
	});
	const down = (event: PointerEvent): void => {
		if (press !== null || event.button !== 0 || !event.isPrimary || !usable()) return;
		event.preventDefault();
		press = { id: event.pointerId, from: { x: event.clientX, y: event.clientY }, first: picking ? null : state?.zoom ?? null, moved: false, area: null };
	};
	const move = (event: PointerEvent): void => {
		if (press === null || event.pointerId !== press.id) return;
		press.moved ||= Math.hypot(event.clientX - press.from.x, event.clientY - press.from.y) >= STILL;
		if (!press.moved) return;
		const [a, b] = [logical({ clientX: press.from.x, clientY: press.from.y }), logical(event)];
		const { first } = press;
		press.area = first === null
			? { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(1, Math.abs(a.x - b.x)), h: Math.max(1, Math.abs(a.y - b.y)) }
			: centered({ x: first.x + first.w / 2 + b.x - a.x, y: first.y + first.h / 2 + b.y - a.y }, first.w, first.h);
		place(press.area);
		if (first !== null) later ??= setTimeout(() => { if (press?.area) send(press.area); }, SEND_MS);
	};
	const up = (event: PointerEvent): void => {
		if (press === null || event.pointerId !== press.id) return;
		const { first, area } = press;
		const size = first ?? { w: canvas.w / TAP, h: canvas.h / TAP };
		forget();
		pick(false);
		send(area ?? centered(logical(event), size.w, size.h));
		render();
	};
	const cancel = (event?: PointerEvent): void => {
		if (press === null || (event !== undefined && event.pointerId !== press.id)) return;
		forget();
		render();
	};
	const blur = (): void => cancel();
	const clicked = (event: MouseEvent): void => {
		// 초점이 남으면 다음 스페이스가 덱을 넘기지 않고 이 단추를 다시 누른다
		if (event.detail > 0) control.blur();
		toggle();
	};
	const view = doc.defaultView;
	control.addEventListener('click', clicked);
	layer.addEventListener('pointerdown', down);
	doc.addEventListener('pointermove', move);
	doc.addEventListener('pointerup', up);
	doc.addEventListener('pointercancel', cancel);
	view?.addEventListener('blur', blur);
	render();
	return {
		button: control,
		tip: hint,
		draw: (next) => {
			// 자리가 바뀌거나 가리거나 끊기면 앞 그림에서 고르거나 옮기던 것을 버린다. 다른 곳에서 확대하거나 되돌리거나 요청 도구를 열면
			// 차례가 바뀐다. 차례를 모르는 발표 화면이면 고르는 중에 확대되었는지, 옮기는 중에 원래 크기가 되었는지로 안다
			if (
				next === null || next.cover !== undefined || (state !== null && (next.at !== state.at || next.zoomTurn !== state.zoomTurn))
				|| (picking ? next.zoom !== undefined : next.zoom === undefined)
			) {
				forget();
				pick(false);
			}
			state = next;
			render();
		},
		toggle,
		active: () => usable() && (picking || state?.zoom !== undefined),
		stop: () => {
			forget();
			pick(false);
			control.removeEventListener('click', clicked);
			doc.removeEventListener('pointermove', move);
			doc.removeEventListener('pointerup', up);
			doc.removeEventListener('pointercancel', cancel);
			view?.removeEventListener('blur', blur);
			layer.remove();
			hint.remove();
			control.remove();
		}
	};
}
