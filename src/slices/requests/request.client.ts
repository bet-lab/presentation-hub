/** 한 화면·한 사본의 요청 목록. 덱과 편집 이력, 작성 중인 글은 구독 상태에 넣지 않는다. */
import { requestPath, type RequestJson, type RequestLocationJson } from './request.wire.ts';
import {
	failure, outcome, problem, readList, requestNotice,
	type RequestChange, type RequestDraft, type RequestOutcome, type RequestRow
} from './response.client.ts';

export type { RequestChange, RequestDraft, RequestOutcome, RequestRow };

export type RequestState = {
	workspace: string | null;
	writable: boolean;
	/** 외부 변경 때문에 잠시 잠겼다. 풀려도 알림이 오지 않는다. */
	held: boolean;
	loading: boolean;
	disconnected: boolean;
	error: string | null;
	requests: readonly RequestRow[];
};

/** 떠나기 전에 초안을 묻고, 잠긴 동안에만 다시 읽는 부품. 화면은 자기 상태만 건네고 배선이 고른다. */
export type KeepDrafts = (session: { readonly held: boolean; readonly drafting: boolean; refresh: () => Promise<unknown> }) => void;

type RequestSource = EventTarget & { readonly readyState: number; close(): void };
export type RequestClientOptions = {
	workspace: string | null;
	publish(state: RequestState): void;
	base?: string;
	eventsUrl?: string;
	source?: RequestSource;
	request?: typeof fetch;
};
export type RequestClient = {
	start(): void;
	refresh(): Promise<void>;
	read(location: RequestLocationJson): Promise<RequestOutcome>;
	create(draft: RequestDraft): Promise<RequestOutcome>;
	update(row: RequestRow, change: RequestChange): Promise<RequestOutcome>;
	dispose(): void;
};

const readError = '요청 목록을 읽을 수 없습니다. 다시 확인해 주세요.';
const uncertain = '저장 결과를 확인할 수 없습니다. 다시 보내기 전에 요청 목록을 확인해 주세요.';
const invalid = '요청 경로와 파일을 확인해 주세요.';
const closed = '이 작업 공간의 요청 보기가 끝났습니다.';

