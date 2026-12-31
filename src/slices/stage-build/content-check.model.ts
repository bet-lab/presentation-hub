import type { DeckName, Detail, FsPath, SceneName } from './generation.values.ts';

// 내용 폴더에서 돌리는 검사(.hub/check)의 결과. 검사는 빌드, 그려 보기, 매체, 타입 검사 네 갈래이고, 경우마다 클래스다.

/** 작업 폴더의 .hub/check 가 이 검사로 가지 않는다. 내용 폴더에서 돌리지 않았다 */
export class OutsideContentFolder {
	declare private readonly nominal: void;
	constructor(readonly cwd: FsPath) {}
}

/** 허브의 빌더가 내용 폴더의 장면을 모두 묶었다 */
export class BuildPassed {
	declare private readonly nominal: void;
	constructor(readonly scenes: readonly SceneName[]) {}
}

/** 빌더가 거절했다. lines 는 거절마다 한 줄(규칙, 장면, 글)이다 */
export class BuildFailed {
	declare private readonly nominal: void;
	constructor(readonly lines: readonly Detail[]) {}
}

/** 내용 폴더의 tsconfig.json 으로 svelte-check 가 오류 없이 끝났다 */
export class TypesPassed {
	declare private readonly nominal: void;
}

/** svelte-check 가 오류를 냈다. 그 출력은 이미 화면에 나갔다 */
export class TypesFailed {
	declare private readonly nominal: void;
}

/** 내용 폴더에 tsconfig.json 이 없어 타입 검사를 돌리지 못했다 */
export class TsconfigMissing {
	declare private readonly nominal: void;
	constructor(readonly file: FsPath) {}
}

/** tsconfig.json 의 include 에 들 장면 파일(scenes/ 아래 .ts·.svelte)이 아직 없다. 검사할 것이 없으니 통과로 센다 */
export class NoSceneSources {
	declare private readonly nominal: void;
}

/** 그려 본 장면에서 찾은 것이 없다. drawn 은 그려 본 장면, skipped 는 미리보기가 없어 그려 보지 않은 장면이다 */
export class ScenesPassed {
	declare private readonly nominal: void;
	constructor(
		readonly drawn: readonly SceneName[],
		readonly skipped: readonly SceneName[]
	) {}
}

/** 그려 본 장면에서 찾은 것이 있다. lines 는 찾은 것마다 한 줄(규칙, 장면, 캔버스, 글, 남긴 화면)이다 */
export class ScenesFailed {
	declare private readonly nominal: void;
	constructor(readonly lines: readonly Detail[]) {}
}

/** 그려 보는 검사를 돌리지 못했다(브라우저를 띄우지 못했다 등). what 은 그 까닭이다 */
export class ScenesNotRun {
	declare private readonly nominal: void;
	constructor(readonly what: Detail) {}
}

/** 빌드가 실패해 그려 볼 세대가 없다 */
export class NothingToDraw {
	declare private readonly nominal: void;
}

/** 덱이 가리키는 매체가 모두 있다. seen 은 본 것(덱의 수, 가리킨 매체의 수)이다 */
export class MediaPassed {
	declare private readonly nominal: void;
	constructor(readonly seen: Detail) {}
}

/** 덱 파일에서 찾은 매체 문제 하나. line 은 규칙, 덱, 구간, 매체, 글을 담은 한 줄이다 */
export class DeckMediaIssue {
	declare private readonly nominal: void;
	constructor(
		readonly deck: DeckName,
		readonly line: Detail,
		readonly segment: Detail | null = null,
		readonly rule: Detail | null = null,
		readonly path: Detail | null = null
	) {}
}

/** 라이브러리처럼 덱이 아닌 파일에서 찾은 매체 문제 하나 */
export class SharedMediaIssue {
	declare private readonly nominal: void;
	constructor(readonly line: Detail) {}
}

/** 빠진 매체가 있거나 읽지 못한 덱이 있다 */
export class MediaFailed {
	declare private readonly nominal: void;
	constructor(readonly found: readonly (DeckMediaIssue | SharedMediaIssue)[]) {}
}

/** 매체 검사를 돌리지 못했다(내용 폴더가 git 워크트리인지 읽지 못했다 등). what 은 그 까닭이다 */
export class MediaNotRun {
	declare private readonly nominal: void;
	constructor(readonly what: Detail) {}
}

export type BuildStep = BuildPassed | BuildFailed;
export type DrawStep = ScenesPassed | ScenesFailed | ScenesNotRun | NothingToDraw;
export type MediaStep = MediaPassed | MediaFailed | MediaNotRun;
export type TypeStep = TypesPassed | TypesFailed | TsconfigMissing | NoSceneSources;
