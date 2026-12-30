/** 편집 탭 한 곳의 덱 저장. 알림은 GET을 요청할 뿐, 확인되지 않은 태그로 PUT하지 않는다. */
import { deckDifference, type DeckSetting } from './deck-difference.wire.ts';
import { compareDecks, connected, mergeDecks, pick, startingDeck } from './deck-merge.client.ts';
import { readDeckShape } from './deck.wire.ts';
import { canonical } from './edit.values.ts';
import type { DeckJson } from './format.wire.ts';
import {
	confirmed, creationBody, deckUrl, fitsRequest, readFailure, readHold, readRevision, savedAs, saveView, textOf,
	writeHeaders, type DeckAddress, type DeckCodec, type DeckHold, type DeckSaveState, type DeckSource
} from './save-api.wire.ts';
import { accepted, appendEdit, changedOutside, joined, reconcile, rejected } from './save-state.decide.ts';
import { Editing, SaveConflict, SavedDeck, Sent, type SaveBatch, type SaveState } from './save-state.model.ts';
import { SaveTag, type SaveOperation, type SaveText } from './save-state.values.ts';

export type { DeckSaveState, SaveOperation };

const GATHER_MS = 1500;
const MAX_GATHER_MS = 6000;
/** 버전을 번갈아 보는 동안에는 저장하지 않는다. 마지막으로 바꾼 뒤 이만큼 머물면 고른 것으로 본다. */
export const BROWSE_MS = 4000;
/** 보낼 때마다 바깥이 먼저 바뀌었으면 이만큼까지 얹어 다시 보내고, 그다음에는 사람에게 묻는다. */
const MOST_JOINS = 5;
export const TOO_LARGE = '저장할 덱이 512 KiB를 넘습니다.';
const READ_FAILED = '덱을 다시 읽지 못했습니다.';
const GONE = '덱이 삭제됐습니다. 되돌리면 이어서 편집할 수 있습니다.';
export const UNKNOWN_WRITE = '저장 결과를 확인하지 못했습니다. 서버에 연결한 뒤 다시 시도해 주세요.';
const READ_ONLY = '여기에서는 덱을 저장할 수 없습니다.';
const NEW_CONFLICT = '덱이 또 바뀌었습니다. 취소하고 다시 확인해 주세요.';
export const UNKNOWN_BASE = '앞서 보낸 편집이 저장됐는지 확인할 수 없어 변경 사항을 합칠 수 없습니다.';
const HELD = '파일이 허브 밖에서 바뀌어 저장을 잠시 멈췄습니다. 그 변경을 커밋하거나 검토하면 이어서 저장합니다.';

// 브랜치 이동 전 검사가 중단됐다는 응답만 확실한 거절이다. 다른 503은 원문을 다시 읽어 확인한다.
async function checkInterruption(response: Response) {
	const raw: unknown = await response.json().catch(() => null);
	if (!raw || typeof raw !== 'object' || !('code' in raw) || raw.code !== 'check-interrupted') return null;
	return '저장되지 않았습니다. ' + readFailure(raw, '검사를 마치지 못했습니다. 잠시 뒤 다시 시도하세요.');
}

/** 이력은 편집기가 소유한다. replace는 최초 열기 또는 서버 값 채택에만 쓴다. */
type SavePort = DeckAddress & DeckCodec<DeckJson> & {
	replace(deck: DeckJson): void;
	onSaved?(): void;
	/**
	 * base에서 고친 내 덱을 바깥 덱 위에 얹는다. 겹치거나 애매하면 null이고, 그때와 이 함수가 없을 때는 사람이 고른다.
	 * accept는 얹은 덱이 편집의 새 기준이 된 뒤에 한 번 부른다.
	 */
	merge?(base: DeckJson, theirs: DeckJson): { deck: DeckJson; accept(): void } | null;
	publish(state: DeckSaveState): void;
	request?: typeof fetch;
	after?(ms: number, run: () => void): () => void;
	now?(): number;
};

/** 새 파일의 생성과 복제는 조건부 요청 한 번으로 끝낸다. 결과가 불분명해도 자동 반복하지 않는다. */
export async function createDeckFile(
	input: DeckAddress & { source: DeckSource<DeckJson>; signal: AbortSignal; request?: typeof fetch }
): Promise<{ ok: true; etag: string } | { ok: false; message: string }> {
	const url = deckUrl(input);
	const { id, source, signal, request = fetch } = input;
	const fallback = '덱을 만들지 못했습니다.';
	const unknown = '덱 생성 결과를 확인하지 못했습니다. 목록을 다시 읽어 주세요.';
	try {
		const body = creationBody(id, source);
		if (!url || !body || signal.aborted) return { ok: false, message: fallback };
		if (!fitsRequest(body)) return { ok: false, message: TOO_LARGE };
		const response = await request(url, {
			method: 'POST', redirect: 'error', signal, body,
			headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' }
		});
		const tag = SaveTag.parse(response.headers.get('etag'));
		if (response.status === 201 && tag && !signal.aborted) return { ok: true, etag: tag.text };
		if (response.ok || response.status >= 500) return { ok: false, message: unknown };
		return { ok: false, message: readFailure(await response.json().catch(() => null), fallback) };
	} catch {
		return { ok: false, message: unknown };
	}
}

/** 화면이 읽은 판일 때만 지운다. 답을 받지 못해도 다시 보내지 않고 목록에서 확인하게 한다. */
export async function deleteDeckFile(
	input: DeckAddress & { etag: string; signal: AbortSignal; request?: typeof fetch }
): Promise<{ ok: true; commit: string } | { ok: false; message: string }> {
	const url = deckUrl(input);
	const tag = SaveTag.parse(input.etag);
	const { signal, request = fetch } = input;
	const fallback = '덱을 삭제하지 못했습니다.';
	const unknown = '덱이 삭제됐는지 확인하지 못했습니다. 목록을 확인해 주세요.';
	if (!url || !tag || signal.aborted) return { ok: false, message: fallback };
	try {
		const response = await request(url, {
			method: 'DELETE', redirect: 'error', signal,
			// 본문이 없어도 형식을 적는다. SvelteKit은 형식 없는 DELETE를 폼 전송으로 보고 거절한다.
			headers: { 'Content-Type': 'application/octet-stream', 'If-Match': tag.text }
		});
		const raw: unknown = await response.json().catch(() => null);
		if (response.status === 200 && raw && typeof raw === 'object' && 'commit' in raw && typeof raw.commit === 'string') {
			return { ok: true, commit: raw.commit };
		}
		if (response.ok || response.status >= 500) return { ok: false, message: unknown };
		return { ok: false, message: readFailure(raw, fallback) };
	} catch {
		return { ok: false, message: unknown };
	}
}

