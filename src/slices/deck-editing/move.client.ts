/** 구간을 옮긴 두 덱을 요청 하나로 저장한다. 답을 받지 못해도 다시 보내지 않는다. */
import { formatDeck, type DeckJson } from './format.wire.ts';
import { deckUrl, fitsRequest, readFailure, type DeckAddress } from './save-api.wire.ts';
import { TOO_LARGE } from './save.client.ts';
import { SaveTag } from './save-state.values.ts';

type Side = 'from' | 'to';
export type MoveOutcome =
	/** 두 덱의 새 태그다. */
	| { state: 'moved'; commit: string; from: string; to: string }
	/** 두 덱 모두 그대로다. changed에는 그 사이 바뀐 덱을 적는다. */
	| { state: 'refused'; changed: Side[]; message: string }
	/** 답을 받지 못했다. 두 덱을 읽어야 결과를 안다. */
	| { state: 'unknown' };

type Input = DeckAddress & {
	etag: string;
	to: { id: string; etag: string };
	count: number;
	undo: boolean;
	/** 원본과 받는 덱의 새 내용이다. */
	from: DeckJson;
	deck: DeckJson;
	signal: AbortSignal;
	request?: typeof fetch;
};

function field(raw: unknown, name: string): unknown {
	return raw && typeof raw === 'object' ? Reflect.get(raw, name) : undefined;
}

function movedTag(raw: unknown, side: Side) {
	const etag = field(field(raw, side), 'etag');
	return typeof etag === 'string' ? SaveTag.parse(etag) : null;
}

export async function moveDecks(input: Input): Promise<MoveOutcome> {
	const { id, workspace, to, count, undo, from, deck, signal, request = fetch } = input;
	const refused = (message: string, changed: Side[] = []): MoveOutcome => ({ state: 'refused', changed, message });
	const fallback = '슬라이드를 옮기지 못했습니다.';
	const url = deckUrl({ id, workspace });
	const tag = SaveTag.parse(input.etag);
	if (!url || !tag || !deckUrl({ id: to.id, workspace }) || !SaveTag.parse(to.etag) || to.id === id ||
		from.id !== id || deck.id !== to.id || signal.aborted) return refused(fallback);
	if (![from, deck].every((next) => fitsRequest(formatDeck(next)))) return refused(TOO_LARGE);
	try {
		const response = await request(url + '/move', {
			method: 'POST', redirect: 'error', signal,
			headers: { 'Content-Type': 'application/json', 'If-Match': tag.text },
			body: JSON.stringify({ to: { id: to.id, etag: to.etag }, count, undo, from, deck })
		});
		const raw: unknown = await response.json().catch(() => null);
		if (response.status >= 400 && response.status < 500) {
			const changed = field(raw, 'changed');
			return refused(readFailure(raw, fallback), (['from', 'to'] as const).filter((side) => Array.isArray(changed) && changed.includes(side)));
		}
		const commit = field(raw, 'commit');
		const [left, received] = [movedTag(raw, 'from'), movedTag(raw, 'to')];
		if (response.status === 200 && typeof commit === 'string' && left && received) {
			return { state: 'moved', commit, from: left.text, to: received.text };
		}
	} catch {
		// 요청이 닿기 전에 끊겼는지 저장한 뒤에 끊겼는지 여기서는 모른다.
	}
	return { state: 'unknown' };
}
