/** 목록 하나의 조회와 구독을 맞춘다. 화면마다 받는 목록과 갱신할 알림을 정하고, 연결 자체는 다른 화면과 나눠 쓸 수 있다. */
type Events = EventTarget & { readonly readyState: number; close(): void };

/** 이미 닫힌 연결은 브라우저가 다시 열지 않는다. 감시가 끝난 작업 공간에서는 그대로 둔다. */
const CLOSED = 2;

/**
 * read는 목록을 반영한 뒤 조회를 시작한 때의 알림 판을, 실패했거나 판을 모르면 null을 돌려준다.
 * 화면에서 직접 다시 받을 때도 load를 쓴다. 앞 응답을 기다리던 인사가 새 조회를 취소하지 않도록 한다.
 */
export function createListSubscription(read: (signal: AbortSignal) => Promise<string | null>) {
	let turn: AbortController | undefined;
	let latest: Promise<string | null>;

	/** 새 요청을 시작하면 앞 응답은 화면에 쓰지 않는다. */
	async function load(): Promise<void> {
		turn?.abort();
		turn = new AbortController();
		latest = read(turn.signal);
		await latest;
	}

	/** 첫 조회는 연결과 나란히 시작한다. 구독을 거두면 조회와 재연결도 멈춘다. */
	function follow(options: {
		open(): Events;
		changes: Record<string, (data: string) => void>;
		retryClosed: boolean;
		ended?(value: boolean): void;
		restored?(): void;
	}) {
		let source: Events | undefined;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let delay = 1000;
		let interrupted = false;
		let comparing = true;

		/** subscribed와 뒤따르는 인사는 같은 판이다. 인사를 기다리다 들어온 실제 변경은 별도로 바로 처리한다. */
		async function compare(id: string) {
			if (!comparing) return;
			comparing = false;
			const reading = latest;
			const revision = await reading;
			if (reading !== latest || !source || interrupted) return;
			if (!revision || id !== 'greeting:' + revision) void load();
		}

		/** 잠깐 끊긴 연결은 브라우저에 맡기고, 열지 못했거나 닫힌 연결만 새로 청한다. */
		function disconnected() {
			interrupted = true;
			comparing = false;
			if (source && source.readyState !== CLOSED) return;
			source?.close();
			source = undefined;
			options.ended?.(true);
			if (options.retryClosed) {
				retry = setTimeout(connect, delay);
				delay = Math.min(30_000, delay * 2);
			}
		}

		/** 다시 붙은 뒤의 첫 조회는 이미 구독한 뒤여서 끊긴 사이의 변경까지 담는다. */
		function connect() {
			try {
				source = options.open();
			} catch {
				disconnected();
				return;
			}
			const events = source;
			const on = (name: string, run: (event: Event) => void) => events.addEventListener(name, (event) => {
				if (source === events) run(event);
			});
			on('error', disconnected);
			on('open', () => {
				options.ended?.(false);
				delay = 1000;
				if (!interrupted) return;
				interrupted = false;
				void load();
				options.restored?.();
			});
			on('subscribed', (event) => void compare(event instanceof MessageEvent ? event.lastEventId : ''));
			for (const [name, changed] of Object.entries(options.changes)) {
				on(name, (event) => {
					if (event instanceof MessageEvent && event.lastEventId.startsWith('greeting:')) void compare(event.lastEventId);
					else changed(event instanceof MessageEvent ? String(event.data) : '');
				});
			}
		}

		connect();
		void load();
		return () => {
			clearTimeout(retry);
			source?.close();
			source = undefined;
			turn?.abort();
		};
	}

	return { load, follow };
}
