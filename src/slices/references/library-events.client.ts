import { openEvents, type Events } from './shared-events.client.ts';

/** 알림을 받는 동안만 연결과 두 타이머를 소유한다. 브라우저의 자동 재연결과 겹치지 않게 한다. */
export function watchLibrary(url: string, handlers: {
	initial: Promise<string | null | undefined>;
	disconnected(value: boolean): void;
	reload(): void;
	build(data: string): boolean;
}) {
	let current: Events | undefined;
	let retry: number | undefined;
	let queued: number | undefined;
	let interrupted = false;
	let comparing = true;
	let delay = 1000;

	/** 재접속과 그 직후의 build·decks 인사는 같은 판을 한 번만 읽는다. */
	function schedule() {
		comparing = false;
		queued ??= window.setTimeout(() => {
			queued = undefined;
			handlers.reload();
		}, 50);
	}

	function connect() {
		const source = openEvents(url);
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
			comparing = false;
			interrupted = true;
			if (source.readyState !== EventSource.CLOSED) return;
			current = undefined;
			source.close();
			handlers.disconnected(true);
			retry = window.setTimeout(connect, delay);
			delay = Math.min(delay * 2, 30_000);
		});
		// 인사보다 실제 알림이 먼저 올 수 있다. 첫 조회와 구독의 판이 같은 인사만 생략한다.
		const changed = (event: Event) => {
			if (current !== source) return;
			const id = event instanceof MessageEvent ? event.lastEventId : '';
			if (!id.startsWith('greeting:')) return schedule();
			if (comparing) void handlers.initial.then((revision) => {
				if (!comparing || current !== source) return;
				comparing = false;
				if (!revision || id !== 'greeting:' + revision) schedule();
			});
		};
		source.addEventListener('library', changed);
		source.addEventListener('decks', changed);
		source.addEventListener('build', (event) => {
			if (current !== source) return;
			// 작업 공간의 첫 빌드가 실패하면 그 알림이 인사를 대신할 수 있다. 구독 전 저장도 확인한다.
			if (handlers.build(event instanceof MessageEvent ? event.data : '') || comparing) changed(event);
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

/**
 * 외부 변경은 허브 밖에서 풀리므로 알림이 오지 않는다. 그 때문에 잠긴 동안에만, 보이는 탭에서 주기와 초점 때 다시 읽는다.
 * 앞의 조회가 끝나기 전에 겹쳐 부르면 느린 서버에서 어느 응답도 받지 못한다.
 */
export function watchHold(held: () => boolean, reload: () => Promise<unknown>, every = 5000) {
	let reading = false;
	const check = () => {
		if (reading || document.visibilityState !== 'visible' || !held()) return;
		reading = true;
		void reload().finally(() => { reading = false; });
	};
	const timer = window.setInterval(check, every);
	window.addEventListener('focus', check);
	document.addEventListener('visibilitychange', check);
	return () => {
		clearInterval(timer);
		window.removeEventListener('focus', check);
		document.removeEventListener('visibilitychange', check);
	};
}
