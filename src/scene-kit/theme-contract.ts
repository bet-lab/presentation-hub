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

/**
 * 테마가 정하지 않아도 되는 이름과, 정하지 않았을 때 쓰는 값. 장면은 계약 이름처럼 부른다. 세대 빌드가 테마에 없는 이름만 이 값으로 채우므로,
 * 이름을 더해도 기존 테마가 무대에서 빠지지 않는다. 값은 THEME_CONTRACT 나 이 목록의 이름만 부른다.
 *
 * 그래프 글자의 강약은 축 이름, 눈금, 범례의 차례이고, 굵기가 아니라 크기와 색으로 가른다. 축 이름과 눈금의 크기와 색은
 * THEME_CONTRACT 의 --chart-label-* 와 --chart-tick-* 가 정한다
 */
export const THEME_CONTRACT_DEFAULTS: Readonly<Record<string, string>> = {
	// 배치에는 쓰지 않는다. 부제 아래에 이만큼 자리가 남았는지 덱 검사에서 본다
	'--layout-title-clearance': '16px',
	'--chart-label-font-weight': 'var(--font-weight-normal)',
	'--chart-tick-font-weight': 'var(--font-weight-normal)',
	// 범례. 눈금보다 2px 작다. 16px 아래로는 줄이지 않고, 눈금이 그보다 작으면 눈금과 같다
	'--chart-legend-font-size': 'max(var(--chart-tick-font-size) - 2px, min(16px, var(--chart-tick-font-size)))',
	'--chart-legend-font-weight': 'var(--font-weight-normal)',
	'--chart-legend-color': 'var(--chart-tick-color)',
	// 점과 선 끝에 붙는 이름
	'--chart-name-font-size': 'var(--chart-legend-font-size)',
	'--chart-name-font-weight': 'var(--chart-legend-font-weight)',
	'--chart-name-color': 'var(--chart-legend-color)',
	// 막대 끝이나 범례 옆에 적는 값
	'--chart-value-font-size': 'var(--chart-label-font-size)',
	'--chart-value-font-weight': 'var(--font-weight-normal)',
	'--chart-value-color': 'var(--chart-label-color)',
	// 그래프가 말하려는 값
	'--chart-value-strong-font-size': 'var(--chart-value-font-size)',
	'--chart-value-strong-font-weight': 'var(--font-weight-semibold)',
	'--chart-value-strong-color': 'var(--color-text-primary)'
};