/** 최초 접속과 재접속 모두 연결이 열리기 전에 지나간 알림을 목록 조회로 보충한다. */
export function createRequestClient(options: RequestClientOptions): RequestClient {
	const { workspace, publish, base = '', request = fetch } = options;
	const valid = workspace === null || (typeof workspace === 'string' && workspace.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspace));
	const scope = workspace === null ? '' : '/w/' + encodeURIComponent(valid ? workspace : '');
	const collection = base + '/api' + scope + '/requests';
	const eventsUrl = options.eventsUrl ?? base + scope + '/events';
	const lifetime = new AbortController();
	const reads = new Map<string, AbortController>();
	let listing: AbortController | undefined;
	let events: RequestSource | undefined;
	let retry: ReturnType<typeof setTimeout> | undefined;
	let started = false;
	let queued = false;
	let state: RequestState = { workspace, loading: true, disconnected: false, writable: false, held: false, error: null, requests: [] };
	const disposed = () => lifetime.signal.aborted;

	function show(change: Partial<RequestState>) {
		if (disposed()) return;
		state = { ...state, ...change };
		publish(state);
	}

	async function refresh() {
		if (disposed()) return;
		if (!valid) return show({ error: invalid, loading: false });
		listing?.abort();
		const current = new AbortController();
		listing = current;
		try {
			const response = await request(collection, { cache: 'no-store', redirect: 'error', signal: current.signal });
			if (response.status !== 200) {
				const error = await problem(response, false);
				if (!current.signal.aborted) show({ loading: false, writable: false, error: error.message });
				return;
			}
			const list = await readList(response, workspace, state.requests);
			if (current.signal.aborted) return;
			if (!list) throw new Error(readError);
			if (state.loading || state.error || state.requests !== list.requests || state.writable !== list.writable || state.held !== list.held) {
				show({ ...list, loading: false, error: null });
			}
		} catch {
			if (!current.signal.aborted) show({ loading: false, writable: false, error: readError });
		}
	}

	// 실험 인계·복원은 파일을 하나도 바꾸지 않고도 쓰기 권한을 바꾼다. 권한과 본문은 목록에서 다시 읽는다.
	function notice(event: Event) {
		if (queued) return;
		if (event.type === 'requests' && (!('data' in event) || typeof event.data !== 'string' || !requestNotice(event.data))) return;
		queued = true;
		queueMicrotask(() => {
			queued = false;
			void refresh();
		});
	}
	function connected() {
		if (state.disconnected) show({ disconnected: false });
		void refresh();
	}
	function detach() {
		if (!events) return;
		events.removeEventListener('open', connected);
		events.removeEventListener('error', disconnected);
		events.removeEventListener('requests', notice);
		if (workspace !== null) events.removeEventListener('request-list', notice);
		if (!options.source) events.close();
		events = undefined;
	}
	function disconnected() {
		show({ disconnected: true });
		// 일시적인 끊김은 EventSource가 재접속한다. 영구 종료된 자체 연결만 다시 연다.
		if (!disposed() && !options.source && events?.readyState === 2) {
			detach();
			retry = setTimeout(connect, 3000);
		}
	}
	function connect() {
		if (disposed()) return;
		try {
			events = options.source ?? new EventSource(eventsUrl);
			events.addEventListener('open', connected);
			events.addEventListener('error', disconnected);
			events.addEventListener('requests', notice);
			if (workspace !== null) events.addEventListener('request-list', notice);
		} catch {
			show({ disconnected: true });
		}
	}

	function fileUrl({ deck, id }: RequestLocationJson) {
		const folder = deck === null ? '/library/' : '/decks/' + encodeURIComponent(deck) + '/';
		return collection + folder + encodeURIComponent(id);
	}

	async function read({ deck, id }: RequestLocationJson): Promise<RequestOutcome> {
		if (disposed()) return failure(closed);
		const location = { deck, id };
		const file = requestPath(deck, id);
		if (!valid || !file) return failure(invalid);
		const listed = () => state.requests.find((row) => row.file === file);
		const before = listed();
		reads.get(file)?.abort();
		const current = new AbortController();
		reads.set(file, current);
		try {
			const response = await request(fileUrl(location), { cache: 'no-store', redirect: 'error', signal: current.signal });
			const result = response.status === 200 ? await outcome(response, location) : await problem(response, false);
			if (disposed()) return failure(closed);
			const latest = listed();
			if (current.signal.aborted || (before !== latest && (!result?.ok || latest?.etag !== result.etag))) {
				return failure('요청이 바뀌었습니다. 최신 내용을 확인해 주세요.');
			}
			return result ?? failure(invalid, response.status);
		} catch {
			return failure(readError);
		} finally {
			if (reads.get(file) === current) reads.delete(file);
		}
	}

	async function save(
		address: RequestDraft | RequestLocationJson, change?: { old: RequestJson; patch: RequestChange; etag: string }
	): Promise<RequestOutcome> {
		if (disposed()) return failure(closed);
		if (!valid || !state.writable) return failure('이 작업 공간은 읽기 전용입니다.', 403);
		const headers = new Headers({ 'content-type': 'application/json' });
		if (change) headers.set('if-match', change.etag);
		let result: RequestOutcome;
		try {
			// 응답이 오기 전에 화면에서 선택 영역이나 답 초안을 바꿀 수 있다. 실제로 보낸 본문만 대조한다.
			const body = JSON.stringify(change?.patch ?? address);
			const response = await request('id' in address ? fileUrl(address) : collection, {
				method: change ? 'PUT' : 'POST', headers, body,
				cache: 'no-store', redirect: 'error', signal: lifetime.signal
			});
			if (!response.ok) result = await problem(response, true);
			else {
				const saved = response.status === (change ? 200 : 201)
					? await outcome(response, address, { body, old: change?.old }) : null;
				result = saved ?? failure(uncertain, response.status, true);
			}
		} catch {
			result = failure(uncertain, 0, true);
		}
		if (disposed()) return failure(closed, 0, true);
		// 외부 변경은 알림 없이 잠그므로 409로 처음 알게 된다.
		if (result.ok || result.status === 409 || result.status === 412 || result.unknown) await refresh();
		else if (result.status === 403) {
			listing?.abort();
			show({ writable: false, error: result.message });
		}
		return disposed() ? failure(closed, 0, true) : result;
	}

	return {
		start() {
			if (started || disposed()) return;
			started = true;
			publish(state);
			if (valid) connect();
			void refresh();
		},
		refresh, read,
		create: ({ deck, target, text }) => save({ deck, target, text }),
		async update(row, patch) {
			const { deck, id, etag, file } = row;
			if (row.workspace !== workspace || !id || requestPath(deck, id) !== file || !row.request ||
				row.request.id !== id || row.issues.length || !/^"[0-9a-f]{64}"$/.test(etag)) return failure(invalid);
			return save({ deck, id }, { old: row.request, patch, etag });
		},
		dispose() {
			if (disposed()) return;
			lifetime.abort();
			listing?.abort();
			for (const current of reads.values()) current.abort();
			reads.clear();
			clearTimeout(retry);
			detach();
		}
	};
}
