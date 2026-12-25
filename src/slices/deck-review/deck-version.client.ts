/** 덱 한 판의 이름을 찾는다. 판은 그 덱을 바꾼 커밋의 이름으로만 읽을 수 있어, 견준 커밋이 다른 덱의 저장이면 쓸 수 없다. */
import { readVersion } from './changes.wire.ts';

export type DeckPlace = {
	base: string;
	/** null이면 라이브다. */
	workspace: string | null;
	deck: string; request?: typeof fetch; signal: AbortSignal;
};

export const workspacePath = (base: string, workspace: string | null) => base + (workspace === null ? '' : '/w/' + encodeURIComponent(workspace));

/** 이력의 맨 위가 늘 지금 저장된 덱이다. 그 사이 새로 저장됐으면 새 판이 나오지만, 화면이 바뀐 것을 알리고 승인은 412가 된다. */
export async function deckVersion({ base, workspace, deck, request = fetch, signal }: DeckPlace): Promise<string | null> {
	const response = await request(workspacePath(base + '/api', workspace) + '/decks/' + deck + '/history', { signal });
	return response.ok ? readVersion(await response.json()) : null;
}
