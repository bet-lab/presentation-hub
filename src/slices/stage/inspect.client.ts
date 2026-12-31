import { createRuler, elementAt, firstText, nameOf, readSight, trying, type Ruler, type Sight } from './element-read.client.ts';
import type { BoxJson } from './element-tool.wire.ts';
import type {
	GuideJson, GuidesJson, InspectedElementJson, InspectionJson, InspectLettersJson, InspectQueryJson, ValueSourceJson
} from './inspect.wire.ts';
import type { StageFrame } from './mount.client.ts';
import type { ObjectStage } from './object.client.ts';
import { ownFamilyName } from './overlay.client.ts';
import { createBench, sourceOf, tokensOf, type Bench, type Tracked } from './value-source.client.ts';

// 그려진 화면에서 여백·제목 기준선·단과, 고른 요소의 자리와 글자 값을 읽는다. 장면이 줄여 놓였어도 덱 캔버스의 px 로 낸다. 화면은 읽기
// 전과 같다.

const hundredths = (value: number): number => Math.round(value * 100) / 100;
const isSame = (a: number, b: number): boolean => Math.abs(a - b) <= 0.05;
const pixels = (text: string): number | null => (/^-?[\d.]+px$/.test(text) ? Number.parseFloat(text) : null);

/** 장면의 상자를 덱 캔버스로 옮기고, 테마의 길이를 px 로 읽는 자 */
type Scale = { readonly ruler: Ruler; readonly root: HTMLElement; readonly bench: Bench; readonly times: number; boxOf(place: Element | DOMRect): BoxJson; lengthOf(token: string): number | null };

function scaleOf(frame: StageFrame, bench: Bench): Scale {
	const ruler = createRuler(frame);
	const { scale, offset } = frame.within;
	const { root } = bench;
	return {
		ruler, root, bench, times: scale.value,
		boxOf: (place) => {
			const { x, y, w, h } = ruler.boxOf(place);
			return { x: hundredths(offset.x + x * scale.value), y: hundredths(offset.y + y * scale.value), w: hundredths(w * scale.value), h: hundredths(h * scale.value) };
		},
		lengthOf: (token) => {
			if (getComputedStyle(root).getPropertyValue(token).trim() === '') return null;
			return trying(root, (wear) => {
				wear(`text-indent:var(${token})!important`);
				const css = getComputedStyle(root);
				// 길이로 쓸 수 없는 값은 0 으로 계산된다
				return CSS.supports('text-indent', css.getPropertyValue(token).trim()) && /^-?[\d.]+px$/.test(css.textIndent)
					? hundredths(Number.parseFloat(css.textIndent)) : null;
			});
		}
	};
}

const guide = (scale: Scale, drawn: number, token: string): GuideJson => ({ drawn: hundredths(drawn), token, theme: scale.lengthOf(token) });

// ---------- 안내선 ----------

type Line = { readonly box: BoxJson; /** 글자가 선 높이 */ readonly baseline: number };

/** 보이는 글의 줄. 위아래는 줄 높이까지다. 글 줄의 상자는 글꼴의 위아래 길이이므로 글자가 선 높이는 그 비로 가른다 */
function linesOf(element: Element, scale: Scale): readonly Line[] {
	const doc = element.ownerDocument;
	const pen = doc.createElement('canvas').getContext('2d');
	const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const range = doc.createRange();
	const lines: Line[] = [];
	for (let node = walker.nextNode(); pen !== null && node !== null; node = walker.nextNode()) {
		const holder = node.parentElement;
		if (node.nodeValue?.trim() === '' || holder === null || !scale.ruler.isShown(holder)) continue;
		const { fontStyle, fontWeight, fontSize, fontFamily, lineHeight } = getComputedStyle(holder);
		pen.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
		const { fontBoundingBoxAscent, fontBoundingBoxDescent } = pen.measureText('x');
		const [above, below] = [Math.round(fontBoundingBoxAscent), Math.round(fontBoundingBoxDescent)];
		const unit = scale.ruler.unitOf(holder) * scale.times;
		range.selectNodeContents(node);
		for (const rect of range.getClientRects()) {
			const { x, y, w, h } = scale.boxOf(rect);
			if (w <= 1 || h <= 1) continue;
			// 도형 안의 글에는 줄 높이가 없고, 돌려 놓은 글은 높이가 글꼴의 길이와 달라 보이는 상자 그대로 둔다
			const isFlat = !(holder instanceof SVGElement) && Math.abs(h - (above + below) * unit) <= 2;
			// 남는 줄 높이를 위아래로 나눌 때 위쪽은 px 아래를 버린다. 브라우저가 줄을 놓는 셈과 같다
			const spare = isFlat ? (pixels(lineHeight) ?? above + below) - above - below : 0;
			lines.push({ box: { x, y: hundredths(y - Math.floor(spare / 2) * unit), w, h: hundredths(h + spare * unit) }, baseline: hundredths(y + h * above / (above + below)) });
		}
	}
	return lines;
}

