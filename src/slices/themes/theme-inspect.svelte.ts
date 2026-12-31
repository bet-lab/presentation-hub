/** 크게 본 그림의 틀에 여백과 글자를 묻고, 틀이 다시 그려지면 고른 요소까지 다시 묻는다. 덱과 테마는 바꾸지 않는다. */
import { isSameElement } from './theme-inspect.client.ts';
import { inspectQuery, readInspection, type Inspection, type Pick } from './theme-inspect.wire.ts';

type Asked = { frame: HTMLIFrameElement; stop: number; canvas: { w: number; h: number } };

/** 무대가 답할 때까지 기다리는 시간(ms) */
const WAIT = 5000;
let serial = 0;

export function themeInspection() {
	/** of 는 잰 그림이다. 다른 그림을 보고 있으면 앞 값을 지금 값처럼 보이지 않는다 */
	let reading = $state.raw<{ of: string; value: Inspection }>();
	let failed = $state(false);
	let chosen: { at: number; name: string; text: string } | null = null;
	let ask: ((pick: Pick | null) => void) | undefined;

	/** 그려진 틀에 붙는다. 돌려준 함수를 부르면 뗀다 */
	function connect(of: string, { frame, stop, canvas }: Asked) {
		let waiting = 0;
		let picking = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const send = (pick: Pick | null) => {
			waiting = ++serial;
			clearTimeout(timer);
			timer = setTimeout(() => { failed = true; }, WAIT);
			frame.contentWindow?.postMessage(inspectQuery(waiting, stop, canvas, pick), location.origin);
		};
		const receive = (event: MessageEvent<unknown>) => {
			if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
			const value = readInspection(event.data);
			if (!value || value.serial !== waiting || value.stop !== stop) return;
			clearTimeout(timer);
			failed = false;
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
		addEventListener('message', receive);
		send(chosen && { at: chosen.at });
		return () => {
			removeEventListener('message', receive);
			clearTimeout(timer);
			ask = undefined;
		};
	}

	return {
		of: (key: string) => reading?.of === key ? reading.value : undefined,
		get failed() { return failed; },
		connect,
		/** 요소를 고른다. null 이면 고른 것을 거두고 안내선만 다시 잰다 */
		pick(at: Pick | null) { ask?.(at); }
	};
}

export type ThemeInspection = ReturnType<typeof themeInspection>;
