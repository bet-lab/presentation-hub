import type { FieldName, FontTimeout } from './canvas.values.ts';

// 플레이어 문서의 부트 값. 서버가 HTML 에 넣는 <script type="application/json" id="ph-boot"> 다(작업 6).
// 8a 에서 넣는 것은 시험뿐이고, 행동을 갖는 모드는 embed 하나다.

/** 허브 화면에 넣은 플레이어(iframe). 부모 창의 메시지로 움직인다 */
export class EmbedMode {
	declare private readonly nominal: void;
}

/** 발표 주소로 연 발표 화면(작업 6) */
export class PresentMode {
	declare private readonly nominal: void;
}

/** check:scenes 와 5단계의 캡처 화면 */
export class CaptureMode {
	declare private readonly nominal: void;
}

export type PlayerMode = EmbedMode | PresentMode | CaptureMode;

export class Boot {
	declare private readonly nominal: void;
	constructor(
		readonly mode: PlayerMode,
		/** 테마 글꼴을 기다리는 한도 */
		readonly fontTimeout: FontTimeout
	) {}
}

/** 읽지 못한 부트 값. 틀린 칸을 모두 담는다 */
export class BootRejected {
	declare private readonly nominal: void;
	constructor(readonly fields: readonly FieldName[]) {}
}
