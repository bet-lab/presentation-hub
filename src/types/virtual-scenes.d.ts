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
		// 개발 서버에서만 있다. 장면 폴더의 실제 경로(/ 로 나눈 꼴)로, 개발 서버의 오류 알림(vite:error)이
		// 이 장면의 파일에서 났는지 가린다. 굽기에는 넣지 않는다.
		dir?: string;
	};

	export const scenes: readonly SceneEntry[];
}
