// 차트 장면에서 값 글을 놓을 자리. 그림 상자의 실제 크기를 재지 않으므로 상자와 글의 크기를 좁고 넉넉하게 어림해, 겹칠 만한 글은 놓지
// 않는다.

/** 값 글의 후보. x·y 는 막대 끝이나 점의 자리(그림 상자의 0~1)이고, sides 는 글을 놓아 볼 쪽을 앞선 차례로 적는다 */
export type ValueMark = {
	readonly series: number;
	readonly category: number;
	readonly text: string;
	readonly x: number;
	readonly y: number;
	readonly sides: readonly Side[];
};
export type Side = 'above' | 'below';
export type ValueLabel = ValueMark & { readonly side: Side };
/** 그림 상자의 0~1 로 적은 네모. 막대나 점처럼 글이 덮으면 안 되는 자리다 */
export type Block = { readonly series: number; readonly category: number; readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
/** 그림 상자의 어림 크기(논리 캔버스 px) */
export type Plot = { readonly width: number; readonly height: number };

type Box = { left: number; top: number; right: number; bottom: number };

// 라벨 글자와 눈금 글자의 어림 크기(px). 테마마다 다르므로 큰 쪽에 맞춘다
const LARGE = 22;
const SMALL = 16;
// 막대 끝이나 점에서 글까지의 거리와, 이웃한 글 사이에 비우는 거리(px)
const AWAY = 9;
const APART = 4;

/** 글의 어림 너비. 숫자는 글자 크기의 0.62, 쉼표와 점은 0.3 으로 센다 */
const widthOf = (text: string, size: number): number =>
	Array.from(text).reduce((sum, letter) => sum + (letter === ',' || letter === '.' ? 0.3 : 0.62), 0) * size;

const meets = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** 글자 크기 size 로 놓을 수 있는 글. 앞선 후보부터 놓고, 앞에 놓은 글이나 남의 막대·점과 겹치는 글은 뺀다 */
function placed(marks: readonly ValueMark[], blocks: readonly Block[], plot: Plot, size: number): ValueLabel[] {
	const taken: Box[] = [];
	return marks.flatMap((mark) => {
		const half = widthOf(mark.text, size) / 2;
		const center = mark.x * plot.width;
		for (const side of mark.sides) {
			const edge = mark.y * plot.height + (side === 'above' ? -AWAY : AWAY);
			const box = { left: center - half, right: center + half, top: side === 'above' ? edge - size : edge, bottom: side === 'above' ? edge : edge + size };
			if (box.left < 0 || box.right > plot.width) continue;
			const covers = blocks.some((block) =>
				(block.series !== mark.series || block.category !== mark.category) &&
				meets(box, { left: block.left * plot.width, right: block.right * plot.width, top: block.top * plot.height, bottom: block.bottom * plot.height })
			);
			if (covers || taken.some((other) => meets(box, other))) continue;
			taken.push({ left: box.left - APART, right: box.right + APART, top: box.top, bottom: box.bottom });
			return [{ ...mark, side }];
		}
		return [];
	});
}

/** 값 글의 자리. 모두 놓을 수 있으면 라벨 글자로, 아니면 눈금 글자로 줄이고 그래도 겹치는 글은 뺀다. marks 의 앞선 글을 먼저 놓는다 */
export function placeLabels(marks: readonly ValueMark[], blocks: readonly Block[], plot: Plot): { small: boolean; labels: ValueLabel[] } {
	const large = placed(marks, blocks, plot, LARGE);
	if (large.length === marks.length) return { small: false, labels: large };
	return { small: true, labels: placed(marks, blocks, plot, SMALL) };
}

/**
 * 값들을 같은 소수 자리로 적을 간격(tickText 가 받는 간격). 가장 긴 소수 자리를 따르되 넷째 자리까지다. 지수로만 적을 수 있는 아주 작은
 * 값이 있으면 그 자리를 그대로 따라 모두 지수 꼴로 적게 한다
 */
export function valueStep(values: readonly number[]): number {
	const tiny = Math.max(0, ...values.map((value) => Number(/e-(\d+)$/.exec(String(value))?.[1] ?? 0)));
	const decimals = Math.max(0, ...values.map((value) => (/\.(\d+)$/.exec(String(value))?.[1] ?? '').length));
	return Number(`1e-${tiny > 0 ? tiny : Math.min(4, decimals)}`);
}
