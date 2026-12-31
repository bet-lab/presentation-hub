/** 저장된 덱의 판을 열어 구간마다 멈춘 그림의 주소를 찾는다. */
import { readDeck, readStops, type ChangeSide } from './changes.wire.ts';
import { deckVersion, workspacePath, type DeckPlace } from './deck-version.client.ts';

export type DeckPictures = {
	/** 그림을 그린 세대다. */
	generation: string;
	/** 정지 그림과 같은 덱 원문을 열 판이다. */
	version: string;
	/** 지금 장면으로 그릴 수 없는 구간이면 null이다. */
	address(side: Pick<ChangeSide, 'first' | 'count' | 'segment'>, stop: number): string | null;
};

/** 덱을 열지 못했으면 null이다. */
export async function openDeckPictures(place: DeckPlace): Promise<DeckPictures | null> {
	const { base, workspace, deck, request = fetch, signal } = place;
	const read = async (url: string): Promise<unknown> => {
		const response = await request(url, { signal });
		if (!response.ok) throw new Error('덱을 열지 못했다: ' + response.status);
		return response.json();
	};
	const path = workspacePath(base, workspace) + '/decks/' + deck;
	try {
		const at = await deckVersion(place);
		if (!at) return null;
		const stops = readStops(await read(path + '/stops?' + new URLSearchParams({ at })));
		if (!stops) return null;
		const dropped = new Set(stops.dropped);
		// 정지 자리는 뺀 구간을 세지 않는다. 서버가 준 자리는 원문에서 센 것이라 앞에서 빠진 만큼 당긴다.
		const missing = dropped.size
			? readDeck(await read(workspacePath(base + '/api', workspace) + '/decks/' + deck + '/history/' + at))?.segments : [];
		if (!missing) return null;
		const query = '?' + new URLSearchParams({ generation: stops.generation, at });
		return {
			generation: stops.generation, version: at,
			address({ first, count, segment }, stop) {
				if (dropped.has(segment.id)) return null;
				const before = missing.slice(0, Math.max(0, missing.findIndex(({ id }) => id === segment.id)));
				const gone = before.reduce((sum, { id, beats }) => sum + (dropped.has(id) ? 1 + beats.length : 0), 0);
				const original = first - gone + Math.min(stop, count - 1);
				const at = stops.sourceStops?.indexOf(original) ?? original;
				return at < 0 ? null : path + '/thumbnails/' + at + query;
			}
		};
	} catch {
		return null;
	}
}
