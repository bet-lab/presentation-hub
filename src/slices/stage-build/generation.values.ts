// 세대 빌드가 다루는 값. 원시값은 parse·of 로만 들어오고, 생성자는 닫혀 있다.

// ---------- 세대 id 와 감시가 함께 보는 경로 ----------

/** 허브 src/scenes */
export class HubScenes {
	declare private readonly nominal: void;
}

/** 내용 뿌리의 scenes */
export class ContentScenes {
	declare private readonly nominal: void;
}

/** 허브 src/themes */
export class HubThemes {
	declare private readonly nominal: void;
}

/** 내용 뿌리의 themes */
export class ContentThemes {
	declare private readonly nominal: void;
}

/** 내용 뿌리의 package.json 과 잠금 파일 */
export class ContentPackage {
	declare private readonly nominal: void;
}

export type TrackedRoot = HubScenes | ContentScenes | HubThemes | ContentThemes | ContentPackage;

/**
 * 내용 뿌리의 패키지 파일 하나. 어떤 파일이 있고 세대 id 와 설치 해시 가운데 어디에 드는지는 여기 한 곳에 둔다.
 * 세대 id 와 설치 해시는 서로 다른 목록이다.
 */
export class ContentPackageFile {
	declare private readonly nominal: void;
	/** 내용 패키지의 선언 */
	static readonly MANIFEST = new ContentPackageFile('package.json');
	/** 내용 패키지의 잠금 파일 */
	static readonly LOCKFILE = new ContentPackageFile('pnpm-lock.yaml');
	/** 세대 id 에 드는 파일. package.json 은 들지 않는다(설치 해시가 본다) */
	static readonly GENERATION_INPUTS: readonly ContentPackageFile[] = [ContentPackageFile.LOCKFILE];
	/** 설치 해시에 드는 파일. 이 차례대로 해시에 넣고, 바뀌면 잠금 파일대로 다시 설치한다 */
	static readonly INSTALL_INPUTS: readonly ContentPackageFile[] = [ContentPackageFile.MANIFEST, ContentPackageFile.LOCKFILE];
	/** 감시가 보는 파일. 세대 id 나 설치 해시에 드는 것이다 */
	static readonly WATCHED: readonly ContentPackageFile[] = [
		...new Set([...ContentPackageFile.GENERATION_INPUTS, ...ContentPackageFile.INSTALL_INPUTS])
	];

	private constructor(
		/** 내용 뿌리 기준의 파일 이름 */
		readonly name: string
	) {}
}

// 운영체제 파일, 편집기 임시 파일, 설치 폴더는 세대에 넣지 않는다
const isSkipped = (segment: string): boolean => segment.startsWith('.') || segment === 'node_modules';

/**
 * 세대 id 에 드는 경로. 장면·테마 뿌리(뿌리 폴더 그 자체도)와 그 아래 파일, 내용의 package.json·잠금 파일이다.
 * 감시도 이 parser 로 다시 빌드할지 정한다. 그래서 둘이 보는 범위가 어긋나지 않는다.
 */
export class TrackedPath {
	declare private readonly nominal: void;
	private constructor(
		readonly root: TrackedRoot,
		// 그 뿌리 기준의 상대 경로. 뿌리 그 자체는 빈 글이다
		readonly path: string
	) {}

	/** relative 는 허브 src/ 나 내용 뿌리 기준의 상대 경로다. 세대에 들지 않는 경로는 null 이다. */
	static parse(base: 'hub-src' | 'content', relative: string): TrackedPath | null {
		const segments = relative.split(/[/\\]/).filter((s) => s !== '');
		if (relative.startsWith('/') || /^[A-Za-z]:/.test(relative)) return null;
		if (segments.length === 0 || segments.some((s) => s === '..' || isSkipped(s))) return null;
		const [head, ...rest] = segments;
		const below = rest.join('/');
		if (base === 'content' && segments.length === 1 && ContentPackageFile.WATCHED.some((file) => file.name === head)) {
			return new TrackedPath(new ContentPackage(), head ?? '');
		}
		if (head === 'scenes') return new TrackedPath(base === 'content' ? new ContentScenes() : new HubScenes(), below);
		// 테마의 출처와 판정은 빌드 입력이 아니다. 스냅샷을 만들 때도 이 파일(또는 이 파일을 가리키는 링크)을 읽지 않는다.
		if (head === 'themes' && !rest.includes('theme.json')) {
			return new TrackedPath(base === 'content' ? new ContentThemes() : new HubThemes(), below);
		}
		return null;
	}
}

