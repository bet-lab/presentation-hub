import type { SceneId, StopIndex } from './scene-id.values.ts';

export class Holding {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneId,
		readonly at: StopIndex
	) {}
}

export class Advancing {
	declare private readonly nominal: void;
	constructor(
		readonly scene: SceneId,
		readonly from: StopIndex,
		readonly to: StopIndex
	) {}
}

export class Finished {
	declare private readonly nominal: void;
	constructor(readonly scene: SceneId) {}
}

export type Step = Holding | Advancing | Finished;
