export interface Rejected {
	readonly reason: Reason;
}
export class Reason {
	declare private readonly nominal: void;
}