/** 요소가 글 앞에 놓은 글머리표의 왼쪽 끝. 없으면 null 이다 */
function markLeft(element: Element, scale: Scale): number | null {
	const mark = getComputedStyle(element, '::before');
	if (/^(?:none|normal)$/.test(mark.content) || /^(?:absolute|fixed)$/.test(mark.position)) return null;
	const { borderLeftWidth, paddingLeft } = getComputedStyle(element);
	return scale.boxOf(element).x + (Number.parseFloat(borderLeftWidth) + Number.parseFloat(paddingLeft)) * scale.ruler.unitOf(element) * scale.times;
}

type Edges = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
const edgesOf = ({ x, y, w, h }: BoxJson): Edges => ({ left: x, top: y, right: x + w, bottom: y + h });

/** 요소의 그림이나 글이 화면에 보이는 만큼. 글은 상자가 아니라 줄의 끝까지다. 캔버스 밖이거나 다 잘렸으면 null 이다 */
function shownBox({ element, picture }: Sight['choices'][number], frame: StageFrame, scale: Scale, { width, height }: ObjectStage['canvas']): BoxJson | null {
	if (!scale.ruler.isShown(element)) return null;
	let open: Edges = { left: 0, top: 0, right: width, bottom: height };
	for (let at = picture ? element.parentElement : element; at !== null && at !== frame.target; at = at.parentElement) {
		const { overflowX, overflowY } = getComputedStyle(at);
		if (overflowX === 'visible' && overflowY === 'visible') continue;
		const outer = edgesOf(scale.boxOf(at));
		if (overflowX !== 'visible') open = { ...open, left: Math.max(open.left, outer.left), right: Math.min(open.right, outer.right) };
		if (overflowY !== 'visible') open = { ...open, top: Math.max(open.top, outer.top), bottom: Math.min(open.bottom, outer.bottom) };
	}
	const parts = (picture ? [scale.boxOf(element)] : linesOf(element, scale).map(({ box }) => box)).map(edgesOf);
	const mark = picture ? null : markLeft(element, scale);
	const seen = parts.map((part) => ({
		left: Math.max(open.left, Math.min(part.left, mark ?? part.left)), top: Math.max(open.top, part.top),
		right: Math.min(open.right, part.right), bottom: Math.min(open.bottom, part.bottom)
	})).filter(({ left, top, right, bottom }) => right > left && bottom > top);
	if (seen.length === 0) return null;
	const [x, y] = [Math.min(...seen.map(({ left }) => left)), Math.min(...seen.map(({ top }) => top))];
	return {
		x: hundredths(x), y: hundredths(y),
		w: hundredths(Math.max(...seen.map(({ right }) => right)) - x), h: hundredths(Math.max(...seen.map(({ bottom }) => bottom)) - y)
	};
}

/** 줄마다 글자가 선 높이. 한 줄에 놓인 조각은 하나로 센다 */
function baselinesOf(element: Element, scale: Scale): readonly number[] {
	const lines: number[] = [];
	for (const { baseline } of linesOf(element, scale)) if (!lines.some((other) => Math.abs(other - baseline) < 2)) lines.push(baseline);
	return lines.sort((a, b) => a - b);
}

