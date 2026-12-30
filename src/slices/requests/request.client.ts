/** 한 화면·한 사본의 요청 목록. 덱과 편집 이력, 작성 중인 글은 구독 상태에 넣지 않는다. */
import { follow, listed, see } from './replies.svelte.ts';
import { formatRequest, requestPath, type RequestJson, type RequestLocationJson } from './request.wire.ts';
import {
	eventsUrl, failure, outcome, problem, readList, requestNotice, requestsUrl, requestUrl, unexplained,
	type RequestChange, type RequestDraft, type RequestOutcome, type RequestPerson, type RequestRow
} from './response.client.ts';

export type { RequestChange, RequestDraft, RequestOutcome, RequestRow };

/** 마지막으로 읽은 작업 공간의 목록이다. 이전 서버에서는 접속자가 없다. */
export type RequestState = {
	viewer?: RequestPerson | null;
	workspace: string | null;
	writable: boolean;
	/** 파일로 고치는 실험에서는 기존 요청을 바꿀 수 없어도 새로 남길 수 있다. */
	canCreate?: boolean;
	/** 외부 변경이나 실패한 조회 때문에 잠시 잠겼다. 풀려도 알림이 오지 않는다. */
	held: boolean;
	loading: boolean;
	/** 알림이 끊겼거나 다시 연결된 뒤 새 목록을 기다린다. */
	disconnected: boolean;
	/** 서버가 목록 조회를 거절했다. 이전 줄은 초안과 함께 남겨도 전달할 수 없다. */
	refused?: boolean;
	error: string | null;
	/** 목록을 불러오지 못했을 때 서버가 준 까닭. 화면이 정한 문장(error) 뒤에 접어 둔다. */
	detail: string | null;
	/** 덱·참고·테마나 장면이 바뀐 차례. 대상의 그림을 다시 읽는 주소에 쓴다. */
	revision: number;
	requests: readonly RequestRow[];
};

/** 별도 허용이 없으면 요청과 대상 양쪽의 쓰기 권한을 확인한다. 대상의 조회 실패나 잠금(null)은 쓰기 권한과 무관하다. */
export function canCreateRequest(list: Pick<RequestState, 'writable' | 'canCreate' | 'held'> | undefined, targetWritable: boolean | null = true) {
	return !!list && !list.held && targetWritable !== null && (list.canCreate ?? (list.writable && targetWritable));
}

/** 떠나기 전에 초안을 묻고, 잠긴 동안에만 다시 읽는 부품. 화면은 자기 상태만 건네고 배선이 고른다. */
export type KeepDrafts = (session: { readonly held: boolean; readonly drafting: boolean; refresh: () => Promise<unknown> }) => void;