// ---------- 세대 ----------

export class InvalidGenerationId {
	declare private readonly nominal: void;
}

const GENERATION_ID = /^[0-9a-f]{16}$/;

/** 세대 id. 소스를 합친 sha256 의 앞 16자다. */
export class GenerationId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: string): GenerationId | InvalidGenerationId {
		return GENERATION_ID.test(raw) ? new GenerationId(raw) : new InvalidGenerationId();
	}
}

export class InvalidPath {
	declare private readonly nominal: void;
}

// 절대 경로만 받는다. 유닉스 `/…`, 윈도 `C:\…`·`\\…`.
const isAbsolutePath = (raw: string): boolean => /^(?:[A-Za-z]:)?[/\\]/.test(raw);

const trimEnd = (raw: string): string => (raw.length > 1 ? raw.replace(/[/\\]+$/, '') : raw);

/** 파일 시스템의 실제 경로(절대) */
export class FsPath {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: string): FsPath | InvalidPath {
		return isAbsolutePath(raw) ? new FsPath(trimEnd(raw)) : new InvalidPath();
	}

	/** dir 아래의 경로인가. 같은 경로는 안으로 보지 않는다. */
	isInside(dir: FsPath): boolean {
		const sep = dir.text.includes('\\') && !dir.text.includes('/') ? '\\' : '/';
		return this.text.startsWith(dir.text + sep);
	}

	/** dir 아래이고, dir 에서 이 경로까지의 마디에 . 으로 시작하는 것이나 node_modules 가 있다. 세대 id 가 보지 않는 자리다. */
	isSkippedBelow(dir: FsPath): boolean {
		if (!this.isInside(dir)) return false;
		return this.text
			.slice(dir.text.length + 1)
			.split(/[/\\]/)
			.some(isSkipped);
	}
}

/** JSON 으로 옮길 수 있는 값 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/**
 * 세대 폴더의 manifest.json 꼴. 경로는 세대 폴더 기준의 상대 경로다.
 * meta 는 장면 메타(장면 선언에서 JSON 으로 옮긴 부분)다. 여기서는 JSON 객체로만 다루고,
 * 그 꼴은 경계(generation.wire.ts 의 SceneMetaJson)가 읽고 쓸 때 본다.
 */
export type RenderSignatures = { player: string; bake: string; scenes: [string, string][]; themes: [string, string][] };

/**
 * 묶기 전의 코드로 만든 플레이어와 장면의 서명. 다른 장면을 고쳐 공용 청크가 달라져도 그대로라, 그려 보는 검사가 통과한 그림을 가릴 때 쓴다.
 * 세대의 id에 들지 않는 package.json까지 보므로 세대 목록에는 적지 않는다. 적으면 id가 같은 세대의 파일이 서로 달라, 반영이 캐시에 있는
 * 세대와 견주다 거절한다.
 */
export type DrawingSignaturesJson = { player: string; scenes: [string, string][] };

export type ManifestJson = {
	/** 감시 경로의 해시와 그 파일 또는 폴더의 모듈에 닿는 장면들. */
	sceneInputs?: [string, string[]][];
	/** 두 장면 뿌리에서 바로 시작하는 glob의 사용자. 빈 목록과 기록이 없는 옛 세대를 구별한다. */
	sceneRootGlobs?: { 'hub-src': string[]; content: string[] };
	/** 빌더가 만든 세대만 가진다. 장면 검사처럼 직접 조립한 문서에는 필요 없다. */
	signatures?: RenderSignatures;
	id: string;
	player: { html: string; js: string; css: string[] };
	scenes: Record<string, { js: string; css: string[]; preview: unknown; meta: { [key: string]: JsonValue } }>;
	/** css 는 테마 CSS 한 파일, fonts 는 그 CSS 의 @font-face 가 부르는 글꼴 파일. 둘 다 themes/<id>/ 아래에 있다 */
	themes: Record<string, { css: string; fonts: string[] }>;
	/** 세대를 지을 때 넣으려 한 커밋에 묶은 장면의 열쇠(pinKeys). 세대 id 에 들어 있고, 같은 id 의 세대를 다시 지을 때 그대로 넘긴다 */
	pins?: string[];
	/** 커밋에 묶은 장면(`<장면>@<커밋>`) 가운데 이 허브에서 짓지 못한 것과 그 까닭. 지은 것은 scenes 에 그 이름으로 있다 */
	failedPins?: { name: string; message: string; against?: string }[];
	/** 함께 지어 보니 지금 장면과 쓴 파일이 모두 같아 scenes 에 싣지 않은 것. 지금 장면으로 그린다 */
	samePins?: string[];
};

