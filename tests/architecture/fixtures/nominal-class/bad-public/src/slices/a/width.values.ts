export class Width {
	constructor(readonly raw: number) {}

	protected double(): number {
		return this.raw * 2;
	}
}
