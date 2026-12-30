// 이력 화면의 상태와 말. 지난 판을 보이고 되돌리는 것은 편집 세션이 하고, 여기서는 목록과 판을 읽어 건넨다.
import { deckDifference, settingNames, type DeckDifference } from './deck-difference.wire.ts';
import { openDeckVersion } from './deck.wire.ts';
import { applyEdit, type EditJson } from './edit.client.ts';
import type { EditorSession } from './editor-session.client.ts';
import type { EditorView } from './editor.client.ts';
import { readHistory, type DeckVersion } from './history.wire.ts';
import { mediaRefs } from './media.client.ts';
import { deckUrl } from './save-api.wire.ts';
import type { DeckSaveState } from './save.client.ts';
import { WRITE_MS } from './segment-send.client.ts';
import { isPinned } from './takes.client.ts';

/** 때를 적는 시계. 시간대를 정하지 않으면 보는 기기의 것이다 */
export function clockIn(timeZone?: string) {
	const format = (options: Intl.DateTimeFormatOptions, locale = 'ko-KR') => new Intl.DateTimeFormat(locale, { timeZone, ...options });
	const clock = format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
	const plain = format({ year: 'numeric', month: '2-digit', day: '2-digit' }, 'sv-SE');
	const short = format({ month: 'long', day: 'numeric' });
	const long = format({ year: 'numeric', month: 'long', day: 'numeric' });
	const weekday = format({ weekday: 'short' });
	const time = (at: number) => clock.format(at);
	const key = (at: number) => plain.format(at);
	const date = (at: number, now: number) => (key(at).slice(0, 4) === key(now).slice(0, 4) ? short : long).format(at);
	return {
		time, key,
		day(at: number, now: number) {
			// 시계를 바꾸는 날은 24시간이 아니라 날짜끼리 뺀다
			const ago = (Date.parse(key(now)) - Date.parse(key(at))) / 86_400_000;
			return ago === 0 ? '오늘' : ago === 1 ? '어제' : `${date(at, now)} (${weekday.format(at)})`;
		},
		full: (at: number, now: number) => date(at, now) + ' ' + time(at)
	};
}
export type HistoryClock = ReturnType<typeof clockIn>;

const KINDS: Record<DeckVersion['kind'], string> = {
	save: '편집기에서 저장', restore: '이력에서 되돌림', files: '파일로 고침', create: '덱을 만듦', copy: '덱을 복제함', rename: '파일 이름을 바꿈', move: '다른 덱으로 슬라이드를 옮김',
	unmove: '옮긴 슬라이드를 되돌림', delete: '덱을 삭제함', undelete: '덱을 되돌림', merge: '실험을 합침', other: '허브 밖의 변경'
};
const NAMED = 3;
const LONG = 28;

const CHANGED = ['고침', '버전 바꿈', '버전 목록 바꿈'] as const;
/** 달라진 구간에 적는 말. 버전이 달라졌어도 보이는 모습이 그대로면 목록만 바뀐 것이다. 달라지지 않은 구간은 빈 글이다 */
export function changedWord({ changed, takes }: DeckDifference, id: string): '' | (typeof CHANGED)[number] {
	if (!changed.includes(id)) return '';
	const look = takes?.find((take) => take.id === id)?.look;
	return look === undefined ? '고침' : look ? '버전 바꿈' : '버전 목록 바꿈';
}

function said(found: DeckDifference | null, titleOf: (id: string) => string | undefined) {
	let counted = false;
	const line = (ids: string[], word: string) => {
		if (!ids.length) return [];
		const title = ids.length <= NAMED ? titleOf(ids[0]) : undefined;
		if (!title) {
			// 「슬라이드」는 처음 세는 데에만 붙인다
			const lead = counted ? '' : '슬라이드 ';
			counted = true;
			return [`${lead}${ids.length}장 ${word}`];
		}
		const short = title.length > LONG ? title.slice(0, LONG - 1).trimEnd() + '…' : title;
		return [`「${short}」 ${ids.length > 1 ? `외 ${ids.length - 1}장 ` : ''}${word}`];
	};
	if (!found) return '';
	return [
		...CHANGED.flatMap((word) => line(found.changed.filter((id) => changedWord(found, id) === word), word)), ...line(found.added, '더함'), ...line(found.removed, '뺌'), ...line(found.moved, '옮김'),
		...(found.settings.length ? [settingNames(found.settings, ', ') + ' 바꿈'] : [])
	].join(' · ');
}

