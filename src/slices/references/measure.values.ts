/** 추출기가 이미 폭을 맞춘 쪽에서 재는 데 쓰는 정보만 받는다. 좌표와 길이는 모두 px다. */
export type Box = { x: number; y: number; width: number; height: number };
export type TextRun = {
	text: string; font: string; weight: number; size: number; color: string; box: Box; angle: number
};
export type Painted = { box: Box; color: string; area: number };
export type Segment = Painted & { thickness: number; x1: number; y1: number; x2: number; y2: number };
export type VectorPage = {
	width: number; aspectRatio: number; texts: readonly TextRun[]; background: string | null;
	lines: readonly Segment[]; fills: readonly Painted[]; images: readonly { box: Box; area: number }[]
};

/** 쪽 경계에서 자른 뒤 실제로 칠한 면적을 반올림 전 쪽 면적과 견준다. PDF를 만든 도구가 좌표를 반올림해 남긴 0.1px까지의 틈은 덮은 것으로 본다. */
export function coversPage({ width, height }: Pick<Box, 'width' | 'height'>, area: number): boolean {
	return area >= width * (height - 0.1);
}

export class PrintedPage {
	declare private readonly nominal: void;
	private constructor(readonly sheet: VectorPage & { height: number }) {}

	/** 빈 문자열이나 공백만 든 쪽도 그림으로 잰다. */
	static from(sheet: VectorPage): PrintedPage | null {
		const texts = sheet.texts.filter((run) => run.text.trim() && run.size > 0);
		if (!texts.length) return null;
		// 저장된 정수 높이는 PNG용이다. 글과 도형은 추출 때의 종횡비를 그대로 쓴다.
		const size = { width: sheet.width, height: sheet.width / sheet.aspectRatio };
		const fills = sheet.fills.filter((fill) => !coversPage(size, fill.area));
		return new PrintedPage({ ...sheet, ...size, texts, fills });
	}
}

export class Picture {
	declare private readonly nominal: void;
	private constructor(readonly width: number, readonly height: number, readonly rgb: Uint8Array) {}

	static from(width: number, height: number, rgb: Uint8Array): Picture {
		if (width < 1 || height < 1 || rgb.length !== width * height * 3) throw new Error('RGB 그림 크기가 맞지 않다');
		return new Picture(width, height, rgb);
	}
}

/** 오른쪽과 아래 끝은 상자에 포함하지 않는다. */
export class Bounds {
	declare private readonly nominal: void;
	private constructor(readonly x: number, readonly y: number, readonly right: number, readonly bottom: number) {}

	static of(boxes: readonly Box[]): Bounds | null {
		let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
		for (const box of boxes) {
			x = Math.min(x, box.x);
			y = Math.min(y, box.y);
			right = Math.max(right, box.x + box.width);
			bottom = Math.max(bottom, box.y + box.height);
		}
		return right > x && bottom > y ? new Bounds(x, y, right, bottom) : null;
	}

	clip(width: number, height: number): Bounds | null {
		const x = Math.max(0, this.x), y = Math.max(0, this.y);
		const right = Math.min(width, this.right), bottom = Math.min(height, this.bottom);
		return right > x && bottom > y ? new Bounds(x, y, right, bottom) : null;
	}

	get width(): number { return this.right - this.x; }
	get height(): number { return this.bottom - this.y; }
}

/** 쪽마다 같은 색이 칠해진 면적을 합친다. 원문은 추출 매체에만 남는다. */
export class Inks {
	declare private readonly nominal: void;
	private constructor(
		readonly background: string, readonly backgroundArea: number,
		readonly text: ReadonlyMap<string, number>, readonly fill: ReadonlyMap<string, number>
	) {}

	static of(background: string, area: number, text: ReadonlyMap<string, number>, fill: ReadonlyMap<string, number>): Inks {
		return new Inks(background, area, text, fill);
	}
}

export class Coverage {
	declare private readonly nominal: void;
	private constructor(readonly width: number, readonly height: number, readonly imageArea: number) {}

