// 두 운반(구운 파일의 포트, 허브의 BroadcastChannel)이 함께 쓰는 면과 시간. 약속은 하나이고 나르는 길만 다르다.
import type { CommandMessage, TraceMessage, PresenterState, StageGone, StateMessage } from './message.model.ts';

/**
 * heartbeatMs 는 발표 화면이 상태를, 발표자 보기가 살아 있다는 알림을 보내는 간격이다. quietMs 동안 상대에게서 아무것도 오지 않으면
 * 끊긴 것으로 본다. retryMs 는 발표자 보기가 연결을 다시 청하는 간격이다
 */
export type Timing = { heartbeatMs: number; quietMs: number; retryMs: number };
export const LINK_TIMING: Timing = { heartbeatMs: 1000, quietMs: 3000, retryMs: 1000 };

// 발표 화면 쪽 연결의 끝. 상태와, 발표 화면이 떠난다는 알림을 보낸다.
export type StageEnd = { send(m: StateMessage | StageGone | TraceMessage): void };
// 발표자 보기 쪽 연결의 끝. 명령을 보낸다.
export type PresenterEnd = { send(m: CommandMessage | TraceMessage): void };

/**
 * 발표 화면이 운반에 넘기는 일. link 는 발표자 보기가 붙었을 때(받은 끝으로 첫 상태를 보낸다), unlink 는 그 끝에 붙은 발표자 보기가
 * 모두 떠났을 때 부른다. beat 는 박동마다 보낼 상태다(아직 없으면 null)
 */
export type StageListener = {
	link(l: StageEnd): void;
	unlink(l: StageEnd): void;
	message(m: CommandMessage): void;
	trace?(m: TraceMessage): void;
	left?(win: string): void;
	beat(): StateMessage | null;
};

/** 발표자 보기가 운반에 넘기는 일. 첫 상태를 받으면 open, 그 뒤의 상태는 message, quietMs 동안 상태가 없으면 lost 다 */
export type PresenterListener = {
	open(l: PresenterEnd, first: PresenterState): void;
	message(m: StateMessage): void;
	trace?(m: TraceMessage): void;
	lost(): void;
};

/** 발표자 보기 쪽 운반의 손잡이. leave 는 떠난다고 알리고 연결을 놓는다(다시 보이면 다시 잇는다). stop 은 모두 멈춘다 */
export type PresenterTransport = { leave(): void; stop(): void };
