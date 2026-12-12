export class SceneId {
	private constructor(readonly value: string) {}

	static parse(raw: string): SceneId {
		return new SceneId(raw);
	}
}

export class DeckId {
	private constructor(readonly value: string) {}

	static parse(raw: string): DeckId {
		return new DeckId(raw);
	}
}

// 비공개 생성자는 정적 쪽만 바꾸므로 대입된다
export const wrong: SceneId = DeckId.parse('x');
