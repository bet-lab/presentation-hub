export class Amount {
	declare private readonly nominal: void;
	constructor(
		readonly value: number,
		readonly exact: boolean
	) {}
}
