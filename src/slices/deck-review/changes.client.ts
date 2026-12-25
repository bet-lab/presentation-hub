/** 비교를 읽고 승인하거나 돌려보낸다. 보는 동안 실험이나 라이브가 바뀌면 보던 것을 남긴 채 승인을 끈다. */
import { readChanges, readGone, readLanded, readMessage, readReturned, type ChangesJson } from './changes.wire.ts';
import { workspacePath } from './deck-pictures.client.ts';

type Events = EventTarget & { readonly readyState: number; close(): void };
export type OpenEvents = (url: string) => Events;
type Gone = { deck: string; segment: string };
export type ReviewState = {
	changes: ChangesJson | null;
	/** 그림을 그릴 두 커밋이다. 다시 읽을 때만 바뀌어, 요청 파일을 더한 커밋에서는 받아 둔 그림을 그대로 쓴다. */
	shown: { live: string; head: string } | null;
	/** 화면이 기다리는 읽기다. 뒤에서 확인하는 읽기는 알리지 않는다. */
	reading: boolean;
	failure: { missing: boolean; message: string } | null;
	/** 보던 목록이 지금의 실험이나 라이브와 다르다. */
	stale: boolean;
	doing: 'land' | 'return' | null;
	/** 거절당했거나 결과를 모르는 일이다. decks는 요청 목록을 확인할 덱이다. */
	problem: { lines: string[]; decks: string[] } | null;
	landed: boolean;
};
type NoteInput = { deck: string; segment: string; beat: number | null; text: string };

const KINDS = ['decks', 'build', 'library', 'requests', 'request-list'];
const CLOSED = 2;
/** 합치기 전의 검사는 덱이 많으면 몇 분 걸린다. */
const LAND_LIMIT = 30 * 60_000;
const UNREAD = '바뀐 구간을 읽지 못했습니다. 연결을 확인하고 다시 읽으세요.';
const UNSURE = '합쳤는지 확인하지 못했습니다. 다시 읽은 목록에 바뀐 구간이 남아 있으면 아직 합치지 않은 것입니다.';
const LOST = '저장했는지 확인하지 못했습니다. 다시 보내기 전에 요청 목록에 같은 글이 있는지 확인하세요.';
const LONG = '고칠 점이 너무 깁니다. 글을 줄이거나 나눠 보내세요. 쓴 글은 그대로 있습니다.';

export const started: ReviewState = { changes: null, shown: null, reading: false, failure: null, stale: false, doing: null, problem: null, landed: false };
export const approvable = ({ tag, blocks }: ChangesJson) => tag !== '' && !blocks.length;
const sameDecks = (a: ChangesJson, b: ChangesJson) => JSON.stringify(a.decks) === JSON.stringify(b.decks);
const jsonOf = (response: Response): Promise<unknown> => response.json().catch(() => null);

