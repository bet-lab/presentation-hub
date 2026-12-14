import type { Measure } from './measure.values.ts';

export class Box<T> {
	constructor(private readonly value: T) {}
}

export type Amount = Box<Measure<number>>;
export type Sized<T extends Measure<number>> = Box<T>;