/** 화면이 읽은 판일 때만 폴더와 파일의 이름을 바꾼다. 답을 받지 못해도 다시 보내지 않고 목록에서 확인하게 한다. */
export async function renameDeckFile(
	input: { id: string; to: string; etag: string; signal: AbortSignal; request?: typeof fetch }
): Promise<{ ok: true; etag: string } | { ok: false; message: string }> {
	const url = deckUrl(input);
	const tag = SaveTag.parse(input.etag);
	const { to, signal, request = fetch } = input;
	const fallback = '파일 이름을 바꾸지 못했습니다.';
	const unknown = '파일 이름이 바뀌었는지 확인하지 못했습니다. 목록을 확인해 주세요.';
	if (!url || !tag || signal.aborted) return { ok: false, message: fallback };
	try {
		const response = await request(url + '/rename', {
			method: 'POST', redirect: 'error', signal, body: JSON.stringify({ to }),
			headers: { 'Content-Type': 'application/json', 'If-Match': tag.text }
		});
		const etag = SaveTag.parse(response.headers.get('etag'));
		if (response.status === 204 && etag) return { ok: true, etag: etag.text };
		if (response.ok || response.status >= 500) return { ok: false, message: unknown };
		return { ok: false, message: readFailure(await response.json().catch(() => null), fallback) };
	} catch {
		return { ok: false, message: unknown };
	}
}

/** 지운 커밋 하나를 되돌린다. 그 뒤의 다른 저장은 그대로 남는다. */
export async function restoreDeckFile(
	input: DeckAddress & { commit: string; signal: AbortSignal; request?: typeof fetch }
): Promise<{ ok: true; etag: string } | { ok: false; message: string }> {
	const url = deckUrl(input);
	const { commit, signal, request = fetch } = input;
	const fallback = '덱을 되돌리지 못했습니다.';
	const unknown = '덱을 되돌렸는지 확인하지 못했습니다. 목록을 확인해 주세요.';
	if (!url || signal.aborted) return { ok: false, message: fallback };
	try {
		const response = await request(url, {
			method: 'POST', redirect: 'error', signal, body: JSON.stringify({ undelete: commit }),
			headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' }
		});
		const tag = SaveTag.parse(response.headers.get('etag'));
		if (response.status === 201 && tag) return { ok: true, etag: tag.text };
		if (response.ok || response.status >= 500) return { ok: false, message: unknown };
		return { ok: false, message: readFailure(await response.json().catch(() => null), fallback) };
	} catch {
		return { ok: false, message: unknown };
	}
}

/** 모으는 시간을 새 입력마다 연장하지 않는다. 호출자는 탭을 떠날 때 반환값을 부른다. */
function schedule(ms: number, run: () => void) {
	const timer = setTimeout(run, ms);
	return () => clearTimeout(timer);
}

/** 빠진 장을 원래 차례에 따라 끼워 본다. 묶음은 사람이 고르므로 자리만 정하고, 남은 장의 값은 그대로 둔다. */
function insertMissing(deck: DeckJson, source: DeckJson, include: (id: string) => boolean) {
	const present = new Set(deck.segments.map(({ id }) => id));
	const kept = source.segments.filter(({ id }) => present.has(id));
	const added = source.segments.filter(({ id }) => present.has(id) || include(id));
	if (added.length === kept.length) return deck;
	const order = compareDecks({ ...source, segments: kept }, deck, { ...source, segments: added });
	const rows = new Map([...order.there, ...order.here]);
	const placed = order.arrange(new Set(rows.keys()))?.flatMap((id) => rows.get(id) ?? []);
	return placed?.length === rows.size ? { ...deck, segments: placed } : null;
}

/** 양쪽이 다르게 고친 칸을 처음 값으로 되돌린 판과 다시 견줄 때는 중간에 실제로 저장된 값부터 본다. */
function afterReverts(base: DeckJson, mine: DeckJson, saved: DeckJson, next: DeckJson) {
	const reverted = (was: unknown, local: unknown, approved: unknown, now: unknown) =>
		!pick(was, local, approved) && canonical(was) === canonical(now);
	const keys = deckDifference({ ...mine, segments: [] }, { ...saved, segments: [] }).settings;
	const settings = keys.filter((key) => reverted(base[key], mine[key], saved[key], next[key]));
	const [here, there, latest] = [mine, saved, next].map((deck) => new Map(deck.segments.map((row) => [row.id, row])));
	const segments = base.segments.flatMap((row) => {
		const approved = there.get(row.id);
		return reverted(row, here.get(row.id), approved, latest.get(row.id)) ? approved ?? [] : row;
	});
	const restored = { ...base, ...Object.fromEntries(settings.map((key) => [key, saved[key]])), segments };
	return insertMissing(restored, saved, (id) => reverted(undefined, here.get(id), there.get(id), latest.get(id)));
}

