// 덱 카드의 iframe 이 그 덱의 첫 정지 자리를 그렸는지 안다. 카드의 문서는 같은 출처의 플레이어 문서(캡처 모드)라, load 뒤에 그
// 문서의 캡처 창구 window.__deck 의 ready() 를 기다린다. 풀리면 그렸고, 거절하면 못 그렸다. 문서에 창구가 없으면(404·503 의 글
// 문서) 못 그린 것이다. 창에서 읽는 값은 꼴을 확인해 쓴다. 다른 출처의 문서(브라우저의 연결 오류 문서 등)를 띄워 창을 읽다가 던져도
// 못 그린 것이다.
// 문서가 다시 읽히면 앞 문서를 기다린 결과는 버린다. 그만 보면(카드가 자리를 잃었다, 화면이 사라졌다) 기다리던 결과도 버린다.
// 차례는 덱 목록 받기와 같은 createLoadTurns 로 센다.
import { FrameDrawn, FrameFailed } from './card-picture.model.ts';
import { createLoadTurns } from './load-turns.client.ts';

/** 카드의 iframe 에서 이 파일이 쓰는 것 */
export type CardFrameElement = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { readonly contentWindow: unknown };

const field = (from: unknown, name: string): unknown =>
	typeof from === 'object' && from !== null ? Reflect.get(from, name) : undefined;

/** src 를 싣기 전의 빈 문서다. 다른 출처의 문서(브라우저의 연결 오류 문서 등)를 띄운 창은 읽으면 던지는데, 그 문서는 빈 문서가 아니다 */
const isBlank = (win: unknown): boolean => {
	try {
		return field(field(win, 'location'), 'href') === 'about:blank';
	} catch {
		return false;
	}
};

/** 문서의 창이 그렸는지 기다린다. 창을 읽거나 기다리다 던지면 못 그렸다 */
async function drawOutcome(win: unknown): Promise<FrameDrawn | FrameFailed> {
	try {
		const deck = field(win, '__deck');
		const ready = field(deck, 'ready');
		if (typeof ready !== 'function') return new FrameFailed();
		const pending: unknown = Reflect.apply(ready, deck, []);
		// 창구의 ready 는 약속을 돌려준다. 약속이 아니면 창구가 아니다
		if (typeof field(pending, 'then') !== 'function') return new FrameFailed();
		await pending;
		return new FrameDrawn();
	} catch {
		return new FrameFailed();
	}
}

/** 카드의 iframe 을 본다. 문서를 기다린 끝을 report 로 알린다. 돌려준 함수로 그만 본다 */
export function watchFrame(frame: CardFrameElement, report: (outcome: FrameDrawn | FrameFailed) => void): () => void {
	const turns = createLoadTurns();
	const loaded = (): void => {
		const win = frame.contentWindow;
		if (isBlank(win)) return;
		const current = turns.start();
		void drawOutcome(win).then((outcome) => {
			if (current()) report(outcome);
		});
	};
	frame.addEventListener('load', loaded);
	return () => {
		turns.stop();
		frame.removeEventListener('load', loaded);
	};
}
