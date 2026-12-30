/**
 * 고른 구간을 같은 작업 공간의 다른 덱으로 보내고 되돌린다. 복사는 받는 덱 하나를, 이동은 두 덱을 요청 하나로 바꾼다.
 * 언제나 읽은 판의 태그로만 쓰고, 답을 받지 못하면 다시 보내지 않고 덱을 읽어 결과를 가린다.
 */
import { openDeckText } from './deck.wire.ts';
import { applyEdit, copySegments, type ClipJson, type EditJson } from './edit.client.ts';
import { placeClip } from './editor-clipboard.client.ts';
import type { EditorActions, EditorView, UndoMove } from './editor.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import { mediaRefs } from './media.client.ts';
import { moveDecks } from './move.client.ts';
import type { SceneMetaListJson } from './ports.ts';
import { deckUrl, fitsRequest, readFailure, readRevision, type DeckAddress } from './save-api.wire.ts';
import { TOO_LARGE, type SaveOperation } from './save.client.ts';
import { afterRemoval, segmentRows } from './segment-list.client.ts';
import { readChoices, type DeckChoice } from './segment-send.wire.ts';
import { keptCount, lookOf } from './takes.client.ts';

export type { DeckChoice };
/** since는 슬라이드 목록에서 본, 그 이름의 덱이 생긴 커밋이다 */
export type Receiver = { deck: DeckJson; tag: string; since?: string };
/** 놓을 자리. 받는 덱의 차례가 바뀌어도 고른 구간의 뒤에 놓이도록 번호가 아니라 구간으로 적는다 */
export type Place = 'first' | 'last' | { after: string };
export type SendWay = 'copy' | 'move';

export const READ_MS = 30_000;
/** 앞에 밀린 저장과 내용 검사까지 기다린다. 허브는 검사 한 번을 2분까지 돌린 뒤 끝내지 못했다고 답한다 */
export const WRITE_MS = 5 * 60_000;
const UNREAD = '받는 덱을 읽지 못했습니다. 다시 시도하세요.';
export const RECEIVER_CHANGED = '받는 덱이 그 사이 바뀌었습니다. 넣을 위치를 확인하고 다시 누르세요.';
export const CHOSEN_CHANGED = '고른 슬라이드가 바뀌었습니다. 다시 고르세요.';

/** 보내고 되돌리는 것은 지난 판을 보고 있어도 지금 판의 구간이다. 창을 연 뒤에 그 판이 나타날 수도 있다 */
export const currentDeck = ({ deck, peek }: Pick<EditorView, 'deck' | 'peek'>) => peek?.now ?? deck;

/** 이 덱을 뺀 덱 목록. 읽지 못하면 null이다 */
export async function deckChoices({ id, workspace }: DeckAddress, signal: AbortSignal, request: typeof fetch = fetch) {
	const url = (workspace === undefined ? '' : '/w/' + encodeURIComponent(workspace)) + '/decks.json';
	try {
		const response = await request(url, { cache: 'no-store', redirect: 'error', signal });
		return response.ok ? readChoices(await response.json())?.filter((deck) => deck.id !== id) ?? null : null;
	} catch {
		return null;
	}
}

/** 덱 하나의 지금 판. 쓸 수 있는지와 읽지 못한 까닭도 함께 알린다 */
export async function readNow(address: DeckAddress, scenes: SceneMetaListJson, signal: AbortSignal, request: typeof fetch) {
	const url = deckUrl(address);
	let issue: string | undefined;
	try {
		if (!url) return UNREAD;
		const response = await request(url, { cache: 'no-store', redirect: 'error', signal });
		if (response.headers.get('x-deck-missing') === '1') return '받는 덱이 삭제됐습니다. 다른 덱을 고르세요.';
		if (response.status !== 200) return UNREAD;
		const read = readRevision<DeckJson>(await response.arrayBuffer(), response.headers, {
			...address, format: formatDeck,
			parse(text) {
				const opened = openDeckText({ id: address.id, text }, scenes);
				if (!opened.ok) issue = opened.errors[0]?.message;
				return opened.ok ? opened.deck : null;
			}
		});
		return read ? { deck: read.deck, tag: read.saved.tag.text, writable: read.writable, held: read.held } : issue ?? UNREAD;
	} catch {
		return UNREAD;
	}
}

