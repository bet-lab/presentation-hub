// 테마 계약: 테마가 빠짐없이 정의하고 장면이 참조하는 CSS 변수 이름. 값의 뜻은 Handbook 「테마」에 있다.
// 엔진 화면의 값(--control-*, --progress-*, --z-*, --layout-sidebar-width)과 장면이 --scene-* 로 직접 갖는
// 값(--shadow-*, --blur-glass, --radius-glass)은 넣지 않는다.

/** 글꼴 가족을 담는 이름. 테마 정적 검사가 이 이름의 값을 font-family 값처럼 본다(테마가 싣는 가족과 일반 가족만) */
export const THEME_FONT_FAMILY_NAMES = ['--font-sans', '--font-heading', '--font-mono'] as const;

const FONT_SIZES = [
	'--font-size-xs',
	'--font-size-sm',
	'--font-size-base',
	'--font-size-md',
	'--font-size-lg',
	'--font-size-xl',
	'--font-size-2xl',
	'--font-size-3xl',
	'--font-size-4xl',
	'--font-size-5xl',
	'--font-size-6xl',
	'--font-size-7xl',
	'--font-size-8xl'
] as const;

// 글자 역할의 크기
const FONT_ROLES = ['--font-title-large', '--font-subtitle', '--font-body-small', '--font-number-huge'] as const;

const FONT_WEIGHTS = [
	'--font-weight-light',
	'--font-weight-normal',
	'--font-weight-medium',
	'--font-weight-semibold',
	'--font-weight-bold',
	'--font-weight-extrabold',
	'--font-weight-title',
	'--font-weight-subtitle',
	'--font-weight-body'
] as const;

const LEADINGS = [
	'--leading-none',
	'--leading-tight',
	'--leading-snug',
	'--leading-normal',
	'--leading-relaxed',
	'--leading-loose',
	'--leading-title-hero',
	'--leading-title-content'
] as const;

const TRACKINGS = [
	'--tracking-tight',
	'--tracking-normal',
	'--tracking-wide',
	'--tracking-title-hero',
	'--tracking-title-content'
] as const;

const LISTS = ['--list-line-height', '--list-item-gap'] as const;

/** 색 역할의 이름. color 칸의 값은 이 가운데 하나다. */
export const THEME_COLOR_NAMES = [
	'--color-text-primary',
	'--color-text-secondary',
	'--color-text-muted',
	'--color-slide-bg',
	'--color-surface',
	'--color-border',
	'--color-accent',
	'--color-accent-light',
	'--color-accent-muted',
	'--color-success',
	'--color-success-bg',
	'--color-danger',
	'--color-danger-bg'
] as const;

const SPACINGS = [
	'--spacing-0',
	'--spacing-1',
	'--spacing-2',
	'--spacing-3',
	'--spacing-4',
	'--spacing-5',
	'--spacing-6',
	'--spacing-7',
	'--spacing-8',
	'--spacing-10',
	'--spacing-12',
	'--spacing-14',
	'--spacing-16',
	'--spacing-20',
	'--spacing-24',
	'--spacing-element-gap',
	'--gap-sm',
	'--gap-md',
	'--gap-lg',
	'--gap-xl'
] as const;

const RADII = ['--radius-xs', '--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--radius-full'] as const;

// 길이와 곡선을 함께 적는 값
const TRANSITIONS = ['--transition-fast', '--transition-normal', '--transition-slow'] as const;

// 배치 값: 바깥 여백, 제목 자리, 단, 쪽 번호 줄, 출처 줄
const LAYOUTS = [
	'--layout-margin-top',
	'--layout-margin-bottom',
	'--layout-margin-left',
	'--layout-margin-right',
	'--layout-title-top',
	'--layout-title-align',
	'--layout-title-max-width',
	'--layout-title-gap',
	'--layout-columns',
	'--layout-column-gap',
	'--layout-page-number-align',
	'--layout-page-number-bottom',
	'--layout-page-number-font-size',
	'--layout-page-number-color',
	'--layout-source-align',
	'--layout-source-bottom',
	'--layout-source-font-size',
	'--layout-source-color'
] as const;

// 차트 꼴: 축과 격자, 계열 색의 차례, 강조 계열, 눈금·라벨 글자, 숫자 글꼴 특성
const CHARTS = [
	'--chart-axis-color',
	'--chart-axis-width',
	'--chart-grid-color',
	'--chart-grid-width',
	'--chart-series-1',
	'--chart-series-2',
	'--chart-series-3',
	'--chart-series-4',
	'--chart-series-5',
	'--chart-series-6',
	'--chart-highlight-color',
	'--chart-tick-font-size',
	'--chart-tick-color',
	'--chart-label-font-size',
	'--chart-label-color',
	'--chart-font-variant-numeric'
] as const;

/** 테마가 정의해야 하는 변수 이름 전부(120개). 차례는 갈래의 차례다. */
export const THEME_CONTRACT: readonly string[] = [
	...THEME_FONT_FAMILY_NAMES,
	...FONT_SIZES,
	...FONT_ROLES,
	...FONT_WEIGHTS,
	...LEADINGS,
	...TRACKINGS,
	...LISTS,
	...THEME_COLOR_NAMES,
	...SPACINGS,
	...RADII,
	...TRANSITIONS,
	...LAYOUTS,
	...CHARTS
];
