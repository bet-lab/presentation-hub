// 장면이 쓰는 이징 곡선. 이름과 값은 CSS 의 다섯 키워드와 같다.
// 덱의 움직임을 재는 쪽(timeline)은 scene-kit 을 import할 수 없어 제 곡선을 따로 갖는다. 두 표의 이름과 견본 값이
// 같은지는 계약 테스트(tests/contract/easing.test.ts)가 묶는다.
export const EASE_NAMES = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'] as const;
export type EaseName = (typeof EASE_NAMES)[number];

// cubic-bezier(x1, y1, x2, y2). 양 끝 점은 (0, 0) 과 (1, 1) 이다.
type Control = readonly [x1: number, y1: number, x2: number, y2: number];
const CURVES: Record<Exclude<EaseName, 'linear'>, Control> = {
	ease: [0.25, 0.1, 0.25, 1],
	'ease-in': [0.42, 0, 1, 1],
	'ease-out': [0, 0, 0.58, 1],
	'ease-in-out': [0.42, 0, 0.58, 1]
};

// 매개변수 s 에서의 한 축 값. a·b 는 그 축의 두 조절점이다.
const at = (a: number, b: number, s: number): number => ((1 - 3 * b + 3 * a) * s + (3 * b - 6 * a)) * s * s + 3 * a * s;
const slope = (a: number, b: number, s: number): number =>
	3 * (1 - 3 * b + 3 * a) * s * s + 2 * (3 * b - 6 * a) * s + 3 * a;

// x 가 주어진 값이 되는 매개변수를 찾는다. 뉴턴법으로 좁히고, 기울기가 누우면 이분법으로 마무리한다.
// 다섯 곡선의 x 는 s 에 대해 늘기만 하므로 해는 하나다.
function solve(x1: number, x2: number, x: number): number {
	let s = x;
	for (let i = 0; i < 8; i += 1) {
		const error = at(x1, x2, s) - x;
		if (Math.abs(error) < 1e-12) return s;
		const d = slope(x1, x2, s);
		if (Math.abs(d) < 1e-6) break;
		s -= error / d;
	}
	let low = 0;
	let high = 1;
	s = Math.min(1, Math.max(0, s));
	for (let i = 0; i < 64 && high - low > 1e-14; i += 1) {
		if (at(x1, x2, s) < x) low = s;
		else high = s;
		s = (low + high) / 2;
	}
	return s;
}

/**
 * 진행 t(0~1)에서의 이징 값. t 는 0 과 1 사이로 자른다. NaN 은 NaN 으로 돌려준다.
 * 모르는 이름은 던진다(틀린 이름이 조용히 linear 가 되지 않게 한다. 타입을 거치지 않은 장면 코드가 부를 수 있다).
 */
export function ease(name: EaseName, t: number): number {
	if (!EASE_NAMES.includes(name)) throw new Error(`모르는 이징 이름이다: ${String(name)}`);
	if (Number.isNaN(t)) return t;
	if (t <= 0) return 0;
	if (t >= 1) return 1;
	if (name === 'linear') return t;
	const [x1, y1, x2, y2] = CURVES[name];
	return at(y1, y2, solve(x1, x2, t));
}
