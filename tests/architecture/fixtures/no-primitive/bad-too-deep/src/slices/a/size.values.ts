export class Size {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: number): Size | null {
		return raw >= 0 ? new Size(raw) : null;
	}
}
