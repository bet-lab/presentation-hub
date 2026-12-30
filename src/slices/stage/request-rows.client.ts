/** 이 덱에 남은 요청의 목록. 허브에서 읽고, 아직 아무도 받지 않은 것의 글을 고치고 지우고 되돌린다. 그리는 일은 request-list 가 한다. */
import type { SlideRequests } from './boot.model.ts';
import type { StageEffects } from './effects.client.ts';
import { savedUrl, type FollowHub } from './request-follow.client.ts';
import { readCommit, readListed, readMessage, type ListedJson, type SpotJson } from './slide-request.wire.ts';

/** 지운 뒤 되돌릴 수 있는 시간(ms). 허브의 요청 화면과 같다 */
const UNDO = 30_000;
/** 허브가 답하지 못했으면 이만큼 뒤에 다시 읽는다(ms) */
const RETRY = 3000;
/** 저장이 보류된 동안에는 이만큼마다 다시 읽는다(ms). 풀려도 알림이 오지 않는다 */
export const HELD = 5000;
/** 하지 못한 까닭을 줄에 이만큼 보인다(ms) */
const TOLD = 10_000;
/** 알림이 이어지기를 이만큼 기다려 한 번에 읽는다(ms). 이어지지 않아도 목록은 보인다 */
const FIRST = 1000;

/** 고치거나 지우는 한 번의 보냄. etag 는 화면이 본 판이고, 없으면 새로 만드는 것이라 같은 파일이 없어야 한다 */
export type RequestWrite = {
	readonly method: 'PUT' | 'DELETE' | 'POST';
	readonly etag?: string;
	/** 지운 것을 되돌릴 알림이 떠 있는지 허브에 알린다 */
	readonly undo?: 'watch' | 'closed';
	readonly body?: object;
};
export type RowsHub = Pick<FollowHub, 'read' | 'listen'> & {
	/** 답을 받지 못하면 거절한다 */
	write(path: string, change: RequestWrite): Promise<{ status: number; body: unknown; etag: string | null }>;
};

export type RowState = 'idle' | 'saving' | 'removing' | 'removed' | 'restoring';
/** 목록의 한 줄과 그 줄에서 하고 있는 일. problem 은 하지 못한 까닭이다 */
export type RequestRow = ListedJson & { readonly state: RowState; readonly problem: string | null };
export type RowsView = {
	readonly phase: 'loading' | 'ready' | 'failed';
	/** 요청을 고치거나 지울 수 있는 공간인지 */
	readonly writable: boolean;
	readonly rows: readonly RequestRow[];
};

export type RequestRows = {
	view(): RowsView;
	/** 목록을 보이는 동안만 읽고 듣는다 */
	watch(on: boolean): void;
	/** 보이는 동안이면 지금 다시 읽는다 */
	reload(): void;
	/** 방금 남긴 요청. 목록이 새로 오기 전에 먼저 보인다 */
	add(id: string, spot: SpotJson, text: string, at: string): void;
	/** 그 판(etag)의 글을 고친다. 저장했으면 null, 하지 못했으면 까닭이다 */
	edit(id: string, etag: string, text: string): Promise<string | null>;
	remove(id: string): Promise<void>;
	restore(id: string): Promise<void>;
	close(): void;
};

type Work = { readonly state: RowState; readonly problem: string | null; readonly row: ListedJson; readonly commit?: string; cancel?(): void };

const LOST = '결과를 확인하지 못했습니다. 목록을 다시 읽어 확인합니다.';
const READONLY = '지금은 이 공간에 저장할 수 없습니다.';
/** 서버가 거절한 까닭. 같은 상태 번호라도 하려던 일에 따라 말이 다르다. 409(받은 요청, 사라진 덱, 저장 보류)와 424(끝내지 못한 검사)에는 서버가 적은 까닭을 잇는다 */
const REFUSED = {
	edit: { 412: '그사이 요청이 바뀌어 저장하지 않았습니다. 지금 내용을 확인해 주세요.', 422: '에이전트가 받아 고칠 수 없습니다. 새 요청으로 남겨 주세요.', other: '저장하지 못했습니다.' },
	remove: { 412: '그사이 요청이 바뀌어 삭제하지 않았습니다. 지금 내용을 확인해 주세요.', other: '삭제하지 못했습니다.' },
	restore: { other: '되돌리지 못했습니다.' }
};
/** 답을 받지 못했거나 성공한 답을 읽지 못했으면 결과를 모른다 */
function refusal(what: keyof typeof REFUSED, answer: { status: number; body: unknown } | null): string {
	if (answer === null || answer.status >= 500 || answer.status < 300) return LOST;
	if (answer.status === 403) return READONLY;
	const said: Record<string, string> = REFUSED[what];
	return said[answer.status] ?? [said.other, [409, 424].includes(answer.status) ? readMessage(answer.body) : null].filter(Boolean).join(' ');
}

