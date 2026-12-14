// 밖에서 받는 함수. 배선이 scene-catalog 의 scanScenes 를 건다. 슬라이스끼리 import하지 않으므로 꼴은 JSON 으로 받는다.

export type SceneListJson = {
	scenes: { id: string; root: 'hub' | 'content'; dir: string; entry: 'svelte' | 'module'; preview: string | null }[];
};

export type ListScenesResult = { ok: true; list: SceneListJson } | { ok: false; errors: string[] };

/** 두 장면 뿌리를 훑어 장면 목록을 만든다. 빌더가 요청에서 읽은 뿌리를 넘긴다. */
export type ListScenes = (roots: { hubScenes: string; contentScenes: string }) => Promise<ListScenesResult>;

/**
 * 테마 계약. 이 슬라이스는 scene-kit 을 import하지 않으므로 배선이 scene-kit 의 THEME_CONTRACT 와 THEME_FONT_FAMILY_NAMES 를 넘긴다.
 * names 는 테마가 뿌리에서 모두 선언할 이름이고, fontFamilies 는 그 가운데 글꼴 가족을 담는 이름이다(테마 정적 검사가 그 값을
 * font-family 값처럼 본다)
 */
export type ThemeContractJson = { names: readonly string[]; fontFamilies: readonly string[] };