/** 그 판이 바꾼 것. 적을 것이 없으면 어떻게 생긴 판인지 적는다 */
export const versionTitle = ({ difference, kind }: DeckVersion, titleOf: (id: string) => string | undefined) =>
	said(difference, titleOf) || KINDS[kind];

/** 제목 아래의 작은 글. 저장한 사람부터 적는다. 제목이 종류를 적었으면 되풀이하지 않는다 */
export function versionNote({ difference, kind, count, from, at, by }: DeckVersion, clock: HistoryClock) {
	const saves = [said(difference, () => undefined) ? KINDS[kind] : '', count > 1 ? count + '번' : ''].filter(Boolean).join(' ');
	return [by, saves, clock.time(from) === clock.time(at) ? '' : clock.time(from) + '부터'].filter(Boolean).join(' · ');
}

/** 되돌리면 지금 판에서 달라지는 것. 같으면 빈 글이다 */
function outcome(found: DeckDifference) {
	const { added, removed, moved, settings } = found;
	const listed = found.changed.filter((id) => changedWord(found, id) === '버전 목록 바꿈').length;
	const counted = [
		[found.changed.length - listed, '장이', '바뀌고', '바뀝니다'], [listed, '장의 버전 목록이', '바뀌고', '바뀝니다'], [added.length, '장이', '돌아오고', '돌아옵니다'],
		[removed.length, '장이', '빠지고', '빠집니다'], [moved.length, '장의 순서가', '바뀌고', '바뀝니다']
	] as const;
	const parts = counted.filter(([count]) => count).map(([count, what, and, end], index) => [(index ? '' : '슬라이드 ') + count + what, and, end]);
	if (settings.length) parts.push([settingNames(settings, ', ') + ' 설정이', '바뀌고', '바뀝니다']);
	return parts.length ? '되돌리면 ' + parts.map(([what, and, end], index) => what + ' ' + (index === parts.length - 1 ? end : and)).join(' ') + '.' : '';
}

function held({ conflict, readOnly, writable, error, hold }: DeckSaveState, offline: boolean) {
	if (offline) return '연결이 끊겨 되돌릴 수 없습니다.';
	if (conflict !== null) return '다른 곳에서 바뀐 내용을 먼저 확인해야 되돌릴 수 있습니다.';
	if (readOnly) return '읽기 전용이라 되돌릴 수 없습니다.';
	if (error || hold) return '지금 덱을 저장하지 못해 되돌릴 수 없습니다.';
	return writable ? '' : '지금 덱을 저장하는 중이라 아직 되돌릴 수 없습니다.';
}

type Restore = Extract<EditJson, { kind: 'restoreDeck' | 'restoreSegment' }>;

