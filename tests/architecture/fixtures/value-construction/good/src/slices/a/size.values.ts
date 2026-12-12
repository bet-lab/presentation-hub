export class Width {
	declare private readonly nominal: void;
	constructor(readonly raw: number) {}
}

export class Size {
	declare private readonly nominal: void;
	constructor(
		readonly width: Width,
		readonly height: Width
	) {}
}

export const square = (side: number) => new Size(new Width(side), new Width(side));
