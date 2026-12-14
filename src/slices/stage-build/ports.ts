// 밖에서 받는 함수. 배선이 scene-catalog 의 scanScenes 를 건다. 슬라이스끼리 import하지 않으므로 꼴은 JSON 으로 받는다.

export type SceneListJson = {
	scenes: { id: string; root: 'hub' | 'content'; dir: string; entry: 'svelte' | 'module'; preview: string | null }[];
};

export type ListScenesResult = { ok: true; list: SceneListJson } | { ok: false; errors: string[] };

/** 두 장면 뿌리를 훑어 장면 목록을 만든다. 빌더가 요청에서 읽은 뿌리를 넘긴다. */
export type ListScenes = (roots: { hubScenes: string; contentScenes: string }) => Promise<ListScenesResult>;
