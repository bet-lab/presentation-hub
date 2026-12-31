/** 덱의 언어와 테마의 지원 언어를 견주는 규칙과, 슬라이드를 다른 덱으로 옮길 때 견줄 테마 목록. 규칙은 테마 쪽의 것을 배선에서 받는다. */
import { createContext } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { readInspectorThemes, type InspectorTheme } from './inspector.wire.ts';
import type { ThemeLanguages } from './ports.ts';

const [read, provide, provided] = createContext<ThemeLanguages>();
export const provideThemeLanguages = provide;
export const themeLanguages = (): ThemeLanguages | null => provided() ? read() : null;

/** 작업 공간마다 마지막으로 읽은 테마 */
const known = new SvelteMap<string, readonly InspectorTheme[]>();
const spaceOf = (workspace?: string) => workspace === undefined ? '' : '/w/' + encodeURIComponent(workspace);

/** 옮기는 창을 열 때 다시 읽는다. 읽지 못해도 슬라이드는 옮길 수 있으므로 알리지 않는다. 돌려준 함수로 그만둔다. */
export function loadThemes(workspace?: string): () => void {
	const request = new AbortController();
	const { signal } = request;
	const space = spaceOf(workspace);
	void fetch(`/api${space}/themes`, { cache: 'no-store', redirect: 'error', signal }).then(async (response) => {
		const themes = response.ok ? readInspectorThemes(await response.json()) : null;
		if (themes && !signal.aborted) known.set(space, themes);
	}).catch(() => {});
	return () => request.abort();
}

export const listedThemes = (workspace?: string): readonly InspectorTheme[] => known.get(spaceOf(workspace)) ?? [];
