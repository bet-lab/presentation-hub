import { runQuery } from './run-query.client.ts';
/** 쓰기 가능한 발표자 문서에서만 전용 요청 API를 연다. 두 창 사이에는 원래의 자리 이동만 보낸다. */
import type { PresenterDeck, StopNotes } from './boot.model.ts';
import { readPresenterInput } from './input.wire.ts';
import { approvedNoteChange, sameNotePosition } from './note-agent-change.client.ts';
import { customApproval, noteAcknowledgement } from './note-agent-receipt.client.ts';
import { noteSendAttempt } from './note-agent-send.client.ts';
import { readNoteDraft, readNoteList, type NoteAccepted, type NoteDraft, type NoteRequest } from './note-agent.wire.ts';
import { sessionDrafts } from './note-request-panel-state.client.ts';
import type { PresenterStore } from './notes-store.client.ts';
import type { Notes } from './notes.client.ts';
import { changeNotesAt, originalIndex, requestedValues, type NoteFile } from './notes.wire.ts';

export type { NoteAccepted, NoteDraft, NoteRequest, NoteTarget } from './note-agent.wire.ts';

/** 작성할 때 한 번 읽은 자리와 판을 유지한다. 쓰기는 목록을 갱신한 뒤 끝나고 실패하면 화면에 보일 오류를 던진다. */
export type NotePanelApi = {
	box: HTMLElement;
	path?: string;
	firstPage?: number;
	fields?(segment: number): Record<string, string> | undefined;
	hasStop?(segmentId: string, progress: number): boolean;
	current(): { segment: number; beat: number; segmentId?: string; progress?: number; notes: string; beatNotes: string; title: string; tag?: string };
	go(segment: number, beat: number): void;
	rehearse(segment: number): void;
	list(): readonly NoteRequest[];
	subscribe(fn: () => void): () => void;
	ready(): boolean;
	deckChanged?(): boolean;
	error(): string;
	copy(item: NoteRequest): string;
	/** 목록 순서와 무관하게 이 창에서 전송을 확인한 요청 번호를 돌려준다. */
	send(draft: NoteDraft, edit?: NoteRequest): Promise<string>;
	change(item: NoteRequest, action: 'delete' | 'undo' | 'release' | 'dismiss' | 'recover' | NoteDraft['scope'],
		accepted?: NoteAccepted): Promise<void>;
};

/** 발표 화면이 확인한 자리와 노트 편집기를 쓰며, 화면을 바꾼 뒤에는 재연습할 때만 두 창을 갱신한다. */
export type AgentView = {
	notes: Notes;
	at(): number | null;
	go(at: number): void;
	linked(): boolean;
	different?(): boolean;
	recording(): boolean;
	canReload(): boolean;
	notice(message: string): void;
};

/** 장면의 기본 영어 레이블을 짧게 표시하고 사용자 지정 이름과 저장에 쓰는 열쇠는 보존한다. */
function fieldLabel(key: string, label: string): string {
	if (key === 'title' && label === 'Title') return '제목';
	if (key === 'subtitle' && label === 'Subtitle') return '부제';
	const point = /^points\[(0|[1-9]\d*)\]$/.exec(key);
	if (!point) return label;
	const number = Number(point[1]) + 1;
	if (!Number.isSafeInteger(number)) return label;
	if (label === `Sentence ${number}` || label.startsWith('Sentence. **bold** marks ') && label.endsWith(` ${number}`)) {
		return `요점 ${number}`;
	}
	return label;
}

/** 게시물의 원문과 개인 메모는 클립보드로 넘기지 않고 검증된 id와 판, 실행할 사본만 가리킨다. */
function handoff({ id: deck, workspace }: PresenterStore, item: NoteRequest): string {
	const where = workspace ? '실험 ' + workspace.slice('/w/'.length) : '라이브';
	const { id, revision, scope } = item;
	const limit = { both: '노트와 필요한 화면 글', note: '노트만', screen: '화면 글만' };
	const lines = [
		where + ' 작업 사본에서 덱 ' + deck + '의 발표자 요청을 확인해 주세요. 범위는 ' + limit[scope] + '입니다.',
		'hub request show ' + id + ' --deck ' + deck + ' --notes --json'
	];
	if (item.state !== 'pending' || item.stale) return [...lines, '상태만 확인하고 새로 작업하지 마세요.'].join('\n');
	return [...lines,
		'아직 대기 중인 ' + revision + '판이고 원문이 그대로일 때만 이 요청을 받으세요.',
		'hub request wait --notes --take --deck ' + deck + ' --id ' + id + ' --json',
		'직접 받은 경우에만 덱과 제작 기록을 참고해 제안을 작성하세요. 파일은 고치지 마세요.',
		'받은 request.revision을 revision 변수에 넣고 제안 JSON을 표준 입력으로 보내세요.',
		'hub request reply ' + deck + ' ' + id + ' --notes --revision "$revision" --stdin'
	].join('\n');
}

