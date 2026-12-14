export class DeckId {
	readonly #raw: string;
	static readonly empty = 0;

	constructor(raw: string) {
		this.#raw = raw;
	}

	text(): string {
		return this.#raw;
	}
}

export class SlideId {
	private readonly raw: string;

	constructor(raw: string) {
		this.raw = raw;
	}

	text(): string {
		return this.raw;
	}
}

export class Scale {
	constructor(private readonly raw: number) {}

	times(by: number): number {
		return this.raw * by;
	}
}
