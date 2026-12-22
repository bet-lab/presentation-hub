/** 세대 빌드와 참조 글이 받는 폴더 이름이다. 변형은 한 번만 붙일 수 있다. */
export class ThemeId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(value: unknown): ThemeId | null {
		return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(value)
			? new ThemeId(value) : null;
	}

	path(): string {
		return `themes/${this.text}/theme.json`;
	}
}

export class ItemId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(value: string): ItemId | null {
		return /^(?:site|deck|effect|asset|taste)-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? new ItemId(value) : null;
	}

	derived(): boolean {
		return this.text.startsWith('taste-') || this.text.startsWith('asset-');
	}
}

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class SetId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(value: string): SetId | null {
		return slug.test(value) ? new SetId(value) : null;
	}
}

export class DeckId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(value: string): DeckId | null {
		return slug.test(value) ? new DeckId(value) : null;
	}
}

/** 버린 줄에는 이 값을 만들지 않는다. */
export class RuleText {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(text: string): RuleText | null {
		return text.isWellFormed() && text.trim() ? new RuleText(text) : null;
	}
}

/** file은 내용 루트부터의 경로이고 path는 그 파일 안의 JSON 포인터다. */
export type ThemeIssue = { file: string; path: string; rule: string; message: string };

export function issue(file: string, path: string, rule: string, message: string): ThemeIssue {
	return { file, path, rule, message };
}

export type ThemeReasons = { v: 1; like: string[]; dislike: string[] };
