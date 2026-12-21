import type { Fraction } from './deck.values.ts';
import { InvalidValue } from './scene-input.values.ts';

/** 무대 왼쪽 위에서 잰 논리 px. 앵커가 가장자리에 걸쳐도 원래 폭과 높이를 지킨다. */
export class MorphRect {
	declare private readonly nominal: void;
	private constructor(
		readonly x: number,
		readonly y: number,
		readonly width: number,
		readonly height: number
	) {}

	static parse(x: number, y: number, width: number, height: number): MorphRect | InvalidValue {
		if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return new InvalidValue();
		return new MorphRect(x, y, width, height);
	}

	toward(other: MorphRect, u: Fraction): MorphRect {
		const mix = (a: number, b: number): number => a * (1 - u.value) + b * u.value;
		return new MorphRect(mix(this.x, other.x), mix(this.y, other.y), mix(this.width, other.width), mix(this.height, other.height));
	}
}

/** 줄바꿈과 띄어쓰기 길이가 다르더라도 같은 제목이면 같은 속도로 교차한다. */
export class MorphTitle {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static read(content: string): MorphTitle | null {
		const text = content.trim().replace(/\s+/gu, ' ');
		return text ? new MorphTitle(text) : null;
	}
}