/** 받는 덱을 쓸 수 있을 때만 연다 */
export async function openReceiver(
	address: DeckAddress, scenes: SceneMetaListJson, signal: AbortSignal, request: typeof fetch = fetch
): Promise<{ ok: true; receiver: Receiver } | { ok: false; message: string }> {
	const now = await readNow(address, scenes, AbortSignal.any([signal, AbortSignal.timeout(READ_MS)]), request);
	if (typeof now === 'string') return { ok: false, message: now };
	const { deck, tag, writable, held } = now;
	if (writable) return { ok: true, receiver: { deck, tag } };
	return { ok: false, message: held ? '허브 밖에서 받는 덱의 파일이 바뀌어 저장이 잠겨 있습니다. 그 변경을 커밋하거나 검토한 뒤 다시 고르세요.' :
		'받는 덱은 읽기 전용입니다.' };
}

/** 놓을 자리의 선택지. 마지막 구간의 뒤는 맨 뒤와 같아 넣지 않는다 */
export function placesIn(view: Pick<EditorView, 'deck' | 'generation'>) {
	return [
		{ value: 'first', label: '맨 앞' },
		...segmentRows(view).rows.slice(0, -1).map(({ id, index, title }) => ({ value: 'after:' + id, label: `${index + 1}번 「${title}」 뒤` })),
		{ value: 'last', label: '맨 뒤' }
	];
}

export const placeOf = (value: string): Place =>
	value === 'first' || value === 'last' ? value : { after: value.slice('after:'.length) };

/** 구간을 넣은 받는 덱의 새 내용. 고른 자리의 구간이 없어졌으면 다른 자리에 넣지 않는다 */
export function receive(
	{ deck }: Receiver, clip: ClipJson, { place, redraw, freshId }: { place: Place; redraw: boolean; freshId(): string }, scenes: SceneMetaListJson
): { ok: true; deck: DeckJson; ids: string[] } | { ok: false; message: string } {
	const { segments } = deck;
	const after = typeof place === 'string' ? null : segments.findIndex(({ id }) => id === place.after);
	if (after === -1) return { ok: false, message: RECEIVER_CHANGED };
	const op = placeClip(deck, clip, after !== null ? after + 1 : place === 'first' ? 0 : segments.length, freshId);
	const next = applyEdit(deck, { ...op, ...(redraw && { redraw }) }, scenes);
	if (!next.ok) return { ok: false, message: next.errors[0]?.message ?? '받는 덱에 넣을 수 없는 슬라이드입니다.' };
	return { ok: true, deck: next.deck, ids: op.ids };
}

/** 답을 받지 못한 이동의 결과. moved는 원본에 있던 id, ids는 받는 덱에 새로 준 id다 */
export function settled(
	{ undo, moved, ids }: { undo: boolean; moved: string[]; ids: string[] }, from: DeckJson | null, to: DeckJson | null
): 'done' | 'not-done' | 'unclear' {
	if (!from || !to) return 'unclear';
	const all = (deck: DeckJson, wanted: string[]) => wanted.every((id) => deck.segments.some((row) => row.id === id));
	const none = (deck: DeckJson, wanted: string[]) => !deck.segments.some((row) => wanted.includes(row.id));
	if (all(from, moved) && none(to, ids)) return undo ? 'done' : 'not-done';
	if (none(from, moved) && all(to, ids)) return undo ? 'not-done' : 'done';
	return 'unclear';
}

type Written = { state: 'saved'; tag: string } | { state: 'changed' | 'not-done' | 'unclear' } | { state: 'refused'; message: string };

