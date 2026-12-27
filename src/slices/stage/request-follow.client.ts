// 발표 화면에서 남긴 요청을 따라간다. 알림을 듣고 상태와 답을 다시 읽고, 다 고친 것이 있으면 새로 열 내용이 있는지 본다.
// 요청이 하나도 없으면 아무것도 듣지 않는다.
import type { SlideRequests } from './boot.model.ts';
import type { StageEffects } from './effects.client.ts';
import { readStatus, type SentJson, type SpotJson } from './slide-request.wire.ts';

/** 남긴 뒤 이만큼 아무도 받지 않으면 기다리는 에이전트가 없는 것으로 본다(ms). 받았다고 저장하는 데 몇 초 걸린다 */
const NOBODY = 20_000;
/** 앞 요청을 막 마친 에이전트가 다시 기다리기까지 주는 시간(ms) */
const RETURNING = 60_000;
/** 허브가 답하지 못했으면 이만큼 뒤에 다시 읽는다(ms) */
const RETRY = 3000;

/** 허브에서 읽고 듣는 길 */
export type FollowHub = {
	/** 답을 받지 못하면 거절한다. JSON 이 아닌 본문은 null 이다 */
	read(path: string): Promise<{ status: number; body: unknown }>;
	/** 알림을 듣는다. 이어질 때마다 opened 를, 알림마다 그 이름과 내용을 heard 로 부른다. 돌려준 함수는 듣기를 그만둔다 */
	listen(path: string, opened: () => void, heard: (name: string, data: string) => void): () => void;
	/** 이 문서를 지금 다시 부르면 다른 내용이 열리는지. 열지 못하는 덱이면 아니다. 허브가 답하지 못하면 거절한다 */
	renewed(): Promise<boolean>;
};

export type RequestFollow = {
	add(spot: SpotJson, id: string): void;
	/** 간직해 둔 요청을 이어서 따라간다 */
	restore(sent: readonly SentJson[]): void;
	sent(): readonly SentJson[];
	/** 답이 온 뒤로 문서를 다시 부르면 새 내용이 열린다. 알림을 닫거나 그 요청을 다시 열어도 그대로다 */
	fresh(): boolean;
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
	/** 요청마다 마지막으로 읽기 시작한 차례. 늦게 온 앞 답을 버린다 */
	const turns = new Map<string, number>();
	let finished = Number.NEGATIVE_INFINITY;
	let fresh = false;
	let checking = false;
	let again = false;
	let stop: (() => void) | null = null;
	let cancelWait: (() => void) | null = null;
	let cancelRetry: (() => void) | null = null;
	/** 허브가 답하지 못해 다시 읽을 요청과, 새 내용이 있는지도 다시 볼지 */
	const unread = new Set<string>();
	let unchecked = false;
	let closed = false;

	/** 받아 갈 에이전트를 언제까지 기다려 볼지. 기다릴 요청이 없거나 이미 고치는 중이면 null 이다 */
	const patience = (): number | null => {
		const open = rows.filter(({ status }) => status === 'open');
		if (open.length === 0 || rows.some(({ status }) => status === 'doing')) return null;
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
	const update = (next: readonly SentJson[]): void => {
		rows = next;
		cancelWait?.();
		const until = patience();
		cancelWait = until === null || until <= effects.now() ? null : effects.after(until - effects.now(), o.changed);
		if (rows.length === 0) {
			stop?.();
			stop = null;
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
	const check = async (): Promise<void> => {
		if (fresh || !rows.some(({ status }) => status === 'done')) return;
		if (checking) {
			again = true;
			return;
		}
		checking = true;
		do {
			again = false;
			unchecked = false;
			fresh = await hub.renewed().catch(() => {
				unchecked = true;
				if (!closed) retry();
				return false;
			});
		} while (again && !fresh && !closed);
		checking = false;
		if (fresh && !closed) o.changed();
	};
	const read = async (id: string): Promise<void> => {
		const turn = (turns.get(id) ?? 0) + 1;
		turns.set(id, turn);
		const answer = await hub.read(savedUrl(o.requests, id)).catch(() => null);
		const before = rows.find((row) => row.id === id);
		if (closed || before === undefined || turns.get(id) !== turn) return;
		if (answer === null || answer.status >= 500) {
			unread.add(id);
			return retry();
		}
		// 사람이 거둔 요청이다
		if (answer.status === 404) return update(rows.filter((row) => row !== before));
		const now = answer.status === 200 ? readStatus(answer.body) : null;
		if (now === null || (now.status === before.status && now.reply === before.reply)) return;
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
		sent: () => rows,
		fresh: () => fresh,
		nobody: () => {
			const until = patience();
			return until !== null && until <= effects.now();
		},
		dismiss: (sent) => {
			const ids = new Set(sent.map(({ id }) => id));
			update(rows.filter(({ id, status }) => !(ids.has(id) && status === 'done')).map((row) => ids.has(row.id) ? { ...row, muted: true } : row));
		},
		close: () => {
			closed = true;
			cancelWait?.();
			cancelRetry?.();
			stop?.();
		}
	};
}