type RequestSource = EventTarget & { readonly readyState: number; close(): void };
/** 알림 연결을 얻는다. 화면이 이미 같은 주소를 듣고 있으면 그 연결을 나눠 쓰는 함수를 배선이 고른다. */
export type OpenEvents = (url: string) => RequestSource;
/** 요청 화면만 목록의 접속자·요청자와 최근 편집 정보를 청한다. */
export type RequestClientOptions = {
	inbox?: boolean;
	workspace: string | null;
	publish(state: RequestState): void;
	base?: string;
	eventsUrl?: string;
	openEvents?: OpenEvents;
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

const readError = '요청 목록을 불러오지 못했습니다.';
const uncertain = '저장 결과를 확인할 수 없습니다. 다시 보내기 전에 요청 목록을 확인해 주세요.';
const invalid = '요청 경로와 파일을 확인해 주세요.';
const closed = '화면을 떠나 요청을 저장하지 않았습니다.';

// 줄에 붙는 까닭은 요청 파일이 아니라 대상이 정한다. 덱·참고·테마나 장면이 바뀌면 같은 요청의 까닭도 달라진다.
const targets = ['decks', 'library', 'build'];

/** 최초 접속과 재접속 모두 연결이 열리기 전에 지나간 알림을 목록 조회로 보충한다. 빠진 알림이 없으면 다시 읽지 않는다. */
export function createRequestClient(options: RequestClientOptions): RequestClient {
	const { workspace, publish, base = '', request = fetch, openEvents = (url) => new EventSource(url) } = options;
	const valid = workspace === null || (typeof workspace === 'string' && workspace.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspace));
	const scope = valid ? workspace : '';
	const collection = requestsUrl(base, scope);
	const address = options.eventsUrl ?? eventsUrl(base, scope);
	const lifetime = new AbortController();
	const reads = new Map<string, AbortController>();
	let listing: AbortController | undefined;
	/** 마지막 목록 조회를 시작한 때의 판이다. 실패했거나 서버가 판을 싣지 않았으면 null이다. */
	let latest: Promise<string | null> | undefined;
	let events: RequestSource | undefined;
	let offline = false;
	let retry: ReturnType<typeof setTimeout> | undefined;
	let started = false;
	let unfollow: (() => void) | undefined;
	let queued = false;
	let state: RequestState = { workspace, loading: true, disconnected: false, writable: false, held: false, error: null, detail: null, revision: 0, requests: [] };
	const disposed = () => lifetime.signal.aborted;

	function show(change: Partial<RequestState>) {
		if (disposed()) return;
		state = { ...state, ...change };
		// 조회가 실패하면 막 저장한 요청도 그림을 확인할 수 없는 상태다.
		if (change.error && state.requests.some((row) => row.checkingPlace)) {
			state.requests = state.requests.map((row) => {
				if (!row.checkingPlace) return row;
				const saved = { ...row };
				delete saved.checkingPlace;
				return saved;
			});
		}
		publish(state);
	}

	async function refresh() {
		await (latest = load());
	}

	/** 목록 조회에서만 개인화를 청한다. 같은 판이어도 접속자가 바뀌면 다시 그린다. */
	async function load(): Promise<string | null> {
		if (disposed()) return null;
		if (!valid) {
			show({ error: invalid, loading: false });
			return null;
		}
		listing?.abort();
		const current = new AbortController();
		listing = current;
		try {
			const response = await request(options.inbox ? collection + '?inbox=1' : collection, { cache: 'no-store', redirect: 'error', signal: current.signal });
			if (response.status !== 200) {
				const error = await problem(response, false);
				if (!current.signal.aborted) show({
					loading: false, writable: false, canCreate: false, held: state.held || response.status >= 500,
					refused: state.refused || (response.status >= 400 && response.status < 500),
					error: readError, detail: error.message === unexplained ? null : error.message
				});
				return null;
			}
			const list = await readList(response, workspace, state.requests);
			if (current.signal.aborted) return null;
			if (!list) throw new Error(readError);
			listed(workspace, list.requests);
			if (state.loading || state.error || state.viewer?.id !== list.viewer?.id || state.viewer?.name !== list.viewer?.name ||
			if (state.disconnected !== offline || state.requests !== list.requests || state.writable !== list.writable ||
				state.canCreate !== list.canCreate || state.held !== list.held) {
				show({ ...list, loading: false, disconnected: offline, refused: false, error: null, detail: null });
			}
			return response.headers.get('X-Hub-Event-Revision');
		} catch {
			if (!current.signal.aborted) show({ loading: false, writable: false, canCreate: false, held: true, error: readError, detail: null });
			return null;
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
	/** 덱 파일은 그대로이고 굽기만 나아갔다는 알림이다. 까닭은 덱의 내용이 정하므로 달라지지 않는다. */
	function onlyBaked(event: Event) {
		if (!('data' in event) || typeof event.data !== 'string') return false;
		try {
			const data: unknown = JSON.parse(event.data);
			return !!data && typeof data === 'object' && 'tags' in data && !!data.tags && typeof data.tags === 'object' && !Object.keys(data.tags).length;
		} catch {
			return false;
		}
	}
	/**
	 * 구독할 때의 인사는 지금 상태일 뿐 바뀌었다는 뜻이 아니다. 남긴 요청이 없거나 굽기만 나아갔으면 달라질 까닭도 없다. 단, 잠겼거나 읽지
	 * 못한 동안에는 읽는다. 바깥 변경을 받아들이면 덱 파일은 그대로인 채 커밋과 쓰기 권한만 바뀌고, 따로 알리지 않는다.
	 */
	function targetChanged(event: Event) {
		if ('lastEventId' in event && String(event.lastEventId).startsWith('greeting:')) return;
		const unsettled = state.loading || state.held || state.error;
		if (!unsettled && (!state.requests.length || (event.type === 'decks' && onlyBaked(event)))) return;
		show({ revision: state.revision + 1 });
		notice(event);
	}
	function connected() {
		if (!offline) return;
		// 끊긴 사이 상태가 바뀌었을 수 있다. 조회가 성공할 때 새 목록과 함께 잠금을 푼다.
		offline = false;
		void refresh();
	}
	/** 구독한 때의 판이 마지막 조회의 판과 같으면 그 사이에 빠진 알림이 없다. 다르거나 판을 모르면 다시 읽는다. */
	async function subscribed(event: Event) {
		const reading = latest;
		const revision = await reading;
		// 기다리는 사이에 시작한 조회는 구독보다 늦어 빠진 것이 없다.
		if (latest !== reading) return;
		if (!revision || !('lastEventId' in event) || event.lastEventId !== 'greeting:' + revision) void refresh();
	}
	function detach() {
		if (!events) return;
		events.removeEventListener('open', connected);
		events.removeEventListener('subscribed', subscribed);
		events.removeEventListener('error', disconnected);
		events.removeEventListener('requests', notice);
		if (workspace !== null) events.removeEventListener('request-list', notice);
		for (const type of targets) events.removeEventListener(type, targetChanged);
		events.close();
		events = undefined;
	}
	function disconnected() {
		offline = true;
		show({ disconnected: true });
		// 일시적인 끊김은 EventSource가 재접속한다. 영구 종료된 연결만 다시 연다.
		if (!disposed() && events?.readyState === 2) {
			detach();
			retry = setTimeout(connect, 3000);
		}
	}
	function connect() {
		if (disposed()) return;
		try {
			events = openEvents(address);
			events.addEventListener('open', connected);
			events.addEventListener('subscribed', subscribed);
			events.addEventListener('error', disconnected);
			events.addEventListener('requests', notice);
			if (workspace !== null) events.addEventListener('request-list', notice);
			for (const type of targets) events.addEventListener(type, targetChanged);
		} catch {
			disconnected();
		}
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
			const response = await request(requestUrl(base, scope, location), { cache: 'no-store', redirect: 'error', signal: current.signal });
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
		address: RequestDraft | RequestLocationJson, change?: { row: RequestRow; old: RequestJson; patch: RequestChange; etag: string }
	): Promise<RequestOutcome> {
		if (disposed()) return failure(closed);
		if (!valid || !(change ? state.writable : canCreateRequest(state))) return failure('읽기 전용이라 요청을 저장할 수 없습니다.', 403);
		const headers = new Headers({ 'content-type': 'application/json' });
		if (change) headers.set('if-match', change.etag);
		let result: RequestOutcome;
		try {
			// 응답이 오기 전에 화면에서 선택 영역이나 답 초안을 바꿀 수 있다. 실제로 보낸 본문만 대조한다.
			const body = JSON.stringify(change?.patch ?? address);
			const response = await request('id' in address ? requestUrl(base, scope, address) : collection, {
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
		// 이 화면에서 쓴 답은 새 답이 아니다.
		if (result.ok && change) see({ ...change.row, etag: result.etag, request: result.request });
		// 저장 응답은 이미 대조했다. 알림이 목록 조회를 갈아 끼워도 새 요청을 먼저 열 수 있게 한다.
		if (result.ok && !change) {
			const { request, etag } = result;
			const { deck } = address;
			const file = requestPath(deck, request.id);
			if (file && !state.requests.some((row) => row.file === file)) {
				const { target } = request;
				const row: RequestRow = { workspace, deck, file, id: request.id, request, etag, raw: formatRequest(request), issues: [] };
				if ('segment' in target && (target.marks || target.region)) row.checkingPlace = true;
				show({ requests: [row, ...state.requests] });
			}
			void refresh();
			return result;
		}
		// 외부 변경은 알림 없이 잠그므로 409로 처음 알게 된다.
		if (result.ok || result.status === 409 || result.status === 412 || result.unknown) await refresh();
		else if (result.status === 403) {
			listing?.abort();
			show({ writable: false, canCreate: false, error: result.message, detail: null });
		}
		return disposed() ? failure(closed, 0, true) : result;
	}

	return {
		start() {
			if (started || disposed()) return;
			started = true;
			unfollow = follow(workspace);
			publish(state);
			if (valid) connect();
			void refresh();
		},
		refresh, read,
		create: ({ deck, target, text }) => save({ deck, target, text }),
		async update(row, patch) {
			const { deck, id, etag, file } = row;
			if (row.workspace !== workspace || !id || requestPath(deck, id) !== file || !row.request ||
				row.request.id !== id || !/^"[0-9a-f]{64}"$/.test(etag)) return failure(invalid);
			return save({ deck, id }, { row, old: row.request, patch, etag });
		},
		dispose() {
			if (disposed()) return;
			lifetime.abort();
			unfollow?.();
			listing?.abort();
			for (const current of reads.values()) current.abort();
			reads.clear();
			clearTimeout(retry);
			detach();
		}
	};
}
