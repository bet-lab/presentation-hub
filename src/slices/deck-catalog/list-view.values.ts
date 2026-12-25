// 덱 목록 화면의 보기 상태 값(허브 화면 계획 6.1절). 목록의 꼴과 거르개의 글, 표의 차례다. 정본은 주소의 ? 뒤이고, 화면은 이 값을
// 따로 들고 있지 않고 주소에서 읽을 때마다 짓는다.

/** 목록의 꼴을 담는 보기 상태의 이름 */
export const FORM_VIEW = 'view';
/** 거르개의 글을 담는 보기 상태의 이름 */
export const QUERY_VIEW = 'q';
/** 새 덱 창을 열라는 표시. 허브 틀의 명령 팔레트가 이 이름으로 이 화면을 연다. 창을 열면 주소에서 지운다 */
export const NEW_VIEW = 'new';
/** 표의 차례를 담는 보기 상태의 이름 */
export const SORT_VIEW = 'sort';
/** 마지막으로 고른 꼴을 담는 쿠키의 이름 */
export const FORM_COOKIE = 'deck_view';

/** 목록의 꼴. 카드 격자가 기본이고 표로 바꿔 볼 수 있다 */
export class ListForm {
	declare private readonly nominal: void;
	private constructor(readonly name: 'grid' | 'table') {}

	static readonly GRID = new ListForm('grid');
	static readonly TABLE = new ListForm('table');

	/** 주소의 값. 없거나 모르는 값이면 카드 격자다 */
	static of(raw: string | null): ListForm {
		return raw === ListForm.TABLE.name ? ListForm.TABLE : ListForm.GRID;
	}

	/** 주소에 둘 값. 카드 격자는 기본이라 주소에서 지운다(null) */
	get search(): string | null {
		return this === ListForm.TABLE ? this.name : null;
	}
}

/**
 * 검색의 글. 띄어 쓴 낱말이 제목과 id 어디에든 모두 있으면 맞는다. 낱말의 차례와 대소문자는 가리지 않는다. 큰따옴표로 감싸면 id 가 그 글과
 * 똑같은 덱의 것만 남긴다
 */
export class DeckQuery {
	declare private readonly nominal: void;
	private constructor(private readonly typed: string) {}

	/** 주소의 값. 없으면 빈 글이다 */
	static of(raw: string | null): DeckQuery {
		return new DeckQuery(raw ?? '');
	}

	/** 덱 하나의 것만 남기는 거르개의 글 */
	static ofDeck(id: string): string {
		return `"${id}"`;
	}

	/** 친 그대로의 글. 입력 칸에 돌려준다 */
	get text(): string {
		return this.typed;
	}

	private get words(): string[] {
		return this.typed.toLowerCase().split(/\s+/).filter((word) => word !== '');
	}

	/** 거르는 중이다. 공백만 있으면 거르지 않는다 */
	get active(): boolean {
		return this.words.length > 0;
	}

	/** 낱말마다 id 나 texts 가운데 하나는 그 낱말을 담는다. 감싼 글이면 id 가 그것과 똑같다. 거르지 않을 때는 늘 맞는다 */
	hits(id: string, ...texts: string[]): boolean {
		const exact = /^"(.+)"$/.exec(this.typed.trim().toLowerCase())?.[1];
		if (exact !== undefined) return id.toLowerCase() === exact;
		const fields = [id, ...texts].map((text) => text.toLowerCase());
		return this.words.every((word) => fields.some((field) => field.includes(word)));
	}
}

/** 차례를 매길 수 있는 열 */
export type SortColumn = 'title' | 'id' | 'canvas' | 'theme' | 'edited' | 'segments' | 'warnings';
/** 주소에 적는 차례. 큰 값부터면 앞에 - 를 붙인다 */
type SortKey = SortColumn | `-${SortColumn}`;

/** 머리를 처음 눌렀을 때의 차례와 그 반대쪽. 때와 수는 큰 값부터 본다 */
const KEYS: ReadonlyMap<SortColumn, readonly [SortKey, SortKey]> = new Map<SortColumn, [SortKey, SortKey]>([
	['title', ['title', '-title']], ['id', ['id', '-id']], ['canvas', ['canvas', '-canvas']], ['theme', ['theme', '-theme']],
	['edited', ['-edited', 'edited']], ['segments', ['-segments', 'segments']], ['warnings', ['-warnings', 'warnings']]
]);

/** 덱의 차례. 최근에 고친 덱부터가 기본이고, 표의 머리를 눌러 바꾼다 */
export class DeckSort {
	declare private readonly nominal: void;
	private constructor(private readonly key: SortKey) {}

	static readonly RECENT = new DeckSort('-edited');

	/** 주소의 값. 없거나 모르는 값이면 최근에 고친 차례다 */
	static of(raw: string | null): DeckSort {
		const key = [...KEYS.values()].flat().find((one) => one === raw);
		return key === undefined || key === DeckSort.RECENT.key ? DeckSort.RECENT : new DeckSort(key);
	}

	/** 주소에 둘 값. 기본 차례는 주소에서 지운다(null) */
	get search(): string | null {
		return this === DeckSort.RECENT ? null : this.key;
	}

	/** 큰 값부터 놓는다 */
	get descending(): boolean {
		return this.key.startsWith('-');
	}

	/** 이 열의 차례다 */
	by(column: SortColumn): boolean {
		return KEYS.get(column)?.includes(this.key) ?? false;
	}

	/** 그 열의 머리를 누른 뒤의 차례. 먼저 볼 쪽, 반대쪽, 기본 차례로 돈다 */
	pressed(column: SortColumn): DeckSort {
		const [first, other] = KEYS.get(column) ?? [];
		if (!this.by(column)) return DeckSort.of(first ?? null);
		return DeckSort.of(this.key === first ? other ?? null : null);
	}
}

/** 「3일 전」처럼 지난 시간을 가장 큰 단위 하나로 적는다. 앞선 시계로 저장한 덱은 방금 고친 것으로 적는다 */
export function agoText(at: number, now: number): string {
	const minutes = Math.floor((now - at) / 60_000);
	const hours = Math.floor(minutes / 60);
	const days = Math.floor(hours / 24);
	if (minutes < 1) return '방금';
	if (hours < 1) return `${minutes}분 전`;
	if (days < 1) return `${hours}시간 전`;
	if (days < 7) return `${days}일 전`;
	if (days < 30) return `${Math.floor(days / 7)}주 전`;
	// 360일부터 364일까지도 열두 달이 아니라 한 해가 차기 전으로 적는다
	if (days < 365) return `${Math.min(11, Math.floor(days / 30))}개월 전`;
	return `${Math.floor(days / 365)}년 전`;
}
