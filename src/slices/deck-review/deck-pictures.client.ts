/** 견준 커밋의 덱을 열어 구간마다 멈춘 그림의 주소를 찾는다. */
import { readDeck, readStops, type ChangeSide } from './changes.wire.ts';

type Source = {
	base: string;
	/** null이면 라이브다. */
	workspace: string | null;
	deck: string; commit: string; request?: typeof fetch; signal: AbortSignal;
};
export type DeckPictures = {
	/** 지금 장면으로 그릴 수 없는 구간이면 null이다. */
	address(side: Pick<ChangeSide, 'first' | 'count' | 'segment'>, stop: number): string | null;
};

export const workspacePath = (base: string, workspace: string | null) => base + (workspace === null ? '' : '/w/' + encodeURIComponent(workspace));

/** 덱을 열지 못했으면 null이다. */
export async function openDeckPictures({ base, workspace, deck, commit, request = fetch, signal }: Source): Promise<DeckPictures | null> {
	const read = async (url: string): Promise<unknown> => {
		const response = await request(url, { signal });
		if (!response.ok) throw new Error('덱을 열지 못했다: ' + response.status);
		return response.json();
	};
	const path = workspacePath(base, workspace) + '/decks/' + deck;
	try {
		const stops = readStops(await read(path + '/stops?' + new URLSearchParams({ at: commit })));
		if (!stops) return null;
		const dropped = new Set(stops.dropped);
		// 정지 자리는 뺀 구간을 세지 않는다. 서버가 준 자리는 원문에서 센 것이라 앞에서 빠진 만큼 당긴다.
		const missing = dropped.size
			? readDeck(await read(workspacePath(base + '/api', workspace) + '/decks/' + deck + '/history/' + commit))?.segments : [];
		if (!missing) return null;
		const query = '?' + new URLSearchParams({ generation: stops.generation, at: commit });
		return {
			address({ first, count, segment }, stop) {
				if (dropped.has(segment.id)) return null;
				const before = missing.slice(0, Math.max(0, missing.findIndex(({ id }) => id === segment.id)));
				const gone = before.reduce((sum, { id, beats }) => sum + (dropped.has(id) ? 1 + beats.length : 0), 0);
				return path + '/thumbnails/' + (first - gone + Math.min(stop, count - 1)) + query;
			}
		};
	} catch {
		return null;
	}
}
