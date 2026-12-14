type Unit = 'px' | '%';

export class Length {
	declare private readonly nominal: void;
	constructor(readonly unit: Unit) {}
}
