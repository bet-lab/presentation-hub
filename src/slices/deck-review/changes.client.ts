/** 비교를 읽고 승인하거나 돌려보낸다. 보는 동안 실험이나 라이브가 바뀌면 보던 것을 남긴 채 승인을 끈다. */
import { readChanges, readGone, readLanded, readMessage, readWarning, readReturned, type ChangesJson } from './changes.wire.ts';
import { workspacePath } from './deck-version.client.ts';
import type { Focus } from './notes.client.ts';

type Events = EventTarget & { readonly readyState: number; close(): void };
export type OpenEvents = (url: string) => Events;
/** index는 한 구간에서 여러 메모 중 표시를 다시 고를 메모의 전송 차례다. */
type Gone = { deck: string; segment: string; index?: number };
export type ReviewState = {
	changes: ChangesJson | null;
	/** 그림을 그릴 두 커밋이다. 다시 읽을 때만 바뀌어, 요청 파일을 더한 커밋에서는 받아 둔 그림을 그대로 쓴다. */
	shown: { live: string; head: string } | null;
	/** 화면이 기다리는 읽기다. 뒤에서 확인하는 읽기는 알리지 않는다. */
	reading: boolean;
	failure: { missing: boolean; message: string } | null;
	/** 승인 전에 다시 읽어야 하는 까닭이다. 편집권만 바뀌면 내용이 달라졌다고 하지 않는다. */
	stale: false | 'content' | 'owner' | 'revision';
	doing: 'land' | 'return' | null;
	/** 거절당했거나 결과를 모르는 일이다. decks는 요청 목록을 확인할 덱이다. */
	problem: { lines: string[]; decks: string[] } | null;
	/** 범위 확인을 연 판이다. 취소하고 같은 판을 다시 열어도 앞선 확인과 구별한다. */
	asking: { tag: string } | null;
	/** 확인값은 그 답을 받은 요청의 태그와 함께만 쓴다. */
	warning: (NonNullable<ReturnType<typeof readWarning>> & { tag: string }) | null;
	landed: boolean;
	/** 합치며 버전으로 남긴 앞 모습과 남기지 못한 까닭이다. 합친 답을 받지 못했으면 비어 있다. */
	looks: string[];
};
/** 번호가 있으면 실험과 라이브 원본을 함께 보낸다. 목록용 번호와 제목은 서버에 보내지 않는다. */
type NoteInput = { deck: string; segment: string; number: number; title: string; beat: number | null; text: string; focus?: Focus };
/** unsure는 답을 받지 못해 남았는지 모른다는 뜻이고, gone은 실험에서 가리킬 구간을 찾지 못한 글이다. */
type Returned = { sent: boolean; unsure: boolean; gone: Gone[] };

const KINDS = ['decks', 'build', 'library', 'requests', 'request-list'];
const CLOSED = 2;
/** 합치기 전의 검사는 덱이 많으면 몇 분 걸린다. */
const LAND_LIMIT = 30 * 60_000;
const UNREAD = '바뀐 슬라이드를 읽지 못했습니다. 연결을 확인하고 다시 읽으세요.';
const UNSURE = '합쳤는지 확인하지 못했습니다. 다시 읽은 목록에 바뀐 슬라이드가 남아 있으면 아직 합치지 않은 것입니다.';
const LOST = '보낸 고칠 점이 저장됐는지 확인하지 못했습니다. 다시 보내기 전에 요청 목록에 같은 글이 있는지 확인하세요.';
const LONG = '고칠 점이 너무 깁니다. 글을 줄이거나 나눠 보내세요. 쓴 글은 그대로 있습니다.';

export const started: ReviewState = {
	changes: null, shown: null, reading: false, failure: null, stale: false, doing: null, problem: null, asking: null, warning: null, landed: false, looks: []
};
export const approvable = ({ tag, blocks, files, setup }: ChangesJson) =>
	tag !== '' && !blocks.length && files.some((path) => !setup.some((file) => file === path));
