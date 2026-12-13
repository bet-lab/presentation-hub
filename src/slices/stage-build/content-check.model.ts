import type { Detail, FsPath, SceneName } from './generation.values.ts';

// 내용 폴더에서 돌리는 검사(.hub/check)의 결과. 검사는 빌드와 타입 검사 두 갈래이고, 경우마다 클래스다.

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

export type BuildStep = BuildPassed | BuildFailed;
export type TypeStep = TypesPassed | TypesFailed | TsconfigMissing | NoSceneSources;
