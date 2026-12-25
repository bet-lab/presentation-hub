// 덱 목록 화면의 보기 상태 값(허브 화면 계획 6.1절). 목록의 꼴과 거르개의 글이다. 정본은 주소의 ? 뒤이고, 화면은 이 값을
// 따로 들고 있지 않고 주소에서 읽을 때마다 짓는다.

/** 목록의 꼴을 담는 보기 상태의 이름 */
export const FORM_VIEW = 'view';
/** 거르개의 글을 담는 보기 상태의 이름 */
export const QUERY_VIEW = 'q';
/** 새 덱 창을 열라는 표시. 허브 틀의 명령 팔레트가 이 이름으로 이 화면을 연다. 창을 열면 주소에서 지운다 */
export const NEW_VIEW = 'new';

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

/** 거르개의 글. 제목과 id 를 대소문자 가리지 않고, 앞뒤 공백을 떼고 거른다 */
export class DeckQuery {
	declare private readonly nominal: void;
	private constructor(private readonly typed: string) {}

	/** 주소의 값. 없으면 빈 글이다 */
	static of(raw: string | null): DeckQuery {
		return new DeckQuery(raw ?? '');
	}

	/** 친 그대로의 글. 입력 칸에 돌려준다 */
	get text(): string {
		return this.typed;
	}

	private get needle(): string {
		return this.typed.trim().toLowerCase();
	}

	/** 거르는 중이다. 공백만 있으면 거르지 않는다 */
	get active(): boolean {
		return this.needle !== '';
	}

	/** fields 가운데 하나라도 거르개의 글을 담는다. 거르지 않을 때는 늘 맞는다 */
	hits(...fields: string[]): boolean {
		const needle = this.needle;
		return needle === '' || fields.some((field) => field.toLowerCase().includes(needle));
	}
}