/** 가장 바깥의 넓은 격자와 그 단. 단 사이를 벌려 놓는 격자는 단의 자리를 셈하지 못해 넘긴다 */
function columnsOf(sight: Sight, frame: StageFrame, scale: Scale): GuidesJson['columns'] {
	for (const { element } of sight.screen.all) {
		const css = getComputedStyle(element);
		if (!css.display.includes('grid') || !scale.ruler.isShown(element) || !/^(?:normal|start|left|flex-start|stretch|center)$/.test(css.justifyContent)) continue;
		const sizes = css.gridTemplateColumns.split(' ').filter((track) => track.endsWith('px')).map(Number.parseFloat);
		const unit = scale.ruler.unitOf(element) * scale.times;
		const box = scale.boxOf(element);
		if (sizes.length < 2 || box.w < 480 || sizes.some((size) => size * unit < 40)) continue;
		const [gap, border, padding, end] = [css.columnGap, css.borderLeftWidth, css.paddingLeft, css.paddingRight].map((size) => Number.parseFloat(size) || 0);
		const inner = (element instanceof HTMLElement ? element.clientWidth : 0) - padding - end;
		const taken = sizes.reduce((sum, size) => sum + size, 0) + gap * (sizes.length - 1);
		let x = box.x + (border + padding + (css.justifyContent === 'center' ? (inner - taken) / 2 : 0)) * unit;
		const tracks = sizes.map((size) => {
			const track = { x: hundredths(x), w: hundredths(size * unit) };
			x += (size + gap) * unit;
			return track;
		});
		return { box, tracks, gap: guide(scale, gap * unit, '--layout-column-gap') };
	}
	return null;
}

/** 화면에 보이는 요소와 그 보이는 만큼의 상자 */
type Shown = ReadonlyMap<Element, BoxJson>;

function guidesOf(sight: Sight, visible: Shown, frame: StageFrame, scale: Scale, { width, height }: ObjectStage['canvas']): GuidesJson {
	const shown = sight.choices.flatMap(({ element, picture }) => {
		const box = visible.get(element);
		if (box === undefined) return [];
		const isBackdrop = picture && box.x <= 1 && box.y <= 1 && box.x + box.w >= width - 1 && box.y + box.h >= height - 1;
		return isBackdrop ? [] : [{ element, box }];
	});
	const title = shown.find(({ element }) => element.matches('h1')) ?? shown.find(({ element }) => element.matches('h2')) ?? null;
	const top = Math.min(...shown.map(({ box }) => box.y));
	const edges = {
		top, left: Math.min(...shown.map(({ box }) => box.x)),
		right: width - Math.max(...shown.map(({ box }) => box.x + box.w)), bottom: height - Math.max(...shown.map(({ box }) => box.y + box.h))
	};
	return {
		margins: shown.length === 0 ? null : {
			// 제목으로 시작하는 화면의 위쪽은 테마의 제목 자리가 정한다
			top: guide(scale, edges.top, title !== null && title.box.y <= top + 1 ? '--layout-title-top' : '--layout-margin-top'),
			right: guide(scale, edges.right, '--layout-margin-right'),
			bottom: guide(scale, edges.bottom, '--layout-margin-bottom'),
			left: guide(scale, edges.left, '--layout-margin-left')
		},
		title: title && { box: title.box, baselines: baselinesOf(title.element, scale) },
		columns: columnsOf(sight, frame, scale)
	};
}

// ---------- 고른 요소 ----------

const LAYOUT: readonly string[] = [
	'--layout-margin-top', '--layout-margin-left', '--layout-margin-right', '--layout-margin-bottom',
	'--layout-title-top', '--layout-title-gap', '--layout-title-max-width', '--layout-column-gap'
];