/** 받는 덱 하나를 읽은 판 그대로일 때만 바꾼다. since를 주면 그 커밋에서 생긴 덱일 때만이다 */
export async function write(
	address: DeckAddress, { tag, deck, since }: Receiver, op: SaveOperation, scenes: SceneMetaListJson, request: typeof fetch
): Promise<Written> {
	const url = deckUrl(address);
	const body = formatDeck(deck);
	if (!url || !fitsRequest(body)) return { state: 'refused', message: url ? TOO_LARGE : UNREAD };
	try {
		const response = await request(url, {
			method: 'PUT', redirect: 'error', body, signal: AbortSignal.timeout(WRITE_MS),
			headers: { 'Content-Type': 'application/json', 'If-Match': tag, 'X-Deck-Operations': op, ...(since !== undefined && { 'X-Deck-Since': since }) }
		});
		const next = response.headers.get('etag');
		if (response.status === 204 && next) return { state: 'saved', tag: next };
		if (response.status === 412) return { state: 'changed' };
		if (response.status >= 400 && response.status < 500) {
			return { state: 'refused', message: readFailure(await response.json().catch(() => null), '받는 덱에 저장하지 못했습니다.') };
		}
	} catch {
		// 저장된 뒤에 끊겼을 수 있어 덱을 읽어 가린다.
	}
	const now = await readNow(address, scenes, AbortSignal.timeout(READ_MS), request);
	if (typeof now === 'string') return { state: 'unclear' };
	if (formatDeck(now.deck) === body) return { state: 'saved', tag: now.tag };
	return { state: now.tag === tag ? 'not-done' : 'unclear' };
}

type Port = Pick<EditorActions, 'current' | 'saved' | 'transfer' | 'freshId' | 'forget' | 'unsent'>;
type Exchanged =
	/** 두 덱의 새 태그. 뒤에 다른 편집이 얹혀 이 판의 태그를 모르면 null이다 */
	| { state: 'done'; tags: { from: string; to: string } | null }
	| { state: 'changed'; sides: ('from' | 'to')[]; message: string }
	| { state: 'refused'; message: string }
	/** blocked는 저장이 막혀, moved-on과 reset은 되돌릴 이동이 이력의 마지막 칸이 아니라 보내지 않은 것이다 */
	| { state: 'not-done' | 'unclear' | 'blocked' | 'moved-on' | 'reset' };

/** 원본의 연산이나 되돌리기를 받는 덱의 새 내용과 함께 요청 하나로 보낸다 */
async function exchange(
	actions: Port, change: EditJson | UndoMove, { to, tag: receiving, moved, ids }: { to: DeckJson; tag: string; moved: string[]; ids: string[] },
	target: ReturnType<typeof afterRemoval> | undefined, request: typeof fetch
): Promise<Exchanged> {
	const { deck: { id }, workspace, generation: { sceneMetas } } = actions.current();
	const undo = change.kind === 'undo';
	const answer: { now: Exchanged } = { now: { state: 'blocked' } };
	const transferred = await actions.transfer(change, async ({ tag, after }) => {
		const outcome = await moveDecks({
			id, workspace, etag: tag, to: { id: to.id, etag: receiving }, count: moved.length, undo, from: after, deck: to,
			signal: AbortSignal.timeout(WRITE_MS), request
		});
		if (outcome.state === 'moved') {
			answer.now = { state: 'done', tags: { from: outcome.from, to: outcome.to } };
			return outcome.from;
		}
		if (outcome.state === 'refused' && outcome.changed.length) {
			answer.now = { state: 'changed', sides: outcome.changed, message: outcome.message };
			return null;
		}
		const [from, received] = (await Promise.all([id, to.id].map((deck) =>
			readNow({ id: deck, workspace }, sceneMetas, AbortSignal.timeout(READ_MS), request)
		))).map((read) => typeof read === 'string' ? null : read ?? null);
		if (outcome.state === 'refused') {
			// 어느 덱이 바뀌었는지 적지 않은 거절이다. 태그를 견주어 가린다.
			const sides: ('from' | 'to')[] = [];
			if (from && from.tag !== tag) sides.push('from');
			if (received && received.tag !== receiving) sides.push('to');
			answer.now = sides.length ? { state: 'changed', sides, message: outcome.message } : { state: 'refused', message: outcome.message };
			return null;
		}
		const state = settled({ undo, moved, ids }, from?.deck ?? null, received?.deck ?? null);
		if (state !== 'done' || !from || !received) {
			answer.now = { state: state === 'done' ? 'unclear' : state };
			return null;
		}
		// 보낸 판이 아닌 태그를 돌려주면 다음 저장이 그 위에 얹힌 편집을 덮는다.
		const same = formatDeck(from.deck) === formatDeck(after);
		answer.now = { state, tags: same && formatDeck(received.deck) === formatDeck(to) ? { from: from.tag, to: received.tag } : null };
		return same ? from.tag : null;
	}, target);
	if (transferred === 'changed') return { state: 'moved-on' };
	if (transferred === 'reset') return { state: 'reset' };
	const { now } = answer;
	// 옮겨졌어도 이 탭의 이력에 남지 않았으면 여기서 되돌릴 수 없다.
	return now.state === 'done' && transferred !== 'done' ? { ...now, tags: null } : now;
}