/**
 * 테마 정적 검사에 걸린 것 하나(theme-check.wire.ts 가 만든다). 걸린 테마는 세대에 넣지 않고, 빌드는 성공으로 둔 채
 * 빌드 결과에 이것을 싣는다. rule 은 theme-* 이름이고 message 는 걸린 줄 번호와 글을 담은 한국어다.
 */
export type ThemeErrorJson = { theme: string; rule: string; message: string };

/** 방금 묶은 세대의 그림 서명 */
export class DrawingSignatures {
	declare private readonly nominal: void;
	private constructor(readonly json: DrawingSignaturesJson) {}

	static of(json: DrawingSignaturesJson): DrawingSignatures {
		return new DrawingSignatures(json);
	}
}

/** 다 만든 세대의 목록 */
export class Manifest {
	declare private readonly nominal: void;
	private constructor(readonly json: ManifestJson) {}

	static of(json: ManifestJson): Manifest {
		return new Manifest(json);
	}
}

// ---------- 장면과 import ----------

/** 장면 id. 목록이 이미 꼴을 본 폴더 이름이므로 여기서는 글로만 다룬다. */
export class SceneName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): SceneName {
		return new SceneName(raw);
	}
}

const HUB_PACKAGES = ['svelte', '@presentation-hub/scene-kit'];

/** 장면 파일이 적은 import 이름 */
export class ImportSpec {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): ImportSpec {
		return new ImportSpec(raw);
	}

	/** 맨 이름(패키지 이름)이면 그 패키지 이름. 아니면 null. Vite 가 맨 이름으로 보는 꼴과 같다. */
	private packageName(): string | null {
		if (!/^(?![a-zA-Z]:)[\w@](?!.*:\/\/)/.test(this.text) || this.text.includes(':')) return null;
		const parts = this.text.split('/');
		return this.text.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? null);
	}

	isBare(): boolean {
		return this.packageName() !== null;
	}

	/** 맨 이름이고 그 패키지 이름이 names 가운데 있다 */
	isDeclaredIn(names: readonly PackageName[]): boolean {
		const name = this.packageName();
		return name !== null && names.some((declared) => declared.text === name);
	}

	/** svelte 와 scene-kit(하위 경로 포함)은 허브의 것 하나로 푼다 */
	isHubPackage(): boolean {
		return HUB_PACKAGES.includes(this.packageName() ?? '');
	}

	/** 패키지 이름 뒤의 경로에 . 이나 .. 마디가 있다. 그 패키지 밖으로 풀릴 수 있다. */
	hasDotSegments(): boolean {
		const name = this.packageName();
		if (name === null) return false;
		return this.text
			.slice(name.length)
			.split('/')
			.some((s) => s === '.' || s === '..');
	}

	/** SvelteKit 별칭($app·$lib·$env)과 package.json imports(#) 는 허브 안의 이름이다 */
	isHubInternalName(): boolean {
		return this.text.startsWith('$') || this.text.startsWith('#');
	}

	/** 네트워크 주소와 data: 주소. 장면은 실행 중에 바깥을 부르지 않는다. */
	isUrl(): boolean {
		return /^[a-zA-Z][\w+.-]*:\/\//.test(this.text) || this.text.startsWith('data:');
	}
}

/** 금지한 API 를 쓴 파일. 오류 응답에서는 콘텐츠나 허브 뿌리 기준으로 보인다. */
export class SourcePath {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): SourcePath {
		return new SourcePath(raw);
	}
}

/** 금지한 시계·난수 API 의 이름 */
export class ApiName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): ApiName {
		return new ApiName(raw);
	}
}

export class PackageName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): PackageName {
		return new PackageName(raw);
	}
}

export class ThemeName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): ThemeName {
		return new ThemeName(raw);
	}
}

/** 덱 id. 검사가 이미 폴더 이름으로 읽은 것이므로 여기서는 글로만 다룬다. */
export class DeckName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): DeckName {
		return new DeckName(raw);
	}
}

/** 설치·컴파일·목록이 실패한 까닭의 글 */
export class Detail {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(raw: string): Detail {
		return new Detail(raw);
	}
}