/** 보던 판으로 되돌리는 두 연산과 무대 위의 줄에 적는 글. 할 수 없는 연산은 null이고 그 까닭을 글에 적는다 */
export function restoring({ peek, segment, generation }: Pick<EditorView, 'peek' | 'segment' | 'generation'>, save: DeckSaveState, offline: boolean) {
	if (!peek) return null;
	const { now, deck, blocked, unregistered } = peek;
	const change = outcome(deckDifference(now, deck));
	const off = (...lines: string[]): { text: string; deck: Restore | null; segment: Restore | null } =>
		({ text: lines.filter(Boolean).join(' '), deck: null, segment: null });
	if (!change && !blocked) return off('지금 덱과 내용이 같습니다.');
	const scenes = new Set(generation.sceneMetas.scenes.map(({ id }) => id));
	const missing = deck.segments.filter(({ scene }) => !scenes.has(scene));
	// 커밋에 묶인 장면은 덱이 다시 부르면 허브가 그때의 코드로 짓는다
	const old = missing.filter(({ scene }) => isPinned(scene)).length;
	const lost = missing.length - old;
	const lines = [
		blocked ?? change, old ? `이전 컴포넌트로 그리는 슬라이드 ${old}장은 되돌린 뒤에 보입니다.` : '',
		lost ? `컴포넌트가 없는 슬라이드 ${lost}장은 되돌려도 그려지지 않습니다.` : ''
	];
	const stopped = held(save, offline);
	if (stopped) return off(...lines, stopped);

	let one: Restore | null = null;
	if (segment) {
		const refs = [...mediaRefs([segment])];
		const known = mediaRefs(now.segments);
		const op: Restore = { kind: 'restoreSegment', deck, id: segment.id };
		const result = applyEdit(now, op, generation.sceneMetas);
		if (unregistered?.some((ref) => refs.includes(ref))) lines.push('이 슬라이드의 그림이나 영상이 여기에 없습니다.');
		else if (!result.ok) {
			lines.push(result.errors.some(({ rule }) => rule === 'linked-segment') ? '이어진 슬라이드는 함께 되돌려야 합니다.' :
				'이 슬라이드만 되돌릴 수 없습니다.');
		} else if (!outcome(deckDifference(now, result.deck))) lines.push('이 슬라이드는 지금 덱과 같습니다.');
		// 확인하지 못했으면 그 까닭은 blocked에 있다
		else if (unregistered || refs.every((ref) => known.has(ref))) one = op;
	}
	return { ...off(...lines), deck: blocked ? null : { kind: 'restoreDeck' as const, deck }, segment: one };
}

export type HistoryState = {
	/** 새 판부터. 아직 읽지 못했으면 null이다 */
	versions: readonly DeckVersion[] | null;
	/** 이전 이력을 물을 커밋 */
	more: string | null;
	reading: boolean;
	/** 목록을 읽지 못한 까닭 */
	failed: string | null;
	/** 여는 중인 판의 커밋 */
	opening: string | null;
	/** 고른 판을 이번에 읽지 못한 까닭. 다시 고를 수 있다 */
	issue: string | null;
	/** 열어 보니 볼 수 없던 판과 그 까닭 */
	closed: ReadonlyMap<string, string>;
};

/** 고를 수 없는 판이면 그 까닭이다 */
export const closedReason = ({ closed }: Pick<HistoryState, 'closed'>, { commit, tag }: DeckVersion) =>
	tag ? closed.get(commit) ?? null : '덱을 삭제한 때라 볼 내용이 없습니다.';

/**
 * 맨 위의 판이 편집기의 덱이면 그 커밋이다. 모두 저장한 덱은 태그로 가린다. 저장을 모으거나 보내는 동안과 그 저장이 든 목록을 읽는
 * 동안에는 그대로 둔다. 어긋났거나, 저장하지 못한 편집이 있거나, 저장한 판이 목록에 없으면 지금 판이라고 적지 않고 다른 판처럼 읽어
 * 보인다
 */
export function currentCommit(
	{ versions, reading }: Pick<HistoryState, 'versions' | 'reading'>, { label, hold }: DeckSaveState, savedTag: string | null
) {
	const top = versions?.[0];
	if (top?.tag === savedTag) return top?.commit;
	return label === '저장 못 함' || hold || (savedTag !== null && !reading) ? undefined : top?.commit;
}

/** 새로 읽은 첫 쪽에 이미 읽어 둔 이전 판을 잇는다. 이을 자리가 없으면 첫 쪽만 남긴다 */
function joined(page: { versions: DeckVersion[]; more: string | null }, known: Pick<HistoryState, 'versions' | 'more'>) {
	const last = page.versions.at(-1)?.commit;
	const at = known.versions?.findIndex(({ commit }) => commit === last) ?? -1;
	const older = at < 0 ? [] : known.versions?.slice(at + 1) ?? [];
	return older.length ? { versions: [...page.versions, ...older], more: known.more } : page;
}

