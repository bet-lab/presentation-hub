// 차트 장면의 자리 계산. 그리는 쪽(Scene.svelte)은 여기서 받은 0~1 의 비율을 그림 상자의 백분율로 쓴다. 상자의 실제 크기를 재지
// 않으므로 처음 그린 화면부터 자리가 맞는다.

/** 값 축. min·max 는 축의 양 끝이고, ticks 는 그 사이를 step 간격으로 고르게 나눈 값이다(양 끝 포함) */
export type Axis = { readonly min: number; readonly max: number; readonly step: number; readonly ticks: readonly number[] };

// 눈금 사이의 수를 이 수 가까이로 맞춘다
const TARGET_INTERVALS = 5;
// 1·2·5 간격으로 끊은 눈금 수의 한도
const MAX_TICKS = 8;
// 지수 꼴 눈금 글의 유효 숫자 한도. 서로 다른 두 배정밀도 수는 이 자리 안에서 갈린다
const MAX_DIGITS = 17;
// 눈금 간격의 앞자리 후보. 여기에 10 의 거듭제곱을 곱한다
const MANTISSAS = [1, 2, 5, 10];
// 나눗셈의 떠돌이 오차를 덮는 상대 여유
const EPSILON = 1e-9;
// 눈금 글을 소수로 적는 한도. 이보다 많은 소수 자리나 이보다 큰 수는 지수 꼴로 적는다
const MAX_DECIMALS = 6;
const MAX_PLAIN = 1e21;

/** 10 의 exponent 제곱을 곱한 n. 음의 지수는 정확한 10 의 거듭제곱으로 나눠, 0.1 을 곱할 때의 떠돌이 오차를 피한다 */
const scaled = (n: number, exponent: number): number => (exponent >= 0 ? n * 10 ** exponent : n / 10 ** -exponent);

/** 간격 step 을 적는 데 필요한 소수 자리 수. 아주 작은 간격도 제 크기에 비례한 여유로 가린다 */
function decimalsOf(step: number): number {
	if (!Number.isFinite(step) || step <= 0) return 0;
	for (let decimals = 0; decimals <= 400; decimals++) {
		const whole = scaled(step, decimals);
		if (Math.round(whole) >= 1 && Math.abs(whole - Math.round(whole)) < EPSILON * whole) return decimals;
	}
	return 400;
}

/** raw 이상인 가장 작은 1·2·5 간격의 앞자리와 10 의 지수 */
function niceStep(raw: number): { readonly mantissa: number; readonly exponent: number } {
	const exponent = Math.floor(Math.log10(raw));
	const mantissa = MANTISSAS.find((m) => scaled(m, exponent) >= raw * (1 - EPSILON)) ?? 10;
	return mantissa === 10 ? { mantissa: 1, exponent: exponent + 1 } : { mantissa, exponent };
}

/** 가장 큰 유한한 수 안으로 묶는다 */
const bounded = (value: number): number => Math.min(Number.MAX_VALUE, Math.max(-Number.MAX_VALUE, value));

/**
 * 값의 양 끝 low·high 를 그대로 두 눈금으로 쓰는 축. 양 끝의 차를 수로 나타낼 수 없을 만큼 가까우면(10 의 -323 제곱 가까이의 값)
 * low 에서 1 만큼 넓힌다
 */
function endsAxis(low: number, high: number): Axis {
	if (high / 2 - low / 2 > 0) return { min: low, max: high, step: high - low, ticks: [low, high] };
	return { min: low, max: low + 1, step: 1, ticks: [low, low + 1] };
}

/**
 * 값들을 다 담는 값 축을 고른다. zero 면 0 을 범위에 넣는다(막대는 0 에서 선다). 유한하지 않은 값은 보지 않는다. 값이 없거나 범위가
 * 0 이면, 그 값이 0 일 때는 0~1 을, 아니면 그 값을 가운데 두고 값의 크기만큼 넓힌 범위를 쓴다. 눈금 사이는 1·2·5 에 10 의 거듭제곱을
 * 곱한 간격이고 눈금은 2~8 개다. 그 간격으로 끊지 못하면 값의 양 끝을 그대로 두 눈금으로 쓴다: 간격이 0 이나 무한대가 되는 값(10 의
 * 308 제곱이나 -320 제곱 가까이), 끝 눈금이 값을 다 담지 못하거나 이웃 눈금이 같은 수·같은 글이 되는 값(차가 아주 작은 큰 값)이다
 */
