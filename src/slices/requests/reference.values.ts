/** 글에서 바로 읽거나 요청 파일에서 읽어도 같은 대상 값이 된다. */
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const itemName = /^(?:site|deck|effect|asset|taste)-[a-z0-9]+(?:-[a-z0-9]+)*$/;
// 덱과 세대 목록은 테마의 변형 이름(brand--dark)도 허용한다.
const themeName = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

export class ItemTarget {
	declare private readonly nominal: void;
	private constructor(readonly item: string, readonly piece?: string) {}

	static parse({ item, piece }: { item: string; piece?: string }): ItemTarget | null {
		if (!itemName.test(item) || (piece !== undefined && !slug.test(piece))) return null;
		return new ItemTarget(item, piece);
	}
}

export class SetTarget {
	declare private readonly nominal: void;
	private constructor(readonly set: string) {}

	static parse({ set }: { set: string }): SetTarget | null {
		return slug.test(set) ? new SetTarget(set) : null;
	}
}

export class ThemeTarget {
	declare private readonly nominal: void;
	private constructor(readonly theme: string) {}

	static parse({ theme }: { theme: string }): ThemeTarget | null {
		return themeName.test(theme) ? new ThemeTarget(theme) : null;
	}
}

export type ReferenceTarget = ItemTarget | SetTarget | ThemeTarget;
