import type { Slide } from './slide.model.ts';

export class Deck {
	declare private readonly nominal: void;
	constructor(
		readonly tags: readonly string[],
		readonly bySlide: Record<string, Slide>,
		readonly widths: Map<Slide, number>,
		readonly seen: Set<boolean>
	) {}
}