/** 보낸 것과, 되돌릴 때 쓸 앞 내용 */
export type Sent = {
	way: SendWay;
	to: { id: string; title: string };
	/** 원본에 있던 id */
	moved: string[];
	/** 받는 덱에 새로 준 id */
	ids: string[];
	/** 이동에 쓴 연산. 편집기의 이력에서 그 이동을 가린다. 복사에는 없다 */
	op?: EditJson;
	/** 이동하면서 원본에서 함께 지워진, 쓰지 않는 버전의 수. 되돌리면 함께 돌아온다. 복사는 0이다 */
	kept: number;
	undoable: boolean;
	before: { from: DeckJson; to: DeckJson };
	tags: { from: string; to: string } | null;
};
export type SendResult =
	| { state: 'sent'; sent: Sent }
	/** 받는 덱이 바뀌었다. 새 판에서 자리를 다시 골라야 한다 */
	| { state: 'stale'; receiver: Receiver }
	/** 원본이 바뀌었다 */
	| { state: 'gone'; message: string }
	/** 원본의 저장이 막혀 시작하지 않았다. 복사는 올리지 않은 파일이 있을 때만 저장을 기다린다 */
	| { state: 'blocked' }
	/** 보내지 않은 것이 확실하다 */
	| { state: 'failed'; message: string }
	| { state: 'unclear'; message: string };

