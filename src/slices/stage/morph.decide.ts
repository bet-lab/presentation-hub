import { Fraction } from './deck.values.ts';
import type { MorphTitle } from './morph.values.ts';
import { InvalidValue } from './scene-input.values.ts';

/** 두 제목의 문장이 다르면 획이 겹치는 동안 새 제목을 먼저 읽게 한다. 위치와 크기는 이 비중과 무관하다. */
export function enteringOpacity(before: MorphTitle | null, after: MorphTitle | null, u: Fraction): Fraction {
	if (!before || !after || before.text === after.text) return u;
	const opacity = Fraction.parse(1 - (1 - u.value) ** 3);
	if (opacity instanceof InvalidValue) throw new RangeError('모핑 불투명도가 0과 1 사이를 벗어났다');
	return opacity;
}
