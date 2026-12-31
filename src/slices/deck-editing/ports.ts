// 현재 세대의 장면 메타. 계약 시험이 scene-kit과 stage-build의 출력을 나란히 확인한다.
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

/** 허브가 받는 매체의 형식. 서버가 저장할 때 쓰는 것과 같은 목록과 판별을 배선이 넣는다 */
export type MediaFormats = {
	/** 형식 이름(image/png 등) */
	types: readonly string[];
	/** 파일의 바이트에서 읽은 형식. 받지 않는 형식이면 null이다 */
	typeOf(bytes: Uint8Array): string | null;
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
	/** 막지 않고 알리기만 하는 글 */
	warning(deck: DeckLanguage | undefined, theme: LanguageTheme): string;
	/** 언어를 정하지 않은 덱에 적을 제안 */
	suggestion(texts: readonly string[]): string;
};
