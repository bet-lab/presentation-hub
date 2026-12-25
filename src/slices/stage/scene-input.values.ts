// 무대의 값. load 메시지가 싣는 값과 장면에 넘기는 입력의 값이다.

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

	/** 부트 값의 덱에 붙이는 번호. 발표·캡처 문서는 부모 창의 메시지를 받지 않아 덱이 이것 하나다 */
	static boot(): LoadSeq {
		return new LoadSeq(0);
	}
}

// 설계 6.3절의 장면 id. `--` 뒤는 변형이고 `@` 뒤는 장면 코드가 있던 커밋이다
export const SCENE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?(?:@[0-9a-f]{40})?$/;

export class SceneName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SceneName | InvalidValue {
		return typeof raw === 'string' && SCENE_ID.test(raw) ? new SceneName(raw) : new InvalidValue();
	}

	is(other: SceneName): boolean {
		return this.text === other.text;
	}
}

/** 장면의 판(defineScene 의 version)과, 구간을 만든 장면 판(덱의 sceneVersion). 1 이상의 정수다 */
export class SceneVersion {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): SceneVersion | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 1 ? new SceneVersion(raw) : new InvalidValue();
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

	/** 장면이 다 들어와 화면에 선 상태. 멈춰 선 기준 화면이 이것이다 */
	static active(): Phase {
		return new Phase('active');
	}

	/** 전환으로 들어오는 구간 */
	static entering(): Phase {
		return new Phase('entering');
	}

	/** 전환으로 나가는 구간 */
	static leaving(): Phase {
		return new Phase('leaving');
	}

	/** 화면에 보이지 않게 미리 띄워 둔 구간(앞 구간, 다음 구간) */
	static idle(): Phase {
		return new Phase('idle');
	}

	is(other: Phase): boolean {
		return this.name === other.name;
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

	/** 허브 화면(편집기, 장면 목록)에 넣은 플레이어가 그리는 화면 */
	static edit(): Mode {
		return new Mode('edit');
	}

	/** 발표 주소로 연 발표 화면 */
	static present(): Mode {
		return new Mode('present');
	}

	/** 화면을 찍으려고 연 캡처 화면 */
	static capture(): Mode {
		return new Mode('capture');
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

/** 한 번 올린 장면 안에서 1부터 증가한다. 새 장면을 올리는 번호와 섞지 않는다. */
export class UpdateRevision {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	/** 안전한 양의 정수만 갱신 번호로 받는다. */
	static parse(raw: unknown): UpdateRevision | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 ? new UpdateRevision(raw) : new InvalidValue();
	}

	/** 아직 갱신하지 않았거나 앞선 번호보다 큰 경우만 받는다. */
	follows(previous: UpdateRevision | null): boolean {
		return previous === null || this.value > previous.value;
	}
}