/** 장면을 짓는 중이거나 짓지 못했다. 그림은 지금의 파일로 그린 것이 아니다. */
export const building = ({ blocks }: ChangesJson) => blocks.some(({ code }) => code === 'build');
const sameDecks = (a: ChangesJson, b: ChangesJson) => JSON.stringify(a.decks) === JSON.stringify(b.decks);
/** 어느 한쪽의 세대를 읽지 못했으면 바뀌었다고 하지 않는다. */
const redrawn = ({ built: a }: ChangesJson, { built: b }: ChangesJson) =>
	[[a.now, b.now], [a.next, b.next]].some(([before, after]) => before && after && before !== after);
/** 막힌 까닭과 같은 거절은 그 까닭이 풀리면 함께 걷는다. 목록에 나오지 않는 거절은 사람이 다시 읽을 때까지 남긴다. */
function remaining(problem: ReviewState['problem'], before: ChangesJson, found: ChangesJson): ReviewState['problem'] {
	const has = (list: ChangesJson, line: string) => list.blocks.some(({ message }) => message === line);
	const lines = problem?.lines.filter((line) => !has(before, line) || has(found, line)) ?? [];
	return problem && lines.length ? { ...problem, lines } : null;
}
const jsonOf = (response: Response): Promise<unknown> => response.json().catch(() => null);
const doubt = (decks: readonly string[]) => ({ lines: [LOST], decks: [...new Set(decks)] });

/** 그림 식별자는 탭에서만 쓴다. 서버는 가리킨 판의 덱을 직접 열어 대조한다. */
function referenceOf({ segment, revision, generation, beat, canvas, marks }: NonNullable<Focus['reference']>) {
	return { segment, revision, generation, beat, canvas, marks };
}

