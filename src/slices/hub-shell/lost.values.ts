// 열지 못한 화면이 말할 것. 오류의 영어 글과 서버의 예외는 싣지 않고, 무엇이 없는지와 할 수 있는 일을 고른다.

/** 없는 주소 */
export class MissingPage {
	declare private readonly nominal: void;
}

/** 없는 실험. 이름은 화면에 적어도 되는 것일 때만 있다 */
export class MissingExperiment {
	declare private readonly nominal: void;
	constructor(readonly name: string | null) {}
}

/** 없는 덱의 편집 주소. 실험의 주소면 그 실험의 이름이 있다 */
export class MissingDeck {
	declare private readonly nominal: void;
	constructor(readonly workspace: string | null) {}
}

/** 있지만 지금 읽지 못한 화면. 다시 불러오면 될 수 있다. detail 은 허브가 적은 이유이고 없으면 빈 글이다 */
export class UnreadPage {
	declare private readonly nominal: void;
	constructor(readonly detail: string) {}
}

/** 주소에 적힌 이름은 누구나 지어 보낼 수 있다. 실험의 이름이 될 수 있는 것만 화면에 옮긴다 */
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** name 은 화면이 이미 연 실험의 이름이고, 라이브면 없다 */
export const missingDeck = (name: string | undefined) => new MissingDeck(name ?? null);

export function lostOf(o: { httpStatus: number; route: string | null; name: string | undefined; message: string }): MissingPage | MissingExperiment | UnreadPage {
	if (o.httpStatus !== 404) return new UnreadPage(o.httpStatus === 503 ? o.message : '');
	if (o.name === undefined || !o.route?.includes('/w/[name]')) return new MissingPage();
	return new MissingExperiment(o.name.length <= 64 && NAME.test(o.name) ? o.name : null);
}
