// 이징 계약. 이징 곡선은 덱의 움직임을 재는 쪽(timeline)과 장면이 쓰는 쪽(scene-kit)이 저마다 갖는다. 서로 import할 수 없는
// 자리라서, 같은 이름이 두 곳에서 다른 곡선이 되지 않게 여기서 이름과 견본 값을 묶는다.
// 표를 가진 쪽은 SIDES 에 더한다. 모든 쪽이 아래 이름과 견본 값을 지켜야 한다.
import { describe, expect, it } from 'vitest';
import { ease, EASE_NAMES } from '../../src/scene-kit/core.ts';
import { ease as timelineEase, EASE_NAMES as TIMELINE_EASE_NAMES } from '../../src/slices/timeline/index.ts';

// CSS 의 다섯 키워드. 차례도 약속이다
const NAMES = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'] as const;
type Name = (typeof NAMES)[number];

// t = 0.1, 0.2, … 0.9 에서의 값(소수 여섯 자리). CSS 의 cubic-bezier 를 이분법 200번으로 따로 풀어 얻었다
const SAMPLES: Record<Name, readonly number[]> = {
	linear: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
	ease: [0.094796, 0.295244, 0.513315, 0.682541, 0.802403, 0.885229, 0.940765, 0.975625, 0.994316],
	'ease-in': [0.017027, 0.062282, 0.129577, 0.214861, 0.315357, 0.42912, 0.554814, 0.691634, 0.839428],
	'ease-out': [0.160572, 0.308366, 0.445186, 0.57088, 0.684643, 0.785139, 0.870423, 0.937718, 0.982973],
	'ease-in-out': [0.019722, 0.08166, 0.187396, 0.331884, 0.5, 0.668116, 0.812604, 0.91834, 0.980278]
};

// CSS 가 이름에 준 조절점(x1, y1, x2, y2). linear 는 곧은 선이다
const CONTROL: Record<Name, readonly [number, number, number, number] | null> = {
	linear: null,
	ease: [0.25, 0.1, 0.25, 1],
	'ease-in': [0.42, 0, 1, 1],
	'ease-out': [0, 0, 0.58, 1],
	'ease-in-out': [0.42, 0, 0.58, 1]
};

// 매개변수 s 에서의 곡선 위 한 축의 값. 풀이를 거치지 않고 곡선의 정의에서 바로 얻는다
const bezier = (a: number, b: number, s: number): number =>
	3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;

type Side = { side: string; names: readonly string[]; ease: (name: Name, t: number) => number };

const SIDES: Side[] = [
	{ side: 'scene-kit', names: EASE_NAMES, ease: (name, t) => ease(name, t) },
	{ side: 'timeline', names: TIMELINE_EASE_NAMES, ease: (name, t) => timelineEase(name, t) }
];

describe.each(SIDES)('이징 계약: $side', ({ names, ease: curve }) => {
	it('이름은 CSS 의 다섯이고 차례가 같다', () => {
		expect(names).toEqual(NAMES);
	});

	it('곡선마다 t=0 에서 0, t=1 에서 1 이다', () => {
		for (const name of NAMES) {
			expect(curve(name, 0), name).toBe(0);
			expect(curve(name, 1), name).toBe(1);
		}
	});

	it('견본 값이 1e-6 안에서 같다', () => {
		for (const name of NAMES) {
			SAMPLES[name].forEach((value, i) => {
				const t = (i + 1) / 10;
				expect(Math.abs(curve(name, t) - value), `${name} t=${t}`).toBeLessThan(1e-6);
			});
		}
	});

	it('곡선 위의 점 999개가 CSS 의 3차 베지어와 1e-6 안에서 같다', () => {
		for (const name of NAMES) {
			const control = CONTROL[name];
			for (let i = 1; i < 1000; i += 1) {
				const s = i / 1000;
				const [t, value] =
					control === null ? [s, s] : [bezier(control[0], control[2], s), bezier(control[1], control[3], s)];
				expect(Math.abs(curve(name, t) - value), `${name} t=${t}`).toBeLessThan(1e-6);
			}
		}
	});
});
