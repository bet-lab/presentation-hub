/** 알림을 받는 동안만 연결과 두 타이머를 소유한다. 브라우저의 자동 재연결과 겹치지 않게 한다. */
export function watchLibrary(url: string, handlers: {
	disconnected(value: boolean): void;
	reload(): void;
	build(data: string): boolean;
}) {
	let current: EventSource | undefined;
	let retry: number | undefined;
	let queued: number | undefined;
	let interrupted = false;
	let delay = 1000;

	/** 재접속과 그 직후의 build·decks 인사는 같은 판을 한 번만 읽는다. */
	function schedule() {
		queued ??= window.setTimeout(() => {
			queued = undefined;
			handlers.reload();
		}, 50);
	}

	function connect() {
		const source = new EventSource(url);
		current = source;
		source.addEventListener('open', () => {
			if (current !== source) return;
			if (interrupted) schedule();
			interrupted = false;
			delay = 1000;
			handlers.disconnected(false);
		});
		source.addEventListener('error', () => {
			if (current !== source) return;
			// 연결이 끊긴 뒤에는 직전 알림의 조회도 복구 시점으로 미룬다.
			clearTimeout(queued);
			queued = undefined;
			interrupted = true;
			if (source.readyState !== EventSource.CLOSED) return;
			current = undefined;
			source.close();
			handlers.disconnected(true);
			retry = window.setTimeout(connect, delay);
			delay = Math.min(delay * 2, 30_000);
		});
		const changed = () => { if (current === source) schedule(); };
		source.addEventListener('library', changed);
		source.addEventListener('decks', changed);
		source.addEventListener('build', (event: MessageEvent<string>) => {
			if (current === source && handlers.build(event.data)) schedule();
		});
	}

	connect();
	return () => {
		clearTimeout(retry);
		clearTimeout(queued);
		current?.close();
		current = undefined;
	};
}