export function createReview({ name, base, publish, openEvents, request = fetch }: {
	name: string; base: string; publish: (state: ReviewState) => void; openEvents: OpenEvents; request?: typeof fetch;
}) {
	const over = new AbortController();
	const lines = new Set<{ close(): void }>();
	let state = started;
	let reading: Promise<void> | null = null;
	let queued: 'show' | 'quiet' | null = null;
	/** 일하는 동안 온 알림은 제 결과일 수 있어 끝난 뒤에 본다. */
	let held = false;
	/** 돌려보내며 만든 커밋이다. 이 커밋으로 바뀐 것은 다시 보지 않아도 된다. */
	let own = '';
	let unsure = false;

	function put(next: Partial<ReviewState>) {
		if (over.signal.aborted) return;
		state = { ...state, ...next };
		publish(state);
	}

	function read(mode: 'show' | 'quiet'): Promise<void> {
		if (reading) {
			if (queued !== 'show') queued = mode;
			return reading;
		}
		reading = (async () => {
			for (let next: typeof queued = mode; next; next = queued) {
				queued = null;
				await readOnce(next === 'show' || !state.changes);
			}
		})().finally(() => { reading = null; });
		return reading;
	}

	async function load(): Promise<ChangesJson | NonNullable<ReviewState['failure']>> {
		try {
			const response = await request(workspacePath(base + '/api', name) + '/changes', { cache: 'no-store', signal: over.signal });
			const body = await jsonOf(response);
			return (response.ok && readChanges(body)) || { missing: response.status === 404, message: (!response.ok && readMessage(body)) || UNREAD };
		} catch {
			return { missing: false, message: UNREAD };
		}
	}

	async function readOnce(show: boolean) {
		if (!show && (state.stale || state.landed)) return;
		if (show) put({ reading: true });
		const found = await load();
		if (!show && state.doing) {
			held = true;
			return;
		}
		if ('missing' in found) {
			if (show || found.missing) put({ reading: false, failure: found });
			return;
		}
		const before = state.changes;
		if (show || !before) {
			unsure = false;
			const { live, head } = found;
			put({ changes: found, shown: { live, head }, reading: false, failure: null, stale: false, problem: null });
		} else if (unsure && !found.decks.length && !found.outside.length) {
			put({ landed: true, problem: null });
		} else if (found.live !== before.live || (found.head !== before.head && found.head !== own)
			|| (!sameDecks(found, before) && (found.head === own || approvable(before)))) {
			put({ stale: true });
		} else put({ changes: found, failure: null });
	}

	/** 답을 잃었거나 거절당했으면 목록부터 다시 확인한다. */
	function check() {
		if (state.landed || over.signal.aborted) return;
		if (state.doing) held = true;
		else void read('quiet');
	}

	function finish(next: Partial<ReviewState>, look: boolean) {
		put({ ...next, doing: null });
		if (look || held) {
			held = false;
			check();
		}
	}

	async function post(url: string, body: unknown, init: { headers?: Record<string, string>; limit?: number } = {}) {
		try {
			const response = await request(base + url, {
				method: 'POST', headers: { 'content-type': 'application/json', ...init.headers }, body: JSON.stringify(body),
				...(init.limit && { signal: AbortSignal.timeout(init.limit) })
			});
			return { status: response.status, body: await jsonOf(response) };
		} catch {
			return null;
		}
	}

	function listen(url: string) {
		let source: Events | undefined;
		let clock: ReturnType<typeof setTimeout> | undefined;
		let opened = false;
		const open = () => {
			source = openEvents(url);
			source.addEventListener('open', () => {
				if (opened) check();
				opened = true;
			});
			// 구독할 때 오는 인사는 방금 읽은 상태다.
			for (const kind of KINDS) {
				source.addEventListener(kind, (event) => {
					if (!(event instanceof MessageEvent && event.lastEventId.startsWith('greeting:'))) check();
				});
			}
			source.addEventListener('error', () => {
				if (source?.readyState !== CLOSED || clock) return;
				source.close();
				clock = setTimeout(() => { clock = undefined; open(); }, 3000);
			});
		};
		open();
		lines.add({ close() { clearTimeout(clock); source?.close(); } });
	}

	return {
		start() {
			listen(workspacePath(base, name) + '/events');
			listen(base + '/events');
			void read('show');
		},
		refresh: () => read('show'),
		/** 화면을 연 때의 태그로 한 번만 보낸다. 거절당해도 저절로 다시 보내지 않는다. */
		async land(): Promise<void> {
			const { changes, doing, stale, landed } = state;
			if (!changes || doing || stale || landed || !approvable(changes)) return;
			put({ doing: 'land', problem: null });
			const reply = await post('/api/experiments', { action: 'land', name }, { headers: { 'if-match': changes.tag }, limit: LAND_LIMIT });
			if (reply?.status === 200 && readLanded(reply.body)) return finish({ landed: true }, false);
			if (reply?.status === 412) return finish({ stale: true }, false);
			const message = readMessage(reply?.body);
			if (!reply || reply.status >= 500 || !message) {
				unsure = true;
				return finish({ problem: { lines: [UNSURE], decks: [] } }, true);
			}
			finish({ problem: { lines: message.split('\n').filter((line) => line.trim()), decks: [] } }, reply.status === 409);
		},
		/** 여러 구간에 적은 글을 한 커밋으로 남긴다. 보내기 시작하지 않았으면 null이다. */
		async giveBack(notes: readonly NoteInput[]): Promise<{ sent: boolean; gone: Gone[] } | null> {
			if (!notes.length || state.doing || state.landed) return null;
			put({ doing: 'return', problem: null });
			const reply = await post(workspacePath('/api', name) + '/changes/return', {
				notes: notes.map(({ deck, segment, beat, text }) => ({ deck, segment, beat, text }))
			});
			const made = reply?.status === 201 && readReturned(reply.body);
			if (made) {
				own = made.commit;
				finish({}, true);
				return { sent: true, gone: [] };
			}
			const gone = readGone(reply?.body);
			const lost = !reply || reply.status >= 500 || reply.status === 201;
			const lines = lost ? [LOST] : reply.status === 413 ? [LONG]
				: (readMessage(reply.body) || '고칠 점을 보내지 못했습니다. 쓴 글은 그대로 있습니다.').split('\n');
			finish({ problem: { lines, decks: lost ? [...new Set(notes.map(({ deck }) => deck))] : [] } }, lost || reply.status === 409);
			return { sent: false, gone };
		},
		dispose() {
			over.abort();
			for (const line of lines) line.close();
		}
	};
}
