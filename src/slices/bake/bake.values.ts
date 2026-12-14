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

/**
 * 해시마다 값 하나를 두는 표. 따로 읽은 같은 sha256 도 한 칸이고, 칸은 처음 넣은 차례를 지킨다.
 * 해시를 글로 견주는 일은 이 안에서만 한다.
 */
export class MediaHashTable<T> {
	declare private readonly nominal: void;
	private readonly cells = new Map<string, { readonly hash: MediaHash; readonly value: T }>();

	get(hash: MediaHash): T | undefined {
		return this.cells.get(hash.hex)?.value;
	}

	/** 이미 있는 칸이면 차례와 처음 넣은 해시는 그대로 두고 값만 바꾼다 */
	set(hash: MediaHash, value: T): void {
		this.cells.set(hash.hex, { hash: this.cells.get(hash.hex)?.hash ?? hash, value });
	}

	/** 처음 넣은 차례의 해시와 값 */
	entries(): (readonly [MediaHash, T])[] {
		return [...this.cells.values()].map((cell) => [cell.hash, cell.value] as const);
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

/** 영상(video/…). HTML 안에 넣을 때 inlineVideo 가 넣는 법을 정한다 */
export class VideoFamily {
	declare private readonly nominal: void;
}

/** 영상이 아닌 매체(그림 등). HTML 안에 넣으면 늘 data URL 이다 */
export class OtherFamily {
	declare private readonly nominal: void;
}

export type MediaFamily = VideoFamily | OtherFamily;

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

	/** 영상인지. 읽은 형식이 video/ 로 시작하면 영상이다 */
	get family(): MediaFamily {
		return this.mime.startsWith('video/') ? new VideoFamily() : new OtherFamily();
	}
}

/** 구운 파일을 둘 폴더의 절대 경로. 아직 없거나 비어 있어야 한다 */
export class OutDir {
	declare private readonly nominal: void;
	private constructor(readonly path: string) {}

	/**
	 * 절대 경로인지는 굽는 기기의 규칙(isAbsolute)으로 본다. POSIX 에서 C:\… 는 상대 경로이므로 받지 않는다.
	 * 받으면 작업 폴더 아래에 그 이름의 폴더가 생긴다.
	 */
	static parse(text: string, isAbsolute: (path: string) => boolean): OutDir | InvalidValue {
		if (text.includes('\0') || !isAbsolute(text)) return InvalidValue.of('출력 폴더는 이 기기의 절대 경로여야 한다');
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
