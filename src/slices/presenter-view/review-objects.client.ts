import type { PresenterDeck } from './boot.model.ts';
import { connectCard } from './frame.client.ts';
import type { RequestMemo, RequestPin } from './mark-request.wire.ts';
import type { RequestPins } from './review-pins.client.ts';

export type Pick = Omit<RequestPin, 'n'>;
type LookupResult = Pick[] | null | 'changed';
export type LookUp = (point: { x: number; y: number }, touch: boolean, signal: AbortSignal) => Promise<LookupResult>;

let serial = 0;

/**
 * 현재·다음 미리보기와 별도로 정지 그림과 같은 크기의 덱 카드를 잠시 연다.
 * 무대에는 자리와 좌표만 보낸다. 빈 곳([]), 판 변경('changed'), 조회 실패(null)를 구분한다.
 */
export function cardLookup(
	preview: HTMLElement, deck: PresenterDeck, target: RequestMemo['target'], pins: RequestPins, current: () => Promise<boolean | 'changed'>
): LookUp | undefined {
	const win = preview.ownerDocument.defaultView;
	const address = new URL(deck.frame.href);
	if (!win || deck.baked || address.origin !== win.location.origin || address.searchParams.has('copy')
		|| !deck.requestPictures?.get(target.segmentId)) return;
	const { at: stop, progress } = target;
	const anchor = deck.stops[stop]?.anchor;
	const { w, h } = deck.canvas;
	return (point, touch, signal) => new Promise((resolve) => {
		if (signal.aborted || !preview.isConnected || anchor?.id !== target.segmentId || anchor.progress !== progress) return resolve(null);
		const frame = preview.ownerDocument.createElement('iframe');
		frame.className = 'ph-review-lookup';
		frame.title = '요청 대상 확인';
		frame.tabIndex = -1;
		frame.setAttribute('aria-hidden', 'true');
		frame.setAttribute('inert', '');
		const expected = { stop, progress, serial: ++serial };
		let finished = false;
		let document: Document | null = null;
		const done = (picks: LookupResult) => {
			if (finished) return;
			finished = true;
			win.clearTimeout(timer);
			signal.removeEventListener('abort', cancel);
			win.removeEventListener('message', answer);
			disconnect();
			frame.remove();
			resolve(picks);
		};
		const cancel = () => done(null);
		const same = () => !finished && frame.isConnected && document && document === frame.contentDocument;
		const answer = (event: MessageEvent<unknown>) => {
			if (event.source !== frame.contentWindow || event.origin !== address.origin) return;
			done(same() ? pins.objects(deck.canvas, event.data, expected) : null);
		};
		const timer = win.setTimeout(cancel, 15_000);
		signal.addEventListener('abort', cancel, { once: true });
		const disconnect = connectCard(frame, address.href, (card) => {
			if (!card || document) return cancel();
			document = frame.contentDocument;
			if (card === 'expired') {
				void current().then((result) => done(same() && result === 'changed' ? result : null), cancel);
				return;
			}
			const matchingCard = () => {
				if (!same()) return cancel();
				const count = card.stops();
				if (count === deck.stops.length) return true;
				done(Number.isSafeInteger(count) && count > 0 ? 'changed' : null);
			};
			const ask = async () => {
				await card.ready();
				if (!matchingCard()) return;
				await card.seek(stop);
				await card.ready();
				if (!matchingCard()) return;
				const version = await current();
				if (!same() || !version) return cancel();
				if (version === 'changed') return done(version);
				win.addEventListener('message', answer);
				frame.contentWindow?.postMessage({
					type: 'picture-find', ...expected, w, h, x: point.x, y: point.y, choice: touch ? 'touch' : 'point'
				}, address.origin);
			};
			void ask().catch(cancel);
		});
		preview.append(frame);
	});
}
