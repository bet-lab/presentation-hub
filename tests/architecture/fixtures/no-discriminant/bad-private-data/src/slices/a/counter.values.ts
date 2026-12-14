export class Counter {
	private readonly count: number;
	readonly on: boolean;

	constructor(count: number, on: boolean) {
		this.count = count;
		this.on = on;
	}

	next(): number {
		return this.count + 1;
	}
}
