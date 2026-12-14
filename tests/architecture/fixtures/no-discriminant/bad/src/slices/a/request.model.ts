export class Request {
	declare private readonly nominal: void;
	readonly status: Open;

	constructor(status: Open) {
		this.status = status;
	}
}

export class Open {
	declare private readonly nominal: void;
}
