// 굽기가 다루는 값. 원시값은 parse·of 로만 들어오고, 생성자는 닫혀 있다.

/** parse 가 받지 않은 값. what 은 받지 않은 까닭이다 */
export class InvalidValue {
	declare private readonly nominal: void;
	private constructor(readonly what: string) {}

	static of(what: string): InvalidValue {
		return new InvalidValue(what);
	}
}

const HEX = /^[0-9a-f]{64}$/;
const REF_PREFIX = 'media:';

/** 매체의 sha256. 64자 소문자 16진수다 */
export class MediaHash {
	declare private readonly nominal: void;
	private constructor(readonly hex: string) {}

	static parseHex(text: string): MediaHash | InvalidValue {
		return HEX.test(text) ? new MediaHash(text) : InvalidValue.of(`sha256 꼴이 아니다: ${text}`);
	}

	/** 장면과 굽기 요청이 적는 참조(media:<sha256>) */
	static parseRef(text: string): MediaHash | InvalidValue {
		if (!text.startsWith(REF_PREFIX)) return InvalidValue.of(`매체 참조 꼴이 아니다: ${text}`);
		return MediaHash.parseHex(text.slice(REF_PREFIX.length));
	}
}

// 형식 이름은 type/subtype 만 받는다. 매개변수(;)나 따옴표가 든 글은 data URL 과 옆 파일 이름에 들어가지 못한다
const MIME = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;

const EXTENSIONS: Readonly<Record<string, string>> = {
	'video/mp4': 'mp4',
	'video/webm': 'webm',
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/avif': 'avif',
	'image/gif': 'gif',
	'image/svg+xml': 'svg'
};

/** 매체의 형식(MIME) */
export class MediaType {
	declare private readonly nominal: void;
	private constructor(readonly mime: string) {}

	static parse(text: string): MediaType | InvalidValue {
		return MIME.test(text) ? new MediaType(text) : InvalidValue.of(`매체 형식 꼴이 아니다: ${text}`);
	}

	/** 옆 파일의 확장자. 표에 없는 형식은 bin 이다 */
	get extension(): string {
		return EXTENSIONS[this.mime] ?? 'bin';
	}
}

/** 구운 파일을 둘 폴더의 절대 경로. 아직 없거나 비어 있어야 한다 */
export class OutDir {
	declare private readonly nominal: void;
	private constructor(readonly path: string) {}

	static parse(text: string): OutDir | InvalidValue {
		const absolute = text.startsWith('/') || /^[A-Za-z]:[\\/]/.test(text) || text.startsWith('\\\\');
		if (!absolute || text.includes('\0')) return InvalidValue.of('출력 폴더는 절대 경로여야 한다');
		return new OutDir(text);
	}
}

/** HTML 에 넣지 못한 빌드 산출물의 이름(빌드 출력 기준) */
export class AssetName {
	declare private readonly nominal: void;
	private constructor(readonly name: string) {}

	static of(name: string): AssetName {
		return new AssetName(name);
	}
}

/** 굽기 요청에서 꼴이 틀린 칸의 이름(media[0].ref 처럼 적는다) */
export class FieldName {
	declare private readonly nominal: void;
	private constructor(readonly name: string) {}

	static of(name: string): FieldName {
		return new FieldName(name);
	}
}

/** 사람이 읽는 설명. 기기의 절대 경로를 담지 않는다 */
export class Detail {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(text: string): Detail {
		return new Detail(text);
	}
}

/** 빌드 포트가 돌려준 진단 하나. 빌더의 규칙 이름을 그대로 들고, 장면 id 는 글 앞에 붙인다 */
export class BuildDetail {
	declare private readonly nominal: void;
	private constructor(
		readonly rule: string,
		readonly message: string
	) {}

	static of(rule: string, scene: string | null, message: string): BuildDetail {
		return new BuildDetail(rule, scene === null ? message : `${scene}: ${message}`);
	}
}
