// SSE 구독자를 관리한다. 알림 하나를 붙어 있는 모든 화면에 보내고, 새로 붙은 화면에는 인사(그때의 상태)부터 보낸다.
import { randomUUID } from 'node:crypto';

export type Notice = { event: string; data: unknown };

export type Notifier = {
	/** 조회와 구독 사이에 놓친 알림이 있는지 대조한다. 알리미를 다시 만들어도 앞 판을 재사용하지 않는다. */
	revision(): string;
	publish(notice: Notice): void;
	/** text/event-stream 응답. 구독한 때의 판을 `subscribed`로 바로 보내고, 인사는 정해지는 대로 먼저 보낸다 */
	subscribe(greeting: Promise<Notice[]>): Response;
	/** 붙어 있는 연결을 모두 닫는다. 서버가 끝날 때 열린 연결이 종료를 붙잡지 않게 한다 */
	close(): void;
};

// 프록시나 브라우저가 쉬는 연결을 끊지 않게 보내는 주석 줄
const KEEP_ALIVE_MS = 15_000;

const encoder = new TextEncoder();
const frame = (notice: Notice, id: string): Uint8Array =>
	encoder.encode(`id: ${id}\nevent: ${notice.event}\ndata: ${JSON.stringify(notice.data)}\n\n`);

export function createNotifier(): Notifier {
	const subscribers = new Set<ReadableStreamDefaultController<Uint8Array>>();
	// 인사를 기다리는 동안 이미 보낸 종류는 인사에서 뺀다. 늦게 풀린 앞 상태로 되돌리거나 두 번 보내지 않는다.
	const greetingSent = new WeakMap<ReadableStreamDefaultController<Uint8Array>, Set<string>>();
	let revision: string = randomUUID();
	let closed = false;

	const send = (controller: ReadableStreamDefaultController<Uint8Array>, bytes: Uint8Array): void => {
		try {
			controller.enqueue(bytes);
		} catch {
			// 이미 닫힌 연결이다
			subscribers.delete(controller);
		}
	};

	const keepAlive = setInterval(() => {
		for (const controller of subscribers) send(controller, encoder.encode(': keep-alive\n\n'));
	}, KEEP_ALIVE_MS);
	keepAlive.unref();

	return {
		revision: () => revision,
		publish: (notice) => {
			revision = randomUUID();
			const bytes = frame(notice, revision);
			for (const controller of subscribers) {
				greetingSent.get(controller)?.add(notice.event);
				send(controller, bytes);
			}
		},
		subscribe: (greeting) => {
			let mine: ReadableStreamDefaultController<Uint8Array> | null = null;
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					if (closed) {
						controller.close();
						return;
					}
					mine = controller;
					subscribers.add(controller);
					// 비동기 인사를 기다리는 동안 전달하는 실제 변경에는 각각 새 id가 있다.
					const welcome = 'greeting:' + revision;
					const sent = new Set<string>();
					greetingSent.set(controller, sent);
					// 첫 빌드를 기다리거나 보낼 상태가 없는 인사와 별개로, 놓친 알림이 있는지는 판만으로 가릴 수 있다.
					send(controller, frame({ event: 'subscribed', data: {} }, welcome));
					greeting.then(
						(notices) => {
							greetingSent.delete(controller);
							if (!subscribers.has(controller)) return;
							for (const notice of notices) if (!sent.has(notice.event)) send(controller, frame(notice, welcome));
						},
						(error: unknown) => {
							greetingSent.delete(controller);
							console.error('SSE 인사를 만들지 못했다', error);
						}
					);
				},
				cancel() {
					if (mine !== null) subscribers.delete(mine);
				}
			});
			return new Response(stream, {
				headers: {
					'content-type': 'text/event-stream; charset=utf-8',
					'cache-control': 'no-cache, no-transform',
					'x-accel-buffering': 'no'
				}
			});
		},
		close: () => {
			closed = true;
			clearInterval(keepAlive);
			for (const controller of subscribers) {
				try {
					controller.close();
				} catch {
					// 이미 닫혔다
				}
			}
			subscribers.clear();
		}
	};
}
