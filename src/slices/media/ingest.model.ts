import type { BranchName, FsPath } from './media-place.values.ts';

// 매체를 들일 내용 폴더에 대해 읽은 사실과, 그 폴더에 들일 수 있는지의 결정. 경우마다 클래스다.

// ---------- 읽은 사실 ----------

/** 브랜치를 꺼내지 않은(분리된 HEAD) 체크아웃 */
export class Detached {
	declare private readonly nominal: void;
}

/** git 워크트리의 맨 위인 폴더. commonDir 는 그 리포의 워크트리들이 함께 쓰는 git 폴더의 실제 경로다 */
export class Checkout {
	declare private readonly nominal: void;
	constructor(
		readonly commonDir: FsPath,
		readonly branch: BranchName | Detached
	) {}
}

/** git 워크트리의 맨 위가 아닌 폴더(하위 폴더이거나 리포가 아니다) */
export class NoCheckout {
	declare private readonly nominal: void;
}

/** 없는 폴더(예제 내용 폴더가 이 허브 체크아웃에 없다) */
export class NoFolder {
	declare private readonly nominal: void;
}

/**
 * 들일 내용 폴더에서 읽은 것. folder 는 그 폴더, example 은 이 허브 체크아웃의 예제 내용 폴더(둘 다 실제 경로),
 * checkout 은 그 폴더의 체크아웃, hub 는 이 허브 체크아웃이다
 */
export class IngestSite {
	declare private readonly nominal: void;
	constructor(
		readonly folder: FsPath,
		readonly example: FsPath | NoFolder,
		readonly checkout: Checkout | NoCheckout,
		readonly hub: Checkout | NoCheckout
	) {}
}

// ---------- 결정 ----------

/** 내용 리포의 워크트리에 들인다. 바이트는 그 리포의 git 공용 폴더(commonDir) 아래 기기의 매체 폴더에, 메타 파일은 워크트리(folder)에 쓴다 */
export class DeviceHome {
	declare private readonly nominal: void;
	constructor(
		readonly folder: FsPath,
		readonly commonDir: FsPath
	) {}
}

/** 이 허브 체크아웃의 예제 내용에 들인다. 바이트와 메타 파일을 모두 그 폴더에 쓰고 git 이 추적한다. 메타 파일에 출처를 적는다 */
export class ExampleHome {
	declare private readonly nominal: void;
	constructor(readonly folder: FsPath) {}
}

/** 내용 리포 워크트리의 맨 위가 아니다(하위 폴더이거나 git 리포가 아니다). 쓰지 않는다 */
export class NotWorktreeTop {
	declare private readonly nominal: void;
	constructor(readonly folder: FsPath) {}
}

/** 이 허브 리포의 체크아웃(주 체크아웃이나 그 워크트리)이다. 내용 리포가 아니므로 쓰지 않는다 */
export class HubCheckout {
	declare private readonly nominal: void;
	constructor(readonly folder: FsPath) {}
}

/** 라이브(main 을 체크아웃한 작업 공간)다. 라이브의 작업 트리는 허브 서버만 바꾸므로 쓰지 않는다 */
export class LiveCheckout {
	declare private readonly nominal: void;
	constructor(readonly folder: FsPath) {}
}

export type IngestHome = DeviceHome | ExampleHome;
export type HomeRefused = NotWorktreeTop | HubCheckout | LiveCheckout;
