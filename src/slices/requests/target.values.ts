/** 덱과 라이브러리의 검사된 한 판에서 요청을 해석할 때 읽는 값만 적는다. */
import type { ItemTarget, ReferenceTarget, SetTarget, ThemeTarget } from './reference.values.ts';

/** 항목에 실제로 속한 조각은 참고 목록이 결정한다. */
export type ReferenceCatalogJson = {
	items: readonly { id: string; pieces: readonly string[] }[];
	sets: readonly string[];
	themes: readonly string[];
};

/** null은 각각 라이브와 라이브러리다. 명시한 이름과 합치지 않는다. */
export type RequestScopeJson = { workspace: string | null; deck: string | null };

/** 덱 목록과 라이브러리는 허브가 같은 작업 공간과 같은 커밋에서 읽는다. */
export type RequestCatalogJson = ReferenceCatalogJson & {
	workspace: string | null;
	decks: readonly {
		id: string;
		canvas: { w: number; h: number };
		segments: readonly { id: string; beats: readonly { at: number }[] }[];
	}[];
	scenes: readonly string[];
	/** 고치는 중이라 읽지 못한 목록이다. 거기서 찾는 대상이 없다고 판정하지 않는다. */
	unread?: readonly ('장면' | '참고')[];
};

/** 허브가 화면 좌표를 논리 캔버스의 왼쪽 위 기준 px로 바꾼 결과다. */
export type RegionJson = { x: number; y: number; w: number; h: number };

/** 코드의 한 줄이다. 파일은 내용 리포 안의 경로이고, hub/ 로 시작하면 허브에 든 장면의 파일이다. */
type LineJson = { file: string; line: number };

/** 물체를 그린 줄이다. 한 줄이 여럿을 그렸으면 of 개 가운데 nth 번째이고, by 는 그 줄을 부른 다른 자리를 안쪽부터 적은 것이다. */
export type CodeJson = LineJson & { nth?: number; of?: number; by?: LineJson[] };

/**
 * 영역 안에서 누른 그림 속 물체다. 이름과 자료는 장면이 붙인 그대로이고, 붙이지 않았으면 이름은 글·사각형 같은 종류다.
 * from 은 이 물체의 값이 덱 파일에 있는 자리다. 구간의 props 에서 시작하는 JSON 포인터로 적는다.
 */
export class PickedObject {
	declare private readonly nominal: void;
	private constructor(
		readonly name: string, readonly id?: string, readonly data?: Readonly<Record<string, string>>, readonly from?: string,
		readonly drawnBy?: CodeJson
	) {}

	/** 이름은 비어 있지 않은 한 줄이다. 물체와 줄이 지금도 그대로인지는 그림을 그려야 알 수 있어 검사하지 않는다. */
	static parse({ name, id, data, from }: { name: string; id?: string; data?: Record<string, string>; from?: string }, drawnBy?: CodeJson): PickedObject | null {
		return name.trim() && name.isWellFormed() && id !== '' ? new PickedObject(name, id, data, from, drawnBy) : null;
	}
}

/** 그릴 수 있는 사각형이다. 어느 캔버스에 들어가는지는 덱을 찾은 뒤 검사한다. */
export class Region {
	declare private readonly nominal: void;
	private constructor(readonly x: number, readonly y: number, readonly w: number, readonly h: number) {}

	/** 음수 원점과 빈 영역은 보정하지 않는다. */
	static parse({ x, y, w, h }: RegionJson): Region | null {
		return [x, y, w, h].every(Number.isFinite) && x >= 0 && y >= 0 && w > 0 && h > 0
			? new Region(x, y, w, h) : null;
	}

	/** 경계에 더한 작은 값이 반올림으로 사라지지 않게 남은 폭과 높이를 비교한다. */
	fits(canvas: { w: number; h: number }): boolean {
		if (canvas.w !== 1280 || (canvas.h !== 720 && canvas.h !== 800)) return false;
		return (this.w === canvas.w ? this.x === 0 : this.w <= canvas.w - this.x)
			&& (this.h === canvas.h ? this.y === 0 : this.h <= canvas.h - this.y);
	}
}

/** 멈춤점은 진행도 범위의 시작보다 뒤에 있다. 구간 도착에는 이 값이 없다. */
export class BeatAt {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	/** 구간별 실제 값과의 대조는 해당 덱을 읽은 다음에 한다. */
	static parse(value: number): BeatAt | null {
		return Number.isFinite(value) && value > 0 && value <= 1 ? new BeatAt(value) : null;
	}
}