export function createReview({ name, base, publish, openEvents, lost = [], request = fetch }: {
	name: string; base: string; publish: (state: ReviewState) => void; openEvents: OpenEvents;
	/** 앞서 보내고 답을 받지 못한 글이 있는 덱이다. 처음 읽은 목록과 함께 알린다. */
	lost?: readonly string[]; request?: typeof fetch;
}) {
	const over = new AbortController();
	const lines = new Set<{ close(): void }>();
	let state = started;
	let reading: Promise<void> | null = null;
	let queued: 'show' | 'quiet' | null = null;
	/** 일하는 동안 온 알림은 제 결과일 수 있어 끝난 뒤에 본다. */
	let held = false;
	/** 412 뒤 비교까지 실패하면 사람이 다시 읽는 데 성공할 때까지 알림으로 오류를 지우지 않는다. */
	let needsRefresh = false;
	/** 읽는 사이에 알림이 이어졌다. 그 앞에 끝난 빌드의 알림은 받지 못했다. */
	let late = false;
	/** 다시 읽은 뒤로 승인할 수 있던 때가 있다. 그때 본 그림이 달라지면 짓느라 막힌 동안을 거쳤어도 다시 보게 한다. */
	let seen = false;
	/** 돌려보내며 만든 커밋이다. 이 커밋으로 바뀐 것은 다시 보지 않아도 된다. */
	let own = '';
	let unsure = false;
	let left = lost.length ? doubt(lost) : null;

	const confirmation = () => state.asking ?? state.warning;
	function ready() {
		const { changes, doing, stale, landed, failure, reading } = state;
		return changes && !doing && !stale && !landed && !failure && !reading && approvable(changes) ? changes : null;
	}

	function put(next: Partial<ReviewState>) {
		if (over.signal.aborted) return;
		state = { ...state, ...next };
		// 승인을 막는 변경이나 조회 실패는 범위 확인과 누락 확인을 모두 무효로 한다.
		if (confirmation() && !ready()) state = { ...state, asking: null, warning: null };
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
				if (late && state.changes && building(state.changes)) queued ??= 'quiet';
				late = false;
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

	/** 태그만으로는 커밋 변경과 편집권 인계를 가릴 수 없다. 두 가지가 겹치면 내용부터 알린다. */
	function reason(before: ChangesJson, found: ChangesJson, tagChanged: boolean): ReviewState['stale'] {
		const moved = found.live !== before.live || (found.head !== before.head && found.head !== own);
		const differs = !sameDecks(found, before);
		if (moved || (seen ? differs || redrawn(before, found) : differs && found.head === own)) return 'content';
		if (!tagChanged) return false;
		// 편집권 왕복과 등록 교체는 태그만으로 구분할 수 없다. 읽기 전용의 편집자도 실제 인계의 근거가 아니다.
		return found.tag && found.owner !== before.owner ? 'owner' : 'revision';
	}

	async function readOnce(show: boolean) {
		const skip = () => !show && (needsRefresh || state.stale || state.landed);
		if (skip()) return;
		if (show) put({ reading: true });
		const found = await load();
		if (skip()) return;
		if (!show && state.doing) {
			held = true;
			return;
		}
		if ('missing' in found) {
			if (show || found.missing || confirmation()) put({ reading: false, failure: found });
			return;
		}
		const before = state.changes;
		if (show || !before) {
			needsRefresh = false;
			unsure = false;
			seen = approvable(found);
			const { live, head } = found;
			put({ changes: found, shown: { live, head }, reading: false, failure: null, stale: false, problem: left });
			left = null;
			return;
		}
		const empty = !found.decks.length && !found.outside.length;
		// 실험의 수정을 모두 되돌려도 바뀐 것이 없다. 합쳤으면 라이브가 실험의 커밋을 품고 있다.
		if (unsure && empty && found.base === found.head) return put({ landed: true, problem: null });
		const problem = remaining(state.problem, before, found);
		const pending = confirmation();
		const stale = reason(before, found, !!pending && found.tag !== pending.tag);
		if (stale) {
			// 보던 목록은 남기고, 막힌 까닭은 지금의 것만 보인다.
			return put({ stale, problem, changes: { ...before, blocks: found.blocks } });
		}
		seen ||= approvable(found);
		const { now, next } = before.built;
		put({ changes: { ...found, built: { now: found.built.now || now, next: found.built.next || next } }, failure: null, problem });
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
				if (opened || (state.changes && building(state.changes))) check();
				else late = !state.changes;
				opened = true;
			});
			// 구독할 때 오는 인사는 방금 읽은 상태다.
			for (const kind of KINDS) {
				source.addEventListener(kind, (event) => {
					if (!(event instanceof MessageEvent && event.lastEventId.startsWith('greeting:'))) check();
				});
			}
			source.addEventListener('error', () => {
				// 실험을 보관하면 알림도 끊겨 다시 이어질 때까지 기다려서는 알 수 없다.
				if (confirmation()) check();
				if (source?.readyState !== CLOSED || clock) return;
				source.close();
				clock = setTimeout(() => { clock = undefined; open(); }, 3000);
			});
		};
		open();
		lines.add({ close() { clearTimeout(clock); source?.close(); } });
	}

	/** 여러 덱에 적은 글이면 어느 글이 갈 곳을 잃었는지 목록에서 찾기 어렵다. */
	function placesOf(gone: readonly Gone[], notes: readonly NoteInput[]) {
		const places = notes.filter(({ deck, segment }, index) => gone.some((place) => place.deck === deck && place.segment === segment &&
			(place.index === undefined || place.index === index)))
			.map(({ deck, number, title }) => `「${state.changes?.decks.find(({ id }) => id === deck)?.title ?? deck}」 ${number}번 「${title}」`);
		const title = gone.some(({ index }) => index !== undefined) ? '표시를 확인할 슬라이드: ' : '찾지 못한 슬라이드: ';
		return places.length ? [title + [...new Set(places)].join(', ')] : [];
	}

	return {
		start() {
			listen(workspacePath(base, name) + '/events');
			listen(base + '/events');
			void read('show');
		},
		refresh: () => read('show'),
		/** 관리 창이 먼저 확인한 것을 보던 목록을 둔 채 따라 읽는다. */
		recheck: check,
		setAsking(open: boolean) {
			if (!open) {
				if (state.asking) put({ asking: null });
				return;
			}
			const changes = ready();
			if (changes && !confirmation()) put({ asking: { tag: changes.tag } });
		},
		cancelWarning: () => put({ warning: null }),
		/** 화면을 연 때의 태그로 한 번만 보낸다. 거절당해도 저절로 다시 보내지 않는다. */
		async land(confirmMissing?: string): Promise<void> {
			// 확인 중에 시작한 비교를 기다린다. 그사이 취소했거나 다시 연 창의 승인은 보내지 않는다.
			const confirmed = confirmation();
			if (confirmed && reading) await reading;
			const changes = ready();
			if (over.signal.aborted || !changes || confirmed !== confirmation() || state.warning?.token !== confirmMissing) return;
			const tag = confirmed?.tag ?? changes.tag;
			if (tag !== changes.tag) return;
			put({ doing: 'land', problem: null });
			const command = { action: 'land', name, ...(confirmMissing && { confirmMissing }) };
			const reply = await post('/api/experiments', command, { headers: { 'if-match': tag }, limit: LAND_LIMIT });
			const looks = reply?.status === 200 ? readLanded(reply.body) : null;
			if (looks) return finish({ landed: true, looks }, false);
			const warning = reply?.status === 409 && readWarning(reply.body);
			if (warning) return finish({ warning: { ...warning, tag } }, false);
			if (reply?.status === 412) {
				// 알림이 늦었어도 바뀐 까닭을 확인한다. 보던 목록을 바꾸거나 승인을 다시 보내지는 않는다.
				const found = await load();
				if ('missing' in found) {
					needsRefresh = true;
					return finish({ failure: found }, false);
				}
				return finish({ stale: reason(changes, found, true), changes: { ...changes, blocks: found.blocks } }, false);
			}
			const message = readMessage(reply?.body);
			if (!reply || reply.status >= 500 || !message) {
				unsure = true;
				return finish({ problem: { lines: [UNSURE], decks: [] } }, true);
			}
			finish({ problem: { lines: message.split('\n').filter((line) => line.trim()), decks: [] } }, reply.status === 409);
		},
		/** 여러 구간에 적은 글을 한 커밋으로 남긴다. 보내기 시작하지 않았으면 null이다. */
		async giveBack(notes: readonly NoteInput[]): Promise<Returned | null> {
			if (!notes.length || state.doing || state.landed) return null;
			put({ doing: 'return', problem: null });
			const reply = await post(workspacePath('/api', name) + '/changes/return', {
				notes: notes.map(({ deck, segment, beat, text, focus }) => ({
					deck, segment, beat: focus ? focus.beat : beat, text,
					...(focus && { revision: focus.revision, generation: focus.generation, marks: focus.marks, reference: focus.reference && referenceOf(focus.reference) })
				}))
			});
			const made = reply?.status === 201 && readReturned(reply.body);
			if (made) {
				// 서버가 파일의 다른 수정을 먼저 저장했으면 그 수정은 아직 보지 않은 것이다.
				if (made.parent === state.changes?.head || made.parent === own) own = made.commit;
				finish({}, true);
				return { sent: true, unsure: false, gone: [] };
			}
			if (!reply || reply.status >= 500 || reply.status === 201) {
				finish({ problem: doubt(notes.map(({ deck }) => deck)) }, true);
				return { sent: false, unsure: true, gone: [] };
			}
			const gone = readGone(reply.body);
			const message = readMessage(reply.body) || '고칠 점을 보내지 못했습니다. 쓴 글은 그대로 있습니다.';
			finish({ problem: { lines: reply.status === 413 ? [LONG] : [...message.split('\n'), ...placesOf(gone, notes)], decks: [] } }, reply.status === 409);
			return { sent: false, unsure: false, gone };
		},
		dispose() {
			over.abort();
			for (const line of lines) line.close();
		}
	};
}