function lettersOf(text: Element, frame: StageFrame, scale: Scale): InspectLettersJson {
	const css = getComputedStyle(text);
	const { root, bench } = scale;
	const drawn = scale.ruler.unitOf(text) * scale.times;
	const written = Number.parseFloat(css.fontSize);
	const isToken = (value: number | null) => (token: string): boolean => {
		const length = scale.lengthOf(token);
		return value !== null && length !== null && isSame(value, length);
	};
	const declared = (token: string): string => getComputedStyle(root).getPropertyValue(token).trim();
	const track = (properties: readonly string[], trials: readonly [string, string], read: () => string): Tracked => ({ properties, trials, read });
	/** 줄 높이와 자간은 글자 크기를 묶어 두고 본다. 크기를 정한 이름을 줄 높이의 출처로 적지 않는다 */
	const pinned = <T>(read: () => T): T => trying(text, (wear) => {
		wear(`font-size:${css.fontSize}!important`);
		return read();
	});
	const size = sourceOf(text, bench, track(['font-size', 'font'], ['37.5px', '3.5px'], () => css.fontSize), isToken(written));
	const weight = sourceOf(text, bench, track(['font-weight', 'font'], ['137', '863'], () => css.fontWeight), (token) => declared(token) === css.fontWeight);
	const leading = pixels(css.lineHeight);
	const tracking = pixels(css.letterSpacing);
	return {
		size: { value: hundredths(written * drawn), source: size }, written: hundredths(written),
		weight: { value: Number(css.fontWeight), source: weight },
		leading: {
			value: leading === null ? null : hundredths(leading * drawn),
			source: pinned(() => sourceOf(text, bench, track(['line-height', 'font'], ['3.5', '0.35'], () => css.lineHeight), (token) =>
				leading !== null && isSame(Number(declared(token)) * written, leading) || isToken(leading)(token)))
		},
		tracking: {
			value: tracking === null ? null : hundredths(tracking * drawn),
			source: pinned(() => sourceOf(text, bench, track(['letter-spacing'], ['7.5px', '-3.5px'], () => css.letterSpacing), (token) =>
				tracking !== null && isSame((/^-?[\d.]+em$/.test(declared(token)) ? Number.parseFloat(declared(token)) : NaN) * written, tracking) || isToken(tracking)(token)))
		},
		families: {
			value: css.fontFamily.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((family) => {
				const own = ownFamilyName(text.ownerDocument, frame.theme, family);
				return { name: own ?? family.trim().replace(/^(["'])(.*)\1$/, '$2'), own: own !== null };
			}),
			source: sourceOf(text, bench, track(['font-family', 'font'], ['ph-trial-one', 'ph-trial-two'], () => css.fontFamily), () => true)
		}
	};
}

/** 자리와 폭은 물려받지 않아 규칙을 찾지 않는다. 덱이 옮긴 값과 테마의 레이아웃 값만 가리고 나머지는 모른다고 한다 */
function spotSource(frame: StageFrame, scale: Scale, element: Element, side: 'place' | 'width'): ValueSourceJson {
	const isWorn = frame.values.worn().some(({ item, seen }) => seen.some((one) =>
		(item.move !== null && side === 'place' || item.cols !== null || item.swap !== null) && one.element.contains(element) ||
		item.width !== null && side === 'width' && one.element === element));
	if (isWorn) return { kind: 'element' };
	const now = scale.boxOf(element);
	const read = (): string => {
		const { x, y, w } = scale.boxOf(element);
		return side === 'place' ? `${x} ${y}` : String(w);
	};
	const css = getComputedStyle(scale.root);
	const written = new Map(LAYOUT.map((token) => [token, css.getPropertyValue(token).trim()]));
	// 적힌 값에서 1px 만 움직인다. 글이 짧아 닿지 않은 폭의 한계처럼 지금 자리를 정하지 않은 값은 걸리지 않는다. 글자 크기에 견준 값도 그 뜻이 남는다
	const nudge = (by: string) => (name: string): string => `calc((${written.get(name) ?? '0px'}) ${by})`;
	const { nearest } = tokensOf(scale.bench, { properties: [], trials: [nudge('+ 1px'), nudge('- 1px')], read }, LAYOUT);
	if (nearest.length === 0) return { kind: 'unknown' };
	const lengths = nearest.map(scale.lengthOf);
	const sizes = side === 'place' ? [now.x, now.y] : [now.w];
	return { kind: 'theme', tokens: nearest, exact: nearest.length === sizes.length && sizes.every((size) => lengths.some((length) => length !== null && isSame(length, size))) };
}

function describe(at: number, sight: Sight, visible: Shown, frame: StageFrame, scale: Scale): InspectedElementJson | null {
	const element = sight.choices[at]?.element ?? null;
	const seen = sight.seenOf(element);
	if (element === null || seen === null || !visible.has(element)) return null;
	const picture = sight.choices[at]?.picture === true;
	const text = picture ? null : firstText(seen, scale.ruler);
	return {
		at, name: nameOf(sight, seen), text: picture ? '' : sight.wordsOf(seen), box: scale.boxOf(element),
		place: spotSource(frame, scale, element, 'place'), width: spotSource(frame, scale, element, 'width'),
		letters: text && lettersOf(text, frame, scale)
	};
}

/** 쪽 번호와 출처, 바닥글은 장면이 아니라 무대가 그려 고를 수 있는 요소에 들지 않는다 */
const isPageFrame = (scale: Scale, { x, y }: { readonly x: number; readonly y: number }): boolean =>
	[...scale.root.shadowRoot?.querySelectorAll('.ph-page-source, .ph-page-footer, .ph-page-number') ?? []].some((line) => {
		const range = line.ownerDocument.createRange();
		range.selectNodeContents(line);
		return [...range.getClientRects()].some(rect => {
			const box = scale.boxOf(rect);
			return x >= box.x - 4 && x <= box.x + box.w + 4 && y >= box.y - 4 && y <= box.y + box.h + 4;
		});
	});

export function inspectStage({ segment, canvas }: ObjectStage, pick: InspectQueryJson['pick']): InspectionJson {
	const { frame } = segment.placed;
	const { props } = frame.overlay;
	// 장면을 그리지 못해 대신 놓은 상자에는 잴 것이 없다
	if (props === null) return { guides: { margins: null, title: null, columns: null }, elements: [], picked: pick && { missed: 'empty' } };
	// 테마는 무대 뿌리의 하나뿐인 자식에 건다. 비율이 다른 장면의 자리는 그 안의 상자다
	const bench = createBench(frame.target.closest<HTMLElement>('.ph-theme') ?? frame.target);
	return frame.values.peek(() => {
		const sight = readSight(frame.target, props);
		const scale = scaleOf(frame, bench);
		const { offset } = frame.within;
		const visible: Shown = new Map(sight.choices.flatMap((choice) => {
			const box = shownBox(choice, frame, scale, canvas);
			return box === null ? [] : [[choice.element, box] as const];
		}));
		// 차례는 온 목록에서 센다. 보이는 것이 달라져도 고른 요소의 차례는 그대로다
		const pickable: Sight = { ...sight, choices: sight.choices.filter(({ element }) => visible.has(element)) };
		const page = pick !== null && 'x' in pick && isPageFrame(scale, pick);
		const chosen = pick === null || page ? -1 : 'at' in pick ? pick.at : sight.choices.findIndex(({ element }) =>
			element === elementAt(pickable, scale.ruler, { x: (pick.x - offset.x) / scale.times, y: (pick.y - offset.y) / scale.times }));
		const missed = page ? 'page-frame' : 'empty';
		const found: InspectionJson = {
			guides: guidesOf(sight, visible, frame, scale, canvas),
			elements: sight.choices.map(({ element, picture }) => {
				const seen = sight.seenOf(element);
				const box = visible.has(element) ? scale.boxOf(element) : { x: 0, y: 0, w: 0, h: 0 };
				return { name: seen ? nameOf(sight, seen) : '', text: seen && !picture ? sight.wordsOf(seen) : '', box };
			}),
			picked: pick && (describe(chosen, sight, visible, frame, scale) ?? { missed })
		};
		bench.calm();
		return found;
	});
}

/** 전체 비교는 검사 고르개와 같은 차례로 줄 수만 읽는다. 글자 값의 출처를 찾기 위해 스타일을 바꿀 필요가 없다. */
export function inspectLines({ segment }: ObjectStage) {
	const { frame } = segment.placed;
	const { props } = frame.overlay;
	if (!props) throw new Error('장면이 없습니다.');
	const sight = readSight(frame.target, props);
	const scale = scaleOf(frame, createBench(frame.target.closest<HTMLElement>('.ph-theme') ?? frame.target));
	return sight.choices.flatMap(({ element, picture }, at) => {
		const seen = sight.seenOf(element);
		if (picture || !seen || !scale.ruler.isShown(element)) return [];
		const text = sight.wordsOf(seen);
		const count = baselinesOf(element, scale).length;
		if (!text) return [];
		if (!count) throw new Error('글자의 줄 수를 읽지 못했습니다.');
		return [{ at, name: nameOf(sight, seen), text, count, element }];
	});
}
