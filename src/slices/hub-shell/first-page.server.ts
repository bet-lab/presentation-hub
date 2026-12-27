import { readPaletteDecks } from './palette-decks.wire.ts';

/** 라이브나 작업 공간의 첫 화면. 덱 목록이고, 다른 곳에서 편집하던 덱을 ?deck= 로 받으면 여기에도 있을 때 그 편집기다. */
export async function firstPage(o: {
	url: URL;
	/** 허브 서버가 연 작업 공간의 이름. 라이브면 null 이다 */
	workspace: string | null;
	fetch: typeof fetch;
}): Promise<string> {
	const home = o.workspace === null ? '' : `/w/${o.workspace}`;
	const id = o.url.searchParams.get('deck');
	if (id === null || !/^[a-z0-9-]+$/.test(id)) return `${home}/decks`;
	const position = new URLSearchParams();
	for (const key of ['segment', 'beat']) {
		const value = o.url.searchParams.get(key);
		if (value) position.set(key, value);
	}
	const suffix = position.size ? '?' + position : '';
	const editor = `${home}/decks/${id}/edit` + suffix;
	// 원문 조회는 쓰기의 차례를 기다리고 저장소를 대조해 0.5초쯤 걸린다. 거의 늘 목록에 있으므로, 읽지 못한 덱처럼 거기 없을 때만 묻는다
	const list = await o.fetch(`${home}/decks.json`);
	if (list.ok && readPaletteDecks(await list.json())?.some((deck) => deck.id === id)) return editor;
	const { ok } = await o.fetch(`/api${home}/decks/${id}`);
	return ok ? editor : `${home}/decks`;
}
