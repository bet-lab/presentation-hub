// 값. 장면 미리보기를 그릴 테마와 화면비를 주소의 글에서 고른다. 고르지 않았거나 모르는 값이면 넣을 덱의 것이고, 덱도 없으면 기본값이다.

/** 테마를 고르지 않았을 때 장면에 거는 테마. 허브가 갖고 모든 세대에 실리는 기본 테마다 */
export const DEFAULT_THEME = 'default';

/** 고를 화면비와 그 논리 캔버스 */
export const CANVASES = {
	'16:9': { width: 1280, height: 720 },
	'16:10': { width: 1280, height: 800 }
} as const;
export type Ratio = keyof typeof CANVASES;
export const RATIOS: readonly Ratio[] = ['16:9', '16:10'];

/** 고른 테마와 화면비를 담는 보기 상태(주소의 ? 뒤)의 이름 */
export const THEME_VIEW = 'theme';
export const RATIO_VIEW = 'ratio';

/** 테마의 id 로 찾는 표. 값은 보지 않는다 */
export type ThemeTable = Readonly<Record<string, unknown>>;

export const chosenRatio = (wanted: string | null, deck: Ratio = '16:9'): Ratio => RATIOS.find((ratio) => ratio === wanted) ?? deck;

export const chosenTheme = (themes: ThemeTable, wanted: string | null, deck = DEFAULT_THEME): string =>
	[wanted ?? deck, deck].find((id) => Object.hasOwn(themes, id)) ?? DEFAULT_THEME;

/** 덱의 논리 캔버스에 맞는 화면비 */
export const ratioOf = (canvas: { w: number; h: number }): Ratio =>
	RATIOS.find((ratio) => CANVASES[ratio].width * canvas.h === CANVASES[ratio].height * canvas.w) ?? '16:9';
