// 마우스가 가리키는 물체를 무대에 묻는다. 한 번에 하나만 묻고, 답을 기다리는 사이 온 점은 마지막 것만 이어서 묻는다.
import type { Canvas, Picture, Region } from './pin.client.ts';
import { objectQuery, readObjectReply, type FoundObjectJson } from './object.wire.ts';
import type { ObjectJson } from './request.wire.ts';

type Point = { x: number; y: number };
type Done = (pick: ObjectPick | null) => void;
/** 고른 물체와 캔버스 안으로 자른 둘레 */
export type ObjectPick = { object: ObjectJson; region: Region };

/** 마우스를 따라가며 물을 때와 눌러서 물을 때 답을 기다리는 시간(ms). 캔버스에 처음 물으면 무대가 찾을 채비를 하느라 오래 걸린다 */
const LOOK = 600;
const PRESS = 4000;

/** 캔버스 밖으로 나간 둘레는 보이는 만큼만 남긴다 */
export function objectRegion({ rect: { x, y, w, h } }: FoundObjectJson, canvas: Canvas): Region | null {
	const left = Math.max(0, x), top = Math.max(0, y);
	const width = Math.min(canvas.w, x + w) - left, height = Math.min(canvas.h, y + h) - top;
	return width > 0 && height > 0 ? { x: left, y: top, w: width, h: height } : null;
}

/** 요청 파일에 적을 꼴. 무대가 모른다고 한 칸은 적지 않는다 */
export function objectJson({ name, id, data, from, code }: FoundObjectJson): ObjectJson {
	return {
		name, ...(id && { id }), ...(Object.keys(data).length && { data }), ...(from && { from }),
		...(code && {
			code: { file: code.file, line: code.line, ...(code.nth && code.of && { nth: code.nth, of: code.of }), ...(code.by.length && { by: code.by }) }
		})
	};
}

export function createObjectFinder(o: { frame(): HTMLIFrameElement | null; picture(): Picture; canvas(): Canvas }) {
	let serial = 0;
	let waiting: { serial: number; done: Done; timer: ReturnType<typeof setTimeout> } | null = null;
	let next: { point: Point; done: Done } | null = null;

	function send(point: Point, wait: number, done: Done) {
		const player = o.frame()?.contentWindow;
		if (!player) return done(null);
		const mine = ++serial;
		waiting = { serial: mine, done, timer: setTimeout(() => settle(mine, null), wait) };
		player.postMessage(objectQuery(o.picture(), mine, point), location.origin);
	}
	function settle(mine: number, pick: ObjectPick | null) {
		if (waiting?.serial !== mine) return;
		const { done, timer } = waiting;
		clearTimeout(timer);
		waiting = null;
		const queued = next;
		next = null;
		done(pick);
		if (queued) send(queued.point, LOOK, queued.done);
	}
	function onMessage(event: MessageEvent<unknown>) {
		if (event.origin !== location.origin || event.source !== o.frame()?.contentWindow) return;
		const reply = readObjectReply(event.data);
		const { document, seq } = o.picture();
		if (!reply || reply.document !== document) return;
		const region = reply.object && reply.seq === seq ? objectRegion(reply.object, o.canvas()) : null;
		settle(reply.serial, reply.object && region ? { object: objectJson(reply.object), region } : null);
	}
	window.addEventListener('message', onMessage);

	/** 하던 물음을 버린다 */
	function drop() {
		next?.done(null);
		next = null;
		if (waiting) settle(waiting.serial, null);
	}

	return {
		find: (point: Point) => new Promise<ObjectPick | null>((resolve) => {
			if (!waiting) return send(point, LOOK, resolve);
			next?.done(null);
			next = { point, done: resolve };
		}),
		/** 누른 자리를 바로 묻는다 */
		press: (point: Point) => new Promise<ObjectPick | null>((resolve) => {
			drop();
			send(point, PRESS, resolve);
		}),
		close() {
			window.removeEventListener('message', onMessage);
			drop();
		}
	};
}