/** 서버에서 다시 찾은 자리와 현재 발표 문서의 안정된 구간·진행도가 같은지 확인한다. */
function sameStop(item: NoteRequest, target: StopNotes) {
	const anchor = target.anchor;
	return !item.missing && item.segment === target.segment.value && item.beat === target.beat.value &&
		(item.segmentId === undefined || item.segmentId === anchor?.id) &&
		(item.progress === undefined || item.progress === anchor?.progress);
}

/** 미리보기와 실제 저장 직전에 같은 구간의 노트와 모든 화면 글을 대조한다. */
function sameNoteSource(file: NoteFile, item: NoteRequest) {
	if (!sameNotePosition(file, item)) return false;
	const values = requestedValues(file, item);
	return values?.note === item.source && Object.entries(item.props).every(([key, value]) => values.props[key] === value);
}

/** 요청의 판으로 읽은 덱에 승인 가능한 글만 적용한 사본을 만든다. 원문이나 선택 범위가 바뀌면 그리지 않는다. */
export function previewNoteChange(file: NoteFile, item: NoteRequest, choice: NoteDraft['scope'], accepted?: NoteAccepted) {
	const change = approvedNoteChange(item, choice, accepted);
	return change && sameNoteSource(file, item) ? changeNotesAt(file, originalIndex(file, item.segment, item.segmentId), item.beat, change) : null;
}

const unconfirmed = '덱은 저장했지만 요청의 반영 기록을 확인하지 못했습니다. 연결을 확인한 뒤 반영 기록을 다시 확인하세요.';
const changed = '요청이나 원문이 바뀌었습니다. 최신 판에서 다시 확인하세요.';
const offline = '노트 요청을 확인하지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const unavailable = '발표 화면 연결과 덱의 쓰기 권한을 확인하세요.';
const reload = '화면 변경을 저장했습니다. 두 창을 새로고침한 뒤 연습하세요.';
const options = { cache: 'no-store', mode: 'same-origin', redirect: 'error' } as const;
const idUnavailable = Symbol('note-id-unavailable');

/** 같은 발표 화면이 연 창에서만 동작한다. 다른 발표로 옮긴 경우, 입력 중인 경우에는 두 창을 그대로 둔다. */
function reloadPair(win: Window, at: number): boolean {
	try {
		const audience: Window | null = win.opener;
		if (!audience || audience.closed || audience.top !== audience) return false;
		const here = new URL(win.location.href);
		const stage = new URL(audience.location.href);
		const token = new URLSearchParams(here.hash.slice(1)).get('s');
		const state = new URLSearchParams(stage.hash.slice(1));
		if (!token || !/^[0-9a-f]{32}$/.test(token) || state.get('s') !== token || stage.origin !== here.origin ||
			stage.pathname !== here.pathname.replace(/\/presenter$/, '/present') ||
			audience.document.querySelector('dialog[open], [contenteditable=true]:focus') ||
			[...audience.document.querySelectorAll('textarea')].some((area) => area.getClientRects().length)) return false;
		stage.searchParams.delete('copy');
		state.set('at', String(at));
		if (here.searchParams.has('run')) state.set('shown', '1');
		stage.hash = state.toString();
		audience.history.replaceState(audience.history.state, '', stage.href);
		audience.location.reload();
		win.location.reload();
		return true;
	} catch {
		// 청중 창이 닫히거나 다른 출처로 이동해 있으면 직접 다시 연다.
		return false;
	}
}

