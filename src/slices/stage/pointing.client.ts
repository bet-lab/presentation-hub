// 요청을 적는 동안 그림 위에 덮는 투명한 층. 마우스 아래 물체에 둘레를 보이고, 누른 물체나 끌어서 두른 영역을 알린다. 이미 고른 자리에는
// 번호를 붙여 둔다. 물체를 찾는 일은 편집기와 같은 길(object-picker.client.ts)이 한다.
// 누를 때 글 칸의 초점을 지킨다. 그래야 적다가 누르고 이어서 적는다. 덱을 넘기는 터치는 이 층에서 듣지 않는다(present-touch.client.ts).
import type { StageEffects } from './effects.client.ts';
import type { ObjectStage } from './object.client.ts';
import type { ObjectSpot } from './object-picker.client.ts';
import type { FoundObject } from './object.wire.ts';
import { areaPlace, markName, objectPlace, type PickedPlace } from './request-marks.client.ts';
import type { RequestMarkJson } from './slide-request.wire.ts';

/** 이보다 적게 움직이고 떼면 누른 것이다(화면 px) */
const STILL = 4;
/** 번호표가 네모 왼쪽이나 위에 설 자리(화면 px). player.css 의 .ph-mark span 이 이보다 작다 */
const BADGE = 24;
/** 누른 자리의 답을 기다리는 한도(ms). 캔버스에 처음 물으면 찾을 채비를 하느라 오래 걸린다 */
const PATIENCE = 4000;

/** 그 점의 물체를 찾는다. 채비하는 사이 그림이 바뀌었는지 보도록 그림을 다시 묻는다 */
export type FindObject = (picture: () => ObjectSpot | null) => Promise<FoundObject | null>;

export type Pointing = {
	readonly element: HTMLElement;
	/** 지금 그림에 맞춰 층을 놓고 번호를 그린다. 고를 그림이 없으면 감춘다 */
	draw(marks: readonly RequestMarkJson[]): void;
	/** 누른 자리의 답을 기다리는 중이면 그것이 올 때 끝난다 */
	settled(): Promise<void>;
	/** 쓰던 글을 닫거나 바꾼다. 그 앞에 누른 자리의 답은 버린다 */
	drop(): void;
	close(): void;
};

type Client = Pick<PointerEvent, 'clientX' | 'clientY'>;
/** 누른 채로 있는 포인터. moved 면 끌고 있다 */
type Hold = { readonly id: number; readonly from: Client; moved: boolean };

