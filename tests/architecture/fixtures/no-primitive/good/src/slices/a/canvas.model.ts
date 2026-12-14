import type { Tag, Width } from './width.values.ts';

export class Canvas {
	declare private readonly nominal: void;
	constructor(
		readonly width: Width,
		readonly tags: readonly Tag[],
		readonly byTag: ReadonlyMap<Tag, Width>
	) {}

	widen(by: Width): Canvas {
		return new Canvas(by, this.tags, this.byTag);
	}
}