/** 창을 열 때 고른 구간을 지금 내용으로 보낸다. receiver는 자리를 고를 때 읽은 판이고, 그 뒤에 바뀌었으면 쓰지 않는다 */
export async function sendSegments(
	actions: Port, { way, ids, receiver, place, redraw }: { way: SendWay; ids: string[]; receiver: Receiver; place: Place; redraw: boolean },
	signal: AbortSignal, request: typeof fetch = fetch
): Promise<SendResult> {
	const saved = () => actions.saved(AbortSignal.any([signal, AbortSignal.timeout(WRITE_MS)]));
	// 이 탭에서 고른 파일은 이 덱을 저장할 때 올라간다. 그 전에 받는 덱에 참조를 보내면 없는 매체로 거절된다.
	const refs = mediaRefs(currentDeck(actions.current()).segments.filter((row) => ids.includes(row.id)).map(lookOf));
	if (way === 'copy' && [...refs].some((ref) => actions.unsent(ref)) && !await saved()) return { state: 'blocked' };
	const { workspace, generation: { sceneMetas } } = actions.current();
	const address = { id: receiver.deck.id, workspace };
	const reopen = (signal: AbortSignal) => openReceiver(address, sceneMetas, signal, request);
	const now = await reopen(signal);
	if (!now.ok) return { state: 'failed', message: now.message };
	const { deck: target, tag } = now.receiver;
	if (tag !== receiver.tag) return { state: 'stale', receiver: now.receiver };

	// 저장을 기다린 뒤로는 옮길 때까지 네트워크를 기다리지 않는다. 그 사이에 온 변경 알림이 저장기를 다시 읽는 중으로 만든다.
	if (way === 'move' && !await saved()) return { state: 'blocked' };
	const origin = currentDeck(actions.current());
	const copied = copySegments(origin, ids);
	if (!copied.ok) return { state: 'failed', message: CHOSEN_CHANGED };
	const received = receive(now.receiver, copied.clip, { place, redraw, freshId: actions.freshId }, sceneMetas);
	if (!received.ok) return { state: 'failed', message: received.message };
	const op: EditJson = { kind: 'remove', ids };
	const sent = (tags: Sent['tags']): SendResult => ({ state: 'sent', sent: {
		way, to: { id: target.id, title: target.title }, moved: copied.clip.segments.map(({ id }) => id), ids: received.ids,
		...(way === 'move' && { op }), kept: way === 'move' ? keptCount(origin.segments.filter(({ id }) => ids.includes(id))) : 0, undoable: tags !== null, before: { from: origin, to: target }, tags
	} });
	// 편집기를 떠난 뒤에 거절돼도 받는 덱이 바뀐 것으로 알려야 하므로 그 신호를 따르지 않고 읽는다.
	const stale = async (): Promise<SendResult> => {
		const next = await reopen(new AbortController().signal);
		return next.ok ? { state: 'stale', receiver: next.receiver } : { state: 'failed', message: next.message };
	};

	if (way === 'copy') {
		const result = await write(address, { tag, deck: received.deck }, 'duplicate', sceneMetas, request);
		switch (result.state) {
			case 'saved': return sent({ from: '', to: result.tag });
			case 'changed': return stale();
			case 'refused': return { state: 'failed', message: result.message };
			case 'not-done': return { state: 'failed', message: '복사하지 못했습니다. 받는 덱은 그대로입니다.' };
			case 'unclear': return { state: 'unclear', message: '복사했는지 확인하지 못했습니다. 받는 덱을 확인하세요.' };
		}
	}
	const result = await exchange(
		actions, op, { to: received.deck, tag, moved: ids, ids: received.ids }, afterRemoval(origin, ids), request
	);
	switch (result.state) {
		case 'done': return sent(result.tags);
		case 'changed': return result.sides.includes('from') ? { state: 'gone', message: result.message } : stale();
		case 'refused': return { state: 'failed', message: result.message };
		case 'not-done': return { state: 'failed', message: '옮기지 못했습니다. 두 덱 모두 그대로입니다.' };
		case 'unclear': return { state: 'unclear', message: '옮겼는지 확인하지 못했습니다. 두 덱을 확인하세요.' };
		case 'blocked': case 'moved-on': case 'reset': return { state: 'blocked' };
	}
}

export type UndoResult =
	/** changed는 뒤에 고친 내용이 있어, reset은 장면이 다시 지어져 이력이 비어 되돌리지 않은 것이다 */
	| { state: 'done' | 'changed' | 'reset' }
	/** 되돌리지 않은 것이 확실하다 */
	| { state: 'failed'; message: string }
	| { state: 'unclear'; message: string };

