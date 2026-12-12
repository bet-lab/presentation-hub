import type { Command } from './command.model.ts';
import type { Elapsed, RestartId, Revision, SceneTime, SessionToken, StopIndex } from './session.values.ts';

/** 발표 화면이 정본으로 가진 상태. 발표자 보기는 받은 값을 그대로 그린다. */
export class PresenterState {
	declare private readonly nominal: void;
	constructor(
		readonly restart: RestartId,
		readonly rev: Revision,
		readonly at: StopIndex,
		readonly total: StopIndex,
		readonly time: SceneTime,
		readonly elapsed: Elapsed
	) {}
}

// 포트로 오가는 메시지
export class Ack {
	declare private readonly nominal: void;
}

export class StateMessage {
	declare private readonly nominal: void;
	constructor(readonly state: PresenterState) {}
}

export class CommandMessage {
	declare private readonly nominal: void;
	constructor(readonly command: Command) {}
}

/** 읽을 수 없는 메시지. 던지지 않고 돌려준다. */
export class InvalidMessage {
	declare private readonly nominal: void;
}

/** 발표자 보기가 window.opener 에 처음 보내는 제안. 포트 하나가 함께 온다. */
export class Offer {
	declare private readonly nominal: void;
	constructor(readonly token: SessionToken) {}
}

// 주소 해시가 가리키는 역할
export class StageRole {
	declare private readonly nominal: void;
	constructor(
		readonly token: SessionToken,
		readonly at: StopIndex
	) {}
}

export class PresenterRole {
	declare private readonly nominal: void;
	constructor(readonly token: SessionToken) {}
}

export class NoRole {
	declare private readonly nominal: void;
}
