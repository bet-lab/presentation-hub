/** 사람이 쓴 공백은 보존하되 빈 문장은 받지 않는다. */
export class Sentence {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(text: string): Sentence | null {
		return text.trim() ? new Sentence(text) : null;
	}
}
