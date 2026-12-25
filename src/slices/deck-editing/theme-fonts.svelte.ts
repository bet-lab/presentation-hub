import { themeFonts, type ThemeFonts } from './theme-fonts.client.ts';

/** 덱의 테마가 싣는 글꼴을 읽는다. 읽지 못했으면 failed이고 retry로 다시 읽는다 */
export function readThemeFonts(read: () => { css: string | undefined; theme: string }) {
	let loaded = $state.raw<{ css: string | undefined; fonts: ThemeFonts | null } | null>(null);
	let turn = $state(0);
	const css = $derived(read().css);
	const theme = $derived(read().theme);
	// 테마를 바꾼 직후에는 앞 테마의 글꼴을 보이지 않는다.
	const current = $derived(loaded?.css === css ? loaded : null);

	$effect(() => {
		void turn;
		const url = css;
		const id = theme;
		const controller = new AbortController();
		const { signal } = controller;
		loaded = null;
		void (async () => {
			let next: ThemeFonts | null = null;
			try {
				const response = url === undefined ? null : await fetch(url, { signal, redirect: 'error' });
				if (response?.ok) next = themeFonts(await response.text(), id);
			} catch { /* 부른 화면이 읽지 못했다고 알린다 */ }
			if (!signal.aborted) loaded = { css: url, fonts: next };
		})();
		return () => controller.abort();
	});

	return {
		get fonts() { return current?.fonts ?? null; },
		get failed() { return !!current && !current.fonts; },
		retry() { turn++; }
	};
}
