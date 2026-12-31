// 덱을 열기 전의 폴더 이름 검사와 파일을 읽은 뒤의 본문 검사를 배선에서 받는다.
import type { DeckIssueJson, JsonObject, JsonValue } from './deck.values.ts';

export type CheckDeckId = (id: string) => DeckIssueJson | null;
export type OpenDeckJson = { ok: true; deck: DeckJson; warnings: DeckIssueJson[]; sourceIndices?: number[]; sourceStops?: number[] } | { ok: false; errors: DeckIssueJson[] };
export type DeckReader = {
	deckIdIssue: CheckDeckId;
	openDeckText: (source: { id: string; text: string }) => OpenDeckJson;
};

/** 장면이 선언한 칸. 적지 않은 열쇠는 빠지지 않고 null·false 로 채워져 있다 */
export type FieldJson =
	| { kind: 'text'; label: string; description: string | null; emphasis?: true }
	| { kind: 'media'; label: string; description: string | null; pixels: boolean }
	| { kind: 'list'; description: string | null; item: FieldJson }
	| { kind: 'beat'; label: string; description: string | null }
	| { kind: 'variant'; label: string; description: string | null; tag: string; cases: Record<string, Record<string, FieldJson>> }
	| {
		kind: 'number'; label: string; description: string | null; unit: string | null;
		min: number | null; max: number | null; step: number | null;
	}
	| { kind: 'boolean'; label: string; description: string | null }
	| { kind: 'color'; label: string; description: string | null; options: string[] }
	| { kind: 'select'; label: string; description: string | null; options: string[] };

/** 장면 메타 하나. fields 의 열쇠 차례는 선언한 차례다 */
export type SceneMetaJson = {
	id: string;
	version: number;
	name: string;
	kind: 'continuous' | 'slide';
	fields: Record<string, FieldJson>;
	anchors: string[];
	beats: number[] | null;
	beatDur: number;
	continuable: boolean;
	variantOf: string | null;
};

/** 한 세대의 장면 메타 전부. id 순이다 */
export type SceneMetaListJson = { scenes: SceneMetaJson[] };

/** 멈춤점. at 은 진행도, dur·auto 는 ms 다 */
export type BeatJson = { at: number; dur?: number; ease?: string; auto?: number; notes?: string };

/**
 * 들어오는 전환. 알려진 종류(cut, fade, crossfade, push, zoom, morph, continue)는 아래 열쇠만 갖는다.
 * 이 허브가 모르는 종류는 적힌 열쇠를 모두 그대로 둔다.
 */
export type TransitionJson = {
	kind: string;
	dur?: number;
	ease?: string;
	params?: JsonObject;
	[key: string]: JsonValue | undefined;
};

/** 글꼴과 굵기. font 는 역할(heading, sans, mono)이거나 덱의 테마가 싣는 가족 이름(테마 id 없이)이다 */
export type FontChoiceJson = { font?: string; weight?: number };

/** 덱 전체 글자. scale 은 테마의 글자 크기 단계에 곱하고, title·body 는 제목과 본문의 글꼴·굵기를 바꾼다 */
export type DeckTypeJson = { scale?: number; title?: FontChoiceJson; body?: FontChoiceJson };

/** 구간을 만든 비율. 덱과 다르면 만든 모양을 줄여 가운데에 놓고, fit 이 redraw 면 덱의 비율로 다시 그린다 */
export type SegmentCanvasJson = { w: 1280; h: 720 | 800; fit?: 'redraw' };

/**
 * 요소 하나에 덧씌운 값. at 은 props 에서 시작하는 JSON 포인터(칸의 자리)나 장면 안의 자식 차례(1/2/3)이고, text·tag·of 는 그 요소를
 * 다시 찾을 때 견주는 값이다. size·move·width 는 장면이 받는 캔버스의 px 이다
 */
export type AdjustJson = {
	at: string;
	text?: string;
	tag?: string;
	of?: number;
	font?: string;
	size?: number;
	weight?: number;
	align?: 'left' | 'center' | 'right';
	move?: [number, number];
	width?: number;
	cols?: [number, number];
	swap?: true;
};

/** 구간의 모습. 버전마다 다른 것이고, 구간의 id·part·section·skip은 버전이 함께 쓴다 */
export type LookJson = {
	/** 장면 id. `<장면>@<커밋>` 은 그 커밋의 장면 코드로 그린다는 뜻이다 */
	scene: string;
	sceneVersion: number;
	seed: number;
	props: JsonObject;
	range?: [number, number];
	beats: BeatJson[];
	enter?: TransitionJson;
	notes?: string;
	/** 출처 줄. 쪽 틀이 이 구간의 화면 아래에 적는다 */
	source?: string;
	/** 이 구간에서 쪽 틀을 끈다. 켜는 것은 덱의 pageFrame 이라 false 만 적는다 */
	pageFrame?: false;
	canvas?: SegmentCanvasJson;
	adjust?: AdjustJson[];
	links?: (Pick<AdjustJson, 'at' | 'text' | 'tag' | 'of'> & { to?: { segment: string } | { url: string } })[];
	marks?: { at: string; text: string; nth?: number; bold?: true; accent?: true }[];
};