	static of(width: number, height: number, imageArea: number): Coverage {
		return new Coverage(width, height, Math.min(width * height, Math.max(0, imageArea)));
	}

	get area(): number { return this.width * this.height; }
}

export class Lettering {
	declare private readonly nominal: void;
	private constructor(readonly runs: readonly { run: TextRun; characters: number; role: string }[]) {}

	static of(runs: readonly { run: TextRun; role: string }[]): Lettering {
		return new Lettering(runs.map(({ run, role }) => ({ run, role, characters: Array.from(run.text).length })));
	}

	get characters(): number { return this.runs.reduce((n, run) => n + run.characters, 0); }
}

export class Plot {
	declare private readonly nominal: void;
	private constructor(
		readonly box: Bounds, readonly axes: readonly Segment[], readonly grid: readonly Segment[],
		readonly bars: readonly string[], readonly lines: readonly string[], readonly ticks: readonly TextRun[]
	) {}

	static of(box: Bounds, axes: Segment[], grid: Segment[], bars: string[], lines: string[], ticks: TextRun[]): Plot {
		return new Plot(box, axes, grid, [...new Set(bars)], [...new Set(lines)], ticks);
	}

	/** 이름으로 확인할 수 없으면 서로 다른 숫자열의 글자당 폭을 견준다. 한 자리만으로 추정하지 않는다. */
	get tabular(): boolean | null {
		if (/courier|mono|consolas|menlo/i.test(this.tickFont ?? '')) return true;
		const font = this.tickFont;
		const numbers = this.ticks.filter((t) => t.font === font && /^\d+$/.test(t.text.trim()));
		if (new Set(numbers.map((t) => t.text.trim()).join('')).size < 2 || numbers.length < 2) return null;
		const advances = numbers.map((t) => t.box.width / t.text.trim().length / t.size);
		return range(advances) <= 0.01;
	}

	get tickFont(): string | undefined { return mode(this.ticks.map((t) => t.font)); }
}

/** 동률이면 처음 나타난 값을 고른다. */
export function mode<T>(values: readonly T[], weights?: readonly number[]): T | undefined {
	const counts = new Map<T, number>();
	values.forEach((v, i) => counts.set(v, (counts.get(v) ?? 0) + (weights?.[i] ?? 1)));
	let best: T | undefined, most = -1;
	for (const [value, count] of counts) {
		if (count > most) {
			best = value;
			most = count;
		}
	}
	return best;
}

function range(values: readonly number[]): number {
	let low = Infinity, high = -Infinity;
	for (const value of values) {
		low = Math.min(low, value);
		high = Math.max(high, value);
	}
	return values.length ? high - low : 0;
}

/** 숫자는 쪽별 최댓값과 최솟값의 차이, 범주는 대표값과 다른 쪽의 비율이다. */
export class Reading<T> {
	declare private readonly nominal: void;
	private constructor(readonly value: T, readonly spread: number) {}

	static number(values: readonly number[], representative?: number): Reading<number> {
		const sorted = [...values].sort((a, b) => a - b);
		const middle = Math.floor(sorted.length / 2);
		const low = sorted[Math.floor((sorted.length - 1) / 2)], high = sorted[middle];
		if (low === undefined || high === undefined) throw new Error('관측하지 않은 수치를 요약할 수 없다');
		return new Reading(representative ?? (low + high) / 2, range(sorted));
	}

	static choice<T>(values: readonly T[], representative = mode(values)): Reading<T> {
		if (representative === undefined || !values.length) throw new Error('관측하지 않은 속성을 요약할 수 없다');
		return new Reading(representative, values.filter((v) => v !== representative).length / values.length);
	}
}

export class InkRole {
	declare private readonly nominal: void;
	private constructor(readonly value: 'background' | 'text' | 'fill' | 'accent') {}

	static readonly background = new InkRole('background');
	static readonly text = new InkRole('text');
	static readonly fill = new InkRole('fill');
	static readonly accent = new InkRole('accent');
}
