// 덱의 테마가 싣는 글꼴. 편집기가 고를 수 있는 가족과 굵기를 세대의 테마 CSS에서 읽는다.

/** name은 테마 id를 뺀 이름이다. 덱의 font에 이 이름을 적는다 */
export type ThemeFamily = { name: string; label: string; weights: number[] };
/** heading·body·mono는 역할마다 첫 가족의 name이다. 테마가 싣지 않는 글꼴이면 null이다 */
export type ThemeFonts = { families: ThemeFamily[]; heading: string | null; body: string | null; mono: string | null };

/** 가족을 모를 때 고르게 하는 굵기 */
export const EVERY_WEIGHT = [100, 200, 300, 400, 500, 600, 700, 800, 900];
// 덱의 font가 받는 이름의 꼴. 이 꼴이 아닌 가족은 골라도 덱에 적을 수 없다
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ROLE_LABELS = new Map([['body', '본문 글꼴'], ['heading', '제목 글꼴']]);
const WEIGHT_LABELS = new Map([
	[100, '아주 얇게'], [200, '더 얇게'], [300, '얇게'], [400, '보통'], [500, '중간'],
	[600, '조금 굵게'], [700, '굵게'], [800, '더 굵게'], [900, '아주 굵게']
]);

/** 가족의 이름을 화면에 보이는 꼴로 적는다 */
export const fontLabel = (name: string): string =>
	ROLE_LABELS.get(name) ?? name.split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');

const weightsOf = (descriptor: string): number[] => {
	const [low = 400, high = low] = descriptor.trim().split(/\s+/).filter(Boolean)
		.map((word) => (word === 'normal' ? 400 : word === 'bold' ? 700 : Number(word)));
	return low === high ? [low] : EVERY_WEIGHT.filter((step) => step >= low && step <= high);
};

/** 테마 CSS에서 그 테마의 가족과 역할의 글꼴을 읽는다 */
export function themeFonts(css: string, theme: string): ThemeFonts {
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(css);
	const rules = [...sheet.cssRules];
	const prefix = theme + '__';
	/** 가족 목록의 첫 이름이 이 테마의 것이면 id를 뺀 이름 */
	const nameOf = (family: string): string | null => {
		const first = (family.split(',')[0] ?? '').replace(/["']/g, '').trim();
		const name = first.slice(prefix.length);
		return first.startsWith(prefix) && NAME.test(name) ? name : null;
	};

	const weights = new Map<string, Set<number>>();
	for (const rule of rules) {
		if (!(rule instanceof CSSFontFaceRule)) continue;
		const name = nameOf(rule.style.getPropertyValue('font-family'));
		if (name === null) continue;
		const known = weights.get(name) ?? new Set();
		for (const weight of weightsOf(rule.style.getPropertyValue('font-weight'))) known.add(weight);
		weights.set(name, known);
	}

	const styles = rules.filter((rule) => rule instanceof CSSStyleRule);
	/** 다른 변수를 이어 쓰는 역할은 그 변수를 따라간다. seen은 서로 가리키는 변수에서 멈추게 한다 */
	const first = (variable: string, seen: readonly string[] = []): string | null => {
		const value = styles.findLast(({ style }) => style.getPropertyValue(variable) !== '')?.style.getPropertyValue(variable).trim() ?? '';
		const next = /^var\(\s*(--[\w-]+)/.exec(value)?.[1];
		if (next !== undefined) return seen.includes(next) ? null : first(next, [...seen, variable]);
		const name = nameOf(value);
		return name !== null && weights.has(name) ? name : null;
	};
	return {
		families: [...weights].map(([name, steps]) => ({ name, label: fontLabel(name), weights: [...steps].sort((a, b) => a - b) })),
		heading: first('--font-heading'), body: first('--font-sans'), mono: first('--font-mono')
	};
}

/** 그 가족에 없는 굵기면 가장 가까운 굵기, 있으면 받은 굵기 */
export const nearestWeight = ({ weights }: ThemeFamily, weight: number): number =>
	weights.reduce((best, next) => (Math.abs(next - weight) < Math.abs(best - weight) ? next : best), weights[0] ?? weight);

/** 「700 굵게」 */
export const weightLabel = (weight: number): string => [String(weight), WEIGHT_LABELS.get(weight)].filter(Boolean).join(' ');

/** CSS의 bolder와 현재 굵기가 같은 파일·같은 축 값을 쓰면 획을 덧그리는 굵기도 제공하지 않는다. */
export function sameBoldWeight(weight: number, faces: readonly string[]) {
	if (!faces.length || !Number.isFinite(weight)) return false;
	const ranges = faces.map(face => face.trim().split(/\s+/).map(value =>
		value === 'normal' ? 400 : value === 'bold' ? 700 : Number(value)));
	if (ranges.some(range => range.some(value => !Number.isFinite(value)))) return false;
	// CSS Fonts의 굵기 맞춤은 400~500에서만 500까지 굵은 쪽, 가는 쪽, 나머지 굵은 쪽 순서다.
	function matched(asked: number) {
		const candidates = ranges.map(range => Math.max(Math.min(...range), Math.min(asked, Math.max(...range))));
		const lighter = Math.max(...candidates.filter(value => value <= asked));
		const heavier = Math.min(...candidates.filter(value => value >= asked));
		if (asked > 500 || (asked >= 400 && heavier <= 500)) return Number.isFinite(heavier) ? heavier : lighter;
		return Number.isFinite(lighter) ? lighter : heavier;
	}
	const bolder = weight < 350 ? 400 : weight < 550 ? 700 : Math.max(900, weight);
	const bold = matched(bolder);
	return bold === matched(weight) || (bolder >= 600 && bold < 600);
}
