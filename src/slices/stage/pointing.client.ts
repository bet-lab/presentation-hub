// 요청을 적는 동안 그림 위에 덮는 투명한 층. 마우스 아래 물체에 둘레를 보이고, 누른 물체나 끌어서 두른 영역을 알린다. 이미 고른 자리에는
// 번호를 붙여 둔다. 물체를 찾는 일은 편집기와 같은 길(object-picker.client.ts)이 한다.
// 누를 때 글 칸의 초점을 지킨다. 그래야 적다가 누르고 이어서 적는다. 덱을 넘기는 터치는 이 층에서 듣지 않는다(present-touch.client.ts).
import type { StageEffects } from './effects.client.ts';
import type { ObjectStage } from './object.client.ts';
import type { ObjectSpot } from './object-picker.client.ts';
import type { FoundObject } from './object.wire.ts';
import {
	areaPlace, markName, objectCaption, objectPlace, placeCaption, samePlace,
	type PickedChoice, type PickedPlace
} from './request-marks.client.ts';
import type { RequestMarkJson } from './slide-request.wire.ts';

/** 이보다 적게 움직이고 떼면 누른 것이다(화면 px) */
const STILL = 4;
/** 번호표가 네모 왼쪽이나 위에 설 자리(화면 px). player.css 의 .ph-mark span 이 이보다 작다 */
const BADGE = 24;
/** 호버 이름표가 네모 위에 설 자리(화면 px) */
const LABEL_ROOM = 28;
/** 누른 자리의 답을 기다리는 한도(ms). 캔버스에 처음 물으면 찾을 채비를 하느라 오래 걸린다 */
const PATIENCE = 4000;
/** 터치 화면에서 작은 점 주변 후보를 찾는 반경(화면 px) */
const TOUCH_REACH = 18;

/** 그 점의 물체를 찾는다. 채비하는 사이 그림이 바뀌었는지 보도록 그림을 다시 묻는다 */
export type FindObject = (picture: () => ObjectSpot | null) => Promise<FoundObject | null>;
/** 그 점(또는 터치 반경 안)의 겹치거나 가까이 있는 후보 물체 목록을 찾는다 */
export type FindObjects = (picture: () => ObjectSpot | null, reach?: number) => Promise<readonly FoundObject[]>;

export type Pointing = {
	readonly element: HTMLElement;
	/** 지금 그림에 맞춰 층을 놓고 번호를 그린다. active 번호는 강조한다. 고를 그림이 없으면 감춘다 */
	draw(marks: readonly RequestMarkJson[], active?: number | null): void;
	/** 지금 그림에 그린 표시의 둘레나 번호를 가리는 칸이 있는지 본다 */
	obscuredBy(...panels: HTMLElement[]): boolean;
	/** 선택한 번호나 후보의 둘레와 이름을 그림 위에 잠깐 보여 준다 */
	preview(place: PickedPlace | null, label?: string): void;
	/** 누른 자리의 답을 기다리는 중이면 그것이 올 때 끝난다 */
	settled(): Promise<void>;
	/** 쓰던 글을 닫거나 바꾼다. 그 앞에 누른 자리의 답은 버린다 */
	drop(): void;
	close(): void;
};

type Client = Pick<PointerEvent, 'clientX' | 'clientY'>;
/** 누른 순서대로 한 칸씩 둔다. 아직 답이 없으면 undefined, 취소했으면 null이다. */
type Selection = { answer?: PickedChoice | null; stop?: () => void };
/** 누른 채로 있는 포인터. moved 면 끌고 있다 */
type Hold = { readonly id: number; readonly from: Client; readonly touch: boolean; readonly selection: Selection; moved: boolean };

