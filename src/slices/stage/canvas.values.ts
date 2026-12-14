// 무대의 값. 논리 캔버스와 화면 크기, 맞춘 배율과 자리, load 메시지가 싣는 값, 매체 참조다.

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

// ---------- load 메시지의 값 ----------

/** load 의 칸 하나를 읽지 못했다. 어느 칸인지는 읽는 쪽(message.wire.ts)이 안다. */
export class InvalidValue {
	declare private readonly nominal: void;
}

/** 허브 화면이 load 를 보낼 때마다 올리는 번호. 0 이상의 정수다. */
export class LoadSeq {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): LoadSeq | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? new LoadSeq(raw) : new InvalidValue();
	}

	isAfter(other: LoadSeq): boolean {
		return this.value > other.value;
	}
}

// 설계 6.3절의 장면 id. `--` 뒤는 변형이다
const SCENE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

export class SceneName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SceneName | InvalidValue {
		return typeof raw === 'string' && SCENE_ID.test(raw) ? new SceneName(raw) : new InvalidValue();
	}
}

// 세대의 파일 주소: /g/<세대 id>/<세대 폴더 안의 경로>
const GENERATION_PATH = /^\/g\/[0-9a-f]{16}\/[^?#]+$/;

/**
 * 장면 청크와 스타일의 주소. 플레이어 문서와 출처가 같고 경로가 /g/<세대 id>/ 아래인 것만 받는다.
 * 상대 주소는 플레이어 문서의 주소 기준으로 푼다. 쿼리와 조각은 받지 않는다.
 */
export class ChunkUrl {
	declare private readonly nominal: void;
	private constructor(readonly href: string) {}

	static parse(raw: unknown, base: string): ChunkUrl | InvalidValue {
		if (typeof raw !== 'string' || raw === '') return new InvalidValue();
		let url: URL;
		let origin: string;
		try {
			url = new URL(raw, base);
			origin = new URL(base).origin;
		} catch {
			return new InvalidValue();
		}
		if (url.origin !== origin || url.search !== '' || url.hash !== '') return new InvalidValue();
		if (!GENERATION_PATH.test(url.pathname) || url.pathname.split('/').includes('..')) return new InvalidValue();
		return new ChunkUrl(url.href);
	}
}

const finite = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw);

/** 장면 안에서 지난 정도. 0 에서 1 까지다. */
export class Progress {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Progress | InvalidValue {
		return finite(raw) && raw >= 0 && raw <= 1 ? new Progress(raw) : new InvalidValue();
	}
}

/** 장면이 시작한 뒤 흐른 초 */
export class SceneTime {
	declare private readonly nominal: void;
	private constructor(readonly seconds: number) {}

	static parse(raw: unknown): SceneTime | InvalidValue {
		return finite(raw) && raw >= 0 ? new SceneTime(raw) : new InvalidValue();
	}
}

/**
 * 장면이 난수 대신 쓰는 씨앗. 0 이상 2**32-1 이하의 정수다.
 * scene-kit 의 seededRandom 이 받는 범위와 같다. 그 밖의 씨앗은 장면에 닿기 전에 여기서 거절한다.
 */
export class Seed {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): Seed | InvalidValue {
		return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 0xffffffff
			? new Seed(raw)
			: new InvalidValue();
	}
}

const PHASES = ['entering', 'active', 'leaving', 'idle'] as const;
type PhaseName = (typeof PHASES)[number];
const isPhase = (raw: unknown): raw is PhaseName => PHASES.some((p) => p === raw);

export class Phase {
	declare private readonly nominal: void;
	private constructor(readonly name: PhaseName) {}

	static parse(raw: unknown): Phase | InvalidValue {
		return isPhase(raw) ? new Phase(raw) : new InvalidValue();
	}
}

const MODES = ['present', 'edit', 'capture'] as const;
type ModeName = (typeof MODES)[number];
const isMode = (raw: unknown): raw is ModeName => MODES.some((m) => m === raw);

export class Mode {
	declare private readonly nominal: void;
	private constructor(readonly name: ModeName) {}

	static parse(raw: unknown): Mode | InvalidValue {
		return isMode(raw) ? new Mode(raw) : new InvalidValue();
	}
}

/**
 * 장면의 props. 무엇이 들었는지는 장면의 칸 선언이 정하고, 맞는지는 덱을 읽는 쪽이 본다(2단계).
 * 여기서는 배열이 아닌 객체인지만 본다.
 */
export class SceneProps {
	declare private readonly nominal: void;
	private constructor(readonly entries: Readonly<Record<string, unknown>>) {}

	static parse(raw: unknown): SceneProps | InvalidValue {
		if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return new InvalidValue();
		return new SceneProps({ ...raw });
	}
}

/** 거절이 가리키는 load 의 칸 이름(scene.js, input.canvas …) */
export class FieldName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(text: string): FieldName {
		return new FieldName(text);
	}
}

// ---------- 매체 ----------

const MEDIA_REF = /^media:([0-9a-f]{64})$/;

/** 매체의 sha256(소문자 16진수 64자). 장면은 media:<sha256> 꼴로 가리킨다. */
export class MediaHash {
	declare private readonly nominal: void;
	private constructor(readonly hex: string) {}

	static parseRef(raw: string): MediaHash | InvalidValue {
		const hex = MEDIA_REF.exec(raw)?.[1];
		return hex === undefined ? new InvalidValue() : new MediaHash(hex);
	}
}
