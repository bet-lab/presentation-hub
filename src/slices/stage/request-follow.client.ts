/** 발표 화면에서 남긴 요청과 답을 따라간다. 답을 닫아도 새로 열 내용이 남아 있는 동안에는 변경을 듣는다. */
import type { SlideRequests } from './boot.model.ts';
import type { StageEffects } from './effects.client.ts';
import { readStatus, type SentJson, type SpotJson } from './slide-request.wire.ts';

/** 남긴 뒤 이만큼 아무도 받지 않으면 기다리는 에이전트가 없는 것으로 본다(ms). 받았다고 저장하는 데 몇 초 걸린다 */
const NOBODY = 20_000;
/** 앞 요청을 막 마친 에이전트가 다시 기다리기까지 주는 시간(ms) */
const RETURNING = 60_000;
/** 허브가 답하지 못했으면 이만큼 뒤에 다시 읽는다(ms) */
const RETRY = 3000;
/** 삭제 화면의 알림이 아직 열려 있는지 다시 볼 간격. 알림 상태를 모르면 이만큼 기다린다(ms). */
const RECHECK = 30_000;
/** 알림이 열려 있다가 허브와의 연결을 잃었을 때 기다릴 한도(ms). 서버가 닫힌 창을 거두는 시간이다. */
const DISCONNECTED = 120_000;

/** 아직 작업 파일과 저장본이 다르면 지금 열 수 없지만 다음 저장 알림은 받아야 한다. */
type Comparison = boolean | 'unsaved';

/** 허브에서 읽고 듣는 길 */
export type FollowHub = {
	/** 답을 받지 못하면 거절한다. JSON 이 아닌 본문은 null 이다 */
	read(path: string, signal?: AbortSignal): Promise<{ status: number; body: unknown; undo?: boolean }>;
	/** 알림을 듣는다. 이어질 때마다 opened 를, 알림마다 그 이름과 내용을 heard 로 부른다. 돌려준 함수는 듣기를 그만둔다 */
	listen(path: string, opened: () => void, heard: (name: string, data: string) => void): () => void;
	/** 이 문서를 지금 다시 부르면 다른 내용이 열리는지. 열지 못하는 덱이면 아니다. 허브가 답하지 못하면 거절한다 */
	renewed(signal?: AbortSignal): Promise<Comparison>;
};

export type RequestFollow = {
	add(spot: SpotJson, id: string): void;
	/** 간직해 둔 요청을 이어서 따라간다 */
	restore(sent: readonly SentJson[]): void;
	/** 알리거나 다음 문서에 넘길 요청. 삭제를 되돌리기 전까지는 뺀다 */
	sent(): readonly SentJson[];
	/** 답이 온 뒤 지금 다시 열면 달라지는 것이 있다. 알림을 닫아도 차이가 남아 있으면 참이다 */
	fresh(): boolean;
	/** 저장본을 다시 열기 직전에 차이를 재확인한다. 실패하거나 더 늦은 조회가 있으면 열지 않는다. */
	confirm(): Promise<boolean>;
	/** 열린 요청이 있는데 받아 갈 에이전트가 없어 보인다 */
	nobody(): boolean;
	/** 알림을 닫는다. 완료된 것은 버리고, 남은 것은 완료될 때 다시 알린다 */
	dismiss(sent: readonly SentJson[]): void;
	close(): void;
};

/** 남긴 요청 하나를 읽는 주소 */
export const savedUrl = ({ url, deck }: Pick<SlideRequests, 'url' | 'deck'>, id: string): string => `${url.path}/decks/${deck.text}/${id}`;

