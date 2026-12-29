// 덱 검사가 글자를 보는 눈. 멈춤점마다 읽은 크기를 테마의 글자 크기와 견주어 경고 세 가지를 낸다: 너무 작은 글자, 테마에 없는 크기,
// 한 화면에 너무 많은 가짓수. 장면이 그래프 글자라고 밝힌 글은 강약도 본다: 굵은 보조 글, 축 이름보다 크거나 굵거나 짙은 범례, 모르는
// 역할. 틀을 벗어난 크기가 좋을 때도 있으므로, 고치라고만 하지 않고 그대로 둘 길을 함께 적는다.
import type { DeckFindingJson } from './deck-check.wire.ts';

/**
 * 테마가 글자 크기로 정한 값(steps)과 한 화면에 보이는 글의 크기(texts. plot 이 참이면 그래프 글자다). 논리 캔버스 px 다. plot 은 장면이
 * 그래프 글자라고 밝힌 글이고 heavy 는 테마가 굵은 글자로 정한 굵기다. 크기를 말할 수 없거나 일부러 다르게 둔 글은 px 가 null 이다
 */
export type TextSizesJson = {
	steps: { name: string; px: number }[]; texts: { text: string; px: number; plot: boolean }[]; plot: PlotTextJson[]; heavy: number;
};
type PlotTextJson = { role: string; text: string; px: number | null; weight: number; contrast: number | null };

/** 이보다 작으면 뒷자리에서 읽히지 않는다. 테마의 가장 작은 크기가 더 작으면 그 크기를 따른다 */
const SMALL = 14;
/** 이보다 큰 글자는 한 장을 이끄는 숫자나 짧은 말이라 구도에 맞춰 자유롭게 정한다 */
const FREE_ABOVE = 64;
/** 가장 작은 단계(눈금, 출처)와 자유로운 큰 글자를 빼고, 한 화면에 둘 수 있는 크기의 가짓수 */
const MOST = 5;
/** 보고에 보기로 적는 크기의 수 */
const EXAMPLES = 3;
const KEEP = '의도한 크기면 그대로 두세요. 장면의 요소에 data-free-size를 달면 그 안의 글은 다시 알리지 않습니다.';

/** 그래프에서 거드는 글의 역할과 부르는 말. 굵게 쓰지 않는다 */
const HELPERS = new Map([['axis-name', '축 이름'], ['tick', '눈금'], ['legend', '범례'], ['name', '점과 선의 이름'], ['value', '값']]);
/** 그래프가 말하려는 값. 굵어도 된다 */
const STRONG = 'value-strong';
/** 명암비가 이만큼은 더 커야 짙어 보인다 */
const DARKER = 1.1;

/** 눈으로 가릴 수 없는 차이 */
const same = (px: number, step: number): boolean => Math.abs(px - step) <= Math.max(0.6, step * 0.03);
const shown = (px: number): string => `${Math.round(px * 10) / 10}px`;

type Place = { segment: number; stop: number };
type Odd = Place & { px: number; text: string };

function examples(odd: readonly Odd[], one: (item: Odd) => string): string {
	const sizes = [...new Map(odd.toReversed().map((item) => [item.px, item])).values()].toSorted((a, b) => a.px - b.px);
	const more = sizes.length - EXAMPLES;
	return sizes.slice(0, EXAMPLES).map(one).join(', ') + (more > 0 ? ` 외 ${more}가지` : '');
}

/**
 * 한 화면의 그래프 글자에서 굵은 보조 글(bold)과, 축 이름보다 크거나 굵거나 짙은 범례와 이름(over)을 고른다. 굵은 글은 한 번만 알린다. 화면에
 * 축 이름이 여럿이면 가장 센 것과 견주고, 없으면 견주지 않는다
 */
function judgePlot({ plot, heavy }: TextSizesJson) {
	const bold = plot.filter(({ role, weight }) => HELPERS.has(role) && weight >= heavy);
	const axes = plot.filter(({ role }) => role === 'axis-name');
	const weight = Math.max(...axes.map((axis) => axis.weight));
	const contrast = Math.max(...axes.map((axis) => axis.contrast ?? Infinity));
	const px = Math.max(...axes.map((axis) => axis.px ?? Infinity));
	const over = axes.length === 0 ? [] : plot.filter((item) => (item.role === 'legend' || item.role === 'name') && !bold.includes(item)
		&& (item.weight > weight || (item.px !== null && item.px > px && !same(item.px, px)) || (item.contrast !== null && item.contrast > contrast * DARKER)));
	return { bold, over, unknown: plot.filter(({ role }) => !HELPERS.has(role) && role !== STRONG) };
}

