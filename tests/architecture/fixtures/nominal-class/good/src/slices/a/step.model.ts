export class Next {
	declare private readonly nominal: void;
}

export class Prev {
	declare private readonly nominal: void;
}

// 구조가 같아도 서로 대입되지 않는다
export const wrong: Next = new Prev(); // TS2322