/** 요청 글 속의 번호(①)다. 한 글자로 적는 번호가 있는 데까지만 쓴다. */
export class MarkNumber {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	/** 1부터 20까지의 정수다. */
	static parse(value: number): MarkNumber | null {
		return Number.isInteger(value) && value >= 1 && value <= 20 ? new MarkNumber(value) : null;
	}
}

/** 글의 번호 하나가 가리키는 자리다. 물체를 눌러 붙인 번호면 그 물체도 적는다. */
export class Mark {
	declare private readonly nominal: void;
	constructor(readonly number: MarkNumber, readonly region: Region, readonly object?: PickedObject) {}
}

/** 한 요청이 번호로 가리킨 자리들이다. 글에서 지운 번호가 있으면 사이가 빈다. */
export class Marks {
	declare private readonly nominal: void;
	private constructor(readonly rows: readonly Mark[]) {}

	/** 하나 이상이고, 같은 번호 없이 작은 것부터 적는다. */
	static parse(rows: readonly Mark[]): Marks | null {
		const ascending = rows.every(({ number }, i) => i === 0 || rows[i - 1].number.value < number.value);
		return rows.length > 0 && ascending ? new Marks(rows) : null;
	}
}

/** 구간 id는 덱 안의 비어 있지 않은 글이다. 경로에 넣지 않는다. */
export class SegmentTarget {
	declare private readonly nominal: void;
	private constructor(
		readonly segment: string, readonly beat?: BeatAt, readonly region?: Region, readonly object?: PickedObject, readonly marks?: Marks
	) {}

	/** 이름은 덱에 적힌 그대로 둔다. 도착 자리는 beat를 생략한다. 번호로 가리킨 요청에는 영역과 물체를 따로 적지 않는다. */
	static parse({ segment, beat, region, object, marks }: {
		segment: string; beat?: BeatAt; region?: Region; object?: PickedObject; marks?: Marks;
	}): SegmentTarget | null {
		if (!segment.length || !segment.isWellFormed() || (marks && (region || object))) return null;
		return new SegmentTarget(segment, beat, region, object, marks);
	}
}

/** 장면의 변형은 원본과 구별해 그 이름 그대로 찾는다. */
export class SceneTarget {
	declare private readonly nominal: void;
	private constructor(readonly scene: string) {}

	/** 덱에서 사용하는 장면 이름은 변형을 한 번 붙일 수 있다. */
	static parse({ scene }: { scene: string }): SceneTarget | null {
		return /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(scene) ? new SceneTarget(scene) : null;
	}
}

/** 참고 화면 전체다. 아직 모으지 않은 참고처럼 목록에 짚을 것이 없는 부탁을 담는다. 묶음과 항목이 없어도 늘 있다. */
export class LibraryTarget { declare private readonly nominal: void }

/** 파일 한 개는 대상 한 개만 짚는다. */
export type RequestTarget = SegmentTarget | SceneTarget | ReferenceTarget | LibraryTarget;

/** 검사를 마친 한 판의 참고 목록이다. 다른 항목의 조각을 합치지 않는다. */
export class ReferenceList {
	constructor(private readonly source: ReferenceCatalogJson) {}

	/** 없는 항목과 조각이 없는 항목을 구별한다. */
	piecesOf(target: ItemTarget): readonly string[] | undefined {
		return this.source.items.find(({ id }) => id === target.item)?.pieces;
	}

	/** 묶음의 id를 파일 목록과 대조한다. */
	hasSet(target: SetTarget): boolean {
		return this.source.sets.includes(target.set);
	}

	/** 변형의 이름까지 같은 테마를 찾는다. */
	hasTheme(target: ThemeTarget): boolean {
		return this.source.themes.includes(target.theme);
	}
}

/** 현재 작업 공간에서 선택한 한 덱과 해당 공간의 장면만 조회한다. */
export class DeckTargets {
	constructor(
		private readonly deck: RequestCatalogJson['decks'][number],
		private readonly scenes: readonly string[]
	) {}

	/** 이 덱이 아직 사용하지 않은 장면도 선택할 수 있다. */
	hasScene(target: SceneTarget): boolean {
		return this.scenes.includes(target.scene);
	}

	/** 없는 구간과 멈춤점이 없는 구간을 구별한다. */
	beatsOf(target: SegmentTarget): readonly { at: number }[] | undefined {
		return this.deck.segments.find(({ id }) => id === target.segment)?.beats;
	}

	/** 그림의 축소 배율과 관계없이 논리 캔버스를 쓴다. */
	contains(region: Region): boolean {
		return region.fits(this.deck.canvas);
	}
}