/** 한 화면의 글을 너무 작은 것, 테마에 없는 크기인 것, 크기의 가짓수로 가른다 */
function judge({ steps, texts }: TextSizesJson) {
	const smallest = Math.min(...steps.map(({ px }) => px));
	const small = texts.filter(({ px }) => px < Math.min(SMALL, smallest) && !same(px, Math.min(SMALL, smallest)));
	const held = texts.filter((item) => !small.includes(item) && item.px <= FREE_ABOVE).toSorted((a, b) => a.px - b.px);
	const stepOf = (px: number) => steps.find((step) => same(px, step.px));
	const sizes: number[] = [];
	// 그래프 글자는 축 이름부터 범례까지 조금씩 작아진다. 그 차례가 가짓수를 채우지 않게 따로 둔다
	for (const { px } of held.filter((item) => !item.plot)) {
		const size = stepOf(px)?.px ?? px;
		if (size > smallest && ![smallest, ...sizes].some((other) => same(size, other))) sizes.push(size);
	}
	return { small, off: held.filter(({ px }) => stepOf(px) === undefined), sizes };
}

/**
 * 구간마다 규칙별로 한 줄씩 적는다. 같은 글이 멈춤점마다 다시 나오고 한 장에 같은 잘못이 여럿이라, 크기를 모아 처음 나온 멈춤점에 적는다.
 * stops 는 자리마다의 구간 번호이고 type 은 자리마다 읽은 크기다. 읽지 않은 자리는 null 이다
 */
export function typeFindings(
	stops: readonly { segment: number }[], drawn: readonly { at: number; type: TextSizesJson | null }[]
): DeckFindingJson[] {
	const segments = Map.groupBy(
		drawn.flatMap(({ at, type }) => {
			const segment = stops[at]?.segment ?? 0;
			return type === null ? [] : [{ segment, stop: at - stops.findIndex((other) => other.segment === segment), type, ...judge(type), ...judgePlot(type) }];
		}),
		({ segment }) => segment
	);
	return [...segments].flatMap(([segment, seen]) => {
		const found: DeckFindingJson[] = [];
		const add = (rule: string, stop: number, message: string, keep = KEEP): void => {
			found.push({ level: 'warning', rule, segment, stop, path: null, message: `${message} ${keep}` });
		};
		const all = (kind: 'small' | 'off'): Odd[] => seen.flatMap(({ stop, [kind]: items }) => items.map((item) => ({ ...item, segment, stop })));
		const steps = seen[0]?.type.steps ?? [];
		const [small, off] = [all('small'), all('off')];
		if (small[0]) {
			add('text-too-small', small[0].stop, `글자가 작아 뒷자리에서 읽기 어렵습니다: ${examples(small, ({ px, text }) => `${shown(px)} 「${text}」`)}.`);
		}
		if (off[0]) {
			const nearest = (px: number) => steps.filter(({ name }) => name.startsWith('--font-size-'))
				.toSorted((a, b) => Math.abs(a.px - px) - Math.abs(b.px - px))[0];
			add('font-size-off-scale', off[0].stop, `테마의 글자 크기에 없는 값입니다: ${examples(off, ({ px, text }) => {
				const step = nearest(px);
				return `${shown(px)} 「${text}」${step ? `(가까운 크기는 ${step.name} ${shown(step.px)})` : ''}`;
			})}.`);
		}
		const many = seen.find(({ sizes }) => sizes.length > MOST);
		if (many) {
			add('too-many-font-sizes', many.stop, `한 화면에 글자 크기가 ${many.sizes.length}가지입니다(${many.sizes.join(', ')}px). `
				+ `역할이 같은 글은 크기를 맞춰 ${MOST}가지까지로 줄이세요.`);
		}
		const plots = (kind: 'bold' | 'over' | 'unknown', name: (item: PlotTextJson) => string): [number, string] | null => {
			const at = seen.find(({ [kind]: items }) => items.length > 0);
			const named = [...new Set(seen.flatMap(({ [kind]: items }) => items.map((item) => `${name(item)} 「${item.text}」`)))];
			const more = named.length - EXAMPLES;
			return at ? [at.stop, named.slice(0, EXAMPLES).join(', ') + (more > 0 ? ` 외 ${more}개` : '')] : null;
		};
		const called = ({ role }: PlotTextJson): string => HELPERS.get(role) ?? role;
		const bold = plots('bold', called);
		if (bold) {
			add('plot-text-bold', bold[0], `그래프에서 거드는 글이 굵습니다: ${bold[1]}.`,
				`보통 굵기로 낮추세요. 그래프가 말하려는 값이면 역할을 ${STRONG}으로 적으세요.`);
		}
		const over = plots('over', called);
		if (over) {
			add('plot-legend-over-axis', over[0], `그래프의 범례나 이름이 축 이름보다 크거나 굵거나 짙습니다: ${over[1]}.`,
				'강약은 축 이름, 눈금, 범례의 차례입니다. 테마의 --chart-legend-* 값을 쓰세요.');
		}
		const unknown = plots('unknown', ({ role }) => role);
		if (unknown) {
			add('plot-text-role', unknown[0], `data-plot-text에 없는 역할입니다: ${unknown[1]}.`,
				`쓸 수 있는 역할은 ${[...HELPERS.keys(), STRONG].join(', ')}입니다.`);
		}
		return found;
	});
}
