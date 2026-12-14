import type { Size } from './size.values.ts';

export class Framed {
	declare private readonly nominal: void;
	constructor(readonly size: Size) {}
}
