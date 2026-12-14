export class SceneIdRejected {
	declare private readonly nominal: void;
	constructor(readonly raw: string) {}
}

export class SceneId {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	static parse(raw: string): SceneId | SceneIdRejected {
		return /^[a-z][a-z0-9-]*$/.test(raw) ? new SceneId(raw) : new SceneIdRejected(raw);
	}
}

export class StopIndex {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: number): StopIndex | null {
		return Number.isInteger(raw) && raw >= 0 ? new StopIndex(raw) : null;
	}

	next(): StopIndex {
		return new StopIndex(this.value + 1);
	}
}
