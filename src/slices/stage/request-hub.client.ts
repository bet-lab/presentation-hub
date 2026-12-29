// 발표 문서가 허브에 요청을 보내고, 바뀐 것을 듣고, 새 내용이 있는지 보는 길. 허브가 내준 문서에서만 만든다(player.client.ts).
import { answerObjectCandidates, type ObjectPicker } from './object-picker.client.ts';
import type { FindObject } from './pointing.client.ts';
import type { RequestHub } from './request-desk.client.ts';
import { readAccess } from './slide-request.wire.ts';

/** 들을 알림. 요청의 상태와 목록, 덱의 저장과 반영, 장면과 테마의 빌드다 */
const NOTICES = ['requests', 'request-list', 'decks', 'build'];
/** 허브가 끝낸 연결을 다시 열기까지(ms). 잠깐 끊긴 것은 브라우저가 스스로 잇는다 */
const RETRY = 3000;
/** 권한 조회가 응답하지 않으면 전송을 계속 기다리지 않고 저장 시점에 서버가 확인한다. */
const ACCESS_TIMEOUT = 5000;

/**
 * 문서에 실린 부트 값의 글. 덱을 열지 못한 문서면 null 이다. 저장을 기다리지 않고 연 발표 사본은 내용이 같아도 발표자 창의 주소가 달라서 그
 * 주소를 뺀다
 */
function bootOf(doc: Document): string | null {
	const boot: unknown = JSON.parse(doc.getElementById('ph-boot')?.textContent ?? 'null');
	return typeof boot !== 'object' || boot === null || 'errors' in boot ? null : JSON.stringify({ ...boot, presenter: null });
}

/** 탭의 저장소를 막은 브라우저에서는 아무것도 간직하지 않는다 */
const quietly = <T>(work: () => T): T | null => {
	try {
		return work();
	} catch {
		return null;
	}
};

/** 발표 창에서 권한은 목록과 따로 읽는다. 요청 조회와 새 내용 비교는 응답 본문을 읽는 도중에도 취소할 수 있다. */
export function documentRequestHub(win: Window & typeof globalThis, find: FindObject, picker: ObjectPicker): RequestHub {
	const { document: doc, location } = win;
	const key = `ph-requests:${location.pathname}`;
	const bodyOf = (text: string): unknown => quietly((): unknown => JSON.parse(text));
	type Listener = { opened(): void; heard(name: string, data: string): void };
	/** 주소마다 하나인 알림 연결 */
	const links = new Map<string, { listeners: Set<Listener>; leave(one: Listener): void; live(): boolean }>();
	const copy = new URLSearchParams(location.search).has('copy');
	// 처음 연 판의 조건은 입장이 끝나면 최신 저장본을 여는 주소로 바뀐다.
	const saved = () => new URLSearchParams(location.search).get('source') === 'saved';
	return {
		copy,
		get saved() { return saved(); },
		access: async (path, cancel) => {
			const timeout = AbortSignal.timeout(ACCESS_TIMEOUT);
			const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
			const response = await win.fetch(path + '?access=1', { cache: 'no-store', redirect: 'error', signal }).catch(() => null);
			if (response === null || response.status !== 200) return null;
			return readAccess(bodyOf(await response.text().catch(() => '')));
		},
		// 답의 본문이 끊겨도 저장했는지 거절했는지는 상태로 안다
		post: async (path, body) => {
			const response = await win.fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body, redirect: 'error' });
			return { status: response.status, body: bodyOf(await response.text().catch(() => '')) };
		},
		read: async (path, signal) => {
			const response = await win.fetch(path, { cache: 'no-store', redirect: 'error', signal });
			const undo = response.status === 404 && response.headers.get('X-Hub-Request-Undo') === 'open';
			return { status: response.status, body: bodyOf(await response.text()), ...(undo && { undo }) };
		},
		write: async (path, { method, etag, undo, body }) => {
			const response = await win.fetch(path, {
				method, cache: 'no-store', redirect: 'error', keepalive: undo === 'closed',
				headers: {
					// 본문이 없어도 형식을 적는다. SvelteKit은 형식 없는 DELETE를 폼 전송으로 보고 거절한다
					'content-type': body === undefined ? 'application/octet-stream' : 'application/json',
					...(etag === undefined ? { 'if-none-match': '*' } : { 'if-match': etag }), ...(undo !== undefined && { 'X-Hub-Request-Undo': undo })
				},
				...(body !== undefined && { body: JSON.stringify(body) })
			});
			return { status: response.status, body: bodyOf(await response.text().catch(() => '')), etag: response.headers.get('etag') };
		},
		listen: (path, opened, heard) => {
			// 남긴 요청을 따라가는 일과 목록이 같은 연결을 나눠 쓴다. 브라우저가 한 서버에 여는 연결의 수에는 한도가 있다
			const shared = links.get(path);
			const listener = { opened, heard };
			if (shared !== undefined) {
				shared.listeners.add(listener);
				if (shared.live()) queueMicrotask(() => { if (shared.listeners.has(listener)) opened(); });
				return () => shared.leave(listener);
			}
			const listeners = new Set([listener]);
			let source: EventSource | null = null;
			let retry: ReturnType<Window['setTimeout']> | undefined;
			const connect = (): void => {
				const next = new win.EventSource(path);
				source = next;
				next.addEventListener('open', () => { for (const one of [...listeners]) one.opened(); });
				next.addEventListener('error', () => {
					if (next.readyState === win.EventSource.CLOSED) retry = win.setTimeout(connect, RETRY);
				});
				for (const name of NOTICES) next.addEventListener(name, (event: MessageEvent<string>) => {
					for (const one of [...listeners]) one.heard(name, event.data);
				});
			};
			const leave = (one: typeof listener): void => {
				if (!listeners.delete(one) || listeners.size > 0) return;
				win.clearTimeout(retry);
				source?.close();
				links.delete(path);
			};
			links.set(path, { listeners, leave, live: () => source?.readyState === win.EventSource.OPEN });
			connect();
			return () => leave(listener);
		},
		renewed: async (signal) => {
			const response = await win.fetch(location.pathname + location.search, { cache: 'no-store', signal });
			if (response.status >= 500) throw new Error('허브가 답하지 못했다');
			if (response.status === 409 && saved()) return 'unsaved';
			if (!response.ok) return false;
			const next = bootOf(new win.DOMParser().parseFromString(await response.text(), 'text/html'));
			return next !== null && next !== bootOf(doc);
		},
		find,
		findAll: answerObjectCandidates(win, picker),
		warm: (on) => void picker.warm(on),
		take: () => quietly(() => {
			const text = win.sessionStorage.getItem(key);
			win.sessionStorage.removeItem(key);
			return text;
		}),
		leaving: (keep) => {
			const left = (): void => {
				const text = keep();
				if (text !== null) quietly(() => win.sessionStorage.setItem(key, text));
			};
			win.addEventListener('pagehide', left);
			return () => win.removeEventListener('pagehide', left);
		}
	};
}