/** 응답을 읽는 동안 다른 동작이 시작되면 이전 목록을 버린다. 같은 문서를 떠나면 읽기를 중단한다. */
export function connectNoteAgent(
	win: Window, deck: PresenterDeck, store: PresenterStore, view: AgentView, mount: (api: NotePanelApi) => () => void
) {
	const { notes } = view;
	const query = runQuery(new URL(win.location.href));
	const path = store.path + '/note-requests' + query;
	const lifetime = new AbortController();
	const { signal } = lifetime;
	const listeners = new Set<() => void>();
	let items: NoteRequest[] = [];
	let titles: string[] = [];
	let fields: Record<string, string>[] = [];
	const receipt = noteAcknowledgement(win, store);
	let lastList = '';
	let writable = false;
	let writing = false;
	let warning = '';
	let renewed: string | undefined;
	let pending: AbortController | undefined;
	let timer: number | undefined;
	let unmount: (() => void) | undefined;
	const sending = noteSendAttempt(win, store.path);
	const find = (segment: number, beat: number) => deck.stops.findIndex((s) => s.segment.value === segment && s.beat.value === beat);
	const here = () => '/api' + win.location.pathname === store.path + '/presenter';
	const notify = () => listeners.forEach((fn) => fn());
	const canRead = () => !signal.aborted && here() && writable && !!store.reviewTag() && view.linked() && view.at() !== null;
	// 화면을 저장하면 두 창의 판이 달라져 편집 연결이 끊긴다. 이 창에서 방금 저장한 판의 확인만 이어 간다.
	const canConfirmScreen = () => !signal.aborted && here() && !!renewed && receipt.current()?.tag === renewed;
	const canPoll = () => canRead() || canConfirmScreen();
	const ready = () => canRead() && lastList !== '';
	const update = (message: string) => {
		if (warning === message) return;
		warning = message;
		notify();
	};

	/** 권한을 거두면 이전 목록도 내린다. 연결이 끊긴 반영 확인만 같은 판으로 한 번 더 청한다. */
	async function exchange(body?: object, abort = signal, retryAck = false): Promise<void> {
		if (!here() || signal.aborted || abort.aborted) throw new Error(unavailable);
		let response: Response;
		let value: unknown;
		try {
			response = await win.fetch(path, {
				...options, signal: AbortSignal.any([abort, AbortSignal.timeout(15_000)]),
				...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
			});
			value = response.ok ? await response.json() : await response.json().catch(() => null);
		} catch {
			if (retryAck && !abort.aborted) return exchange(body, abort);
			throw new Error(offline);
		}
		if (abort.aborted || signal.aborted || !here()) throw new Error(unavailable);
		if (!response.ok) {
			if ([401, 403].includes(response.status)) {
				items = [];
				titles = [];
				fields = [];
				lastList = '';
				notify();
			}
			const error = value && typeof value === 'object' ? value : null;
			const message = error && 'message' in error && typeof error.message === 'string' ? error.message : offline;
			if (response.status === 409 && error && 'code' in error && error.code === 'note-id-unavailable') {
				throw new Error(message, { cause: idUnavailable });
			}
			throw new Error(message);
		}
		const list = readNoteList(value);
		if (!list) throw new Error('노트 요청 목록의 형식이 맞지 않습니다. 허브 버전을 확인하세요.');
		const current = renewed ?? store.reviewTag();
		// 서버에서 위치가 바뀐 뒤 아직 열려 있는 옛 발표 문서도 같은 번호의 다른 장으로 건너뛰지 않는다.
		const located = list.items.map(item => {
			const target = deck.stops[find(item.segment, item.beat)];
			return target && sameStop(item, target) ? item : { ...item, stale: true, missing: true };
		});
		// 응답이 같아 다시 그릴 필요가 없어도 승인 직전의 대조는 서버에서 방금 받은 객체를 쓴다.
		items = receipt.mark(located, current);
		const next = JSON.stringify({ ...list, items });
		titles = list.titles ?? titles;
		fields = (list.fields ?? []).map(row => Object.fromEntries(
			Object.entries(row).map(([key, label]) => [key, fieldLabel(key, label)])
		));
		if (next !== lastList) {
			lastList = next;
			notify();
		}
		update('');
	}

	/** 작성·반영 중에는 늦은 조회가 응답을 덮지 않는다. 탭을 떠나면 주기 조회를 중단한다. */
	function pause() {
		win.clearTimeout(timer);
		pending?.abort();
		pending = undefined;
	}
	/** 대기·진행·삭제 취소가 있으면 자주 확인하고 빈 요청함은 드물게 확인한다. */
	function schedule() {
		win.clearTimeout(timer);
		if (!canPoll() || writing || win.document.hidden) return;
		const active = items.some(({ state, stale }) => state === 'deleted' || !stale && (state === 'pending' || state === 'doing'));
		timer = win.setTimeout(refresh, receipt.current() ? 5000 : active || sending.pending() ? 2000 : 30_000);
	}
	/** 주기 조회와 창으로 돌아왔을 때의 조회를 한 번으로 묶는다. */
	function refresh() {
		if (!canPoll() || writing || pending || win.document.hidden) return;
		const request = new AbortController();
		pending = request;
		// 편집이 막힌 화면에서는 새 목록을 요청하지 않고 저장 직후의 확인만 되풀이한다.
		const read = canRead() ? exchange(undefined, request.signal) : Promise.resolve();
		void read.then(async () => {
			const item = items.find(row => row.unconfirmed);
			if (item && pending === request && canPoll()) await acknowledge(item, request.signal);
		}).catch((error: unknown) => {
			if (pending === request) update(error instanceof Error ? error.message : offline);
		}).finally(() => {
			if (pending !== request) return;
			pending = undefined;
			schedule();
		});
	}
	/** 전송, 수정, 거두기, 반영 중 하나만 진행한다. 실패한 초안은 패널에서 유지한다. */
	async function write<T>(run: (tag: string) => Promise<T>, recovering = false) {
		const tag = recovering ? renewed ?? store.reviewTag() : store.reviewTag();
		if (writing || (recovering ? !canPoll() : !ready()) || !tag || notes.element.hasAttribute('data-editing')) throw new Error(unavailable);
		pause();
		writing = true;
		const warn = (event: BeforeUnloadEvent) => event.preventDefault();
		win.addEventListener('beforeunload', warn, { signal });
		try {
			return await run(tag);
		} finally {
			win.removeEventListener('beforeunload', warn);
			writing = false;
			schedule();
		}
	}

	/** 저장이 끝난 답은 덱을 다시 쓰지 않는다. 같은 요청 판과 덱 태그의 반영 확인만 다시 청한다. */
	async function acknowledge(item: NoteRequest, abort: AbortSignal, retry = false) {
		try {
			const ack = await receipt.message(item, abort);
			if (!ack || ack.tag !== (renewed ?? store.reviewTag())) throw new Error(changed);
			await exchange(ack, abort, retry);
			const confirmed = items.find(row => row.id === item.id);
			if (!confirmed || confirmed.revision !== item.revision + 1 || confirmed.state !== 'applied' ||
				confirmed.applied !== ack.applied) throw new Error(changed);
		} catch {
			items = receipt.mark(items, renewed ?? store.reviewTag());
			notify();
			throw new Error(unconfirmed);
		}
	}

	/** 확인한 답과 최신 답이 정확히 같을 때만 덱의 원문을 다시 읽고 조건부 저장한다. */
	async function apply(item: NoteRequest, choice: NoteDraft['scope'], tag: string, accepted?: NoteAccepted) {
		if (item.tag !== tag || !notes.apply || item.unconfirmed || receipt.current()?.id === item.id) throw new Error(changed);
		await exchange();
		// 다음 PUT으로 태그를 바꾸기 전에 직전에 끊긴 승인을 닫는다.
		const previous = items.find(row => row.unconfirmed);
		if (previous) {
			try {
				await acknowledge(previous, signal);
			} catch {
				throw new Error('이전 요청의 반영 기록을 먼저 확인하세요. 이번 변경은 아직 저장하지 않았습니다.');
			}
		}
		const fresh = items.find((row) => row.id === item.id);
		if (!fresh || JSON.stringify(fresh) !== JSON.stringify(item) || !ready() || store.reviewTag() !== tag) throw new Error(changed);
		const change = approvedNoteChange(item, choice, accepted);
		const target = notes.read(deck.stops[find(item.segment, item.beat)]);
		if (!change || !target?.anchor || !sameStop(item, target) || (target[item.field]?.text ?? '') !== item.source) throw new Error(changed);
		const custom = customApproval(item, choice, accepted);
		if (custom === null) throw new Error('수정한 글이 반영 기록의 용량 한도를 넘었습니다. 내용을 줄여 주세요.');
		const { id: segmentId, progress } = target.anchor;
		let saved: string | undefined;
		const problem = await notes.apply(target, change, {
			tag,
			begin: (file) => !signal.aborted && here() && view.linked() && sameNoteSource(file, { ...item, segmentId, progress }),
			refused: () => {},
			saved: (next) => {
				saved = next;
				receipt.saved(item, next, choice, custom);
			}
		});
		if (problem || !saved) throw new Error(problem ?? changed);
		if (change.props) {
			renewed = saved;
			view.notice('화면 변경을 저장했습니다. 다시 연습할 때 두 창에서 새 덱을 엽니다.');
		}
		await acknowledge(item, signal, true);
	}

	/** 화면까지 저장한 뒤 사용자가 연습을 청하면 최신 덱과 창의 상태를 다시 확인한다. */
	async function rehearse(at: number) {
		if (!renewed) {
			if (ready()) view.go(at);
			return;
		}
		if (view.recording()) {
			view.notice('새 화면을 열려면 연습에서 ‘회차 마무리’를 누른 뒤 다시 연습하세요.');
			return;
		}
		try {
			const response = await win.fetch(win.location.pathname + query, {
				...options, method: 'HEAD', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)])
			});
			const version = response.ok && readPresenterInput(response.headers, !store.workspace);
			if (version && version.tag === renewed && !signal.aborted && here() && view.canReload() && reloadPair(win, at)) return;
		} catch {
			// 저장한 판을 확인하지 못하면 다른 발표 문서를 열지 않는다.
		}
		view.notice(reload);
	}

	const api: NotePanelApi = {
		box: notes.element, path: store.path, firstPage: deck.stops[0]?.page?.value ?? 1, fields: segment => fields[segment],
		hasStop: (id, progress) => deck.stops.some(stop => stop.anchor?.id === id && stop.anchor.progress === progress),
		/** 현재 발표 위치와 실제로 편집 가능한 노트를 같은 판에서 읽는다. */
		current() {
			const stop = notes.read(deck.stops[view.at() ?? -1]);
			const segment = stop?.segment.value ?? -1;
			const tag = store.reviewTag();
			return {
				segment, beat: stop?.beat.value ?? 0, notes: stop?.notes?.text ?? '', beatNotes: stop?.beatNotes?.text ?? '',
				...(stop?.anchor && { segmentId: stop.anchor.id, progress: stop.anchor.progress }),
				title: titles[segment] || deck.title.text, ...(tag && { tag })
			};
		},
		go(segment, beat) {
			const at = find(segment, beat);
			if (ready() && at >= 0) view.go(at);
		},
		rehearse(segment) {
			const first = find(segment, 0);
			if (first >= 0) void rehearse(Math.max(0, first - 1));
		},
		list: () => items,
		subscribe(fn) {
			listeners.add(fn);
			return () => { listeners.delete(fn); };
		},
		ready,
		deckChanged: () => !!renewed || !!view.different?.() || (!store.saving() && !store.reviewTag()),
		error: () => warning,
		copy(item) {
			const current = items.find((row) => row.id === item.id);
			return current && current.revision === item.revision && here() ? handoff(store, current) : changed;
		},
		/** 고정해 둔 자리로 보낸다. 후속 요청은 원래 구간과 멈춤점, 노트 칸을 벗어날 수 없다. */
		send(input, edit) {
			return write(async (tag) => {
				const target = notes.read(deck.stops[find(input.segment, input.beat)]);
				if (!target || input.tag && input.tag !== tag) throw new Error(changed);
				const source = target[input.field]?.text ?? '';
				const draft = readNoteDraft(input, source);
				if (!draft) throw new Error('선택한 노트와 요청 내용을 확인하세요.');
				const screen = fields[draft.segment];
				if (draft.scope === 'screen' && screen && !Object.keys(screen).length) {
					throw new Error('이 슬라이드에서 바꿀 수 있는 화면 글이 없습니다. 노트를 요청하세요.');
				}
				if (edit) {
					if (!sameStop(edit, target) || edit.tag !== tag || edit.stale || edit.state !== 'pending' || edit.parent !== draft.parent ||
						edit.segment !== draft.segment || edit.beat !== draft.beat || edit.field !== draft.field ||
						edit.start !== draft.start || edit.end !== draft.end) throw new Error(changed);
					await exchange({ action: 'edit', tag, id: edit.id, revision: edit.revision, draft });
					if (!items.some(row => row.id === edit.id && row.revision === edit.revision + 1)) throw new Error(changed);
					return edit.id;
				}
				if (draft.parent) {
					const parent = items.find(row => row.id === draft.parent);
					if (!parent || !sameStop(parent, target) || parent.field !== draft.field ||
						(parent.state !== 'reply' && parent.state !== 'applied') || parent.unconfirmed ||
						(parent.end && !draft.end) || (parent.stale && (!parent.segmentId || parent.progress === undefined))) {
						throw new Error(changed);
					}
				}
				let id = await sending.begin(draft, tag, source);
				// 다른 창에서 마지막 조회 뒤 삭제하거나 복원했을 수 있다.
				if (items.some(row => row.id === id)) await exchange();
				if (!ready() || store.reviewTag() !== tag) throw new Error(changed);
				const known = items.find(row => row.id === id);
				let replace = known?.state === 'deleted';
				if (!known) {
					try {
						await exchange({ action: 'send', tag, id, draft });
					} catch (error) {
						if (!(error instanceof Error) || error.cause !== idUnavailable) throw error;
						replace = true;
					}
				}
				if (replace) {
					if (!ready() || store.reviewTag() !== tag) throw new Error(changed);
					id = sending.replace();
					await exchange({ action: 'send', tag, id, draft });
				}
				if (!items.some(row => row.id === id && row.state !== 'deleted')) throw new Error(offline);
				sending.confirm();
				return id;
			});
		},
		/** 확인 복구는 덱 저장과 분리해 화면 변경 뒤에도 허용한다. */
		change(item, action, accepted) {
			return write(async (tag) => {
				if (action === 'recover') {
					const latest = items.find(row => row.id === item.id && row.revision === item.revision && row.unconfirmed);
					if (!latest) throw new Error(changed);
					await acknowledge(latest, signal);
				} else if (action === 'delete' || action === 'undo' || action === 'release' || action === 'dismiss') {
					if (receipt.current()?.id === item.id) throw new Error(changed);
					await exchange({ action, id: item.id, revision: item.revision });
				} else await apply(structuredClone(item), action, tag, structuredClone(accepted));
			}, action === 'recover');
		}
	};
	let lastAt: number | null = null;
	let lastTag: string | undefined;
	/** 박동마다 폼을 그리지 않고 현재 자리·저장한 판이 바뀔 때만 구독자에게 알린다. */
	function draw() {
		const at = view.at();
		const tag = store.reviewTag();
		if (lastAt === at && lastTag === tag) return;
		const saved = lastTag !== tag;
		lastAt = at;
		lastTag = tag;
		notify();
		if (saved && tag) refresh();
	}
	// 이 탭에서 쓰던 초안은 복사할 수 있다. 서버 목록 조회와 전송은 계속 쓰기 권한을 기다린다.
	if (here() && sessionDrafts(win, store.path).length) unmount = mount(api);
	const unwatch = notes.watchWrite?.((value) => {
		writable = value;
		if (value && !unmount) unmount = mount(api);
		notify();
		if (value) refresh();
		else if (!canConfirmScreen()) pause();
	});
	win.addEventListener('focus', refresh, { signal });
	win.addEventListener('online', refresh, { signal });
	win.addEventListener('pagehide', pause, { signal });
	win.addEventListener('pageshow', refresh, { signal });
	win.document.addEventListener('visibilitychange', () => win.document.hidden ? pause() : refresh(), { signal });
	return {
		draw,
		/** 문서를 닫으면 패널과 예약한 조회, 아직 받지 못한 응답을 함께 거둔다. */
		stop() {
			lifetime.abort();
			pause();
			unwatch?.();
			unmount?.();
			listeners.clear();
		}
	};
}
