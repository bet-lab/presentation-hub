// 덱 검사가 글자 크기를 보는 눈. 멈춤점마다 읽은 크기를 테마의 글자 크기와 견주어 경고 세 가지를 낸다: 너무 작은 글자, 테마에 없는 크기,
// 한 화면에 너무 많은 가짓수. 틀을 벗어난 크기가 좋을 때도 있으므로, 고치라고만 하지 않고 그대로 둘 길을 함께 적는다.
import type { DeckFindingJson } from './deck-check.wire.ts';

/** 테마가 글자 크기로 정한 값(steps)과 한 화면에 보이는 글의 크기(texts). 논리 캔버스 px 다 */
export type TextSizesJson = { steps: { name: string; px: number }[]; texts: { text: string; px: number }[] };

/** 이보다 작으면 뒷자리에서 읽히지 않는다. 테마의 가장 작은 크기가 더 작으면 그 크기를 따른다 */
const SMALL = 14;
/** 이보다 큰 글자는 한 장을 이끄는 숫자나 짧은 말이라 구도에 맞춰 자유롭게 정한다 */
const FREE_ABOVE = 64;
/** 가장 작은 단계(눈금, 출처)와 자유로운 큰 글자를 빼고, 한 화면에 둘 수 있는 크기의 가짓수 */
const MOST = 5;
/** 보고에 보기로 적는 크기의 수 */
const EXAMPLES = 3;
const KEEP = '의도한 크기면 그대로 두세요. 장면의 요소에 data-free-size를 달면 그 안의 글은 다시 알리지 않습니다.';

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

/** 한 화면의 글을 너무 작은 것, 테마에 없는 크기인 것, 크기의 가짓수로 가른다 */
function judge({ steps, texts }: TextSizesJson) {
	const smallest = Math.min(...steps.map(({ px }) => px));
	const small = texts.filter(({ px }) => px < Math.min(SMALL, smallest) && !same(px, Math.min(SMALL, smallest)));
	const held = texts.filter((item) => !small.includes(item) && (item.px <= FREE_ABOVE || same(item.px, FREE_ABOVE)));
	const stepOf = (px: number) => steps.find((step) => same(px, step.px));
	const sizes = new Set(held.filter(({ px }) => px > smallest && !same(px, smallest)).map(({ px }) => stepOf(px)?.px ?? Math.round(px)));
	return { small, off: held.filter(({ px }) => stepOf(px) === undefined), sizes: [...sizes].toSorted((a, b) => a - b) };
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
			return type === null ? [] : [{ segment, stop: at - stops.findIndex((other) => other.segment === segment), type, ...judge(type) }];
		}),
		({ segment }) => segment
	);
	return [...segments].flatMap(([segment, seen]) => {
		const found: DeckFindingJson[] = [];
		const add = (rule: string, stop: number, message: string): void => {
			found.push({ level: 'warning', rule, segment, stop, path: null, message: `${message} ${KEEP}` });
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
		const many = seen.toSorted((a, b) => b.sizes.length - a.sizes.length)[0];
		if (many && many.sizes.length > MOST) {
			add('too-many-font-sizes', many.stop, `한 화면에 글자 크기가 ${many.sizes.length}가지입니다(${many.sizes.join(', ')}px). `
				+ `역할이 같은 글은 크기를 맞춰 ${MOST}가지까지로 줄이세요.`);
		}
		return found;
	});
}
