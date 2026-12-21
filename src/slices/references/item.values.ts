/** 항목 경로, 조각과 까닭은 파일에서 읽은 표기 그대로 비교한다. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME = /^(site|deck|effect|asset|taste)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** 종류가 들어 있는 파일 이름이다. 경로 조각을 고쳐서 다른 파일로 읽지 않는다. */
export class ItemId {
	declare private readonly nominal: void;
	/** parse가 접두사와 이름을 함께 확인했다. */
	private constructor(readonly text: string) {}

	/** 원래 이름에서 한 글자라도 경로 구분자나 빈 덩어리이면 거절한다. */
	static parse(raw: unknown): ItemId | null {
		return typeof raw === 'string' && NAME.test(raw) ? new ItemId(raw) : null;
	}

	/** 상대 경로를 외부에서 받지 않고 항목 id로만 만든다. */
	path(): string {
		return `library/items/${this.text}.json`;
	}

	/** 가공한 항목은 다시 원본으로 가리킬 수 없다. */
	isOriginal(): boolean {
		return !this.text.startsWith('taste-') && !this.text.startsWith('asset-');
	}
}

/** 덱의 잰 값과 실제 쪽, 캔버스의 template에 붙는 이름. */
export class PieceId {
	declare private readonly nominal: void;
	/** 이름 문법을 확인했거나 정해진 덱 조각을 만든 경우만 받는다. */
	private constructor(readonly text: string) {}

	static readonly deck = [new PieceId('palette'), new PieceId('type'), new PieceId('layout'), new PieceId('chart')] as const;

	/** id가 참조 글의 한 조각으로 왕복할 때만 받는다. */
	static parse(raw: unknown): PieceId | null {
		return typeof raw === 'string' && SLUG.test(raw) ? new PieceId(raw) : null;
	}

	/** 배열에서 실제로 읽은 쪽의 0부터 센 위치를 파일의 1부터 센 쪽 번호로 바꾼다. */
	static page(index: number): PieceId {
		if (!Number.isSafeInteger(index + 1) || index < 0) throw new Error('쪽의 배열 위치가 잘못됐다');
		return new PieceId(`page-${index + 1}`);
	}
}

/** 사람이 선택하는 까닭 하나. 공백을 고쳐서 목록의 다른 낱말로 바꾸지 않는다. */
export class ReasonWord {
	declare private readonly nominal: void;
	/** parse에서 낱말을 확인했다. */
	private constructor(readonly text: string) {}

	/** 앞뒤 공백도 없는 낱말만 판정과 까닭 목록에 쓴다. */
	static parse(raw: unknown): ReasonWord | null {
		return typeof raw === 'string' && raw.length > 0 && raw.trim() === raw && raw.isWellFormed() ? new ReasonWord(raw) : null;
	}
}

/** 한 판에서 유효한 원본만 색인한다. 가공 항목이 목록에 섞여도 원본으로 인정하지 않는다. */
export class OriginalIds {
	declare private readonly nominal: void;
	private readonly names = new Set<string>();

	/** 파일 목록을 모두 읽은 뒤 만들므로 인덱스가 파일의 열거 순서와 무관하다. */
	constructor(ids: readonly string[]) {
		for (const id of ids) {
			if (ItemId.parse(id)?.isOriginal()) this.names.add(id);
		}
	}

	/** 접두사까지 같은 원본인지 본다. */
	has(id: ItemId): boolean {
		return this.names.has(id.text);
	}
}