export function createRequestRows(o: {
	requests: SlideRequests; hub: RowsHub; effects: Pick<StageEffects, 'after'>;
	/** 목록이나 줄의 일이 바뀔 때마다 부른다 */
	changed(): void;
}): RequestRows {
	const { hub, effects, requests } = o;
	let phase: RowsView['phase'] = 'loading';
	let writable = false;
	let listed: readonly ListedJson[] = [];
	/** 줄에서 하고 있거나 하지 못한 일. 지운 줄은 되돌릴 수 있는 동안 여기에만 남는다 */
	const work = new Map<string, Work>();
	let reading: AbortController | null = null;
	let stop: (() => void) | null = null;
	let cancelRead: (() => void) | null = null;
	let closed = false;

	const put = (id: string, next: Work | null): void => {
		work.get(id)?.cancel?.();
		if (next === null) work.delete(id);
		else work.set(id, next);
		if (!closed) o.changed();
	};
	const load = async (): Promise<void> => {
		cancelRead?.();
		cancelRead = null;
		reading?.abort();
		const current = new AbortController();
		reading = current;
		const answer = await hub.read(requests.url.path, current.signal).catch(() => null);
		if (current.signal.aborted) return;
		reading = null;
		const list = answer?.status === 200 ? readListed(answer.body, requests.deck.text) : null;
		if (list === null) {
			if (phase === 'loading') phase = 'failed';
			if (stop !== null) cancelRead = effects.after(RETRY, () => void load());
		} else {
			phase = 'ready';
			({ writable, rows: listed } = list);
			if (list.held && stop !== null) cancelRead = effects.after(HELD, () => void load());
			// 다른 화면에서 먼저 되돌렸다
			for (const [id, one] of work) if (one.state === 'removed' && listed.some((row) => row.id === id)) {
				one.cancel?.();
				work.delete(id);
			}
		}
		o.changed();
	};
	const refresh = (): void => { if (stop !== null) void load(); };
	/** 되돌릴 시간이 지났다. 발표 화면이 이 요청을 더 기다리지 않게 허브에 알린다 */
	const forgo = (id: string, commit: string): void => {
		void hub.write(savedUrl(requests, id), { method: 'POST', undo: 'closed', body: { toast: commit } }).catch(() => null);
	};
	const removed = (row: ListedJson, commit: string, problem: string | null = null): void => {
		put(row.id, { state: 'removed', problem, row, commit, cancel: effects.after(UNDO, () => {
			put(row.id, null);
			forgo(row.id, commit);
		}) });
	};
	/** 까닭을 잠시 줄에 보인다 */
	const refuse = (row: ListedJson, problem: string): void => {
		put(row.id, { state: 'idle', problem, row, cancel: effects.after(TOLD, () => put(row.id, null)) });
	};
	/** 다른 일을 하고 있지 않은 줄 */
	const idle = (id: string): ListedJson | null => {
		const state = work.get(id)?.state ?? 'idle';
		return state === 'idle' ? listed.find((row) => row.id === id && row.etag !== '') ?? null : null;
	};

	return {
		view: () => {
			const own = [...work.values()].filter(({ state }) => state !== 'idle' && state !== 'saving');
			const gone = new Set(own.map(({ row }) => row.id));
			return {
				phase, writable,
				rows: [
					...listed.filter(({ id }) => !gone.has(id)).map((row): RequestRow => {
						const { state = 'idle', problem = null } = work.get(row.id) ?? {};
						return { ...row, state, problem };
					}),
					...own.map(({ row, state, problem }): RequestRow => ({ ...row, state, problem }))
				].toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id))
			};
		},
		watch: (on) => {
			if (on === (stop !== null)) return;
			if (on) {
				cancelRead = effects.after(FIRST, () => void load());
				stop = hub.listen(requests.events.path, () => void load(), (name) => {
					if (name === 'requests' || name === 'request-list') void load();
				});
				return;
			}
			stop?.();
			stop = null;
			cancelRead?.();
			cancelRead = null;
			reading?.abort();
			reading = null;
		},
		reload: refresh,
		add: (id, { segment, beat, slide }, text, at) => {
			if (!listed.some((row) => row.id === id)) {
				listed = [{ id, etag: '', at, text, status: 'open', reply: null, segment, ...(beat !== undefined && { beat }), number: slide }, ...listed];
			}
			o.changed();
			refresh();
		},
		edit: async (id, etag, text) => {
			const row = idle(id);
			if (row === null) return LOST;
			put(id, { state: 'saving', problem: null, row });
			const answer = await hub.write(savedUrl(requests, id), { method: 'PUT', etag, body: { text } }).catch(() => null);
			if (closed) return LOST;
			const saved = answer?.status === 200;
			if (saved) listed = listed.map((one) => one.id === id ? { ...one, text, etag: answer.etag ?? '' } : one);
			put(id, null);
			refresh();
			return saved ? null : refusal('edit', answer);
		},
		remove: async (id) => {
			const row = idle(id);
			if (row === null) return;
			put(id, { state: 'removing', problem: null, row });
			const answer = await hub.write(savedUrl(requests, id), { method: 'DELETE', etag: row.etag, undo: 'watch' }).catch(() => null);
			const commit = answer?.status === 200 ? readCommit(answer.body) : null;
			if (closed) {
				if (commit !== null) forgo(id, commit);
				return;
			}
			if (commit !== null) removed(row, commit);
			else refuse(row, refusal('remove', answer));
			refresh();
		},
		restore: async (id) => {
			const one = work.get(id);
			if (one?.state !== 'removed' || one.commit === undefined) return;
			const { row, commit } = one;
			one.cancel?.();
			put(id, { state: 'restoring', problem: null, row, commit });
			const answer = await hub.write(savedUrl(requests, id), { method: 'POST', body: { undelete: commit } }).catch(() => null);
			if (closed) return;
			if (answer?.status === 201) {
				listed = [row, ...listed.filter((other) => other.id !== id)];
				put(id, null);
			} else removed(row, commit, refusal('restore', answer));
			refresh();
		},
		close: () => {
			closed = true;
			stop?.();
			stop = null;
			cancelRead?.();
			reading?.abort();
			for (const { row, state, commit, cancel } of work.values()) {
				cancel?.();
				if (state === 'removed' && commit !== undefined) forgo(row.id, commit);
			}
			work.clear();
		}
	};
}