/** changed 는 요청이나 알릴 것이 바뀔 때마다 부른다 */
export function createRequestFollow(o: { requests: SlideRequests; hub: FollowHub; effects: Pick<StageEffects, 'now' | 'after'>; changed(): void }): RequestFollow {
	const { hub, effects } = o;
	let rows: readonly SentJson[] = [];
	/** 요청마다 남긴 때. 이 문서에서 알게 된 때부터 잰다 */
	const since = new Map<string, number>();
	/** 삭제한 요청도 원래 순서와 자리를 지키되 알림과 에이전트 대기에서만 뺀다 */
	const missing = new Map<string, { undo: boolean; until: number; cancel(): void }>();
	/** 알림을 닫은 요청도 완료될 때까지는 이 탭에서 따라간다 */
	const sent = () => rows.filter(({ id }) => !missing.has(id));
	const reading = new Map<string, AbortController>();
	let finished = Number.NEGATIVE_INFINITY;
	let comparison: Comparison = false;
	let checking: AbortController | null = null;
	let stop: (() => void) | null = null;
	let cancelWait: (() => void) | null = null;
	let cancelRetry: (() => void) | null = null;
	/** 허브가 답하지 못해 다시 읽을 요청과, 새 내용이 있는지도 다시 볼지 */
	const unread = new Set<string>();
	let unchecked = false;
	let closed = false;

	/** 답을 닫아도 진행 중인 비교는 마친다. 저장을 기다릴 때는 타이머 없이 변경 알림으로만 다시 견준다. */
	const comparing = () => checking !== null || unchecked || comparison !== false || sent().some(({ status }) => status === 'done');
	/** 받아 갈 에이전트를 언제까지 기다려 볼지. 기다릴 요청이 없거나 이미 고치는 중이면 null 이다 */
	const patience = (): number | null => {
		const active = sent();
		const open = active.filter(({ status }) => status === 'open');
		if (open.length === 0 || active.some(({ status }) => status === 'doing')) return null;
		return Math.max(finished + RETURNING, Math.min(...open.map(({ id }) => since.get(id) ?? effects.now())) + NOBODY);
	};
	/** 알림은 한 번만 온다. 그때 읽지 못한 것만 스스로 다시 읽는다. 답이 오는 중인 다른 요청은 건드리지 않는다 */
	const retry = (): void => {
		cancelRetry ??= effects.after(RETRY, () => {
			cancelRetry = null;
			const ids = [...unread];
			unread.clear();
			for (const id of ids) void read(id);
			if (unchecked) void check();
		});
	};
	/** 더는 확인할 요청이 없고 닫은 알림의 새 내용도 없으면 구독을 거둔다 */
	const update = (next: readonly SentJson[]): void => {
		rows = next;
		cancelWait?.();
		const until = patience();
		cancelWait = until === null || until <= effects.now() ? null : effects.after(until - effects.now(), o.changed);
		if (rows.length === 0 && !comparing()) {
			stop?.();
			stop = null;
			cancelRetry?.();
			cancelRetry = null;
		} else {
			stop ??= hub.listen(o.requests.events.path, () => {
				for (const { id } of rows) void read(id);
				void check();
			}, (name, data) => {
				if (name === 'requests') for (const { id } of rows.filter((row) => data.includes(row.id))) void read(id);
				// 되돌리거나 라이브를 가져와 요청 목록이 통째로 바뀌었다
				else if (name === 'request-list') for (const { id } of rows) void read(id);
				else void check();
			});
		}
		o.changed();
	};
	/** 이전 비교를 기다리지 않는다. 실패하면 마지막으로 확인한 결과를 지킨다 */
	const check = async (): Promise<boolean> => {
		if (closed || !comparing()) return false;
		checking?.abort();
		const current = new AbortController();
		checking = current;
		unchecked = false;
		const different = await hub.renewed(current.signal).catch(() => null);
		if (current.signal.aborted) return false;
		checking = null;
		if (different === null) {
			unchecked = true;
			retry();
			return false;
		}
		// 답을 닫은 사이 첫 비교가 끝났다면 차이가 없더라도 구독을 정리한다
		if (comparison !== different || rows.length === 0) {
			comparison = different;
			update(rows);
		}
		return different === true;
	};
	/** 만료되거나 닫은 요청을 읽던 중이라도 이후에 온 답으로 되살리지 않는다 */
	const forget = (id: string): void => {
		reading.get(id)?.abort();
		reading.delete(id);
		unread.delete(id);
		since.delete(id);
		missing.get(id)?.cancel();
		missing.delete(id);
	};
	/** 알림을 놓쳐도 다시 확인한다. 삭제한 창이 결정을 기다리거나 저장 중인 동안에는 404만으로 잊지 않는다. */
	const waitForUndo = (id: string, undo: boolean): void => {
		const prior = missing.get(id);
		/** 마지막 조회도 404이거나 답을 기다리는 한도가 지났다 */
		const expire = () => {
			forget(id);
			update(rows.filter((row) => row.id !== id));
		};
		if (prior && !undo) {
			if (prior.undo || effects.now() >= prior.until) expire();
			return;
		}
		prior?.cancel();
		const wait = {
			undo,
			until: effects.now() + RECHECK,
			cancel: effects.after(RECHECK, () => {
				wait.cancel = effects.after(undo ? DISCONNECTED : 2 * RETRY, expire);
				// 재연결 때 시작한 조회에는 그 뒤 되돌린 결과가 없을 수 있다
				void read(id);
			})
		};
		missing.set(id, wait);
		if (!prior) update(rows);
	};
	/** 한 요청에는 마지막 조회만 반영한다. 복구 직후에는 삭제 전과 상태가 같아도 다시 보인다 */
	const read = async (id: string): Promise<void> => {
		if (closed) return;
		reading.get(id)?.abort();
		const current = new AbortController();
		reading.set(id, current);
		unread.delete(id);
		const answer = await hub.read(savedUrl(o.requests, id), current.signal).catch(() => null);
		if (current.signal.aborted) return;
		reading.delete(id);
		const before = rows.find((row) => row.id === id);
		if (before === undefined) return;
		if (answer?.status === 404) return waitForUndo(id, answer.undo === true);
		const now = answer?.status === 200 ? readStatus(answer.body) : null;
		if (now === null) {
			if (answer !== null && answer.status < 500 && answer.status !== 200) return;
			unread.add(id);
			return retry();
		}
		const restored = missing.get(id);
		if (!restored && now.status === before.status && now.reply === before.reply) return;
		restored?.cancel();
		missing.delete(id);
		if (now.status === 'done') finished = effects.now();
		// 다시 연 요청은 새로 남긴 것처럼 기다린다
		if (now.status === 'open') since.set(id, effects.now());
		update(rows.map((row) => row === before ? { ...row, ...now, muted: row.muted && now.status !== 'done' } : row));
		void check();
	};
	return {
		add: (spot, id) => {
			since.set(id, effects.now());
			update([...rows, { spot, id, status: 'open', reply: null, muted: false }]);
			// 알림을 듣기 전에 받아 갔을 수 있다
			void read(id);
		},
		restore: (sent) => {
			for (const { id } of sent) since.set(id, effects.now());
			update(sent);
		},
		sent,
		fresh: () => comparison === true,
		confirm: check,
		nobody: () => {
			const until = patience();
			return until !== null && until <= effects.now();
		},
		dismiss: (sent) => {
			const ids = new Set(sent.map(({ id }) => id));
			update(rows.flatMap((row) => {
				if (!ids.has(row.id)) return [row];
				if (row.status !== 'done') return [{ ...row, muted: true }];
				forget(row.id);
				return [];
			}));
		},
		close: () => {
			closed = true;
			checking?.abort();
			for (const { id } of rows) forget(id);
			rows = [];
			cancelWait?.();
			cancelRetry?.();
			stop?.();
		}
	};
}