/** picture 는 지금 고를 수 있는 그림이고, 움직이는 중이거나 고르지 않는 때면 null 이다. picked 는 고른 자리를 받는다 */
export function createPointing(o: {
	doc: Document;
	effects: Pick<StageEffects, 'after'>;
	picture(): ObjectStage | null;
	find: FindObjects;
	picked(choice: PickedChoice): void;
	busy?(pending: boolean): void;
}): Pointing {
	const layer = o.doc.createElement('div');
	layer.className = 'ph-pointing';
	layer.hidden = true;
	const outline = (className: string, name: string): HTMLElement => {
		const box = o.doc.createElement('div');
		box.className = className;
		const label = o.doc.createElement('span');
		label.textContent = name;
		box.append(label);
		return box;
	};
	const aim = outline('ph-aim', '');
	aim.hidden = true;
	layer.append(aim);

	let hold: Hold | null = null;
	/** 마우스 아래를 묻는 중인지와, 그사이 온 마지막 자리 */
	let asking: Client | null = null;
	let next: Client | null = null;
	const queue: Selection[] = [];
	let waiting: PromiseWithResolvers<void> | null = null;
	let closed = false;

	const release = (): void => {
		if (!waiting) return;
		waiting.resolve();
		waiting = null;
		o.busy?.(false);
	};
	/** 물체는 동시에 찾아도 번호는 앞선 클릭과 영역이 끝난 뒤에 매긴다. 닫은 글의 답은 목록에서 이미 빠져 있다. */
	const complete = (selection: Selection, answer: PickedChoice | null): void => {
		if (selection.answer !== undefined || !queue.includes(selection)) return;
		selection.stop?.();
		selection.answer = answer;
		while (queue[0]?.answer !== undefined) {
			const choice = queue.shift()?.answer;
			if (choice) o.picked(choice);
		}
		if (!queue.length) release();
	};
	const place = (box: HTMLElement, { x, y, w, h }: RequestMarkJson['region'], { canvas }: ObjectStage): void => {
		const [across, down] = [100 / canvas.width, 100 / canvas.height];
		Object.assign(box.style, { left: `${x * across}%`, top: `${y * down}%`, width: `${w * across}%`, height: `${h * down}%` });
	};
	/** 화면의 점을 덱 캔버스의 점으로 */
	const logical = ({ canvas, segment }: ObjectStage, { clientX, clientY }: Client): { x: number; y: number } => {
		const box = segment.placed.frame.stage.getBoundingClientRect();
		return { x: (clientX - box.x) * canvas.width / box.width, y: (clientY - box.y) * canvas.height / box.height };
	};
	const ask = (at: Client, reach?: number): Promise<readonly FoundObject[]> => o.find(() => {
		const on = o.picture();
		return on && { on, x: at.clientX, y: at.clientY };
	}, reach);
	const show = (picked: PickedPlace | null, on: ObjectStage | null, label = ''): void => {
		aim.hidden = picked === null || on === null;
		if (picked === null || on === null) return;
		place(aim, picked.region, on);
		const box = on.segment.placed.frame.stage.getBoundingClientRect();
		const topPx = box.y + picked.region.y * box.height / on.canvas.height;
		if (topPx < LABEL_ROOM) aim.dataset.placeY = 'below';
		else delete aim.dataset.placeY;
		if (picked.region.x / on.canvas.width > 0.6) aim.dataset.placeX = 'end';
		else delete aim.dataset.placeX;
		if (aim.firstChild) aim.firstChild.textContent = label;
	};
	const uniqueCandidates = (found: readonly FoundObject[], spot: { x: number; y: number }, on: ObjectStage): PickedPlace[] => {
		const out: PickedPlace[] = [];
		for (const one of found) {
			const picked = objectPlace(one, spot, on.canvas);
			if (picked?.object === undefined) continue;
			if (!out.some((prev) => samePlace(prev, picked))) out.push(picked);
		}
		return out;
	};

	const forgetHover = (): void => { asking = next = null; };
	const hover = async (at: Client): Promise<void> => {
		if (asking) {
			next = at;
			return;
		}
		const before = o.picture();
		if (!before) return;
		const input = before.segment.input;
		asking = at;
		const found = await ask(at).catch((): readonly FoundObject[] => []);
		if (asking !== at) return;
		const queued = next;
		forgetHover();
		if (queued) return hover(queued);
		const on = o.picture();
		if (on?.segment !== before.segment || on.segment.input !== input) return;
		const candidates = uniqueCandidates(found, logical(on, at), on);
		const first = candidates[0] ?? null;
		const label = first?.object
			? `${objectCaption(first.object)}${candidates.length > 1 ? ` · 겹침 ${candidates.length}` : ''}`
			: '';
		show(first, on, label);
	};
	const press = (selection: Selection, on: ObjectStage, at: Client, touch: boolean): void => {
		// 답이 오기 전에 다른 슬라이드로 넘겨도 누른 그림의 자리다
		const spot = logical(on, at);
		const fallback = objectPlace(null, spot, on.canvas);
		const area = (origin: 'timeout' | 'fallback') => complete(selection, fallback && { place: fallback, origin, candidates: [] });
		selection.stop = o.effects.after(PATIENCE, () => area('timeout'));
		void ask(at, touch ? TOUCH_REACH : undefined).then((found) => {
			const candidates = uniqueCandidates(found, spot, on);
			if (candidates.length === 0) return area('fallback');
			complete(selection, { place: candidates[0], origin: 'object', candidates, near: touch && candidates.length > 1 });
		}, () => area('fallback'));
	};

	/** 앞 물체를 찾는 중이어도 새로 누를 때마다 알린다. 전송을 누른 뒤에 고른 것은 다음 초안에 남아야 한다. */
	const down = (event: PointerEvent): void => {
		if (closed || event.button !== 0 || !event.isPrimary || hold !== null || !o.picture()) return;
		forgetHover();
		const selection: Selection = {};
		queue.push(selection);
		hold = { id: event.pointerId, from: { clientX: event.clientX, clientY: event.clientY }, touch: event.pointerType === 'touch', moved: false, selection };
		waiting ??= Promise.withResolvers<void>();
		o.busy?.(true);
	};
	const move = (event: PointerEvent): void => {
		if (hold === null) {
			if (event.pointerType !== 'touch' && event.target === layer) void hover({ clientX: event.clientX, clientY: event.clientY });
			return;
		}
		if (event.pointerId !== hold.id) return;
		hold.moved ||= Math.hypot(event.clientX - hold.from.clientX, event.clientY - hold.from.clientY) >= STILL;
		const on = o.picture();
		if (hold.moved) {
			const dragged = on && areaPlace(logical(on, hold.from), logical(on, event), on.canvas);
			show(dragged, on, dragged ? placeCaption(dragged, 'drag') : '');
		}
	};
	const up = (event: PointerEvent): void => {
		if (event.pointerId !== hold?.id) return;
		const { from, moved, touch, selection } = hold;
		hold = null;
		const on = o.picture();
		if (!on) return complete(selection, null);
		if (!moved) return press(selection, on, from, touch);
		show(null, on);
		const picked = areaPlace(logical(on, from), logical(on, event), on.canvas);
		complete(selection, picked && { place: picked, origin: 'drag', candidates: [] });
	};
	const cancel = (event?: PointerEvent): void => {
		if (!hold || (event && event.pointerId !== hold.id)) return;
		const { selection } = hold;
		hold = null;
		show(null, null);
		complete(selection, null);
	};
	const leave = (): void => {
		forgetHover();
		if (hold === null) show(null, null);
	};
	const blur = (): void => { cancel(); leave(); };
	const drop = (): void => {
		hold = null;
		leave();
		for (const selection of queue) selection.stop?.();
		queue.length = 0;
		release();
	};
	const keepFocus = (event: MouseEvent): void => event.preventDefault();

	layer.addEventListener('pointerdown', down);
	layer.addEventListener('pointerleave', leave);
	layer.addEventListener('mousedown', keepFocus);
	// 끌다가 층을 벗어나도 듣는다
	o.doc.addEventListener('pointermove', move);
	o.doc.addEventListener('pointerup', up);
	o.doc.addEventListener('pointercancel', cancel);
	o.doc.defaultView?.addEventListener('blur', blur);
	return {
		element: layer,
		draw: (marks, active = null) => {
			const on = o.picture();
			layer.hidden = on === null;
			if (on === null) {
				cancel();
				leave();
			}
			const box = on?.segment.placed.frame.stage.getBoundingClientRect();
			if (box) Object.assign(layer.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` });
			layer.replaceChildren(...(on === null ? [] : marks.map(({ n, region }) => {
				const mark = outline('ph-mark', markName(n));
				mark.dataset.n = String(n);
				mark.toggleAttribute('data-active', active === n);
				place(mark, region, on);
				// 화면 왼쪽 끝에 붙은 자리면 번호가 잘리지 않게 위에 두고, 위에도 자리가 없을 때만 네모 안에 둔다
				if (box !== undefined && box.x + region.x * box.width / on.canvas.width < BADGE) {
					mark.dataset.badge = box.y + region.y * box.height / on.canvas.height < BADGE ? 'inside' : 'above';
				}
				return mark;
			})), aim);
		},
		obscuredBy: (...panels) => {
			if (layer.hidden || queue.length || !o.picture()) return false;
			const marks = layer.querySelectorAll('.ph-mark, .ph-mark span');
			if (!marks.length) return false;
			const areas = panels.filter((panel) => !panel.hidden).map((panel) => panel.getBoundingClientRect());
			return [...marks].some((mark) => {
				const r = mark.getBoundingClientRect();
				return areas.some((a) => r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top);
			});
		},
		preview: (picked, label = '') => {
			if (closed || hold !== null) return;
			forgetHover();
			show(picked, o.picture(), label);
		},
		settled: () => waiting?.promise ?? Promise.resolve(),
		drop,
		close: () => {
			closed = true;
			drop();
			o.doc.defaultView?.removeEventListener('blur', blur);
			o.doc.removeEventListener('pointermove', move);
			o.doc.removeEventListener('pointerup', up);
			o.doc.removeEventListener('pointercancel', cancel);
			layer.remove();
		}
	};
}
