/** 지운 덱의 목록을 받는다. */
import { readRemovedDecks, type RemovedDecksJson } from './removed-decks.wire.ts';

/** 답이 200 이 아니거나 꼴이 틀리거나 닿지 못하면 null 이다 */
export async function loadRemovedDecks(url: string, signal: AbortSignal, request: typeof fetch = fetch): Promise<RemovedDecksJson | null> {
	try {
		const response = await request(url, { cache: 'no-store', redirect: 'error', signal });
		return response.status === 200 ? readRemovedDecks(await response.json()) : null;
	} catch {
		return null;
	}
}
