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
	const next = (taken ? query.with('scene', null).with('asset', null).with('template', null) : query).with('segment', position?.segment ?? null).with('beat', position?.beat.toString() ?? null);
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

/** 세대를 만들지 못한 까닭. 기기나 연결 탓이면 허브가 스스로 다시 시도하고(retrying), 내용의 오류면 고칠 때까지 기다린다. */
export type BuildFailure = { retrying: string } | { errors: { scene: string | null; message: string }[] };

const INTERRUPTIONS: Record<string, string> = {
	timeout: '슬라이드를 준비하는 데 시간이 오래 걸립니다.',
	network: '슬라이드를 준비하는 데 필요한 파일을 내려받지 못했습니다.'
};

const FRAME = /\n[^\S\n]*╭─\[[^\S\n]*(.+?)[^\S\n]*\][^]*?(?:\n[^\S\n]*─*╯|$)/g;
/** 번들러의 오류 글에서 코드 조각을 걷고 파일과 줄만 남긴다. 고칠 사람에게는 자리만 있으면 되고, 코드의 글을 화면에 옮기지 않는다. */
const said = (message: string) => message.replace(/^Build failed with \d+ errors?:\s*/, '').replace(FRAME, ' ($1)').replace(/\n{2,}/g, '\n').trim();

export function failureOf(data: object): BuildFailure | null {
	if (!('ok' in data) || data.ok !== false) return null;
	if ('interrupted' in data && typeof data.interrupted === 'string') {
		return { retrying: INTERRUPTIONS[data.interrupted] ?? '기기가 바빠 슬라이드를 준비하지 못했습니다.' };
	}
	const errors: unknown[] = 'errors' in data && Array.isArray(data.errors) ? data.errors : [];
	return { errors: errors.flatMap((error) => {
		if (!error || typeof error !== 'object' || !('message' in error) || typeof error.message !== 'string') return [];
		return [{ scene: 'scene' in error && typeof error.scene === 'string' ? error.scene : null, message: said(error.message) }];
	}) };
}

export type Events = EventTarget & { readonly readyState: number; close(): void };
type Watch = {
	/** 편집하는 덱 */
	id: string;
	source: Events;
	browser: EventTarget;
	known(): string | undefined;
	refresh(): Promise<void>;
	changed(kind: 'decks' | 'library' | 'reconnected'): void;
	/** 이 덱의 파일만 바뀌었다. 편집기가 확인한 태그와 같으면 자기 저장이 되돌아온 것이다. 파일이 없으면 null이다 */
	saved(tag: string | null): void;
	/** 새 세대를 만들지 못했다. 이미 연 편집기는 앞 세대로 이어 간다 */
	unbuilt(failure: BuildFailure): void;
	/** 알림의 연결이 끊겼거나 다시 이어졌다. 끊긴 동안에는 허브가 무엇을 하는지 모른다 */
	connected(on: boolean): void;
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
	/** 인사보다 먼저 온 알림은 인사를 대신한다. 첫 알림은 무엇이 적혔든 구독 전에 바뀐 것이 있는지 다시 읽게 한다. */
	let greeted = false;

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
		o.connected(true);
		// 다른 부품과 나눠 쓰는 연결에 늦게 붙으면 앞서 온 빌드 결과를 듣지 못했다. 아직 열지 못한 화면은 자료를 다시 읽어 맞춘다.
		if (o.known() === undefined) void reload();
	}, { signal });
	source.addEventListener('error', () => {
		disconnected = true;
		o.connected(false);
		if (source.readyState === 2) o.failed('파일 변경 알림이 끊겼습니다.');
	}, { signal });
	browser.addEventListener('online', reconnect, { signal });
	source.addEventListener('library', () => o.changed('library'), { signal });
	source.addEventListener('decks', (event) => {
		const data = notice(event);
		if (!data || !('revision' in data) || typeof data.revision !== 'string' || !data.revision) return;
		const tags = greeted && 'tags' in data ? changedDecks(data.tags) : null;
		greeted = true;
		// 굽기만 나아갔다. 편집할 덱은 그대로다.
		if (tags?.length === 0) return;
		// 다른 덱이 바깥에서 바뀌면 이 덱의 저장도 멈출 수 있다. 그때와 무엇이 바뀌었는지 모를 때는 다시 읽는다.
		const own = tags?.length === 1 && tags[0].id === o.id ? tags[0] : null;
		if (own) o.saved(own.tag);
		else o.changed('decks');
	}, { signal });
	source.addEventListener('build', (event) => {
		const data = notice(event);
		const failure = data && failureOf(data);
		if (failure) o.unbuilt(failure);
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

/** 알림에 적힌 덱과 태그. 꼴이 다르면 무엇이 바뀌었는지 모르는 알림으로 본다. */
function changedDecks(raw: unknown): { id: string; tag: string | null }[] | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const found: { id: string; tag: string | null }[] = [];
	for (const [id, tag] of Object.entries(raw)) {
		if (tag !== null && typeof tag !== 'string') return null;
		found.push({ id, tag });
	}
	return found;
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
