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

// 축 이름과 값의 어림 크기, 범례와 작게 적은 값의 어림 크기(px). 테마마다 다르므로 큰 쪽에 맞춘다
const LARGE = 22;
const SMALL = 18;
// 막대 끝이나 점에서 글까지의 거리와, 이웃한 글 사이에 비우는 거리(px)
const AWAY = 9;
const APART = 4;

/** 글의 어림 너비. 숫자는 글자 크기의 0.62, 쉼표와 점은 0.3 으로 센다 */
const widthOf = (text: string, size: number): number =>
	Array.from(text).reduce((sum, letter) => sum + (letter === ',' || letter === '.' ? 0.3 : 0.62), 0) * size;

// 한글, 한자, 가나와 전각 글자. 너비가 글자 크기와 같다
const SQUARE = /[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\uff00-\uff60]/u;

/** 말의 어림 길이. 네모난 글자는 글자 크기로, 나머지는 그 0.62 로 센다 */
const lengthOf = (words: string, size: number): number => Array.from(words).reduce((sum, letter) => sum + (SQUARE.test(letter) ? 1 : 0.62), 0) * size;

/** 말이 길이 room 안에서 접혀 차지할 어림 줄 수. 축 이름에 든 줄바꿈은 화면에서 빈칸이 되므로 글자로만 센다 */
export const linesOf = (words: string, room: number, size = LARGE): number => Math.max(1, Math.ceil(lengthOf(words, size) / room));

/** 그림 위에 놓은 범례의 어림 줄 수. 이름마다 색 표지와 사이가 60px 붙고, 남은 폭에 들지 않는 이름은 다음 줄로 넘어간다. 한 줄보다 긴 이름은 제 안에서 접힌다 */
function legendLines(series: readonly string[], width: number): number {
	let lines = series.length > 0 ? 1 : 0;
	let used = 0;
	for (const name of series) {
		const wide = lengthOf(name, SMALL) + 60;
		if (used > 0 && used + wide > width) {
			lines += 1;
			used = 0;
		}
		lines += Math.ceil(wide / width) - 1;
		used += wide;
	}
	return lines;
}

/** 오른쪽 범례가 그림에서 가져가는 어림 폭. 가장 긴 이름에 색 표지와 사이를 더하고, 본문 폭의 28% 에서 이름이 접힌다. 이름이 없으면 0 이다 */
export const legendWidth = (series: readonly string[], canvas: Plot): number =>
	series.length === 0 ? 0 : Math.min(Math.max(...series.map((name) => lengthOf(name, SMALL))) + 36, (canvas.width - 160) * 0.28) + 40;

/**
 * 세운 세로축 이름이 쓸 수 있는 어림 길이. 캔버스에서 여백, 제목 한 줄, 범주 글과 가로축 이름을 뺀 그림의 높이이고, 제목이 여러 줄이면
 * 그만큼 더 빼고 없으면 돌려준다. above 는 그림 위에 놓은 범례의 이름들이고, 그 줄만큼 더 뺀다
 */
export function nameRoom(title: string, above: readonly string[], canvas: Plot): number {
	// 제목에 적은 줄바꿈은 화면에서도 줄을 바꾼다
	const titleLines = title === '' ? 0 : title.split('\n').reduce((sum, line) => sum + linesOf(line, 900, 40), 0);
	return Math.max(LARGE, canvas.height - 338 - 52 * (titleLines - 1) - 42 * legendLines(above, canvas.width - 200));
}

/** 세로축 이름을 눈금 옆에 세울지. 아니면 축 위에 눕힌다. 고른 방향(beside, above)은 그대로 따르고, 자동이면 세운 이름이 한 줄로 들 때 세운다 */
export function standsBeside(place: unknown, name: string, room: number): boolean {
	if (place === 'beside' || place === 'above') return place === 'beside';
	return linesOf(name, room) === 1;
}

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

/**
 * 값 글의 자리. 모두 놓을 수 있으면 축 이름의 크기로, 아니면 범례의 크기로 줄이고 그래도 겹치는 글은 뺀다. marks 의 앞선 글을 먼저 놓는다. low 는
 * 그림 상자의 아래 끝을 넘는 글이 있어 범주 글을 내려야 하는지다
 */
export function placeLabels(marks: readonly ValueMark[], blocks: readonly Block[], plot: Plot): { small: boolean; labels: ValueLabel[]; low: boolean } {
	const large = placed(marks, blocks, plot, LARGE);
	const small = large.length < marks.length;
	const labels = small ? placed(marks, blocks, plot, SMALL) : large;
	return { small, labels, low: labels.some(({ side, y }) => side === 'below' && y * plot.height + AWAY + (small ? SMALL : LARGE) > plot.height) };
}

/** 값 하나를 적을 소수 자리 수. 넷째 자리까지 적되, 더 작은 값은 0 이 아닌 숫자가 셋까지 보이게 더 적는다 */
function decimalsOf(value: number): number {
	const [, fraction = '', exponent = '0'] = /^-?\d+(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(value)) ?? [];
	const written = Math.max(0, fraction.length - Number(exponent));
	return value === 0 ? 0 : Math.min(written, Math.max(4, Math.ceil(-Math.log10(Math.abs(value))) + 2));
}

/** 값들을 같은 소수 자리로 적을 간격(tickText 가 받는 간격). 가장 긴 소수 자리를 따른다. 아주 작은 값이 있으면 tickText 가 모두 지수 꼴로 적는다 */
export const valueStep = (values: readonly number[]): number => Number(`1e-${Math.max(0, ...values.map(decimalsOf))}`);
