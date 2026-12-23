/** 쓰는 쪽에서는 `EventSource`와 같다. 닫으면 자기 구독만 끝나고, 마지막이 닫을 때 연결을 끊는다. */
export type Events = EventTarget & { readonly readyState: number; close(): void };

type Line = { source: EventSource; users: number };
const lines = new Map<string, Line>();

/**
 * 같은 주소의 알림을 듣는 부품들이 연결 하나를 나눠 쓰게 한다. 브라우저는 한 주소에 HTTP/1.1 연결을 여섯 개까지만 열고, 알림
 * 연결은 화면을 떠날 때까지 하나를 차지한다. 부품마다 따로 열면 탭 몇 개만으로 조회와 저장이 쓸 연결이 없어진다.
 */
export function openEvents(url: string): Events {
	const found = lines.get(url);
	const line = found && found.source.readyState !== EventSource.CLOSED ? found : { source: new EventSource(url), users: 0 };
	lines.set(url, line);
	line.users += 1;
	const { source } = line;
	const own = new EventTarget();
	const over = new AbortController();
	const heard = new Set<string>();
	const tell = (event: Event) => {
		if (over.signal.aborted) return;
		own.dispatchEvent(event instanceof MessageEvent
			? new MessageEvent(event.type, { data: event.data, lastEventId: event.lastEventId })
			: new Event(event.type));
	};
	// 이미 열린 연결에 붙으면 open 이 다시 오지 않는다. 새로 연 연결처럼 한 번 알린다.
	if (source.readyState === EventSource.OPEN) queueMicrotask(() => tell(new Event('open')));
	return {
		get readyState() { return over.signal.aborted ? EventSource.CLOSED : source.readyState; },
		addEventListener(type, listener, options) {
			own.addEventListener(type, listener, options);
			if (heard.has(type)) return;
			heard.add(type);
			source.addEventListener(type, tell, { signal: over.signal });
		},
		removeEventListener: own.removeEventListener.bind(own),
		dispatchEvent: own.dispatchEvent.bind(own),
		close() {
			if (over.signal.aborted) return;
			over.abort();
			line.users -= 1;
			if (line.users) return;
			source.close();
			if (lines.get(url) === line) lines.delete(url);
		}
	};
}
