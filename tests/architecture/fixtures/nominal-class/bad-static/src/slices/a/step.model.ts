export class Next {
	private static readonly tag = 'next';
}

export class Prev {
	private static readonly tag = 'prev';
}

// static 멤버는 인스턴스 타입에 들지 않아 대입된다
export const wrong: Next = new Prev();
