// 밖에서 받는 함수. 배선이 scene-catalog 의 scanScenes 를 건다. 슬라이스끼리 import하지 않으므로 꼴은 JSON 으로 받는다.
import type { JsonValue } from './generation.values.ts';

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

/**
 * 그려 보는 검사에 넘기는 세대. generationDir 는 세대 폴더, manifest 는 그 목록(장면의 preview 는 preview.json 의 JSON 값이고
 * 미리보기가 없으면 null), scenes 는 그려 볼 장면의 id, contentRoot 는 미리보기의 매체를 읽을 내용 뿌리다
 */
export type SceneCheckInputJson = {
	generationDir: string;
	manifest: {
		id: string;
		player: { html: string; js: string; css: string[] };
		scenes: Record<string, { js: string; css: string[]; preview: JsonValue; meta: { [key: string]: JsonValue } }>;
		themes: Record<string, { css: string; fonts: string[] }>;
	};
	scenes: string[];
	contentRoot: string;
};

/**
 * 그려 본 결과. failures 는 찾은 것마다 장면, 규칙 이름, 캔버스(캔버스와 무관하면 null), 한국어 글, 남긴 화면의 경로(없으면 null)다.
 * skipped 는 미리보기가 없어 그려 보지 않은 장면이다
 */
export type SceneCheckJson = {
	ok: boolean;
	failures: { scene: string; rule: string; canvas: string | null; message: string; image: string | null }[];
	skipped: string[];
};

/**
 * 세대의 장면을 실제 브라우저에 그려 본다. 배선이 scene-check 의 checkScenes 에 timeline 의 expandDeck, 내용 뿌리를 묶은 media 의
 * readMedia, 세대와 캡처 모드를 묶은 이 슬라이스의 playerDocument 를 걸어 넘긴다. 브라우저를 띄우지 못하면 던진다
 */
export type CheckScenes = (o: SceneCheckInputJson) => Promise<SceneCheckJson>;
