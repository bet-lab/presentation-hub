// SSE 구독자를 관리한다. 알림 하나를 붙어 있는 모든 화면에 보내고, 새로 붙은 화면에는 인사(그때의 상태)부터 보낸다.

export type Notice = { event: string; data: unknown };

export type Notifier = {
	publish(notice: Notice): void;
	/** text/event-stream 응답. 인사는 정해지는 대로 먼저 보낸다 */
	subscribe(greeting: Promise<Notice[]>): Response;
	/** 붙어 있는 연결을 모두 닫는다. 서버가 끝날 때 열린 연결이 종료를 붙잡지 않게 한다 */
	close(): void;
};

// 프록시나 브라우저가 쉬는 연결을 끊지 않게 보내는 주석 줄
const KEEP_ALIVE_MS = 15_000;

const encoder = new TextEncoder();
const frame = (notice: Notice): Uint8Array =>
	encoder.encode(`event: ${notice.event}\ndata: ${JSON.stringify(notice.data)}\n\n`);

export function createNotifier(): Notifier {
	const subscribers = new Set<ReadableStreamDefaultController<Uint8Array>>();
	// 인사를 기다리는 동안 이미 보낸 종류는 인사에서 뺀다. 늦게 풀린 앞 상태로 되돌리거나 두 번 보내지 않는다.
	const greetingSent = new WeakMap<ReadableStreamDefaultController<Uint8Array>, Set<string>>();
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
		publish: (notice) => {
			const bytes = frame(notice);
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
					const sent = new Set<string>();
					greetingSent.set(controller, sent);
					greeting.then(
						(notices) => {
							greetingSent.delete(controller);
							if (!subscribers.has(controller)) return;
							for (const notice of notices) if (!sent.has(notice.event)) send(controller, frame(notice));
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
