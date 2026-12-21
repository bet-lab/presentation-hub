/**
 * file: 문서끼리는 상대 창의 프로퍼티를 읽을 수 없다. 그래서 지금·다음마다 같은 파일을 캡처 해시로 열고
 * 그 틀에만 전한 포트로 화면을 옮긴다. 문서 주소를 유지하므로 media/ 옆 파일도 똑같이 찾는다.
 */
import type { ConnectFrame, FrameDeck } from './frame.client.ts';

/** 캡처 쪽에서 온 자리 수나 부모가 청한 차례·자리 번호를 검사한다. */
const index = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** 한 틀이 부모에게만 내주는 창구. 첫 자리의 준비를 기다린 뒤, 매번 옮긴 자리의 준비까지 확인해 답한다. */
export function serveBakedFrame(win: Window, deck: FrameDeck): void {
	const key = win.location.hash;
	if (win === win.parent || !/^#capture=[0-9a-f]{32}$/.test(key)) return;
	const accept = (event: MessageEvent<unknown>): void => {
		if (event.source !== win.parent || event.data !== key || event.ports.length !== 1) return;
		const port = event.ports[0];
		if (port === undefined) return;
		win.removeEventListener('message', accept);
		win.addEventListener('pagehide', (event) => {
			if (!event.persisted) port.close();
		});
		let latest = 0;
		port.onmessage = ({ data }: MessageEvent<unknown>) => {
			if (!Array.isArray(data) || data.length !== 2) return;
			const [turn, at] = data;
			if (!index(turn) || turn <= latest || !index(at) || at >= deck.stops()) return;
			latest = turn;
			const reply = (ok: boolean): void => {
				if (latest === turn) port.postMessage([turn, ok]);
			};
			void deck.seek(at).then(() => deck.ready()).then(() => reply(true), () => reply(false));
		};
		// 첫 자리만 실패해도 다른 자리로 옮길 수 있다.
		void deck.ready().catch(() => undefined).then(() => port.postMessage(deck.stops()));
	};
	win.addEventListener('message', accept);
}

/** 포트마다 한 번에 마지막 옮기기만 기다린다. 문서를 다시 읽을 때 이전 포트와 그 답은 거둔다. */
export const connectBakedFrame: ConnectFrame = (frame, src, connected) => {
	const key = '#capture=' + Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
	let disconnect = (): void => {};
	const loaded = (): void => {
		disconnect();
		const target = frame.contentWindow;
		if (target === null) return connected(null);
		const { port1, port2 } = new MessageChannel();
		let latest = 0;
		let finish: ((ok: boolean) => void) | undefined;
		const timer = setTimeout(() => {
			disconnect();
			connected(null);
		}, 30_000);
		disconnect = () => {
			clearTimeout(timer);
			port1.onmessage = null;
			port1.close();
			finish?.(false);
			finish = undefined;
		};
		port1.onmessage = ({ data: total }: MessageEvent<unknown>) => {
			if (!index(total)) return;
			clearTimeout(timer);
			port1.onmessage = ({ data }: MessageEvent<unknown>) => {
				if (!Array.isArray(data) || data.length !== 2 || data[0] !== latest || typeof data[1] !== 'boolean') return;
				finish?.(data[1]);
				finish = undefined;
			};
			connected({
				stops: () => total,
				ready: () => Promise.resolve(),
				seek: (at) => new Promise<void>((resolve, reject) => {
					finish?.(false);
					finish = (ok) => ok ? resolve() : reject(new Error('구운 덱의 화면을 옮기지 못했다'));
					port1.postMessage([++latest, at]);
				})
			});
		};
		// file: 에서는 대상 출처 대신 그 틀의 창과 캡처 해시를 짝으로 쓴다.
		target.postMessage(key, '*', [port2]);
	};
	frame.addEventListener('load', loaded);
	frame.src = src + key;
	return () => {
		frame.removeEventListener('load', loaded);
		disconnect();
	};
};