/** 보낸 직후의 판 그대로일 때만 앞 내용으로 돌린다. 이동은 편집기 이력의 마지막 칸을 되돌린 것으로 남는다 */
export async function undoSent(actions: Port, { way, before, tags, moved, ids }: Sent, request: typeof fetch = fetch): Promise<UndoResult> {
	if (!tags) return { state: 'changed' };
	if (way === 'copy') {
		const { workspace, generation: { sceneMetas } } = actions.current();
		const result = await write({ id: before.to.id, workspace }, { tag: tags.to, deck: before.to }, 'undo', sceneMetas, request);
		switch (result.state) {
			case 'saved': return { state: 'done' };
			case 'changed': return { state: 'changed' };
			case 'refused': return { state: 'failed', message: result.message };
			case 'not-done': return { state: 'failed', message: '되돌리지 못했습니다. 받는 덱은 그대로입니다.' };
			case 'unclear': return { state: 'unclear', message: '되돌렸는지 확인하지 못했습니다. 받는 덱을 확인하세요.' };
		}
	}
	const blocked: UndoResult = { state: 'failed', message: '이 덱을 저장하지 못해 되돌리지 않았습니다.' };
	if (!await actions.saved(AbortSignal.timeout(WRITE_MS))) return blocked;
	if (actions.current().savedTag !== tags.from) return { state: 'changed' };
	const result = await exchange(actions, { kind: 'undo', to: before.from }, { to: before.to, tag: tags.to, moved, ids }, undefined, request);
	switch (result.state) {
		case 'done': case 'reset': return { state: result.state };
		case 'changed': case 'moved-on': return { state: 'changed' };
		case 'refused': return { state: 'failed', message: result.message };
		case 'blocked': return blocked;
		case 'not-done': return { state: 'failed', message: '되돌리지 못했습니다. 두 덱 모두 그대로입니다.' };
		case 'unclear': return { state: 'unclear', message: '되돌렸는지 확인하지 못했습니다. 두 덱을 확인하세요.' };
	}
}

/** 편집기의 되돌리기로 원본에 돌아온 구간을 받는 덱에서 뺀다. 원본에 저장된 것을 확인하기 전에는 지우지 않는다 */
export async function clearReceived(actions: Port, { to, moved, ids }: Sent, request: typeof fetch = fetch): Promise<UndoResult> {
	const kept: UndoResult = { state: 'failed', message: '이 덱에 되돌린 슬라이드가 저장되지 않아 받는 덱에서 삭제하지 않았습니다.' };
	if (!await actions.saved(AbortSignal.timeout(WRITE_MS))) return kept;
	const { workspace, generation: { sceneMetas } } = actions.current();
	// 보던 판에만 있으면 받는 덱의 것이 하나뿐인 사본이다.
	const here = () => moved.every((id) => currentDeck(actions.current()).segments.some((row) => row.id === id));
	if (!here()) return kept;
	const address = { id: to.id, workspace };
	const now = await openReceiver(address, sceneMetas, new AbortController().signal, request);
	if (!now.ok) return { state: 'failed', message: now.message };
	const { receiver } = now;
	const left = receiver.deck.segments.filter(({ id }) => ids.includes(id)).map(({ id }) => id);
	const next = left.length ? applyEdit(receiver.deck, { kind: 'remove', ids: left }, sceneMetas) : null;
	if (next && !next.ok) return { state: 'failed', message: next.errors[0]?.message ?? UNREAD };
	// 받는 덱을 읽는 사이에 다시 실행했거나 원본의 판이 바뀌었을 수 있다. 되돌린 구간이 원본의 파일에 있는 것을 다시 확인한다.
	if (!await actions.saved(AbortSignal.timeout(WRITE_MS)) || !here()) return kept;
	// 사본을 지우는 동안이나 뒤의 다시 실행과 되돌리기가 두 덱에서 모두 없애지 않게 보내기 전에 거둔다.
	actions.forget(moved);
	if (!next) return { state: 'done' };
	const result = await write(address, { tag: receiver.tag, deck: next.deck }, 'remove', sceneMetas, request);
	switch (result.state) {
		case 'saved': return { state: 'done' };
		case 'refused': return { state: 'failed', message: result.message };
		case 'changed': case 'not-done': return { state: 'failed', message: '받는 덱에서 삭제하지 못했습니다. 받는 덱은 그대로입니다.' };
		case 'unclear': return { state: 'unclear', message: '받는 덱에서 삭제했는지 확인하지 못했습니다. 받는 덱을 확인하세요.' };
	}
}