/** picture 는 지금 고를 수 있는 그림이고, 움직이는 중이거나 고르지 않는 때면 null 이다. picked 는 고른 자리를 받는다 */
export function createPointing(o: {
	doc: Document;
	effects: Pick<StageEffects, 'after'>;
	picture(): ObjectStage | null;
	find: FindObject;
	picked(place: PickedPlace): void;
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
	let asking = false;
	let next: Client | null = null;
	const waiting = new Set<Promise<void>>();
	/** 글을 닫거나 바꿀 때마다 오른다. 그 앞에 누른 자리의 답은 다음 글에 넣지 않는다 */
	let turn = 0;
	let closed = false;

	const place = (box: HTMLElement, { x, y, w, h }: RequestMarkJson['region'], { canvas }: ObjectStage): void => {
		const [across, down] = [100 / canvas.width, 100 / canvas.height];
		Object.assign(box.style, { left: `${x * across}%`, top: `${y * down}%`, width: `${w * across}%`, height: `${h * down}%` });
	};
	/** 화면의 점을 덱 캔버스의 점으로 */
	const logical = ({ canvas, segment }: ObjectStage, { clientX, clientY }: Client): { x: number; y: number } => {
		const box = segment.placed.frame.stage.getBoundingClientRect();
		return { x: (clientX - box.x) * canvas.width / box.width, y: (clientY - box.y) * canvas.height / box.height };
	};
	const ask = (at: Client): Promise<FoundObject | null> => o.find(() => {
		const on = o.picture();
		return on && { on, x: at.clientX, y: at.clientY };
	});
	const show = (picked: PickedPlace | null, on: ObjectStage | null): void => {
		aim.hidden = picked === null || on === null;
		if (picked === null || on === null) return;
		place(aim, picked.region, on);
		if (aim.firstChild) aim.firstChild.textContent = picked.object ? [picked.object.name, picked.object.id].filter(Boolean).join(' ') : '';
	};

	const hover = async (at: Client): Promise<void> => {
		if (asking) {
			next = at;
			return;
		}
		asking = true;
		const found = await ask(at).catch(() => null);
		asking = false;
		const on = o.picture();
		// 누르는 중에는 끌어서 두른 네모가 보인다
		if (!closed && hold === null) show(found && on ? objectPlace(found, logical(on, at), on.canvas) : null, on);
		const queued = next;
		next = null;
		if (queued !== null && !closed) void hover(queued);
	};
	const press = async (at: Client): Promise<void> => {
		const on = o.picture();
		if (on === null) return;
		// 답이 오기 전에 다른 슬라이드로 넘겨도 누른 그림의 자리다
		const [pressed, spot] = [turn, logical(on, at)];
		const late = Promise.withResolvers<null>();
		const stop = o.effects.after(PATIENCE, () => late.resolve(null));
		const found = await Promise.race([ask(at).catch(() => null), late.promise]);
		stop();
		const picked = pressed === turn ? objectPlace(found, spot, on.canvas) : null;
		if (picked) o.picked(picked);
	};

	const down = (event: PointerEvent): void => {
		if (event.button !== 0 || !event.isPrimary || hold !== null) return;
		hold = { id: event.pointerId, from: { clientX: event.clientX, clientY: event.clientY }, moved: false };
	};
	const move = (event: PointerEvent): void => {
		if (hold === null) {
			if (event.pointerType !== 'touch' && event.target === layer) void hover({ clientX: event.clientX, clientY: event.clientY });
			return;
		}
		if (event.pointerId !== hold.id) return;
		hold.moved ||= Math.hypot(event.clientX - hold.from.clientX, event.clientY - hold.from.clientY) >= STILL;
		const on = o.picture();
		if (hold.moved) show(on && areaPlace(logical(on, hold.from), logical(on, event), on.canvas), on);
	};
	const up = (event: PointerEvent): void => {
		if (event.pointerId !== hold?.id) return;
		const { from, moved } = hold;
		hold = null;
		const on = o.picture();
		if (!moved) {
			const answer = press(from);
			waiting.add(answer);
			void answer.finally(() => waiting.delete(answer));
			return;
		}
		show(null, on);
		const picked = on && areaPlace(logical(on, from), logical(on, event), on.canvas);
		if (picked) o.picked(picked);
	};
	const cancel = (event: PointerEvent): void => {
		if (event.pointerId !== hold?.id) return;
		hold = null;
		show(null, null);
	};
	const leave = (): void => {
		next = null;
		if (hold === null) show(null, null);
	};
	const keepFocus = (event: MouseEvent): void => event.preventDefault();

	layer.addEventListener('pointerdown', down);
	layer.addEventListener('pointerleave', leave);
	layer.addEventListener('mousedown', keepFocus);
	// 끌다가 층을 벗어나도 듣는다
	o.doc.addEventListener('pointermove', move);
	o.doc.addEventListener('pointerup', up);
	o.doc.addEventListener('pointercancel', cancel);
	return {
		element: layer,
		draw: (marks) => {
			const on = o.picture();
			layer.hidden = on === null;
			if (on === null) {
				hold = null;
				show(null, null);
			}
			const box = on?.segment.placed.frame.stage.getBoundingClientRect();
			if (box) Object.assign(layer.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` });
			layer.replaceChildren(...(on === null ? [] : marks.map(({ n, region }) => {
				const mark = outline('ph-mark', markName(n));
				place(mark, region, on);
				// 화면 왼쪽 끝에 붙은 자리면 번호가 잘리지 않게 위에 두고, 위에도 자리가 없을 때만 네모 안에 둔다
				if (box !== undefined && box.x + region.x * box.width / on.canvas.width < BADGE) {
					mark.dataset.badge = box.y + region.y * box.height / on.canvas.height < BADGE ? 'inside' : 'above';
				}
				return mark;
			})), aim);
		},
		settled: async () => {
			while (waiting.size > 0) await Promise.allSettled(waiting);
		},
		drop: () => {
			turn += 1;
			waiting.clear();
		},
		close: () => {
			closed = true;
			o.doc.removeEventListener('pointermove', move);
			o.doc.removeEventListener('pointerup', up);
			o.doc.removeEventListener('pointercancel', cancel);
			layer.remove();
		}
	};
}
