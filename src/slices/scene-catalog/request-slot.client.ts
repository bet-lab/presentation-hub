import type { Component, Snippet } from 'svelte';

/** 저장하지 않은 글이 있으면 떠나기 전에 묻고, 잠긴 동안 다시 읽는 것. 라우트가 넘긴다 */
type KeepDrafts = (session: { readonly held: boolean; readonly drafting: boolean; refresh: () => Promise<unknown> }) => void;

/** 보고 있는 장면에 요청을 남기는 단추. 라우트가 요청 슬라이스의 것을 넘긴다 */
export type SceneRequestSlot = {
	Compose: Component<{
		workspace: string | null; scene: { id: string; name: string }; using: { id: string; name: string }[] | null | undefined; keepDrafts: KeepDrafts;
		pause: () => void; linked: string | null; mark: number; related: boolean;
		picture?: {
			label: string; basis: { picture: string; canvas: { w: number; h: number }; scene: string; progress: number };
			render: Snippet<[Snippet<[HTMLIFrameElement]>]>;
		};
	}>;
	workspace: string | null;
	keepDrafts: KeepDrafts;
};
