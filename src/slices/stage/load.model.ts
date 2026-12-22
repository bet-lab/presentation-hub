import type { LogicalCanvas } from './canvas.values.ts';
import type { NoTheme, ThemeFiles } from './deck.model.ts';
import type { FieldName } from './deck.values.ts';
import type { ChunkUrl, LoadSeq, Mode, Phase, Progress, SceneName, SceneProps, SceneTime, Seed, UpdateRevision } from './scene-input.values.ts';

// 허브 화면이 플레이어에 보내는 load 하나와, 읽지 못한 load 의 거절.

/** 장면 청크 하나와 그 청크가 거는 스타일 */
export class SceneChunks {
	declare private readonly nominal: void;
	constructor(
		readonly name: SceneName,
		readonly js: ChunkUrl,
		readonly css: readonly ChunkUrl[]
	) {}
}

/** 장면의 mount 에 넘기는 입력 */
export class StageInput {
	declare private readonly nominal: void;
	constructor(
		readonly progress: Progress,
		readonly time: SceneTime,
		readonly props: SceneProps,
		readonly phase: Phase,
		readonly mode: Mode,
		readonly seed: Seed,
		readonly canvas: LogicalCanvas
	) {}

	/** props 만 바꾼 입력(장면 판을 옮긴 props 를 장면에 넘길 때) */
	withProps(props: SceneProps): StageInput {
		return new StageInput(this.progress, this.time, props, this.phase, this.mode, this.seed, this.canvas);
	}

	/** 시각만 바꾼 입력(전환으로 나가는 구간을 그리던 시각에 둘 때) */
	withTime(time: SceneTime): StageInput {
		return new StageInput(this.progress, time, this.props, this.phase, this.mode, this.seed, this.canvas);
	}

	/** 남겨 둘 화면의 진행도와 시각은 그대로 두고 전환만 끝낸다 */
	withPhase(phase: Phase): StageInput {
		return new StageInput(this.progress, this.time, this.props, phase, this.mode, this.seed, this.canvas);
	}
}

/** 답을 보낼 곳: 그 load 의 번호와 장면 */
export class ReplyTarget {
	declare private readonly nominal: void;
	constructor(
		readonly seq: LoadSeq,
		readonly scene: SceneName
	) {}
}

/** 번호나 장면을 읽지 못해 답할 곳이 없다. load 가 아닌 메시지(플레이어 자신의 답 등)도 여기다. */
export class NoReplyTarget {
	declare private readonly nominal: void;
}

/**
 * 장면 하나를 주어진 입력으로 올리라는 메시지. theme 은 그 장면에 걸 테마의 파일이다. NoTheme 이면 테마 없이 올린다(theme 칸이 없는
 * load)
 */
export class Load {
	declare private readonly nominal: void;
	constructor(
		readonly seq: LoadSeq,
		readonly scene: SceneChunks,
		readonly input: StageInput,
		readonly theme: ThemeFiles | NoTheme,
		/** 도착(0)을 뺀 공통 멈춤점. 생략한 호출(null)은 장면 선언을 따른다. */
		readonly beats: readonly Progress[] | null
	) {}

	target(): ReplyTarget {
		return new ReplyTarget(this.seq, this.scene.name);
	}
}

/** 틀린 칸을 모두 담는다 */
export class LoadRejected {
	declare private readonly nominal: void;
	constructor(
		readonly fields: readonly FieldName[],
		readonly replyTo: ReplyTarget | NoReplyTarget
	) {}
}

/** 처음 올린 장면에 진행도만 적용한다. 새 청크나 테마를 싣지 않는다. */
export class ChangeProgress {
	declare private readonly nominal: void;
	constructor(
		readonly target: ReplyTarget,
		readonly revision: UpdateRevision,
		readonly progress: Progress
	) {}
}
