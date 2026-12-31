/** 크게 본 그림의 틀에 여백과 글자를 묻고, 틀이 다시 그려지거나 크기가 바뀌면 고른 요소까지 다시 묻는다. 덱과 테마는 바꾸지 않는다. */
import { isSameElement } from './theme-inspect.client.ts';
import { inspectQuery, readInspection, type Inspection, type Pick } from './theme-inspect.wire.ts';

type Asked = { frame: HTMLIFrameElement; stop: number; canvas: { w: number; h: number } };

/** 무대가 답할 때까지 기다리는 시간(ms) */
const WAIT = 5000;
/** 답이 이보다 늦으면 앞 요소의 값을 거둔다(ms). 곧 오는 답에는 표가 깜박이지 않게 둔다 */
const STALE = 300;
/** 틀의 크기가 이만큼 그대로이면 배치가 끝난 것으로 보고 다시 잰다(ms) */
const CALM = 150;
let serial = 0;

export function themeInspection() {
	/** of 는 잰 그림이다. 다른 그림을 보고 있으면 앞 값을 지금 값처럼 보이지 않는다 */
	let reading = $state.raw<{ of: string; value: Inspection }>();
	let failed = $state(false);
	let initial: number | undefined;
	let chosen: { at: number; name: string; text: string } | null = null;
	let ask: ((pick: Pick | null) => void) | undefined;
	/** 마지막으로 물은 것. 답을 받지 못하면 그대로 다시 묻는다 */
	let asked: Pick | null = null;

	/** 그려진 틀에 붙는다. 돌려준 함수를 부르면 뗀다 */
	function connect(of: string, { frame, stop, canvas }: Asked) {
		let waiting = 0;
		let picking = false;
		let timers: ReturnType<typeof setTimeout>[] = [];
		const settle = () => { for (const timer of timers) clearTimeout(timer); };
		const send = (pick: Pick | null) => {
			waiting = ++serial;
			asked = pick;
			failed = false;
			settle();
			timers = [
				setTimeout(() => { if (reading) reading = { ...reading, value: { ...reading.value, picked: null } }; }, STALE),
				setTimeout(() => {
					// 실패를 알린 뒤에 온 답은 받지 않는다. 번호는 1 부터라 0 과 맞는 답은 없다
					waiting = 0;
					failed = true;
					reading = undefined;
				}, WAIT)
			];
			frame.contentWindow?.postMessage(inspectQuery(waiting, stop, canvas, pick), location.origin);
		};
		const receive = (event: MessageEvent<unknown>) => {
			if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
			const value = readInspection(event.data);
			if (!value || value.serial !== waiting || value.stop !== stop) return;
			settle();
			waiting = 0;
			const picked = value.picked && 'at' in value.picked ? value.picked : null;
			// 다시 그린 화면의 같은 차례에 다른 요소가 있으면 고른 것을 거둔다
			const lost = !picking && chosen !== null && !(picked && isSameElement(chosen, picked));
			if (lost || (picking && !picked)) chosen = null;
			else if (picked) chosen = { at: picked.at, name: picked.name, text: picked.text };
			reading = { of, value: lost ? { ...value, picked: null } : value };
		};
		ask = (pick) => {
			picking = true;
			if (!pick) chosen = null;
			send(pick);
		};
		// 테마가 창의 폭에 따라 다른 값을 쓰면 크기만 바뀌어도 그림이 달라진다
		const sizeOf = () => `${frame.clientWidth}/${frame.clientHeight}`;
		let size = sizeOf();
		let resized: ReturnType<typeof setTimeout> | undefined;
		const observer = new ResizeObserver(() => {
			if (sizeOf() === size) return;
			size = sizeOf();
			clearTimeout(resized);
			resized = setTimeout(() => {
				// 답을 받지 못한 물음이 있으면 그것을 다시 묻고, 아니면 고른 요소가 그대로 있는지 본다
				if (waiting || failed) return send(asked);
				picking = false;
				send(chosen && { at: chosen.at });
			}, CALM);
		});
		observer.observe(frame);
		addEventListener('message', receive);
		send(initial === undefined ? chosen && { at: chosen.at } : { at: initial });
		initial = undefined;
		return () => {
			observer.disconnect();
			clearTimeout(resized);
			removeEventListener('message', receive);
			settle();
			ask = undefined;
		};
	}

	return {
		of: (key: string) => reading?.of === key ? reading.value : undefined,
		get failed() { return failed; },
		select(at?: number) { initial = at; chosen = null; reading = undefined; },
		connect,
		/** 요소를 고른다. null 이면 고른 것을 거두고 안내선만 다시 잰다 */
		pick(at: Pick | null) { ask?.(at); },
		/** 답을 받지 못한 물음을 다시 보낸다 */
		retry() { ask?.(asked); }
	};
}

export type ThemeInspection = ReturnType<typeof themeInspection>;
