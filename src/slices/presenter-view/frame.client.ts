// 지금 화면과 다음 화면의 틀. 틀마다 덱 카드의 문서(같은 출처의 플레이어 문서, 캡처 모드)를 iframe 으로 한 번 띄우고, 보일 정지 자리가
// 바뀔 때마다 그 문서의 캡처 창구 window.__deck 의 seek 로 옮긴다. 문서를 다시 싣지 않으므로 장면과 테마는 한 번만 받는다.
// 캡처 모드라 장면은 그 자리의 기준 화면에 서고, 스스로 넘어가지 않으며 키를 듣지 않는다.
// iframe 은 inert 다. 초점과 누름을 받지 않아 발표자 보기의 키가 iframe 으로 새지 않는다.
// 창에서 읽는 값은 꼴을 확인해 쓴다. 창구가 없거나(404·503 의 글 문서) 옮기다 실패하면 틀에 data-state="failed" 를 단다.

/** 덱 카드 문서의 창구에서 이 파일이 쓰는 것 */
export type FrameDeck = { stops(): number; seek(at: number): Promise<void>; ready(): Promise<void> };

const field = (from: unknown, name: string): unknown =>
	typeof from === 'object' && from !== null ? Reflect.get(from, name) : undefined;

/** 창의 캡처 창구. 꼴이 맞지 않거나 읽다 던지면(다른 출처의 문서) null */
const deckOf = (win: unknown): FrameDeck | null => {
	try {
		const deck = field(win, '__deck');
		const stops = field(deck, 'stops');
		const seek = field(deck, 'seek');
		const ready = field(deck, 'ready');
		if (typeof stops !== 'function' || typeof seek !== 'function' || typeof ready !== 'function') return null;
		return {
			stops: () => Number(Reflect.apply(stops, deck, [])),
			seek: (at) => Promise.resolve(Reflect.apply(seek, deck, [at])),
			ready: () => Promise.resolve(Reflect.apply(ready, deck, []))
		};
	} catch {
		return null;
	}
};

export type StopFrame = {
	/** 그 정지 자리를 보인다. null 이면 보일 자리가 없다(덱의 끝) */
	show(at: number | null): void;
	close(): void;
};

/** 한 틀에 문서를 싣고, 처음 연 뒤와 다시 연 뒤마다 캡처 창구를 건넨다. 닫는 함수가 연결을 거둔다. */
export type ConnectFrame = (frame: HTMLIFrameElement, src: string, connected: (deck: FrameDeck | null | 'expired') => void) => () => void;

/** 허브에서는 같은 출처의 덱 카드 문서에 직접 닿는다. */
export const connectCard: ConnectFrame = (frame, src, connected) => {
	const loaded = (): void => {
		const expired = frame.contentDocument?.querySelector('meta[name="ph-card-expired"]');
		connected(expired ? 'expired' : deckOf(frame.contentWindow));
	};
	frame.addEventListener('load', loaded);
	frame.src = src;
	return () => frame.removeEventListener('load', loaded);
};

/** box 안에 덱 카드 또는 구운 문서를 띄운다. 허브가 요청한 판을 더는 갖고 있지 않으면 expired로 알린다. */
export function createStopFrame(
	box: HTMLElement, src: string, label: string, connect: ConnectFrame = connectCard, expired?: () => void
): StopFrame {
	const doc = box.ownerDocument;
	const frame = doc.createElement('iframe');
	frame.title = label;
	frame.tabIndex = -1;
	frame.setAttribute('inert', '');
	frame.setAttribute('aria-hidden', 'true');
	frame.className = 'ph-presenter-frame-doc';
	box.dataset.state = 'loading';
	let deck: FrameDeck | null = null;
	/** 보일 자리. 아직 청하지 않았으면 undefined 다 */
	let wanted: number | null | undefined = undefined;
	let closed = false;
	/** 가장 새로 청한 옮기기의 차례. 늦게 끝난 앞 옮기기의 결과는 버린다 */
	let turn = 0;

	const apply = (): void => {
		if (closed || deck === null || wanted === undefined) return;
		// 끝도 하나의 청함이다. 차례를 올려 늦게 끝난 앞 옮기기가 끝 표시를 덮지 않게 한다
		const mine = ++turn;
		if (wanted === null) {
			box.dataset.state = 'end';
			return;
		}
		const at = wanted;
		if (at >= deck.stops()) {
			box.dataset.state = 'failed';
			return;
		}
		// 끝 표시는 iframe 을 숨긴다. 파일로 연 덱의 iframe 은 다른 출처라 숨은 동안 그리지 못해 옮기기가 끝나지 않으니, 먼저 보인다
		if (box.dataset.state === 'end') box.dataset.state = 'loading';
		deck.seek(at).then(
			() => {
				if (!closed && mine === turn) box.dataset.state = 'shown';
			},
			(error: unknown) => {
				// 더 새 옮기기가 앞 것을 밀어냈으면 그 옮기기가 틀의 상태를 정한다. 오류는 iframe 의 것이라 이 창의 Error 가 아니다
				if (closed || mine !== turn || field(error, 'name') === 'seek-superseded') return;
				box.dataset.state = 'failed';
			}
		);
	};

	const disconnect = connect(frame, src, (found) => {
		const mine = ++turn;
		deck = null;
		if (found === null || found === 'expired') {
			box.dataset.state = 'failed';
			if (found === 'expired') expired?.();
			return;
		}
		// 덱 카드의 문서는 첫 자리를 열며 시작한다. 그 자리가 준비된 뒤(실패해도) 청한 자리로 옮긴다
		found
			.ready()
			.catch(() => undefined)
			.then(() => {
				if (closed || mine !== turn) return;
				deck = found;
				apply();
			});
	});
	box.append(frame);

	return {
		show: (at) => {
			if (at === wanted && box.dataset.state !== 'failed') return;
			wanted = at;
			apply();
		},
		close: () => {
			closed = true;
			disconnect();
			frame.remove();
		}
	};
}
