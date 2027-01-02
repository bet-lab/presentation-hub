// 밖에서 받는 함수. 배선이 scene-catalog 의 scanScenes 를 건다. 슬라이스끼리 import하지 않으므로 꼴은 JSON 으로 받는다.
import type { DrawingSignaturesJson, JsonValue } from './generation.values.ts';

export type SceneListJson = {
	scenes: { id: string; root: 'hub' | 'content'; dir: string; entry: 'svelte' | 'module'; preview: string | null }[];
};

export type ListScenesResult = ({ ok: true; list: SceneListJson } | { ok: false; errors: { scene: string | null; message: string }[] }) & {
	skipped: { root: 'hub' | 'content'; path: string; reason: string }[];
};

/** 지금 판의 장면 하나에 주어진 미리보기와 멈춤점을 적용해 덱 검사로 확인한다. */
export type CheckPreview = (
	scene: { id: string; version: number; [key: string]: JsonValue },
	props: JsonValue,
	beats: number[]
) => string | null;

/** 두 장면 뿌리를 훑어 장면 목록을 만든다. 빌더가 요청에서 읽은 뿌리를 넘긴다. */
export type ListScenes = (roots: { hubScenes: string; contentScenes: string }) => Promise<ListScenesResult>;

/**
 * 테마 계약. 이 슬라이스는 scene-kit 을 import하지 않으므로 배선이 scene-kit 의 THEME_CONTRACT, THEME_CONTRACT_DEFAULTS,
 * THEME_FONT_FAMILY_NAMES 를 넘긴다. names 는 테마가 뿌리에서 모두 선언할 이름이고, defaults 는 선언하지 않아도 되는 이름과 그때 채우는 값이다.
 * 장면은 둘 다 부른다. fontFamilies 는 그 가운데 글꼴 가족을 담는 이름이다(테마 정적 검사가 그 값을
 * font-family 값처럼 본다)
 */
export type ThemeContractJson = {
	names: readonly string[];
	defaults: Readonly<Record<string, string>>;
	fontFamilies: readonly string[];
};

/**
 * 그려 보는 검사에 넘기는 세대. generationDir 는 세대 폴더, manifest 는 그 목록(장면의 preview 는 preview.json 의 JSON 값이고
 * 미리보기가 없으면 null), scenes 는 그려 볼 장면의 id 다. 미리보기의 매체는 내용 뿌리(contentRoot)의 매체를 찾는 곳에서 읽고,
 * hubRoot 는 그 가운데 예제 매체가 있는 이 허브 체크아웃이다
 */
export type SceneCheckInputJson = {
	generationDir: string;
	manifest: {
		id: string;
		player: { html: string; js: string; css: string[] };
		scenes: Record<string, { js: string; css: string[]; preview: JsonValue; meta: { [key: string]: JsonValue } }>;
		themes: Record<string, { css: string; fonts: string[] }>;
		/** 그림을 정하는 것의 서명: 묶는 코드(bake), 테마, 플레이어와 장면의 코드. 방금 묶은 세대에만 있다 */
		drawing?: DrawingSignaturesJson & { bake: string; themes: [string, string][] };
	};
	scenes: string[];
	contentRoot: string;
	hubRoot: string;
};

/**
 * 그려 본 결과. failures 는 찾은 것마다 장면, 규칙 이름, 캔버스(캔버스와 무관하면 null), 한국어 글, 남긴 화면의 경로(없으면 null)다.
 * skipped 는 미리보기가 없어 그려 보지 않은 장면이다
 */
export type SceneCheckJson = {
	ok: boolean;
	failures: { scene: string; rule: string; canvas: string | null; message: string; image: string | null }[];
	skipped: string[];
};

/**
 * 세대의 장면을 실제 브라우저에 그려 본다. 배선이 scene-check 의 checkScenes 에 timeline 의 expandDeck, 내용 뿌리를 묶은 media 의
 * 창구(openMediaShelf)의 read, 세대와 캡처 모드를 묶은 이 슬라이스의 playerDocument 를 걸어 넘긴다. 브라우저를 띄우지 못하면 던진다
 */
export type CheckScenes = (o: SceneCheckInputJson) => Promise<SceneCheckJson>;

