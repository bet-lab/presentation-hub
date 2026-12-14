import { SceneId } from './scene-id.values.ts';

export class Mounted {
	declare private readonly nominal: void;
	constructor(readonly id: SceneId) {}
}
