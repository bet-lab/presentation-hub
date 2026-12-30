import { SvelteMap } from 'svelte/reactivity';
import { readThemeSpec, type Canvas, type ThemeSpec } from './theme-spec.client.ts';

export type SpecReading = { spec: ThemeSpec | null; failed: boolean };

/**
 * 보이는 테마의 스펙을 그 세대의 CSS에서 읽는다. 주소에 세대와 CSS의 해시가 있어 판이 바뀌면 새로 읽고, 화면 비율에 따라 값이 다를 수 있어
 * 캔버스의 크기가 바뀌어도 새로 읽는다. 다 읽을 때까지 앞의 값은 돌려주지 않는다.
 */
export function themeSpecs(wanted: () => readonly { id: string; css: string | undefined; canvas: Canvas }[]) {
	const readings = new SvelteMap<string, SpecReading>();
	let turn = $state(0);
	const key = $derived(JSON.stringify(wanted()));
	$effect(() => {
		void turn;
		const themes: readonly { id: string; css?: string; canvas: Canvas }[] = JSON.parse(key);
		const controller = new AbortController();
		const { signal } = controller;
		readings.clear();
		for (const { id, css, canvas } of themes) {
			if (!css) continue;
			void (async () => {
				let spec: ThemeSpec | null = null;
				try {
					const response = await fetch(css, { signal, redirect: 'error' });
					if (response.ok) spec = await readThemeSpec(await response.text(), id, canvas);
				} catch { /* 읽지 못했다고 화면이 알린다 */ }
				if (!signal.aborted) readings.set(css, { spec, failed: !spec });
			})();
		}
		return () => controller.abort();
	});
	return {
		of: (css: string | undefined): SpecReading => (css && readings.get(css)) || { spec: null, failed: false },
		retry() { turn++; }
	};
}
