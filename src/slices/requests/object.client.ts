/** 마우스가 지나간 자리는 마지막 것만 남기고, 누른 자리는 하나씩 모두 확인한다. */
import type { Canvas, Region } from './pin.client.ts';
import { objectQuery, pictureQuery, readObjectReply, type FoundObjectJson, type PreviewPicture, type ScenePicture } from './object.wire.ts';
import type { ObjectJson } from './request.wire.ts';

type Point = { x: number; y: number };
/** 빈 곳이라는 답과 답을 받지 못한 경우(null)를 구분한다. */
type Answer = { picks: ObjectPick[] };
/** 물체 하나를 묻던 핀과 마우스 미리보기에는 이 칸을 보내지 않는다. */
type Choice = 'area' | 'point' | 'touch';
/** 기다리는 동안 창이 같은 문서와 그림에 머물러야 한다. */
type Waiting = {
	frame: HTMLIFrameElement; doc: Document; target: PreviewPicture | ScenePicture; canvas: Canvas;
	done: (answer: Answer | null) => void; timer: ReturnType<typeof setTimeout>;
};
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

/** 같은 창에서 선택 도구를 다시 열어도 앞서 보낸 번호를 재사용하지 않는다. */
const serials = new WeakMap<Window, number>();

/** 무대가 답한 순간뿐 아니라 물었을 때에도 같은 그림이었는지 확인한다. */
function matches(target: PreviewPicture | ScenePicture, reply: NonNullable<ReturnType<typeof readObjectReply>>) {
	if ('document' in target) return reply.type === 'object-found' && reply.document === target.document &&
		reply.generation === target.generation && reply.segment === target.segment && reply.seq === target.seq;
	return reply.type === 'picture-found' && reply.stop === ('stop' in target ? target.stop : undefined) &&
		(target.scene === undefined || reply.scene === target.scene) && (target.progress === undefined || reply.progress === target.progress);
}

/** 그림마다 고르는 동안 열어 둔다. 닫으면 기다리던 답과 타이머를 모두 거둔다. */
export function createObjectFinder(o: { frame(): HTMLIFrameElement | null; picture(): PreviewPicture | ScenePicture; canvas(): Canvas }) {
	const waiting = new Map<number, Waiting>();
	let hover: number | null = null;
	let next: { point: Point; done: Waiting['done'] } | null = null;
	let closed = false;

	/** 한 번 보낸 물음은 답·시간 초과·취소 중 먼저 온 것으로 한 번만 끝낸다. */
	function send(point: Point, wait: number, done: Waiting['done'], choice?: Choice) {
		const frame = o.frame(), player = frame?.contentWindow, doc = frame?.contentDocument;
		if (closed || !frame?.isConnected || !player || !doc) return done(null);
		const serial = (serials.get(player) ?? 0) + 1;
		serials.set(player, serial);
		const target = { ...o.picture() };
		const { w, h } = o.canvas();
		const query = 'document' in target ? objectQuery(target, serial, point) : pictureQuery(target, serial, point, { w, h });
		if (wait === LOOK) hover = serial;
		waiting.set(serial, { frame, doc, target, canvas: { w, h }, done, timer: setTimeout(() => settle(serial, null), wait) });
		player.postMessage(choice ? { ...query, choice } : query, location.origin);
	}

	/** 지나간 점을 기다리고 있었다면, 그 사이 마지막으로 가리킨 자리만 이어 묻는다. */
	function settle(serial: number, answer: Answer | null) {
		const asked = waiting.get(serial);
		if (!asked) return;
		waiting.delete(serial);
		clearTimeout(asked.timer);
		asked.done(answer);
		if (hover !== serial) return;
		hover = null;
		const queued = next;
		next = null;
		if (queued) send(queued.point, LOOK, queued.done);
	}

	/** 같은 WindowProxy라도 문서를 다시 읽었으면 앞 그림의 답은 쓰지 않는다. */
	function onMessage(event: MessageEvent<unknown>) {
		const frame = o.frame();
		if (!frame || event.origin !== location.origin || event.source !== frame.contentWindow) return;
		const reply = readObjectReply(event.data);
		if (!reply) return;
		const asked = waiting.get(reply.serial);
		if (!asked || !matches(asked.target, reply)) return;
		const { w, h } = o.canvas();
		if (!frame.isConnected || frame !== asked.frame || frame.contentDocument !== asked.doc ||
			w !== asked.canvas.w || h !== asked.canvas.h || !matches(o.picture(), reply)) return settle(reply.serial, null);
		const found = reply.candidates ?? (reply.object ? [reply.object] : []);
		const picks = new Map<string, ObjectPick>();
		for (const item of found) {
			const region = objectRegion(item, asked.canvas);
			if (!region) continue;
			const pick = { object: objectJson(item), region };
			picks.set(JSON.stringify(pick), pick);
		}
		settle(reply.serial, { picks: [...picks.values()] });
	}
	window.addEventListener('message', onMessage);

	/** 누른 자리의 물음은 다른 누름이 취소하지 않는다. */
	function cancelLook() {
		next?.done(null);
		next = null;
		if (hover !== null) settle(hover, null);
	}

	/** 답이 오지 않으면 null, 현재 그림의 빈 곳이면 후보가 비어 있다. */
	function select(point: Point, choice?: Choice) {
		cancelLook();
		return new Promise<Answer | null>((resolve) => send(point, PRESS, resolve, choice));
	}

	return {
		find: async (point: Point) => {
			const answer = await new Promise<Answer | null>((resolve) => {
				if (hover === null) return send(point, LOOK, resolve);
				next?.done(null);
				next = { point, done: resolve };
			});
			return answer?.picks[0] ?? null;
		},
		/** 기존 한 곳짜리 핀은 못 찾은 경우와 응답이 없는 경우를 같은 방식으로 처리한다. */
		press: async (point: Point) => (await select(point))?.picks[0] ?? null,
		select,
		/** 닫은 도구의 늦은 응답은 다음 선택 도구에 영향을 주지 않는다. */
		close() {
			closed = true;
			window.removeEventListener('message', onMessage);
			cancelLook();
			for (const serial of waiting.keys()) settle(serial, null);
		}
	};
}
