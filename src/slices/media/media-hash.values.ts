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

/** 매체의 형식 이름. 응답의 content-type 이고 메타 파일의 type 이다 */
export class MediaType {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	// 허브가 받는 형식. 바이트의 머리에서 읽는 판별 표(media-format.wire.ts)가 이 가운데 하나를 고른다
	static readonly PNG = new MediaType('image/png');
	static readonly JPEG = new MediaType('image/jpeg');
	static readonly WEBP = new MediaType('image/webp');
	static readonly AVIF = new MediaType('image/avif');
	static readonly GIF = new MediaType('image/gif');
	static readonly SVG = new MediaType('image/svg+xml');
	static readonly MP4 = new MediaType('video/mp4');
	static readonly WEBM = new MediaType('video/webm');
	static readonly MOV = new MediaType('video/quicktime');

	// 문서 매체는 파일 전체를 검사한 뒤에만 결정한다.
	static readonly PDF = new MediaType('application/pdf');
	static readonly EXTRACTION = new MediaType('application/json');

	static parse(text: string): MediaType | InvalidMediaType {
		return MIME.test(text) ? new MediaType(text) : new InvalidMediaType();
	}
}

/** 허브가 받지 않는 형식의 바이트(판별 표에 없다) */
export class UnsupportedFormat {
	declare private readonly nominal: void;
}