export function axisFor(values: readonly number[], options: { readonly zero: boolean }): Axis {
	const finite = values.filter((v) => Number.isFinite(v));
	const ends = [...finite, ...(options.zero ? [0] : [])];
	let low = ends.length === 0 ? 0 : Math.min(...ends);
	let high = ends.length === 0 ? 0 : Math.max(...ends);
	if (high - low <= 0) {
		const center = low;
		const half = Math.abs(center) / 2;
		low = center === 0 ? 0 : bounded(center - half);
		high = center === 0 ? 1 : bounded(center + half);
	}
	// 끝이 아주 크면 차가 무한대가 되므로 나눈 뒤에 뺀다
	const { mantissa, exponent } = niceStep(high / TARGET_INTERVALS - low / TARGET_INTERVALS);
	const step = scaled(mantissa, exponent);
	const first = Math.floor(low / step + EPSILON);
	const last = Math.ceil(high / step - EPSILON);
	const count = last - first + 1;
	if (!(step > 0) || !Number.isFinite(step) || !Number.isFinite(count) || count < 2 || count > MAX_TICKS) return endsAxis(low, high);
	const ticks = Array.from({ length: count }, (_, i) => scaled((first + i) * mantissa, exponent) + 0);
	const slack = step * EPSILON;
	const rising = ticks.every((t, i) => Number.isFinite(t) && (i === 0 || t > (ticks[i - 1] ?? t)));
	const covers = (ticks[0] ?? Number.NaN) <= low + slack && (ticks.at(-1) ?? Number.NaN) >= high - slack;
	const readable = new Set(ticks.map((t) => tickText(t, step))).size === ticks.length;
	if (!rising || !covers || !readable) return endsAxis(low, high);
	return { min: ticks[0] ?? low, max: ticks.at(-1) ?? high, step, ticks };
}

/** 축 위 값의 세로 자리: 위 끝이 0, 아래 끝이 1 */
export function fromTop(value: number, axis: Axis): number {
	const span = axis.max - axis.min;
	if (Number.isFinite(span) && span > 0) return (axis.max - value) / span;
	// 끝이 아주 크면 차가 무한대가 되므로 반씩 줄여 뺀다
	return (axis.max / 2 - value / 2) / (axis.max / 2 - axis.min / 2);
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

/**
 * 지수 꼴 눈금 글. 값의 첫 자리부터 간격 step 의 첫 자리보다 한 자리 아래까지 적고 끝의 0 은 뺀다(`1.2e-9`). 그래서 간격만큼 떨어진
 * 두 값은 글이 다르다. 간격이 0 이나 무한대이면 17 자리까지 적는다. 반올림이 가장 큰 유한한 수를 넘으면 값을 그대로 적는다
 */
function exponentText(value: number, step: number): string {
	if (value === 0) return '0';
	const wanted =
		Number.isFinite(step) && step > 0 ? Math.floor(Math.log10(Math.abs(value))) - Math.floor(Math.log10(step)) + 2 : MAX_DIGITS;
	const rounded = Number(value.toPrecision(Math.min(MAX_DIGITS, Math.max(1, wanted))));
	return (Number.isFinite(rounded) ? rounded : value).toExponential().replace('e+', 'e');
}

/**
 * 눈금 글: 간격 step 의 소수 자리만큼 적고, 정수 부분은 천 단위마다 쉼표를 둔다. 음수 앞에는 하이픈을 둔다. 소수 자리가 여섯을 넘는
 * 간격이나 10 의 21 제곱 이상인 값은 지수 꼴(`1.2e-9`, `1.5e21`)로 적는다
 */
export function tickText(value: number, step: number): string {
	const decimals = decimalsOf(step);
	if (decimals > MAX_DECIMALS || Math.abs(value) >= MAX_PLAIN || !Number.isFinite(step)) return exponentText(value, step);
	const fixed = Math.abs(value).toFixed(decimals);
	const [whole = '0', fraction] = fixed.split('.');
	const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
	const negative = value < 0 && Number(fixed) !== 0;
	return `${negative ? '-' : ''}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}
