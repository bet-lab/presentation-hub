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
	const { ok } = await o.fetch(`/api${home}/decks/${id}`);
	return ok ? `${home}/decks/${id}/edit` : `${home}/decks`;
}
