import type { FsPath } from './generation.values.ts';

// 내용 폴더에 허브의 것을 잇는 링크(pnpm content:link)의 결과. 경우마다 클래스다.

/** 내용 폴더에 건 링크 하나. at 은 링크의 자리, target 은 그 링크가 가리키는 허브 안의 것이다 */
export class ContentLink {
	declare private readonly nominal: void;
	constructor(
		readonly at: FsPath,
		readonly target: FsPath
	) {}
}

/**
 * 링크를 모두 걸었다. 있던 링크는 허브의 것으로 다시 걸었다.
 * removed 는 지운 옛 스킬 링크(허브의 skills/ 안의 없어진 것을 가리키던 presentation-hub-* 링크)의 자리다
 */
export class Linked {
	declare private readonly nominal: void;
	constructor(
		readonly links: readonly ContentLink[],
		readonly removed: readonly FsPath[]
	) {}
}

/** 링크를 걸 자리나 그 위 폴더의 자리에 링크가 아닌 것이 있다. 아무 링크도 걸지 않았다 */
export class SpotTaken {
	declare private readonly nominal: void;
	constructor(readonly spot: FsPath) {}
}

/** 내용 폴더가 없거나 폴더가 아니다 */
export class ContentFolderMissing {
	declare private readonly nominal: void;
	constructor(readonly folder: FsPath) {}
}

/** 링크가 가리킬 허브의 것이 없다. 허브를 설치하거나 빌드하기 전이다. 아무 링크도 걸지 않았다 */
export class HubPartMissing {
	declare private readonly nominal: void;
	constructor(readonly part: FsPath) {}
}

export type LinkOutcome = Linked | SpotTaken | ContentFolderMissing | HubPartMissing;
