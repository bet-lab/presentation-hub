/** 글에서 바로 읽거나 요청 파일에서 읽어도 같은 대상 값이 된다. */
import type { Focus } from './target.values.ts';

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const itemName = /^(?:site|deck|effect|asset|taste)-[a-z0-9]+(?:-[a-z0-9]+)*$/;
// 덱과 세대 목록은 테마의 변형 이름(brand--dark)도 허용한다.
const themeName = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

/** 항목과 그 안의 조각이다. 그림의 위치는 요청에만 있고 참조 글에는 없다. */
export class ItemTarget {
	declare private readonly nominal: void;
	private constructor(readonly item: string, readonly piece?: string, readonly focus?: Focus) {}

	/** 사진·문서의 영역은 원본 크기에 대한 비율로 받는다. */
	static parse({ item, piece, focus }: { item: string; piece?: string; focus?: Focus }): ItemTarget | null {
		if (!itemName.test(item) || (piece !== undefined && !slug.test(piece)) || (focus && !focus.relative())) return null;
		return new ItemTarget(item, piece, focus);
	}
}

export class SetTarget {
	declare private readonly nominal: void;
	private constructor(readonly set: string) {}

	static parse({ set }: { set: string }): SetTarget | null {
		return slug.test(set) ? new SetTarget(set) : null;
	}
}

/** 테마의 견본은 고칠 곳을 설명할 뿐 수정 대상은 테마 자체다. */
export class ThemeTarget {
	declare private readonly nominal: void;
	private constructor(readonly theme: string, readonly focus?: Focus) {}

	/** 견본에 표시한 자리는 논리 캔버스로만 받는다. */
	static parse({ theme, focus }: { theme: string; focus?: Focus }): ThemeTarget | null {
		return themeName.test(theme) && !focus?.relative() ? new ThemeTarget(theme, focus) : null;
	}
}

export type ReferenceTarget = ItemTarget | SetTarget | ThemeTarget;
