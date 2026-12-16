// 매체가 다루는 값. 원시값은 parse 로만 들어오고, 생성자는 닫혀 있다.

/** sha256 꼴이 아닌 글 */
export class InvalidMediaHash {
	declare private readonly nominal: void;
}

const HEX = /^[0-9a-f]{64}$/;

/** 매체의 sha256. 64자 소문자 16진수다(덱의 media:<sha256>, 굽기의 매체 열쇠와 같은 글) */
export class MediaHash {
	declare private readonly nominal: void;
	private constructor(readonly hex: string) {}

	static parse(text: string): MediaHash | InvalidMediaHash {
		return HEX.test(text) ? new MediaHash(text) : new InvalidMediaHash();
	}

	/** 매체 폴더를 나누는 앞 두 자 */
	get head(): string {
		return this.hex.slice(0, 2);
	}
}

/** type/subtype 꼴이 아닌 형식 이름 */
export class InvalidMediaType {
	declare private readonly nominal: void;
}

// 형식 이름은 type/subtype 만 받는다. 매개변수(;)나 줄바꿈이 든 글은 응답 머리에 넣지 않는다
const MIME = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;

/** 매체 메타의 type. 응답의 content-type 이 된다 */
export class MediaType {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(text: string): MediaType | InvalidMediaType {
		return MIME.test(text) ? new MediaType(text) : new InvalidMediaType();
	}
}