/**
 * 내용 폴더의 덱이 가리키는 매체 가운데 빠진 것. missing 은 구간이 가리키는 매체마다 덱 id, 구간 id(적지 않았으면 null), 해시,
 * 이 기기에 바이트가 있는가(bytes), 그 내용 폴더에 메타 파일이 있는가(meta)다. derived 는 구간이 가리키는 원본(sha256)의
 * 파생본 가운데 빠진 것이다: 역할(role), 그 파생본의 해시(derived), 그 역할로 쓸 파생본의 바이트가 이 기기에 있는가(bytes),
 * 그 파생본의 메타 파일이 내용 폴더에 있는가(meta). unreadable 은 덱 파일을 읽지 못해 보지 못한 덱의
 * id, decks 와 media 는 본 덱의 수와 가리킨 매체의 수다
 */
export type MediaCheckJson = {
	/** 전체 내용 검사에서 나온 라이브러리와 매체 진단. 장면 전용 검사는 재생 후보만 본다. */
	issues?: { file: string; path: string; rule: string; message: string }[];
	items?: number;
	missing: { deck: string; segment: string | null; skipped?: true; sha256: string; bytes: boolean; meta: boolean }[];
	derived: { deck: string; segment: string | null; skipped?: true; sha256: string; role: string; derived: string; bytes: boolean; meta: boolean }[];
	unreadable: string[];
	decks: number;
	media: number;
};

/**
 * 내용 폴더의 덱이 가리키는 매체가 빠졌는지 본다. 배선이 deck-catalog 의 listDeckMedia 가 모은 참조를 media 의 checkDeckMedia 에
 * 넘겨 건다. hubRoot 는 이 허브 체크아웃이다(매체를 찾는 곳 가운데 예제 매체가 거기 있다). 보지 못하면 던진다
 */
export type CheckMedia = (o: { hubRoot: string; contentRoot: string }) => Promise<MediaCheckJson>;

/**
 * 내용에서 찾은 문제 한 줄. brief 는 실험 밖으로 전해도 되는 글이고, 없으면 line 을 그대로 전한다. deck 은 그 문제가 있는 덱이다.
 * 덱을 읽다가 걸렸는데 어느 덱인지 모르면 null 이고, 덱에 더한 버전과 무관한 문제에는 없다
 */
export type ContentIssueJson = { line: string; brief?: string; deck?: string | null; failure?: { rule: string; slide: number | null; segment?: string } };

/** 커밋에서 읽은 media/meta와 media/derived의 파일 하나 */
export type CommittedMediaJson = { path: string; bytes: Uint8Array; mode: string };

/** 사본에는 Git 정보가 없다. 기기 매체만 원래 저장소의 공용 폴더를 보고 덱·메타·관계는 사본에서 읽는다. */
export type CandidatePorts = {
	/** 저장 화면에는 선택자나 원문이 섞인 진단 대신 검사에 걸린 테마 ID만 전한다. */
	themeFailure?(id: string): void;
	readCheckout(root: string): Promise<{ commonDir: string } | null>;
	listScenes: ListScenes;
	listDecks(contentRoot: string, generation: { manifest: SceneCheckInputJson['manifest'] }): Promise<{
		decks: { id: string; theme: string; missing?: { segment: string; number: number; scene: string }[] }[];
		unreadable: { id: string; errors: { rule: string; path: string; message: string }[] }[];
	}>;
	/** committed를 주면 media/meta와 media/derived를 사본의 폴더 대신 거기서 읽는다. */
	checkMedia(
		roots: { hubRoot: string; contentRoot: string }, commonDir: string, committed?: readonly CommittedMediaJson[]
	): Promise<MediaCheckJson>;
	checkScenes(input: SceneCheckInputJson, commonDir: string): Promise<SceneCheckJson>;
};

/** timeline이 계산한 정지 그림에 필요한 값만 읽는다. at은 초이고 segment는 구간 번호다. */
export type ExpandThumbnail = (deck: JsonValue) => {
	canvas: { w: number; h: number };
	/** 덧씌운 값(type, canvas, adjust)은 적은 덱에만 있다. */
	type?: JsonValue;
	segments: {
		scene: string; sceneVersion: number; seed: number; props: JsonValue; range: [number, number]; continueFrom?: number | null;
		canvas?: JsonValue; adjust?: JsonValue;
	}[];
	stops: { segment: number; progress: number; at: number; pageFrame: { page: number | null; source: string | null; footer?: string } | null }[];
} | { errors: { message: string }[] };
/** 기본 멈춤점을 넣은 한 구간짜리 덱이다. 촬영은 도착 자리에서 한다. */
export type PreviewDeck = (id: string, version: number, preview: JsonValue, beats?: readonly number[] | null) =>
	{ title: string; theme: string; [key: string]: JsonValue };
