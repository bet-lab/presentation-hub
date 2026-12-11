// 장면 플러그인(vite/scenes/plugin.ts)이 만드는 장면 목록.
declare module 'virtual:scenes' {
	import type { Component } from 'svelte';
	import type { SceneDef, SceneComponentProps } from '@presentation-hub/scene-kit';

	export type SceneEntry = {
		id: string;
		origin: 'builtin' | 'content';
		def: () => Promise<SceneDef>;
		// bust 는 개발 서버에서만 쓴다. 주소에 ?t=<bust> 를 붙여 실패한 불러오기를 다시 한다.
		component: (bust?: number) => Promise<Component<SceneComponentProps>>;
		preview: () => Promise<Record<string, unknown> | null>;
	};

	export const scenes: readonly SceneEntry[];
}
