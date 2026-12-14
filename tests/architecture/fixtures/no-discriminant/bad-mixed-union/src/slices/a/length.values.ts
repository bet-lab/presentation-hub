export class Length {
	declare private readonly nominal: void;
	readonly amount: number;
	readonly unit: 'px' | '%';

	constructor(amount: number, unit: 'px' | '%') {
		this.amount = amount;
		this.unit = unit;
	}
}
