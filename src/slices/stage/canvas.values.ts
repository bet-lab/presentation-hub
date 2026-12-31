// 무대의 값. 논리 캔버스와 화면 크기, 맞춘 배율과 자리, 매체 참조다.
import { InvalidValue } from './scene-input.values.ts';

// ---------- 캔버스와 배율 ----------

export class InvalidCanvas {
	declare private readonly nominal: void;
}

/** 논리 캔버스. 폭 1280, 높이 720 또는 800 이다. 장면은 이 px 로 그린다. */
export class LogicalCanvas {
	declare private readonly nominal: void;
	private constructor(
		readonly width: 1280,
		readonly height: 720 | 800
	) {}

	static parse(width: unknown, height: unknown): LogicalCanvas | InvalidCanvas {
		if (width !== 1280 || (height !== 720 && height !== 800)) return new InvalidCanvas();
		return new LogicalCanvas(width, height);
	}

	is(other: LogicalCanvas): boolean {
		return this.height === other.height;
	}
}

export class InvalidViewSize {
	declare private readonly nominal: void;
}

/** 무대를 띄운 창의 크기(CSS px). 양의 유한수다. */
export class ViewSize {
	declare private readonly nominal: void;
	private constructor(
		readonly width: number,
		readonly height: number
	) {}

	static parse(width: number, height: number): ViewSize | InvalidViewSize {
		const ok = (n: number): boolean => Number.isFinite(n) && n > 0;
		return ok(width) && ok(height) ? new ViewSize(width, height) : new InvalidViewSize();
	}
}

export class InvalidPixelRatio {
	declare private readonly nominal: void;
}

/** 무대를 띄운 창의 기기 픽셀 비율(CSS px 1 에 드는 기기 픽셀 수, devicePixelRatio). 양의 유한수다. */
export class PixelRatio {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(value: number): PixelRatio | InvalidPixelRatio {
		return Number.isFinite(value) && value > 0 ? new PixelRatio(value) : new InvalidPixelRatio();
	}

	/** 창이 비율을 알려 주지 않을 때 쓰는 CSS px 그대로의 격자 */
	static one(): PixelRatio {
		return new PixelRatio(1);
	}
}

/** 논리 캔버스 1px 이 화면에서 차지하는 CSS px */
export class Scale {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	/** 맞추는 계산이 낸 값만 받는다 */
	static of(value: number): Scale {
		return new Scale(value);
	}
}

/** 줄인 캔버스의 왼쪽 위가 화면에서 놓이는 자리(CSS px) */
export class Offset {
	declare private readonly nominal: void;
	private constructor(
		readonly x: number,
		readonly y: number
	) {}

	static of(x: number, y: number): Offset {
		return new Offset(x, y);
	}
}

export class Fit {
	declare private readonly nominal: void;
	constructor(
		readonly scale: Scale,
		readonly offset: Offset
	) {}
}

/** 덱 캔버스 위의 한 점(캔버스 px) */
export class CanvasPoint {
	declare private readonly nominal: void;
	private constructor(
		readonly x: number,
		readonly y: number
	) {}

	static of(x: number, y: number): CanvasPoint {
		return new CanvasPoint(x, y);
	}
}

/** 덱 캔버스 위에 두른 네모(캔버스 px). 비율과 크기는 정하지 않는다 */
export class CanvasBox {
	declare private readonly nominal: void;
	private constructor(
		readonly x: number,
		readonly y: number,
		readonly w: number,
		readonly h: number
	) {}

	static of(x: number, y: number, w: number, h: number): CanvasBox {
		return new CanvasBox(x, y, w, h);
	}

	get center(): CanvasPoint {
		return CanvasPoint.of(this.x + this.w / 2, this.y + this.h / 2);
	}
}

/** 확대해 보는 영역(덱 캔버스 px). 캔버스와 같은 비율로 캔버스 안에 든다 */
export class ZoomRegion {
	declare private readonly nominal: void;
	private constructor(
		readonly x: number,
		readonly y: number,
		readonly w: number,
		readonly h: number
	) {}

	/** 가운데가 center 이고 배율이 zoom 인 영역. 가장자리에서는 캔버스 안으로 민다 */
	static around(center: CanvasPoint, zoom: Scale, canvas: LogicalCanvas): ZoomRegion {
		const [w, h] = [canvas.width / zoom.value, canvas.height / zoom.value];
		const slide = (at: number, size: number, full: number): number => Math.max(0, Math.min(full - size, at - size / 2));
		return new ZoomRegion(slide(center.x, w, canvas.width), slide(center.y, h, canvas.height), w, h);
	}

	get center(): CanvasPoint {
		return CanvasPoint.of(this.x + this.w / 2, this.y + this.h / 2);
	}
}

// ---------- 매체 ----------

const MEDIA_REF = /^media:([0-9a-f]{64})$/;
const MEDIA_HEX = /^[0-9a-f]{64}$/;

/** 매체의 sha256(소문자 16진수 64자). 장면은 media:<sha256> 꼴로 가리킨다. */
export class MediaHash {
	declare private readonly nominal: void;
	private constructor(readonly hex: string) {}

	static parseRef(raw: string): MediaHash | InvalidValue {
		const hex = MEDIA_REF.exec(raw)?.[1];
		return hex === undefined ? new InvalidValue() : new MediaHash(hex);
	}

	/** 해시만 적은 글(부트 값의 파생본 표) */
	static parse(raw: unknown): MediaHash | InvalidValue {
		return typeof raw === 'string' && MEDIA_HEX.test(raw) ? new MediaHash(raw) : new InvalidValue();
	}

	/** 이 매체를 가리키는 참조(media:<sha256>) */
	get ref(): string {
		return `media:${this.hex}`;
	}

	equals(other: MediaHash): boolean {
		return this.hex === other.hex;
	}
}
