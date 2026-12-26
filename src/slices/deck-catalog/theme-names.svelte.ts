/** 덱 목록이 테마를 이름으로 부르게 한다. 목록을 떠났다 돌아오면 앞에 읽은 이름부터 그린다. */
import { SvelteMap } from 'svelte/reactivity';
import { readThemes, type ListedTheme } from './theme-names.wire.ts';

/** 주소마다 마지막으로 읽은 테마다. 읽지 못했으면 null 이다. 서버에서는 읽지 않으므로 늘 비어 있다. */
const known = new SvelteMap<string, readonly ListedTheme[] | null>();

/** 이름을 읽지 못해도 덱을 고르고 발표할 수 있으므로 알리지 않는다. 앞에 읽은 이름은 그대로 쓴다. 돌려준 함수로 조회를 그만둔다. */
export function loadThemes(url: string): () => void {
	const request = new AbortController();
	const { signal } = request;
	void fetch(url, { signal }).then(async (response) => response.ok ? readThemes(await response.json()) : null).catch(() => null).then((themes) => {
		if (!signal.aborted && (themes || !known.has(url))) known.set(url, themes);
	});
	return () => request.abort();
}

export const listedThemes = (url: string): readonly ListedTheme[] => known.get(url) ?? [];

/** 아직 읽는 중이면 빈 글이다. id 를 먼저 보였다가 이름으로 바꾸지 않는다. 목록에 없는 테마는 id 로 부른다. */
export const themeName = (url: string, id: string): string =>
	known.has(url) ? listedThemes(url).find((theme) => theme.id === id)?.name ?? id : '';
