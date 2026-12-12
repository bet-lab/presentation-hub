import type { Length, Visible } from './flags.values.ts';

export class Shown {
	declare private readonly nominal: void;
	constructor(
		readonly width: Length,
		readonly visible: Visible
	) {}
}

export class Hidden {
	declare private readonly nominal: void;
}

export type Step = Shown | Hidden;
