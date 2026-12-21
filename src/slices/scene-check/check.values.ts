// 그려 보는 검사가 다루는 값. 원시값은 parse·of 로만 들어오고, 생성자는 닫혀 있다.

/** parse 가 받지 않은 값. what 은 받지 않은 까닭이다 */
export class InvalidValue {
	declare private readonly nominal: void;
	private constructor(readonly what: string) {}

	static of(what: string): InvalidValue {
		return new InvalidValue(what);
	}
}

/** 장면 id. 세대 목록의 열쇠라 꼴은 세대 빌드가 이미 보았다 */
export class SceneName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): SceneName {
		return new SceneName(raw);
	}
}

/** 테마 id도 세대 목록에서 받는다. 늘 검사하는 기본 테마를 먼저 둔다. */
export class ThemeName {
	declare private readonly nominal: void;
	static readonly DEFAULT = new ThemeName('default');
	private constructor(readonly text: string) {}

	static of(raw: string): ThemeName {
		return raw === ThemeName.DEFAULT.text ? ThemeName.DEFAULT : new ThemeName(raw);
	}
}

/** 사람이 읽는 글 한 토막(실패의 까닭, 넘친 요소의 이름과 자리) */
export class Detail {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): Detail {
		return new Detail(raw);
	}
}

/** 논리 캔버스. 폭은 1280, 높이는 720 이나 800 이다 */
export class Canvas {
	declare private readonly nominal: void;
	/** 덱이 고를 수 있는 두 캔버스. 장면은 둘 다에서 그려 본다 */
	static readonly ALL: readonly Canvas[] = [new Canvas(720), new Canvas(800)];

	readonly width = 1280;
	private constructor(readonly height: 720 | 800) {}

	/** 결과에 적는 이름(1280x720) */
	get label(): string {
		return `${this.width}x${this.height}`;
	}
}

/** 장면 진행도. 0 이상 1 이하다 */
export class Progress {
	declare private readonly nominal: void;
	/** 찍는 세 진행도. 실제 자리 번호는 장면의 기본 멈춤점에 따라 달라진다 */
	static readonly STEPS: readonly Progress[] = [new Progress(0), new Progress(0.5), new Progress(1)];

	private constructor(readonly value: number) {}

	static parse(raw: number): Progress | InvalidValue {
		return raw >= 0 && raw <= 1 ? new Progress(raw) : InvalidValue.of(`진행도는 0 이상 1 이하의 수다: ${raw}`);
	}

	equals(other: Progress): boolean {
		return this.value === other.value;
	}
}

const HEX = /^[0-9a-f]{64}$/;
const REF_PREFIX = 'media:';

/** 매체의 sha256. 64자 소문자 16진수다 */
export class MediaHash {
	declare private readonly nominal: void;
	private constructor(readonly hex: string) {}

	/** 덱과 미리보기가 적는 참조(media:<sha256>) */
	static parseRef(text: string): MediaHash | InvalidValue {
		const hex = text.startsWith(REF_PREFIX) ? text.slice(REF_PREFIX.length) : '';
		return HEX.test(hex) ? new MediaHash(hex) : InvalidValue.of(`매체 참조(media:<sha256 64자>) 꼴이 아니다: ${text}`);
	}

	/** 주소(/media/<sha256>)의 끝 조각 */
	static parseHex(text: string): MediaHash | InvalidValue {
		return HEX.test(text) ? new MediaHash(text) : InvalidValue.of(`sha256 꼴이 아니다: ${text}`);
	}
}

/** 화소의 수 */
export class PixelCount {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static of(raw: number): PixelCount {
		return new PixelCount(raw);
	}

	get none(): boolean {
		return this.value === 0;
	}
}

const CHANNELS = 4;

/** 찍은 화면 하나를 푼 화소. 화소마다 RGBA 네 바이트이고 줄 차례다 */
export class Screen {
	declare private readonly nominal: void;
	private constructor(
		readonly width: number,
		readonly height: number,
		/** 실패한 화면을 PNG 로 남길 때 다시 읽는다 */
		readonly rgba: Uint8Array
	) {}

	static parse(width: number, height: number, rgba: Uint8Array): Screen | InvalidValue {
		if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
			return InvalidValue.of(`화면의 크기가 1 이상의 정수가 아니다: ${width}×${height}`);
		}
		if (rgba.length !== width * height * CHANNELS) {
			return InvalidValue.of(`화면의 바이트 수가 크기와 맞지 않다: ${rgba.length}, ${width}×${height}`);
		}
		return new Screen(width, height, rgba);
	}

	/** 채널(RGBA) 하나라도 다른 화소의 수. 크기가 다른 두 화면은 큰 쪽의 화소가 모두 다른 것으로 센다 */
	differingFrom(other: Screen): PixelCount {
		if (this.width !== other.width || this.height !== other.height) {
			return PixelCount.of(Math.max(this.width * this.height, other.width * other.height));
		}
		let count = 0;
		for (let at = 0; at < this.rgba.length; at += CHANNELS) {
			if (
				this.rgba[at] !== other.rgba[at] ||
				this.rgba[at + 1] !== other.rgba[at + 1] ||
				this.rgba[at + 2] !== other.rgba[at + 2] ||
				this.rgba[at + 3] !== other.rgba[at + 3]
			) {
				count += 1;
			}
		}
		return PixelCount.of(count);
	}
}
