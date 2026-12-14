// 덱의 움직임에 쓰는 이징 곡선. 이름과 곡선은 CSS 의 다섯 키워드와 같은 3차 베지어다.
// 장면이 쓰는 곡선은 scene-kit 이 따로 갖는다(이 슬라이스는 scene-kit 을 import할 수 없다). 두 표의 이름과 견본 값이
// 같은지는 계약 테스트(tests/contract/easing.test.ts)가 묶는다. scene-kit 과 달리 모르는 이름은 던지지 않고 기본 곡선으로 그린다.
import { Fraction, type Progress } from './progress.values.ts';
import type { EaseName } from './segment.values.ts';

/** 이징 이름 다섯. 차례도 약속이다 */
export const EASE_NAMES = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'] as const;

/** 멈춤점과 전환에 ease 가 없을 때, 그리고 모르는 이름일 때 쓰는 곡선 */
export const DEFAULT_EASE = 'ease-in-out';

// 이름마다 cubic-bezier(x1, y1, x2, y2). 양 끝 점은 (0, 0) 과 (1, 1) 이다. 열쇠가 EASE_NAMES 와 같아야 하므로
// 이름을 더하거나 빼면 이 표를 함께 고치지 않는 한 타입 검사가 실패한다
const CURVES: { readonly [Name in (typeof EASE_NAMES)[number]]: readonly [number, number, number, number] } = {
	linear: [0, 0, 1, 1],
	ease: [0.25, 0.1, 0.25, 1],
	'ease-in': [0.42, 0, 1, 1],
	'ease-out': [0, 0, 0.58, 1],
	'ease-in-out': [0.42, 0, 0.58, 1]
};

/** 움직임이 t 만큼 지났을 때의 이징 값. 모르는 이름은 ease-in-out 으로 그린다 */
export function easeAt(name: EaseName, t: Fraction): Fraction {
	const x = t.value;
	const known = EASE_NAMES.find((n) => n === name.text) ?? DEFAULT_EASE;
	const [x1, y1, x2, y2] = CURVES[known];
	// 조절점의 x 와 y 가 같으면 곧은 선(linear)이다
	if (x === 0 || x === 1 || (x1 === y1 && x2 === y2)) return t;

	// 매개변수 s 에서의 한 축 값. a·b 는 그 축의 두 조절점이다
	const axis = (a: number, b: number, s: number): number => ((1 - 3 * b + 3 * a) * s + (3 * b - 6 * a)) * s * s + 3 * a * s;
	const slope = (a: number, b: number, s: number): number => 3 * (1 - 3 * b + 3 * a) * s * s + 2 * (3 * b - 6 * a) * s + 3 * a;

	// x 가 되는 매개변수를 찾는다. 뉴턴법으로 좁히고, 기울기가 누우면 이분법으로 마무리한다.
	// 다섯 곡선의 x 는 s 에 대해 늘기만 하므로 해는 하나다
	const solve = (): number => {
		let s = x;
		for (let i = 0; i < 8; i += 1) {
			const error = axis(x1, x2, s) - x;
			if (Math.abs(error) < 1e-12) return s;
			const d = slope(x1, x2, s);
			if (Math.abs(d) < 1e-6) break;
			s -= error / d;
		}
		let low = 0;
		let high = 1;
		s = Math.min(1, Math.max(0, s));
		for (let i = 0; i < 64 && high - low > 1e-14; i += 1) {
			if (axis(x1, x2, s) < x) low = s;
			else high = s;
			s = (low + high) / 2;
		}
		return s;
	};

	return Fraction.of(axis(y1, y2, solve()));
}

/** from 에서 to 로 가는 움직임이 t 만큼 지났을 때의 진행도. 곡선은 ease 다 */
export function progressBetween(from: Progress, to: Progress, ease: EaseName, t: Fraction): Progress {
	return from.toward(to, easeAt(ease, t));
}