/** 버전의 이름표. made 는 만든 날(YYYY-MM-DD), pair 가 같은 다른 구간의 버전은 함께 쓴다 */
export type TakeLabelJson = { id: string; name: string; made?: string; why?: string; pair?: string };
/** 쓰는 버전. 모습은 구간 자신이 갖고 여기에는 자리만 둔다 */
export type UsedTakeJson = TakeLabelJson & { use: true };
/** 쓰지 않는 버전. at 은 이 모습을 남길 때 장면 코드가 있던 커밋이고, 장면 이름이 커밋에 묶이지 않았을 때만 적는다 */
export type KeptTakeJson = TakeLabelJson & LookJson & { at?: string; use?: never };
/** 화면에서는 「버전」이라고 부른다 */
export type TakeJson = UsedTakeJson | KeptTakeJson;

/**
 * takes 는 둘 이상이고 그 가운데 하나만 쓴다. part 가 있는 구간에는 두지 않는다.
 * take 는 takes 가 없는 구간이 쓰는 버전의 id 다. 적지 않으면 구간의 id 가 곧 그 id 다
 */
export type SegmentJson = LookJson & { id: string; part?: string; section?: string; skip?: true; take?: string; takes?: TakeJson[] };

/** 덱 파일 하나(decks/<id>/deck.json). 지금 판이다 */
export type DeckJson = {
	v: 1;
	id: string;
	title: string;
	canvas: { w: 1280; h: 720 | 800 };
	theme: string;
	derivedFrom?: string;
	/** 쪽 틀. true 면 구간마다 쪽 번호(구간 차례)와 출처 줄을 그린다. 적지 않으면 그리지 않는다 */
	pageFrame?: boolean;
	type?: DeckTypeJson;
	language?: 'ko' | 'en' | 'mixed';
	sections?: { id: string; name: string }[];
	runs?: { id: string; name: string; segments: string[] }[];
	footer?: { text?: string; date?: string };
	firstPage?: number;
	segments: SegmentJson[];
};

export type DeckLanguage = 'ko' | 'en' | 'mixed';
type LanguageTheme = { id: string; name: string; status?: string; languages?: ('ko' | 'en')[] | undefined };

/** 덱의 언어와 테마의 지원 언어를 견주는 규칙. 테마 쪽의 것을 배선이 넣는다. 덱이나 테마의 언어를 모르면 막지도 알리지도 않는다 */
export type ThemeLanguages = {
	choices: readonly { readonly id: DeckLanguage; readonly name: string }[];
	/** 테마를 고르는 줄에서 이름 뒤에 적을 말 */
	note(deck: DeckLanguage | undefined, languages: LanguageTheme['languages']): string;
	/** 테마를 늘어놓을 차례. 작을수록 덱의 언어에 맞고, 덱의 언어를 모르면 모두 같다 */
	rank(deck: DeckLanguage | undefined, languages: LanguageTheme['languages']): number;
	/** 새로 적용할 수 없는 까닭과 쓸 수 있는 테마. 적용할 수 있으면 빈 글이다 */
	refusal(deck: DeckLanguage | undefined, theme: LanguageTheme, themes: readonly LanguageTheme[]): string;
	/** 막지 않고 알리기만 하는 글. 맞거나 어느 한쪽의 언어를 모르면 빈 글이다 */
	warning(deck: DeckLanguage | undefined, theme: LanguageTheme): string;
};

/** 편집기의 id 검사와 조건부 생성을 목록에서 사용한다. */
export type DeckCreation = {
	workspace?: string;
	languages: ThemeLanguages;
	deckIdIssue: CheckDeckId;
	createDeckFile(input: {
		id: string;
		workspace?: string;
		source: { deck: DeckJson } | { from: string; etag: string; title: string } | { final: string; title: string };
	}): Promise<{ ok: true; etag: string } | { ok: false; message: string }>;
	openEditor(id: string): Promise<void>;
	/** 다른 화면에 있을 때 만들기 창을 다시 열 목록이다. */
	openList(): Promise<void>;
};

/** 덱의 폴더와 파일, 주소에 쓰는 이름을 바꾼다. 라이브에만 있다. */
export type DeckRenaming = {
	renameDeckFile(input: { id: string; to: string; etag: string }): Promise<{ ok: true; etag: string } | { ok: false; message: string }>;
};

/**
 * 목록에서 덱을 지우고 되돌린다. latest는 지운 덱의 목록에서 고른 것이라, 그 커밋이 아직 마지막 삭제일 때만 되돌린다는 뜻이다. 아니면 changed를
 * 준다. openList는 다른 화면에 있을 때 목록을 연다.
 */
export type DeckRemoval = {
	deleteDeckFile(input: { id: string; workspace?: string; etag: string }): Promise<
		{ ok: true; commit: string } | { ok: false; message: string }
	>;
	restoreDeckFile(input: { id: string; workspace?: string; commit: string; latest?: true }): Promise<
		{ ok: true; etag: string } | { ok: false; message: string; changed?: true }
	>;
	openList(): Promise<void>;
};
