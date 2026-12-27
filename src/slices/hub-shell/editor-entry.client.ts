// 편집기 인스턴스가 지켜야 하는 주소와 구독의 범위는 덱 하나와 그 사본 하나다.
import { ViewQuery } from './view-query.values.ts';

export type Position = { segment: string; beat: number };

/** 도착은 0이다. 실제 구간이나 멈춤점의 존재 여부는 덱을 연 편집기가 확인한다. */
export function readPosition(search: string): Position | null {
	const query = ViewQuery.of(search);
	const segment = query.get('segment');
	if (!segment) return null;
	const beat = query.get('beat') ?? '0';
	const index = Number(beat);
	return { segment, beat: /^(0|[1-9][0-9]*)$/.test(beat) && Number.isSafeInteger(index) ? index : 0 };
}

/** 두 값을 한 번에 바꾼다. 애셋과 다른 물음은 보존하고, 같은 선택을 다시 쓰지 않는다. 넣으라고 보낸 장면은 받은 뒤(taken)에 애셋과 함께 뺀다. */
export function positionSearch(url: { search: string; hash: string }, position: Position | null, taken = false) {
	const query = ViewQuery.of(url.search);
	const next = (taken ? query.with('scene', null).with('asset', null) : query).with('segment', position?.segment ?? null).with('beat', position?.beat.toString() ?? null);
	return !url.hash && query.search === next.search ? null : next.search;
}

/** 실문서 이탈은 편집기의 beforeunload가 맡는다. 같은 덱의 선택 이동은 작업을 버리지 않는다. */
export function leavingEditor(dirty: boolean, navigation: {
	willUnload: boolean;
	from: { url: { pathname: string } } | null;
	to: { url: { pathname: string } } | null;
}) {
	return dirty && !navigation.willUnload && navigation.from?.url.pathname !== navigation.to?.url.pathname;
}

export type Events = EventTarget & { readonly readyState: number; close(): void };
type Watch = {
	source: Events;
	browser: EventTarget;
	known(): string | undefined;
	refresh(): Promise<void>;
	changed(kind: 'decks' | 'library' | 'reconnected'): void;
	failed(message: string | null): void;
};

/** 알림은 다시 읽으라는 신호로만 쓴다. 늦은 알림의 세대로 직접 돌아가지 않는다. */
export function watchEditor(o: Watch) {
	const { source, browser } = o;
	const listeners = new AbortController();
	const { signal } = listeners;
	let opened = false;
	let disconnected = false;
	let reading = false;
	let revision = 0;
	let wanted: string | undefined;

	/** 앞 응답을 기다리는 동안 들어온 여러 빌드는 마지막 신호로 묶어 한 번 더 읽는다. */
	async function reload() {
		if (reading || signal.aborted) return;
		reading = true;
		let tries = 0;
		while (!signal.aborted) {
			const turn = revision;
			const before = o.known();
			try {
				await o.refresh();
			} catch {
				if (signal.aborted) return;
				if (turn !== revision) continue;
				o.failed('슬라이드를 다시 불러오지 못했습니다.');
				break;
			}
			if (signal.aborted) return;
			if (turn !== revision) {
				tries = 0;
				continue;
			}
			// 이동 중 버려진 같은 세대의 응답만 제한하여 다시 청한다.
			if (o.known() === before && before !== wanted && ++tries < 4) continue;
			if (source.readyState !== 2) o.failed(null);
			break;
		}
		reading = false;
	}

	function reconnect() {
		o.changed('reconnected');
		o.changed('library');
	}

	source.addEventListener('open', () => {
		if (opened || disconnected) reconnect();
		opened = true;
		disconnected = false;
	}, { signal });
	source.addEventListener('error', () => {
		disconnected = true;
		if (source.readyState === 2) o.failed('파일 변경 알림이 끊겼습니다.');
	}, { signal });
	browser.addEventListener('online', reconnect, { signal });
	source.addEventListener('library', () => o.changed('library'), { signal });
	source.addEventListener('decks', (event) => {
		const data = notice(event);
		if (data && 'revision' in data && typeof data.revision === 'string' && data.revision) o.changed('decks');
	}, { signal });
	source.addEventListener('build', (event) => {
		const data = notice(event);
		if (!data || !('ok' in data) || data.ok !== true || !('generation' in data) ||
			typeof data.generation !== 'string' || !data.generation) return;
		wanted = data.generation;
		if (!reading && wanted === o.known()) return;
		revision++;
		o.changed('library');
		void reload();
	}, { signal });
	return () => {
		listeners.abort();
		source.close();
	};
}

/** 잘못된 메시지는 선택과 세대 어느 쪽도 바꾸지 않는다. */
function notice(event: Event) {
	if (!(event instanceof MessageEvent) || typeof event.data !== 'string') return null;
	try {
		const data: unknown = JSON.parse(event.data);
		return data && typeof data === 'object' ? data : null;
	} catch {
		return null;
	}
}
