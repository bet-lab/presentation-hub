// 차트 장면의 자리 계산. 그리는 쪽(Scene.svelte)은 여기서 받은 0~1 의 비율을 그림 상자의 백분율로 쓴다. 상자의 실제 크기를 재지
// 않으므로 처음 그린 화면부터 자리가 맞는다.

/** 값 축. min·max 는 축의 양 끝이고, ticks 는 그 사이를 step 간격으로 고르게 나눈 값이다(양 끝 포함) */
export type Axis = { readonly min: number; readonly max: number; readonly step: number; readonly ticks: readonly number[] };

// 눈금 사이의 수를 이 수 가까이로 맞춘다
const TARGET_INTERVALS = 5;
// 눈금 간격의 앞자리 후보. 여기에 10 의 거듭제곱을 곱한다
const MANTISSAS = [1, 2, 5, 10];
// 나눗셈의 떠돌이 오차를 덮는 여유
const EPSILON = 1e-9;

/** 수를 소수 decimals 자리에서 반올림한다 */
const rounded = (value: number, decimals: number): number => Number(value.toFixed(decimals));

/** 간격을 적는 데 필요한 소수 자리 수(0~10) */
function decimalsOf(step: number): number {
	for (let decimals = 0; decimals < 10; decimals++) {
		const scaled = step * 10 ** decimals;
		if (Math.abs(scaled - Math.round(scaled)) < EPSILON * Math.max(1, scaled)) return decimals;
	}
	return 10;
}

/** span 을 TARGET_INTERVALS 로 나눈 값 이상인 가장 작은 1·2·5 간격 */
function niceStep(span: number): number {
	const raw = span / TARGET_INTERVALS;
	const exponent = Math.floor(Math.log10(raw));
	const magnitude = 10 ** exponent;
	const mantissa = MANTISSAS.find((m) => m * magnitude >= raw * (1 - EPSILON)) ?? 10;
	return rounded(mantissa * magnitude, Math.max(0, -exponent));
}

/**
 * 값들을 다 담는 값 축을 고른다. zero 면 0 을 범위에 넣는다(막대는 0 에서 선다). 유한하지 않은 값은 보지 않는다. 값이 없거나 범위가
 * 0 이면, 그 값이 0 일 때는 0~1 을, 아니면 그 값을 가운데 두고 값의 크기만큼 넓힌 범위를 쓴다. 눈금 사이는 1·2·5 에 10 의 거듭제곱을
 * 곱한 간격이고 눈금은 2~8 개다
 */
export function axisFor(values: readonly number[], options: { readonly zero: boolean }): Axis {
	const finite = values.filter((v) => Number.isFinite(v));
	let low = Math.min(...finite, ...(options.zero ? [0] : []));
	let high = Math.max(...finite, ...(options.zero ? [0] : []));
	if (finite.length === 0 && !options.zero) {
		low = 0;
		high = 0;
	}
	if (high - low <= 0) {
		const center = low;
		const half = center === 0 ? 0.5 : Math.abs(center) / 2;
		low = center === 0 && options.zero ? 0 : center - half;
		high = center === 0 && options.zero ? 1 : center + half;
	}
	const step = niceStep(high - low);
	const decimals = decimalsOf(step);
	const first = Math.floor(low / step + EPSILON);
	const last = Math.ceil(high / step - EPSILON);
	const ticks = Array.from({ length: last - first + 1 }, (_, i) => rounded((first + i) * step, decimals) + 0);
	return { min: ticks[0] ?? low, max: ticks.at(-1) ?? high, step, ticks };
}

/** 축 위 값의 세로 자리: 위 끝이 0, 아래 끝이 1 */
export function fromTop(value: number, axis: Axis): number {
	return (axis.max - value) / (axis.max - axis.min);
}

/** 범주 칸 count 개 가운데 index 번째 칸의 가운데 가로 자리(0~1) */
export function bandCenter(index: number, count: number): number {
	return (index + 0.5) / count;
}

// 범주 칸에서 막대 묶음이 차지하는 몫: 계열이 하나일 때와 여럿일 때
const SINGLE_GROUP = 0.5;
const MANY_GROUP = 0.75;
// 묶음 안에서 막대 사이에 비우는 몫(막대 한 자리에 대한 비율)
const BAR_GAP = 0.12;

/**
 * 범주 categories 개 가운데 category 번째 칸에서, 계열 of 개 가운데 series 번째 막대의 가로 자리(0~1 의 왼쪽 끝과 너비). 묶음은 칸
 * 가운데를 중심으로 서고 칸 안에 든다. 계열이 여럿이면 막대 사이를 조금 띄운다
 */
export function barSlot(category: number, categories: number, series: number, of: number): { left: number; width: number } {
	const band = 1 / categories;
	const group = band * (of === 1 ? SINGLE_GROUP : MANY_GROUP);
	const slot = group / of;
	const gap = of === 1 ? 0 : slot * BAR_GAP;
	return { left: bandCenter(category, categories) - group / 2 + slot * series + gap / 2, width: slot - gap };
}

/** 눈금 글: 간격 step 의 소수 자리만큼 적고, 정수 부분은 천 단위마다 쉼표를 둔다. 음수 앞에는 하이픈을 둔다 */
export function tickText(value: number, step: number): string {
	const decimals = decimalsOf(step);
	const fixed = Math.abs(value).toFixed(decimals);
	const [whole = '0', fraction] = fixed.split('.');
	const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
	const negative = value < 0 && Number(fixed) !== 0;
	return `${negative ? '-' : ''}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}