/** 덱이나 작업 공간을 바꿀 때는 dispose 뒤 새 인스턴스를 만든다. 처음에는 refresh로 읽는다. */
export function createDeckSave(port: SavePort) {
	const url = deckUrl(port);
	const controller = new AbortController();
	const { signal } = controller;
	const { request = fetch, after = schedule } = port;
	let current: SaveState | null = null;
	let writable = false;
	let held: DeckHold | null = null;
	let probing = false;
	/** 마지막 조회가 서버 오류나 응답 유실로 끝났다. 거절과 달리 저절로 풀릴 수 있어 probe가 다시 묻는다. */
	let unread = false;
	/** 열어 둔 덱이 지워졌다. 되돌아오면 그동안의 편집을 이어서 저장한다. */
	let gone = false;
	let quiet = false;
	let cancel: (() => void) | null = null;
	/** 모으고 있는 것이 버전 바꾸기뿐이다. */
	let browsing = false;
	let deadline: number | null = null;
	let running = false;
	/** 다른 요청이 이 덱을 바꾸는 중이다. running과 함께 켜져 조회와 저장이 끝난 뒤로 밀리고, 결과를 모르면 다시 읽을 때까지 남는다. */
	let transferring = false;
	let readRequested = false;
	/** 알림이 마지막으로 전한 덱 파일의 태그. 나가 있는 요청이 끝난 뒤에 그 답과 견준다. */
	let onDisk: { tag: string | null } | null = null;
	let sceneChange = false;
	let stale = false;
	let retryRequested = false;
	let discard: SaveConflict | null = null;
	let readError: string | null = null;
	let writeError: string | null = null;
	/**
	 * 바로 앞에서 거절된 내용과 까닭. 저장에 성공하거나 출발 판이 바뀌거나 사람이 다시 시도하면 잊는다.
	 * final이 아니면 같은 내용을 한 번 더 보낼 수 있다.
	 */
	let refusal: { text: string; message: string; final: boolean } | null = null;
	let choice = 0;
	/** 마지막으로 저장한 뒤 태그가 어긋나 얹어 다시 보낸 횟수 */
	let joins = 0;
	/** 다음 비교의 자리를 정하지 못했으면 start를 비워 둔다. 그 요청이 뒤늦게 저장되면 합치기만 막는다. */
	type MergeEdits = { start: SaveText | null; slides: Set<string>; settings: Set<DeckSetting>; whole?: boolean };
	/** 응답을 잃은 PUT. 덮어쓰기와 합치기는 실제로 조건을 건 판(base)이 편집의 출발 판(origin)과 다르다. */
	type Lost = { origin: SavedDeck; base: SavedDeck; body: SaveText; mine: SaveText; merge?: MergeEdits };
	let lost: Lost[] = [];
	/** 파일의 세 판만으로는 합칠 수 없는 충돌이다. 같은 덱을 다시 읽어도 까닭을 남긴다. */
	let blocked: string | null = null;
	/** 같은 비교에서 답을 잃은 합치기의 원문과 마지막 승인. 거절된 원문은 미확인 목록에 더하지 않는다. */
	type PendingMerge = {
		sent: Set<string>; number: number | null; notice: boolean;
		start: SaveText; from: SaveConflict; body: SaveText; accept(): void;
	};
	let unconfirmed: PendingMerge | null = null;
	/** 바깥 판을 그대로 고르면 태그가 안 바뀐다. 그 태그에 먼저 보낸 다른 선택이 아직 도착할 수 있다. */
	let unchanged: { saved: SavedDeck; draft: SaveBatch; start: SaveText; sent: ReadonlySet<string> } | null = null;
	/** 앞선 합치기가 먼저 저장됐다. 합치기에서만 직전 선택과 비교하고, 다시 읽기와 덮어쓰기에는 실제 초안을 쓴다. */
	let reselected: { start: SaveText; body: SaveText } | null = null;
	/** 늦은 저장이 들어 있음을 확인한 뒤에는 그때의 내 덱부터 뒤의 편집을 견준다. */
	let continued: Lost | null = null;
	/** 마지막으로 읽은 바깥 판에서 출발점을 가려내지 못했으면 합치지 않는다. */
	let uncertain = false;

	/** 같은 조건으로 여러 번 시도한 본문도 어느 것이 늦게 저장될지 몰라 모두 간직한다. */
	function remember(entry: Lost) {
		const same = (row: Lost) => row.base.tag.text === entry.base.tag.text && row.body.text === entry.body.text && row.mine.text === entry.mine.text;
		lost = lost.filter((row) => row.origin.tag.text === entry.origin.tag.text && !same(row));
		lost.push(entry);
	}

	/** 같은 판에 같은 결과를 보냈어도 원래 초안이 다르면 어느 때의 내 덱부터 견줄지 알 수 없다. */
	function ambiguous(tag: string, body: SaveText, mine: SaveText) {
		return lost.some((row) => row.base.tag.text === tag && row.body.text === body.text && row.mine.text !== mine.text);
	}

	/** 덮어쓰기나 삭제 전의 요청도 도착할 수 있다. 저장 확정에 쓸 수 있는 원문(sent)과는 구별한다. */
	function otherAttempts(from: SaveConflict, body: SaveText) {
		return lost.filter((row) => row.origin.tag.text === from.base.tag.text && row.base.tag.text === from.remote.tag.text && row.body.text !== body.text);
	}

	/**
	 * 예전 내 값을 다시 쓴 칸과 되돌렸다 다시 지운 장만 처음처럼 견준다. 자리를 정할 수 없으면 합치지 않는다.
	 * 덮어쓰기는 내 덱 전체를 다시 고른 것이다.
	 * 다음 요청도 늦게 도착할 수 있으니 아직 다시 쓰지 않은 칸까지 처음 견준 값을 남긴다.
	 */
	function mergeStart(conflict: SaveConflict, next?: DeckJson) {
		if (reselected) return reselected.start;
		if (!continued) return conflict.base.body;
		const { mine, body, merge } = continued;
		const rememberAll = next !== undefined;
		const whole = rememberAll || merge?.whole;
		if (!merge || (!whole && !merge.slides.size && !merge.settings.size)) return mine;
		if (!merge.start) return null;
		const sameRemote = conflict.remote.body.text === body.text;
		if (whole && sameRemote && mine.text === conflict.draft.body.text) return merge.start;
		const [start, previous, saved, now] = [merge.start, mine, body, conflict.draft.body].map(({ text }) => port.parse(text));
		if (!start || !previous || !saved || !now) return null;
		// 다음 합치기에서 내 값을 골랐다면 바깥에서 되돌린 값은 그 요청의 비교 기준에 넣지 않는다.
		const compared = next ?? (sameRemote ? saved : port.parse(conflict.remote.body.text));
		if (!compared) return null;
		const finish = (base: DeckJson) => {
			const result = whole && !sameRemote ? afterReverts(base, previous, saved, compared) : base;
			return result && textOf(result, port);
		};
		if (whole) {
			// 삭제와 차례까지 처음부터 비교하되, 그 뒤 되돌린 편집은 당시의 내 값에서부터 견준다.
			const base = mine.text === conflict.draft.body.text ? start : mergeDecks(now, previous, start);
			if (base) return finish(base);
			if (merge.whole) return null;
		}
		const keys = rememberAll ? deckDifference({ ...previous, segments: [] }, { ...saved, segments: [] }).settings : [...merge.settings];
		const settings = keys.filter((key) => canonical(previous[key]) === canonical(now[key]) && !pick(start[key], previous[key], saved[key]));
		const restored = { ...previous, ...Object.fromEntries(settings.map((key) => [key, start[key]])) };
		if (rememberAll || merge.slides.size) {
			const { was, here, there, groups, overlaps } = compareDecks(start, previous, saved);
			const linked = connected(groups);
			const latest = new Map(now.segments.map((row) => [row.id, row]));
			/** 바깥이 같은 묶음의 다른 장만 고쳤어도 그 선택으로 버렸던 내 편집을 다시 썼으면 묻는다. */
			const repeated = (id: string) => {
				if (!rememberAll && !merge.slides.has(id)) return false;
				const local = here.get(id);
				if (canonical(local) !== canonical(latest.get(id))) return false;
				const group = linked.get(id);
				return group && overlaps(group) ? canonical(local) !== canonical(there.get(id)) : !pick(was.get(id), local, there.get(id));
			};
			const remaining = new Set(compared.segments.map(({ id }) => id));
			restored.segments = previous.segments.flatMap((row) => {
				if (!repeated(row.id)) return row;
				const original = was.get(row.id);
				if (original) return original;
				// 양쪽이 되살린 장은 없던 때부터 견준다. 저장을 확인한 뒤 바깥에서 지웠으면 그 삭제도 고르게 한다.
				return remaining.has(row.id) ? [] : there.get(row.id) ?? [];
			});
			// 지웠던 장은 되돌릴 때 trackEdits에 잡힌다. 처음 차례에서 다시 지운 장만 그때의 내 덱 사이에 끼워 본다.
			const placed = insertMissing(restored, start, repeated);
			return placed && finish(placed);
		}
		return finish(restored);
	}

	/** 아직 어느 요청이 저장됐는지 모른다. 한 번만 비교해 각 합치기 뒤에 다시 쓴 칸을 기억한다. */
	function trackEdits(draft: SaveText, op: SaveOperation, deck: DeckJson) {
		const merges = [continued, ...lost].flatMap((row) => row?.merge ?? []);
		if (!merges.length) return;
		const before = port.parse(draft.text);
		if (!before) return;
		// 순서를 맞춰 볼 필요가 없다. 설정만 고칠 때는 구간을 훑지 않는다.
		const { settings } = deckDifference({ ...before, segments: [] }, { ...deck, segments: [] });
		for (const key of settings) for (const merge of merges) merge.settings.add(key);
		if (op === 'setDeck') return;
		const was = new Map(before.segments.map((row) => [row.id, row]));
		for (const row of deck.segments) {
			if (canonical(row) !== canonical(was.get(row.id))) for (const merge of merges) merge.slides.add(row.id);
		}
	}

	/** 같은 판에 대한 마지막 선택은 초안을 더 고쳐도 남긴다. 확정과 선택 복구에는 초안과 비교 기준까지 같아야 한다. */
	function pendingMerge(conflict: SaveConflict) {
		if (!unconfirmed || sceneChange || blocked || uncertain) return null;
		const { from } = unconfirmed;
		if (from.base !== conflict.base ||
			from.remote.tag.text !== conflict.remote.tag.text || from.remote.body.text !== conflict.remote.body.text) return null;
		return unconfirmed;
	}

	function unchangedDraft(conflict: SaveConflict, pending: PendingMerge) {
		return pending.from.draft === conflict.draft && pending.start.text === mergeStart(conflict)?.text;
	}

	/** 삭제되기 전의 승인은 복구된 덱의 저장 근거가 아니다. 서로 다른 선택이 남으면 합치기로 어느 쪽도 버리지 않는다. */
	function missingMerge(last: Pick<PendingMerge, 'from' | 'body'> | null) {
		if (last && otherAttempts(last.from, last.body).length) blocked = UNKNOWN_BASE;
		unconfirmed = unchanged = null;
		leaveComparison();
	}

	/** 두 선택 중 하나만 남길 수 있는 비교다. 판이 달라지면 일반 초안의 출발 판만으로 대신할 수 없다. */
	function leaveComparison() {
		if (reselected) blocked = UNKNOWN_BASE;
		reselected = null;
	}

	/** 먼저 저장된 판과 직전 선택을 견준다. 양쪽에서 그 뒤에 더 고친 것은 각각의 출발 판에서만 얹는다. */
	function comparePicks(earlier: Lost, last: Pick<PendingMerge, 'start' | 'body'>, draft: SaveText | null, mine: SaveText, theirs: DeckJson) {
		if (earlier.body.text === last.body.text) return null;
		const [previous, saved, base, chosen, then, now] =
			[earlier.mine, earlier.body, last.start, last.body, draft ?? last.body, mine].map(({ text }) => port.parse(text));
		if (previous && saved && base && chosen && then && now) {
			// 선택은 그대로 두고 그사이의 편집만 얹거나 되돌렸으면 여느 늦은 저장처럼 그때의 초안에서 잇는다.
			const replay = draft && mergeDecks(previous, then, saved);
			if (replay && port.format(replay) === last.body.text) return null;
			const local = mergeDecks(then, now, chosen);
			const together = local && mergeDecks(saved, local, theirs);
			if (together) {
				const start = mergeDecks(now, previous, base) ?? base;
				return { start: textOf(start, port), body: textOf(together, port) };
			}
		}
		blocked = UNKNOWN_BASE;
		return null;
	}

	/** 되돌려서 보낼 차이가 없어져도 같은 태그에 보낸 PUT은 늦게 도착할 수 있다. */
	function clearConflict(saved: SavedDeck, merge?: Pick<PendingMerge, 'start' | 'from'> | null) {
		if (unchanged?.saved !== saved || sceneChange) unchanged = null;
		if (!sceneChange && merge && merge.from.remote.tag.text === saved.tag.text && merge.from.remote.body.text === saved.body.text) {
			const sent = new Set(otherAttempts(merge.from, saved.body).map(({ body }) => body.text));
			const deck = sent.size && port.parse(saved.body.text);
			const draft = deck && confirmed('restoreDeck', deck, port);
			if (draft) unchanged = { saved, draft, start: merge.start, sent };
		}
		continued = null;
		uncertain = false;
		blocked = null;
		unconfirmed = null;
		reselected = null;
		lost = lost.filter(({ base }) => base.tag.text === saved.tag.text)
			.map(({ base, body }) => ({ origin: saved, base, body, mine: body }));
	}

	/** 조회 중이거나 실패해 원격 판을 알 수 없으면 예전 확인을 받지 않는다. */
	function approval() {
		return !running && !readError && current instanceof SaveConflict ? choice : null;
	}

	/** 거절은 그 내용에 대한 판정이다. 고치면 보낼 수 있고, 되돌려 같은 내용이 되면 보내지 않고 까닭을 다시 알린다. */
	function refused() {
		return refusal?.final && current instanceof Editing && current.draft.body.text === refusal.text ? refusal.message : null;
	}

	/** 저장 대기 중에 쓰기 권한이 바뀌어도 입력과 오류는 남긴다. */
	function publish() {
		if (signal.aborted) return;
		const hold = held && (held === 'live' && port.workspace !== undefined ? '라이브의 ' : '') + HELD;
		const locked = !writable && current && !(current instanceof SavedDeck) ? hold ?? READ_ONLY : null;
		const view = saveView(current, { writable, hold }, readError ?? writeError ?? refused() ?? locked, approval());
		if (transferring) port.publish({ ...view, label: '저장 중', writable: false, readOnly: false, pending: 1 });
		else if (cancel && current instanceof Editing && view.label === '저장 중') {
			port.publish(browsing ? { ...view, label: '둘러보는 중' } : { ...view, gathering: true });
		} else port.publish(view);
	}

	/** 타이머가 이미 끝났거나 해제된 경우에도 안전하다. */
	function stopTimer() {
		cancel?.();
		cancel = null;
		deadline = null;
		browsing = false;
	}

	/**
	 * 자동으로 얹을 때와 사람이 고를 때 모두 같은 출발 판에서 견준다. 새로 확인한 태그부터, 그 태그에 실제로 보낸 본문끼리만 가린다.
	 * 합치기 뒤에도 편집기는 저장이 확인되기 전까지 내 덱을 보인다. 뒤의 편집은 그때의 내 덱에서 시작한다.
	 */
	function startOf(conflict: SaveConflict, theirs: DeckJson): { deck: DeckJson; earlier?: Lost } | null {
		const attempts = lost.filter(({ origin }) => origin.tag.text === conflict.base.tag.text);
		for (const tag of new Set(attempts.map(({ base }) => base.tag.text).reverse())) {
			const rows = attempts.filter(({ base }) => base.tag.text === tag);
			const base = port.parse(rows[0].base.body.text);
			const sent = rows.map(({ body }) => port.parse(body.text));
			const known = sent.filter((deck) => deck !== null);
			const start = base && known.length === sent.length ? startingDeck(base, known, theirs) : null;
			if (!start) return null;
			if (start === base) continue;
			const earlier = rows[known.indexOf(start)];
			// 서로 다른 편집에서 똑같은 결과를 골랐으면 어느 때의 내 덱인지 알 수 없다.
			if (ambiguous(tag, earlier.body, earlier.mine)) return null;
			const deck = port.parse(earlier.mine.text);
			return deck && { deck, earlier };
		}
		const deck = port.parse((continued?.mine ?? conflict.base.body).text);
		return deck && { deck };
	}

	/** 겹치지 않으면 내 편집을 바깥 판 위에 얹는다. 이미 덮어쓰기를 골랐으면 그 판이 바뀐 것을 사람이 다시 봐야 한다. */
	function join(before: SaveState | null, conflict: SaveConflict, start: DeckJson, theirs: DeckJson) {
		const editing = before instanceof Editing || before instanceof Sent;
		if (!editing || before.origin !== before.base || (stale && joins >= MOST_JOINS)) return null;
		const found = port.merge?.(start, theirs);
		return found ? { state: joined(conflict, textOf(found.deck, port)), accept: found.accept } : null;
	}

	/** 읽는 사이에 더 새 알림이 왔다. 이 답을 편집기에 넣으면 지나간 판으로 이력을 바꾸므로 버리고 다시 읽는다. */
	function outdated(etag?: string | null) {
		if (onDisk && onDisk.tag !== etag) readRequested = true;
		return readRequested;
	}

	/** 뒤늦은 GET은 읽는 도중 확정된 연산도 대조한다. 더 새 알림이 있으면 그 조회로 넘긴다. */
	async function read(address: string) {
		readRequested = false;
		const recovered = unread || gone;
		try {
			const response = await request(address, { cache: 'no-store', redirect: 'error', signal });
			const etag = response.headers.get('etag');
			if (signal.aborted || outdated(etag)) return;
			if (response.status !== 200) {
				const raw: unknown = await response.json().catch(() => null);
				// 본문을 읽는 사이에 덱이 돌아왔으면 이 거절로 상태를 바꾸지 않는다. 어긋난 저장(stale)을 잊으면 묻지 않고 다시 보낸다.
				if (signal.aborted || outdated(etag)) return;
				unread = response.status >= 500;
				gone = current !== null && response.status === 404 && response.headers.get('x-deck-missing') === '1';
				// 지워져서 거절된 저장은 바깥 판과 어긋난 것이 아니다.
				if (gone) stale = false;
				if (response.status === 404) {
					if (current instanceof SaveConflict) choice++;
					missingMerge(unconfirmed);
				}
				if (response.status === 403) {
					writable = false;
					held = null;
				}
				readError = gone ? GONE : readFailure(raw, READ_FAILED);
				return;
			}
			const bytes = await response.arrayBuffer();
			if (signal.aborted || outdated(etag)) return;
			const file = readRevision(bytes, response.headers, port);
			if (!file) {
				unread = gone = false;
				readError = READ_FAILED;
				return;
			}
			const before = current;
			const open = !before || before === discard;
			// 마지막 승인 뒤 더 고치지 않았으면 어느 요청이 먼저 도착했든 승인한 원문을 그대로 확인할 수 있다.
			const pending = before instanceof SaveConflict && !open ? pendingMerge(before) : null;
			const resolved = before instanceof SaveConflict && pending && unchangedDraft(before, pending) &&
				pending.body.text === file.original.text && pending.sent.has(file.original.text) ? pending : null;
			let next = open || resolved ? file.saved : reconcile(before, file.saved, file.original);
			// 412 뒤 같은 태그로 되돌아왔어도 저장을 확인하기 전에는 다시 선택한다.
			if (sceneChange || (stale && next instanceof Sent)) next = changedOutside(next, file.saved);
			// 같은 출발 판이 남아 있으니 앞 묶음은 저장되지 않았다. 재시도하거나 못 읽던 판을 다시 읽었을 때만 단절 중 편집과 합쳐 보낸다.
			// 외부 변경으로 잠겼으면 409로 거절된 것과 똑같이 둔다. 화면이 알린 대로 풀린 뒤에 이어서 보낸다.
			if (next instanceof Sent && (file.held || ((retryRequested || recovered) && file.writable))) next = rejected(next);
			// 태그를 바꾸지 않은 합치기 뒤에는 미확인 요청이 들어 있는지부터 본다. 무관한 변경은 그대로 연다.
			const unchangedHere = unchanged && !sceneChange && before && (before instanceof SavedDeck ? before : before.base) === unchanged.saved ? unchanged : null;
			const check = unchangedHere && before instanceof SavedDeck && next !== before ? new SaveConflict(file.saved, unchangedHere.draft, before) : null;
			const conflict = next instanceof SaveConflict ? next : check;
			const source = conflict && !sceneChange ? startOf(conflict, file.deck) : null;
			const earlier = source?.earlier;
			const arrived = earlier && unchangedHere?.sent.has(earlier.body.text) ? unchangedHere : null;
			if (arrived && check) next = check;
			if (next instanceof SavedDeck) clearConflict(next, resolved);
			else if (before instanceof Sent && before.batch.body.text === file.original.text) clearConflict(file.saved);
			const compare = conflict && earlier && arrived
				? comparePicks(earlier, { start: arrived.start, body: arrived.saved.body }, null, conflict.draft.body, file.deck)
				: conflict && earlier && pending && earlier.base.tag.text === pending.from.remote.tag.text && pending.body.text !== file.original.text
					? comparePicks(earlier, pending, pending.from.draft.body, conflict.draft.body, file.deck) : null;
			// 장면이 바뀌었으면 내 편집을 새 장면으로 본 적이 없다. 쓸 수 없는 곳이면 얹어도 저장되지 않는다.
			const start = source?.deck;
			const added = next instanceof SaveConflict && !arrived && !blocked && start && (file.writable || file.held) ? join(before, next, start, file.deck) : null;
			if (added) {
				next = added.state;
				clearConflict(file.saved);
			}
			// 다른 덱이 저장될 때마다 이 덱도 다시 읽는다. 판이 그대로면 사람이 보고 있는 확인을 무르지 않는다. 그사이 더한 편집은 confirm이 센다.
			const same = !sceneChange && before instanceof SaveConflict && next instanceof SaveConflict && before.remote.tag.text === next.remote.tag.text;
			if (next instanceof SaveConflict) {
				unchanged = null;
				if (!same) {
					choice++;
					if (!compare) leaveComparison();
					else reselected = compare;
				}
				if (!start && pending && otherAttempts(pending.from, pending.body).length) blocked = UNKNOWN_BASE;
				uncertain = !start;
				if (start && lost.length) {
					// 가려낸 결과는 다음 조회에서도 유지한다. 지금 태그에 보낸 것만 아직 늦게 들어올 수 있다.
					if (earlier) continued = earlier;
					lost = lost.filter(({ base }) => base.tag.text === etag);
				}
				if (sceneChange) blocked = '편집하는 동안 컴포넌트가 바뀌어 변경 사항을 합칠 수 없습니다.';
			}
			// 첫 조회 중 더 고쳐도 판이 그대로면 결과를 모른다. ‘다시 시도’로 거둔 안내는 다음 알림에 되살리지 않는다.
			if (!same) unconfirmed = null;
			if (unconfirmed && (retryRequested || !file.writable || file.held)) unconfirmed.notice = false;
			if (next instanceof Sent || unconfirmed?.notice) writeError = UNKNOWN_WRITE;
			// 잠긴 동안의 거절은 잠긴 까닭이 대신 알린다. 풀렸을 때 사람이 누르지 않아도 이어서 보낸다.
			else if (retryRequested || before !== next || file.held) writeError = refusal = null;
			if (retryRequested) stopTimer();
			const replace = open || (next instanceof SavedDeck && (sceneChange || (before instanceof SavedDeck && before !== next)));
			current = next;
			writable = file.writable;
			held = file.held;
			readError = null;
			if (added && stale) joins++;
			unread = gone = stale = sceneChange = false;
			if (replace) port.replace(file.deck);
			else if (resolved) acceptMerge(file.deck, resolved.accept);
			if (resolved) port.onSaved?.();
			added?.accept();
		} catch {
			if (!signal.aborted && !outdated()) {
				unread = true;
				readError = READ_FAILED;
			}
		} finally {
			if (!readRequested) {
				discard = null;
				retryRequested = false;
			}
		}
	}

	/** 실패가 확실한 거절은 연산을 돌려 놓고, 응답 유실과 412는 GET으로 원문을 대조한다. */
	async function write(address: string, sent: Sent) {
		const body = sent.batch.body;
		if (!fitsRequest(body.text)) {
			current = rejected(sent);
			refusal = { text: body.text, message: TOO_LARGE, final: true };
			return;
		}
		try {
			const response = await request(address, {
				method: 'PUT', body: body.text, headers: writeHeaders(sent), redirect: 'error', signal
			});
			const tag = SaveTag.parse(response.headers.get('etag'));
			if (signal.aborted || !(current instanceof Sent)) return;
			if (response.status === 204 && tag) {
				const saved = new SavedDeck(tag, body);
				current = accepted(current, saved);
				port.onSaved?.();
				refusal = null;
				clearConflict(saved);
				joins = 0;
				return;
			}
			const interrupted = response.status === 503 ? await checkInterruption(response) : null;
			if (interrupted || (response.status >= 400 && response.status < 500 && response.status !== 412)) {
				const message = interrupted ?? readFailure(await response.json().catch(() => null), '덱을 저장하지 못했습니다.');
				if (signal.aborted) return;
				current = rejected(current);
				if (response.status === 403) {
					// 내용이 아니라 권한에 대한 거절이다. 더 고친 것이 있어도 보내지 않는다.
					writable = false;
					writeError = current instanceof SavedDeck ? null : message;
					return;
				}
				// 409는 내용이 아니라 폴더가 잠겼다는 거절이다. 잠긴 곳을 읽어 풀리기를 기다린다. 읽는 사이에 이미 풀렸으면
				// 같은 내용을 한 번 더 보내고, 그래도 409면 여느 거절처럼 까닭을 남긴다.
				if (response.status === 409) quiet = readRequested = true;
				// 거절된 것은 보낸 묶음까지다. 그사이 내용이 달라졌으면 알리지 않고 이어서 보낸다.
				refusal = { text: body.text, message, final: response.status !== 409 || refusal?.text === body.text };
				return;
			}
			stale = response.status === 412;
		} catch {
			if (signal.aborted) return;
		}
		// 412는 저장되지 않은 것이 확실하다.
		if (!stale) remember({ origin: sent.origin, base: sent.base, body, mine: body });
		readRequested = true;
	}

	/** 한 번에 한 요청만 보낸다. PUT 앞뒤에 온 알림은 다음 묶음을 보내기 전에 확인한다. */
	async function run() {
		if (signal.aborted || running) return;
		if (!url) {
			readError = READ_FAILED;
			publish();
			return;
		}
		running = true;
		try {
			while (!signal.aborted) {
				if (onDisk && !known(onDisk.tag)) readRequested = true;
				onDisk = null;
				if (readRequested) {
					// 거절 뒤에 까닭을 읽는 동안 중간 문구를 띄웠다 바꾸지 않는다.
					if (!quiet) publish();
					quiet = false;
					await read(url);
					continue;
				}
				if (readError || writeError || refused() || !writable || cancel || !(current instanceof Editing)) break;
				current = new Sent(current.base, current.draft, null, current.origin);
				publish();
				await write(url, current);
			}
		} finally {
			if (current instanceof SavedDeck || current instanceof SaveConflict) stopTimer();
			running = false;
			publish();
		}
	}

	/** 같은 작업 공간에서 받은 덱 알림과 실제 장면 세대 변경을 구분한다. */
	function refresh(change?: 'scenes') {
		if (change === 'scenes') sceneChange = true;
		readRequested = true;
		return run();
	}

	/**
	 * 그 태그가 이미 확인한 판인가. 쓸 수 없거나 읽기·저장에 실패했거나 충돌을 묻는 중이면, 태그가 같아도 그 까닭이 풀렸는지 다시 읽어야 한다.
	 */
	function known(tag: string | null) {
		return writable && !readError && !writeError && (current instanceof SavedDeck || current instanceof Editing) && tag === remote();
	}

	/**
	 * 이 덱의 파일만 바뀌었다는 알림이다. 자기 저장이 되돌아온 것이면 읽지 않는다. 요청이 나가 있으면 그 답이 확인한 태그와 견준다.
	 * 알림은 보낼 때의 파일을 읽어 태그를 적고 차례대로 오므로 마지막 것만 남기면 된다.
	 */
	function heard(tag: string | null) {
		onDisk = { tag };
		return run();
	}

	/** 지금 확인된 원격 판이다. */
	function remote() {
		if (!current) return null;
		return (current instanceof SavedDeck ? current : current instanceof SaveConflict ? current.remote : current.base).tag.text;
	}

	/**
	 * 외부 변경은 허브 밖에서 풀리고, 끊긴 저장은 서버가 스스로 복구하므로 알림이 오지 않는다. 잠겼거나 읽지 못했거나 덱이 지워진 동안에만
	 * 화면을 흔들지 않고 물어보고, 판이나 잠긴 곳이 달라졌거나 다시 읽을 수 있을 때만 보통 조회로 넘긴다.
	 */
	async function probe() {
		if (!url || !(held || unread || gone) || running || probing || signal.aborted) return;
		probing = true;
		try {
			const response = await request(url, { cache: 'no-store', redirect: 'error', signal });
			void response.body?.cancel().catch(() => undefined);
			const same = !readError && readHold(response.headers) === held && response.headers.get('etag') === remote();
			if (unread ? response.status >= 500 : response.status !== 200 || same) return;
			await refresh();
		} catch {
			// 아직 연결되지 않았다. 다음 주기나 재연결이 다시 묻는다.
		} finally {
			probing = false;
		}
	}

	/** 재연결과 수동 재시도 모두 처음에 서버 판부터 확인한다. */
	function retry() {
		retryRequested = true;
		return refresh();
	}

	/** 사용자가 본 충돌만 버린다. GET 도중 추가로 편집하면 discard와 다른 상태가 된다. */
	function reload(approved: number) {
		if (signal.aborted || approved !== approval() || !(current instanceof SaveConflict)) return;
		unconfirmed = null;
		leaveComparison();
		discard = current;
		return refresh();
	}

	/** 시간을 앞당겨도 원격 판을 모르는 상태나 충돌은 건너뛸 수 없다. */
	function flush() {
		stopTimer();
		return run();
	}

	/** 다른 슬라이드로 가거나 탭을 떠나면 보던 버전을 고른 것이다. */
	function settle() {
		if (browsing) void flush();
	}

	/** 이미 전송한 부분을 제외하고 다음 요청에 담을 편집이다. */
	function waitingBatch() {
		return current instanceof Editing ? current.draft : current instanceof Sent ? current.later : null;
	}

	/** 화면이 승인한 한 판만 조건으로 쓴다. 그사이 바뀌었으면 새로 선택해야 한다. */
	function overwrite(approved: number) {
		if (signal.aborted || !writable || approved !== approval() || !(current instanceof SaveConflict)) return;
		// 정규화한 결과가 같아도 사용자가 고른 원격 판이 그대로인지 서버에서 검사한다.
		writeError = null;
		unconfirmed = null;
		leaveComparison();
		for (const row of [continued, ...lost]) if (row?.merge) row.merge.whole = true;
		current = new Editing(current.remote, current.draft, current.base);
		return flush();
	}

	/** 다시 읽기나 덮어쓰기는 가능한 충돌이어도 합칠 근거가 모자라면 까닭을 준다. */
	function mergeProblem(approved: number) {
		if (signal.aborted || approved !== approval()) return NEW_CONFLICT;
		if (!writable || held) return READ_ONLY;
		return blocked ?? (uncertain || !(current instanceof SaveConflict) || !mergeStart(current) ? UNKNOWN_BASE : null);
	}

	/** 세 판이 그대로면 선택을 다시 보여 줄 수 있게 직전 번호를 준다. 저장에는 지금 번호로 다시 확인을 받아야 한다. */
	function retryMergeFrom(approved: number) {
		if (mergeProblem(approved) || !(current instanceof SaveConflict)) return null;
		const pending = pendingMerge(current);
		if (!pending || !unchangedDraft(current, pending) || ambiguous(current.remote.tag.text, pending.body, current.draft.body)) return null;
		return pending.number;
	}

	/** 저장 뒤 편집기가 이력을 맞추지 못하면 확인된 덱을 새로 연다. */
	function acceptMerge(deck: DeckJson, accept: () => void) {
		try {
			accept();
		} catch {
			port.replace(deck);
		}
	}

	/**
	 * 합친 판은 저장이 확인되어야 내 편집을 대신한다. 그동안은 이동할 때처럼 편집을 잠근다.
	 * 일부만 고른 편집에는 원래의 연산 목록이 맞지 않아 요약 헤더를 보내지 않는다.
	 */
	async function writeMerge(address: string, from: SaveConflict, start: SaveText, deck: DeckJson, body: SaveText, accept: () => void) {
		const number = choice;
		const pending = pendingMerge(from);
		const sent = pending?.start.text === start.text ? pending.sent : new Set<string>();
		running = transferring = true;
		writeError = null;
		unconfirmed = null;
		try {
			publish();
			let response: Response | null = null;
			let reason: unknown;
			let interrupted: string | null = null;
			try {
				response = await request(address, {
					method: 'PUT', body: body.text, headers: { 'Content-Type': 'application/json', 'If-Match': from.remote.tag.text },
					redirect: 'error', signal
				});
				if (response.status === 503) interrupted = await checkInterruption(response);
				else if (response.status >= 400 && response.status < 500 && response.status !== 412 && response.status !== 409) reason = await response.json();
			} catch {
				// 4xx의 본문만 잃었으면 거절이다. 응답 자체를 잃었으면 다시 읽어 확인한다.
			}
			if (signal.aborted) return;
			const tag = response?.status === 204 && SaveTag.parse(response.headers.get('etag'));
			if (tag) {
				current = new SavedDeck(tag, body);
				joins = 0;
				refusal = null;
				clearConflict(current, { start, from });
				acceptMerge(deck, accept);
				port.onSaved?.();
				return;
			}
			// 거절된 번호로는 다시 보낼 수 없다. 앞서 답을 잃은 합치기가 먼저 저장됐는지는 다음 조회로 확인한다.
			choice++;
			if (response && (interrupted || (response.status >= 400 && response.status < 500))) {
				if (response.status === 403) writable = false;
				if (response.status === 404) missingMerge({ from, body });
				else if (sent.size || otherAttempts(from, body).length) unconfirmed = { sent, number: null, notice: false, start, from, body, accept };
				if (response.status === 412 || response.status === 409) readRequested = true;
				else writeError = interrupted ?? readFailure(reason, '합친 덱을 저장하지 못했습니다.');
			} else {
				const merge = { start: mergeStart(from, deck), slides: new Set<string>(), settings: new Set<DeckSetting>() };
				remember({ origin: from.base, base: from.remote, body, mine: from.draft.body, merge });
				sent.add(body.text);
				unconfirmed = { sent, number, notice: true, start, from, body, accept };
				readRequested = true;
			}
		} finally {
			running = transferring = false;
			await run();
		}
	}

	/** 확인한 바깥 판 하나에만 합친 덱을 쓴다. 보낼 수 없으면 상태를 그대로 두고 까닭을 준다. */
	function saveMerge(approved: number, deck: DeckJson, accept: () => void): string | null {
		const problem = mergeProblem(approved);
		if (problem) return problem;
		if (!url || !(current instanceof SaveConflict) || deck.id !== port.id) return NEW_CONFLICT;
		const body = textOf(deck, port);
		if (!fitsRequest(body.text)) return TOO_LARGE;
		const start = mergeStart(current);
		if (!start) return UNKNOWN_BASE;
		void writeMerge(url, current, start, deck, body, accept);
		return null;
	}

	/** 출발한 판, 바깥 판, 내 덱. 덮어쓰거나 다시 읽으면 사라지는 것을 센다. 지금 확인을 받는 충돌이 아니면 내주지 않는다. */
	function outside(approved: number, purpose?: 'merge') {
		if (signal.aborted || approved !== approval() || !(current instanceof SaveConflict)) return null;
		const selected = purpose === 'merge' && reselected;
		// 그사이 장면이 바뀌어도 읽히도록 꼴만 본다.
		const sides = [mergeStart(current) ?? current.base.body, current.remote.body, selected ? selected.body : current.draft.body];
		const [before, after, mine] = sides.map(({ text }) => readDeckShape(text, { id: port.id }));
		if (!before.ok || !after.ok || !mine.ok) return null;
		return { before: before.deck, after: after.deck, mine: mine.deck, ...(selected && { reselected: true as const }) };
	}

	/** 확인한 판 그대로이고 보내거나 읽는 것이 없을 때만 그 태그를 준다. */
	function settled() {
		return !signal.aborted && !running && !transferring && !readError && current instanceof SavedDeck ? current.tag.text : null;
	}

	/**
	 * 저장기를 잡아 둔 채 다른 요청이 이 덱을 바꾼다. send가 새 태그를 주면 deck이 저장된 판이 되고, null이면 서버의 판을 다시 읽고 끝난다.
	 * accept에서 호출자의 이력을 맞춘 뒤에 화면에 알리고 밀린 조회를 한다.
	 */
	async function transfer(deck: DeckJson, send: (tag: string) => Promise<string | null>, accept?: () => void) {
		const tag = settled();
		if (tag === null || !writable || deck.id !== port.id) return false;
		running = transferring = true;
		publish();
		let next: SavedDeck | null = null;
		try {
			next = savedAs(await send(tag), deck, port);
		} catch {
			// 보낸 요청의 결과를 모른다. 태그를 받지 못한 때와 같이 서버의 판을 확인한다.
		}
		if (signal.aborted) return false;
		running = false;
		if (!next) {
			// 옮겨졌는지 모르는 동안의 편집은 읽고 나면 충돌이 된다. 조회를 마친 뒤에 연다.
			await refresh();
			transferring = false;
			publish();
			return false;
		}
		transferring = false;
		current = next;
		refusal = null;
		accept?.();
		void run();
		return true;
	}

	/** 이력에서 확정된 연산만 호출자가 전달한다. 잘못된 대상은 화면 이력에도 적용하지 않는다. */
	function confirm(op: SaveOperation, deck: DeckJson) {
		if (signal.aborted || !writable || transferring || !current) return false;
		const batch = confirmed(op, deck, port);
		if (!batch) return false;
		// 타이머가 끝나거나 수동 저장을 누른 뒤 앞 응답만 기다리는 묶음은 다시 미루지 않는다.
		const ready = running && !cancel && waitingBatch() !== null;
		if (current instanceof SaveConflict) trackEdits(current.draft.body, op, deck);
		current = appendEdit(current, batch);
		if (current instanceof SavedDeck) {
			stopTimer();
			clearConflict(current);
			writeError = null;
		} else if (current instanceof SaveConflict) {
			leaveComparison();
			choice++;
		} else if (waitingBatch()?.steps.every(({ name }) => name === 'useTake')) {
			stopTimer();
			browsing = true;
			cancel = after(BROWSE_MS, () => { void flush(); });
		} else if (!ready) {
			// 마지막 조작까지 기다리되, 계속 고칠 때도 첫 조작부터 6초 안에 전송을 청한다.
			const now = port.now?.() ?? performance.now();
			browsing = false;
			deadline ??= now + MAX_GATHER_MS;
			cancel?.();
			cancel = after(Math.max(0, Math.min(GATHER_MS, deadline - now)), () => { void flush(); });
		}
		publish();
		return true;
	}

	/** 취소 신호를 무시하는 전송 수단이라도 이후 화면 갱신과 후속 요청은 막는다. */
	function dispose() {
		controller.abort();
		stopTimer();
	}

	return {
		refresh, heard, retry, probe, confirm, transfer, flush, settle, reload, overwrite, outside, mergeProblem, retryMergeFrom, saveMerge, remote, dispose,
		/** 복제할 때 사용하는 원본 태그다. 편집 중이거나 새 판을 확인할 수 없으면 내주지 않는다. */
		get savedTag() {
			return settled();
		}
	};
}