const whole = '덱 전체를 이때로 되돌릴 수 없습니다.';

/** 이력을 여는 동안 하나를 둔다. 닫을 때 dispose를 부르고, 편집기의 상태가 바뀔 때마다 sync를 부른다 */
export function createDeckHistory({ session, save, publish, request = fetch }: {
	session: EditorSession;
	save(): DeckSaveState;
	publish(state: HistoryState): void;
	request?: typeof fetch;
}) {
	const life = new AbortController();
	let listing = new AbortController();
	let picking = new AbortController();
	let state: HistoryState = { versions: null, more: null, reading: false, failed: null, opening: null, issue: null, closed: new Map() };
	/** 보고 있거나 여는 중인 판 */
	let picked: DeckVersion | null = null;
	/** 마지막으로 보인 판 */
	let seen: DeckVersion | null = null;
	let peeking = false;
	/** 첫 쪽을 읽기 시작할 때의 저장 */
	let listed: string | null = null;
	/** 이전 이력을 읽는 중이다 */
	let older = false;
	let generation = session.actions.current().generation.id;

	const { workspace, deck: { id } } = session.actions.current();
	const url = deckUrl({ id, workspace }) + '/history';
	const options = (signal: AbortSignal) => ({ cache: 'no-store', redirect: 'error', signal } as const);

	function set(next: Partial<HistoryState>) {
		if (life.signal.aborted) return;
		state = { ...state, ...next };
		publish(state);
	}

	/** 목록이 달라졌을 저장을 가리는 이름. 저장하는 중이면 null이다. 어긋난 동안에는 바깥에서 저장한 판이 맨 위에 있다 */
	function saved() {
		const { conflict } = save();
		return session.actions.current().savedTag ?? (conflict === null ? null : '충돌 ' + conflict);
	}

	const outdated = () => {
		const now = saved();
		return now !== null && now !== listed;
	};

	async function list(before: string | null) {
		listing.abort();
		listing = new AbortController();
		const signal = AbortSignal.any([life.signal, listing.signal]);
		const first = !state.versions;
		older = before !== null;
		if (!older) listed = saved();
		set({ reading: true, failed: null });
		try {
			const response = await request(url + (before === null ? '' : '?before=' + before), options(signal));
			const page = response.ok ? readHistory(await response.json()) : null;
			if (signal.aborted) return;
			if (!page) throw new Error('이력의 답');
			older = false;
			set({ reading: false, ...(before === null ? joined(page, state) : { versions: [...state.versions ?? [], ...page.versions], more: page.more }) });
			// 처음 읽거나 이전 이력을 읽는 사이에 끝난 저장은 sync가 넘겼다. 그 뒤의 저장은 sync가 맡는다.
			if ((first || before !== null) && outdated()) await list(null);
		} catch {
			if (signal.aborted) return;
			older = false;
			set({ reading: false, failed: '이력을 읽지 못했습니다.' });
		}
	}

	/** 지금 판에 없는 매체 가운데 여기에 없는 것. 확인하지 못하면 null이다 */
	async function unregisteredIn(segments: readonly unknown[], signal: AbortSignal) {
		const known = mediaRefs(session.now().segments);
		const unsure = [...mediaRefs(segments)].filter((ref) => !known.has(ref) && !session.chosen(ref));
		const missing = await session.missingMedia(unsure.map((ref) => ref.slice(6)), signal);
		return missing && missing.map((hash) => 'media:' + hash);
	}

	async function read(version: DeckVersion, signal: AbortSignal) {
		const { generation } = session.actions.current();
		const response = await request(url + '/' + version.commit, options(signal));
		if (response.status === 404) return '이 덱의 이력에서 찾을 수 없습니다.';
		if (!response.ok) throw new Error('지난 판의 답');
		const text = await response.text();
		const { opened, dropped } = await openDeckVersion({ id, read: async () => text }, generation.sceneMetas);
		if (!opened.ok) return '지금 허브에서 열 수 없는 옛 형식입니다.';
		const { deck } = opened;
		const unregistered = await unregisteredIn(deck.segments, signal);
		const blocked = [
			dropped.length ? `슬라이드 ${dropped.length}장은 그 뒤에 컴포넌트가 바뀌어 여기에 보이지 않고, ${whole}` : '',
			Object.hasOwn(generation.themes, deck.theme) ? '' : `그때의 테마(${deck.theme})가 지금 없어 ${whole}`,
			unregistered?.length ? `그때의 그림이나 영상 ${unregistered.length}개가 여기에 없어 ${whole}` : '',
			unregistered ? '' : '그림이 여기에 있는지 확인하지 못해 되돌릴 수 없습니다. 다시 고르세요.'
		].filter(Boolean).join(' ') || null;
		const { commit, at, difference } = version;
		return { deck, commit, at, difference, dropped: dropped.length, blocked, unregistered };
	}

	/** 그 판이 처음 바꾼 구간. 덱의 차례로 찾는다 */
	function firstIn(segments: readonly { id: string }[], { difference }: DeckVersion) {
		const ids = new Set(difference && [...difference.changed, ...difference.added, ...difference.moved]);
		return segments.find((row) => ids.has(row.id))?.id;
	}

	/** 고른 판을 열지 못해 보던 판에 머문다. 장면이 다시 지어질 때 열지 못한 판이 저절로 열리지 않게 한다 */
	function stay() {
		picked = session.actions.current().peek ? seen : null;
	}

	async function open(version: DeckVersion | undefined) {
		if (!version || closedReason(state, version)) return;
		picking.abort();
		picking = new AbortController();
		const signal = AbortSignal.any([life.signal, picking.signal]);
		if (version.commit === currentCommit(state, save(), session.actions.current().savedTag)) {
			picked = null;
			set({ opening: null, issue: null });
			session.peek(null, firstIn(session.now().segments, version));
			return;
		}
		picked = version;
		set({ opening: version.commit, issue: null });
		try {
			const result = await read(version, signal);
			if (signal.aborted) return;
			if (typeof result === 'string') {
				stay();
				set({ opening: null, closed: new Map(state.closed).set(version.commit, result) });
			} else {
				seen = version;
				set({ opening: null });
				session.peek(result, firstIn(result.deck.segments, version));
			}
		} catch {
			if (signal.aborted) return;
			stay();
			set({ opening: null, issue: '그때의 덱을 읽지 못했습니다. 다시 고르세요.' });
		}
	}

	return {
		open,
		/** 보내지 않은 편집을 먼저 저장해 목록의 맨 위가 지금 판이 되게 한다. 저장하지 못해도 이력은 읽는다 */
		async start() {
			set({ reading: true });
			await session.actions.saved(AbortSignal.any([life.signal, AbortSignal.timeout(WRITE_MS)]));
			if (!life.signal.aborted) await list(null);
		},
		again: () => list(null),
		more: () => state.reading || state.more === null ? Promise.resolve() : list(state.more),
		sync(view: EditorView) {
			const left = peeking && !view.peek;
			peeking = view.peek !== null;
			if (view.generation.id !== generation) {
				generation = view.generation.id;
				set({ closed: new Map() });
				if (picked) void open(picked);
			} else if (left) {
				// 다른 길로 지금 판에 돌아갔다. 여는 중이던 판이 뒤늦게 나타나지 않게 한다
				picking.abort();
				picked = null;
				set({ opening: null });
			}
			// 이전 이력을 읽는 요청을 끊지 않는다. 그 답을 붙인 뒤에 첫 쪽을 다시 읽는다
			if (state.versions && !older && outdated()) void list(null);
		},
		dispose() { life.abort(); }
	};
}
