/** 덱의 언어와 테마의 지원 언어를 견주는 규칙과, 슬라이드를 다른 덱으로 옮길 때 견줄 테마 목록. 규칙은 테마 쪽의 것을 배선에서 받는다. */
import { createContext } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { showResult } from '$hub-ui/parts/result-toast.ts';
import type { EditorActions } from './editor.client.ts';
import { readInspectorThemes, type InspectorTheme } from './inspector.wire.ts';
import type { DeckLanguage, ThemeLanguages } from './ports.ts';

const [read, provide, provided] = createContext<ThemeLanguages>();
export const provideThemeLanguages = provide;
export const themeLanguages = (): ThemeLanguages | null => provided() ? read() : null;

export const LANGUAGE_NOTICE = 'deck-language';

/** 작업 공간마다 마지막으로 읽은 테마 */
const known = new SvelteMap<string, readonly InspectorTheme[]>();
const spaceOf = (workspace?: string) => workspace === undefined ? '' : '/w/' + encodeURIComponent(workspace);

/** 읽지 못하면 null이다. 그래도 슬라이드는 옮길 수 있으므로 알리지 않는다. */
const readThemes = (workspace?: string, signal?: AbortSignal) =>
	fetch(`/api${spaceOf(workspace)}/themes`, { cache: 'no-store', redirect: 'error', signal })
		.then(async (response) => {
			const themes = response.ok ? readInspectorThemes(await response.json()) : null;
			if (themes) known.set(spaceOf(workspace), themes);
			return themes;
		}).catch(() => null);

/** 옮기는 창을 열 때 다시 읽는다. 돌려준 함수로 그만둔다. */
export function loadThemes(workspace?: string): () => void {
	const request = new AbortController();
	void readThemes(workspace, request.signal);
	return () => request.abort();
}

export const listedThemes = (workspace?: string): readonly InspectorTheme[] => known.get(spaceOf(workspace)) ?? [];

/** 다른 덱에서 온 슬라이드를 넣은 뒤, 그 언어를 이 덱의 테마가 지원하지 않으면 알린다. 테마를 읽지 못하면 앞서 읽은 목록으로 견준다. 테마를 읽는 사이 다른 화면으로 옮겼으면 알리지 않는다. */
export async function showLanguage(rules: ThemeLanguages | null, actions: Pick<EditorActions, 'current'>, language: DeckLanguage | undefined) {
	if (!rules || !language) return;
	const at = location.pathname;
	const { workspace } = actions.current();
	const themes = await readThemes(workspace) ?? listedThemes(workspace);
	const theme = themes.find(({ id }) => id === actions.current().deck.theme);
	const warning = theme && rules.warning(language, theme);
	if (warning && location.pathname === at) showResult(warning, { id: LANGUAGE_NOTICE });
}
