// 덱 검사가 이미 그린 화면에서 부제 아래의 빈자리를 잰다. 구간의 마지막 화면에서는 본문의 세로 균형도 함께 본다.
import { loadPngCodec } from './png.server.ts';

type SkippedJson = { reason: 'no-subtitle' | 'intentional-overlap' | 'no-figure' | 'disabled' | 'uncertain-subtitle' };
type ClearanceJson = { gap: number; minimum: number } | SkippedJson | null;
/** 간격을 잴 때는 겹침을 확인하도록 부제 위 한 줄부터 찍는다. balance 는 쏠림을 잴 첫 줄이다 */
type BodyClipJson = {
	x: number; y: number; width: number; height: number; scale: number;
	balance: number | null; clearance: { minimum: number; left: number; right: number; origin: number; before: number; first: number } | SkippedJson | null;
};
type BodyResultJson = { body?: { above: number; below: number }; clearance: ClearanceJson };

/** 제목 글자의 가장자리가 번진 줄은 본문으로 세지 않는다 */
const TITLE_EDGE = 2;
/** 바탕과 이만큼 넘게 다른 화소가 한 줄에 둘 이상이면 그 줄에 그림이 있다 */
const DIFFERENT = 6;
/** 빈자리가 이보다 좁으면 그림이 본문 자리의 끝에 닿은 것으로 본다 */
const TOUCHING = 6;
/** 본문의 맨 위에 홀로 있는 이만큼 얇은 선은 제목 밑줄일 수 있다. 제목에서 이만큼 안에 있을 때만 그렇게 본다 */
const RULE = { thick: 4, near: 24 };

/** 문서 안에서 돈다. 보이는 구간의 본문 자리를 찾는다. 만든 비율이 무대와 다른 구간은 줄여 놓은 상자(.ph-fit)에서 찾는다 */
const bodyInPage = (settled: boolean): BodyClipJson | SkippedJson | null => {
	const shown = [...document.querySelectorAll('.ph-stage')].find((stage) => !stage.hasAttribute('inert'));
	const theme = shown?.querySelector<HTMLElement>(':scope > .ph-theme');
	if (!theme) return null;
	const root = theme.querySelector<HTMLElement>(':scope > .ph-fit') ?? theme;
	// Svelte 는 끈 켜기/끄기 칸을 그대로 묶은 속성을 "false" 로 적는다
	const balance = settled && !root.querySelector('[data-off-center]:not([data-off-center="false"])');
	const overlap = root.querySelector('[data-subtitle-overlap]:not([data-subtitle-overlap="false"])');
	if (overlap && !balance) return { reason: 'intentional-overlap' };
	const box = root.getBoundingClientRect();
	const scale = box.height / root.offsetHeight;
	const visible = (el: Element): boolean => {
		// 범례와 축 이름은 크기가 제목과 비슷해도 그림에 속한다
		if (el.closest('[data-plot-text]') || getComputedStyle(el).visibility !== 'visible') return false;
		for (let p: Element | null = el; p !== null && p !== root; p = p.parentElement) if (Number(getComputedStyle(p).opacity) < 0.5) return false;
		// 화면 낭독기에만 들려주려고 한 점으로 줄여 놓은 글은 보이지 않는다
		return el.getBoundingClientRect().height > 1;
	};
	/** 글이 놓인 상자와 글자의 모양. 자리와 크기는 논리 캔버스 px 다 */
	const lineOf = (el: Element) => {
		const range = document.createRange();
		range.selectNodeContents(el);
		const r = range.getBoundingClientRect();
		const { fontSize, fontWeight, color } = getComputedStyle(el);
		const [left, right] = [(r.left - box.left) / scale, (r.right - box.left) / scale];
		return {
			el, left, right, middle: (left + right) / 2, top: (r.top - box.top) / scale, bottom: (r.bottom - box.top) / scale,
			size: Number.parseFloat(fontSize), look: `${fontSize} ${fontWeight} ${color}`
		};
	};
	const linesOf = (found: Iterable<Element>) =>
		[...found].filter(visible).map(lineOf).filter(({ top, bottom }) => bottom > top).toSorted((a, b) => a.top - b.top || a.left - b.left);
	const atTop = ({ top, left }: { top: number; left: number }): boolean => top < root.offsetHeight * 0.22 && left < root.offsetWidth / 2;
	const texts = linesOf([...root.querySelectorAll('*')].filter((el) => el instanceof HTMLElement
		&& [...el.childNodes].some((node) => node instanceof Text && node.data.trim() !== '')));
	const largest = (lines: ReturnType<typeof linesOf>) => lines.filter(atTop).toSorted((a, b) => b.size - a.size)[0];
	const framed = root.querySelector('[style*="--centered-body"]')?.firstElementChild;
	const header = framed ? texts.filter(({ el }) => framed.contains(el)) : texts;
	const headings = linesOf((framed ?? root).querySelectorAll('h1, h2, h3, [role="heading"]'));
	const title = largest(headings)
		?? largest(header.filter(({ size }) => size >= 28));
	// 제목과 바로 아래 부제 하나를 찾는다. 한 요소에서 줄바꿈한 글은 Range가 마지막 줄까지 담는다.
	const subtitles: typeof header = [];
	const lastLine = () => {
		if (!title) return null;
		let last = title;
		for (const line of header) {
			const aligned = Math.min(Math.abs(line.left - title.left), Math.abs(line.middle - title.middle)) < 6;
			const gap = line.top - last.bottom;
			if (title.el.contains(line.el) || !aligned || gap < -14 || line.bottom <= last.bottom) continue;
			const goesOn = line.look === last.look && gap < line.size * 0.6;
			const subtitle = last.look === title.look && line.size < title.size && line.size >= 18 && gap < 22;
			if (!goesOn && !subtitle) break;
			if (line.look !== title.look) subtitles.push(line);
			last = line;
		}
		return last;
	};
	const last = lastLine();
	const head = framed && header.length ? (framed.getBoundingClientRect().bottom - box.top) / scale : last?.bottom;
	// 범례와 다른 제목을 부제로 세지 않는다. 기존 쏠림 검사의 제목 덩어리는 그대로 둔다.
	const label = (el: Element) => el.closest('h1, legend, figcaption, [role="list"], ul, ol, .legend')
		|| (el.matches('.unit, .tick') && root.querySelector('.unit') && root.querySelector('.tick'));
	// 제목 다음의 작은 제목은 본문 소제목일 수도 있다. 표시 없는 낱개 이름표도 후보로만 남긴다.
	const ambiguous = (el: Element) => el.closest('h2, h3, [role="heading"]') || (el.matches('span') && el.parentElement === title?.el.parentElement);
	const subtitle = !overlap && last && last.look !== title?.look && !label(last.el) && !ambiguous(last.el) ? last : null;
	// 머리말의 자리나 글자 크기가 낯선 장은 확실히 부제가 없는 장과 가른다. 자동으로 고치라고 하지 않는다.
	const possibleSubtitle = () => {
		const candidate = title ?? headings[0] ?? header.find((line) => line.size >= 28 && line.top < root.offsetHeight / 2);
		return header.some((line) => !label(line.el) && (
			line.el.closest('.subtitle, [data-object-from="/subtitle"]') ||
			(candidate && !candidate.el.contains(line.el) && line.size >= 14 && line.size < candidate.size
				&& line.top >= candidate.bottom - 14 && line.top <= candidate.bottom + 48
				&& Math.min(Math.abs(line.left - candidate.left), Math.abs(line.middle - candidate.middle), Math.abs(line.right - candidate.right)) <= 32)
		));
	};
	const excluded: SkippedJson = { reason: overlap ? 'intentional-overlap' : !subtitle && possibleSubtitle() ? 'uncertain-subtitle' : 'no-subtitle' };
	const balanced = balance && head !== undefined ? Math.ceil(box.top + head * scale) : null;
	// 부제 후보도 테마가 검사를 끈 경우에는 재지 못한 자리로 남기지 않는다.
	if (!subtitle && balanced === null && excluded.reason !== 'uncertain-subtitle') return excluded;
	const probe = document.createElement('i');
	probe.style.cssText = 'position: absolute; visibility: hidden; height: calc(var(--layout-source-bottom) + 1.4 * var(--layout-source-font-size))';
	root.append(probe);
	const foot = root.offsetHeight - probe.offsetHeight;
	probe.style.height = 'var(--layout-title-clearance)';
	const value = getComputedStyle(theme).getPropertyValue('--layout-title-clearance');
	const minimum = CSS.supports('height', value) ? Number.parseFloat(getComputedStyle(probe).height) : NaN;
	probe.remove();
	const x = Math.round(box.left);
	const width = Math.round(box.width);
	const bottom = Math.floor(box.top + foot * scale);
	const skip = (reading: SkippedJson | null): BodyClipJson | SkippedJson | null => {
		if (balanced === null || balanced >= bottom) return reading;
		return { x, y: balanced, width, height: bottom - balanced, scale: 1 / scale, balance: 0, clearance: reading };
	};
	if (minimum === 0) return skip({ reason: 'disabled' });
	if (!subtitle) return skip(excluded);
	if (!Number.isFinite(minimum)) return skip(null);

	// 양옆으로도 최솟값만큼만 본다. 쏠림은 본문 전체에서 재므로 사진은 한 장에 두 범위를 담는다.
	const left = Math.max(x, Math.round(box.left + (Math.min(...subtitles.map((line) => line.left)) - minimum) * scale));
	const right = Math.min(x + width, Math.round(box.left + (Math.max(...subtitles.map((line) => line.right)) + minimum) * scale));
	const origin = Math.round(box.top + subtitle.bottom * scale);
	let first = origin;
	let before = Math.max(0, Math.floor(box.top + (subtitles[0]?.top ?? subtitle.top) * scale) - 1);
	// 공용 틀의 제목 장식과, 제목에 붙여 폭을 채운 띠나 밑줄은 그림이 아니다.
	const block = framed ?? subtitle.el.closest('header')?.querySelector('hr, div:empty');
	if (block) first = Math.max(first, Math.round(block.getBoundingClientRect().bottom));
	else {
		const rules = [...root.querySelectorAll('div:empty, hr')].filter(visible).map((el) => el.getBoundingClientRect())
			.filter((r) => r.width >= box.width / 2 && r.bottom > origin && (r.height <= 4 * scale || r.top <= box.top));
		for (const r of rules) {
			if (r.bottom > origin + 24 * scale) continue;
			// 같은 폭과 두께의 선이 이어지면 그림의 격자선이다.
			if (rules.some((other) => other.top > r.bottom && Math.abs(other.left - r.left) < 1
				&& Math.abs(other.width - r.width) < 1 && Math.abs(other.height - r.height) < 1)) continue;
			first = Math.max(first, Math.round(r.bottom));
			if (r.top <= box.top) before = first;
		}
	}
	// 띠 바로 뒤의 첫 줄은 본문 바탕색이다.
	if (first > origin) first += 1;
	if (first >= bottom || left >= right) return skip(null);
	const start = balanced === null ? left : x;
	const y = Math.min(balanced ?? first, before, first - 1);
	return {
		x: start, y, width: balanced === null ? right - left : width, height: bottom - y, scale: 1 / scale,
		balance: balanced === null ? null : balanced - y,
		clearance: { minimum, left: left - start, right: right - start, origin: origin - y, before: before - y, first: first - y }
	};
};

/** 부제 아래의 표본 자체가 그림일 수 있다. 부제 뒤에서 색이 갑자기 바뀌고 같은 색이 본문까지 이어지는 열을 찾는다.
 * 부제 위부터 같은 바탕이나 서서히 변하는 그러데이션, 본문 전에 끝난 글자 획은 빼고 본다. */
function alreadyDrawn(rgba: Uint8Array, width: number, left: number, right: number, before: number, first: number): boolean {
	if (first - before < 2) return false;
	const stride = width * 4;
	const differs = (a: number, b: number, limit: number) => {
		for (let c = 0; c < 3; c += 1) if (Math.abs((rgba[a + c] ?? 0) - (rgba[b + c] ?? 0)) > limit) return true;
		return false;
	};
	let previous = -1;
	for (let x = left; x < right; x += 1) {
		const top = before * stride + x * 4;
		const at = first * stride + x * 4;
		let edge = at;
		if (!differs(at, top, DIFFERENT)) continue;
		while (edge > top && !differs(at, edge - stride, 1)) edge -= stride;
		if (edge === at || edge === top || !differs(edge, edge - stride, DIFFERENT)) continue;
		// 이웃한 두 열에서 같은 높이에 그림이 시작해야 한다.
		if (previous === edge - 4) return true;
		previous = edge;
	}
	return false;
}

/** 그림 위의 첫 줄은 부제 간격에 그대로 쓴다. 쏠림을 잴 때만 가장자리에 닿은 그림과 제목 밑줄을 따로 다룬다 */
async function measure(png: Uint8Array, clip: BodyClipJson): Promise<BodyResultJson> {
	const { width, height, rgba } = (await loadPngCodec()).decode(png);
	const { clearance, balance } = clip;
	const sample = Math.min((balance ?? 0) + TITLE_EDGE, height - 1) * width * 4;
	const drawn = (row: number, band?: { left: number; right: number; reference: number }): boolean => {
		let count = 0;
		for (let x = band?.left ?? 0; x < (band?.right ?? width); x += 1) {
			const at = (row * width + x) * 4;
			// 가로 그러데이션에서도 같은 열의 바탕색과 견준다
			const start = band ? (band.reference * width + x) * 4 : sample;
			for (let channel = 0; channel < 3; channel += 1) {
				if (Math.abs((rgba[at + channel] ?? 0) - (rgba[start + channel] ?? 0)) <= DIFFERENT) continue;
				count += 1;
				break;
			}
			if (count === 2) return true;
		}
		return false;
	};
	const next = (from: number, wanted: boolean): number => {
		let row = from;
		while (row < height && drawn(row) !== wanted) row += 1;
		return row;
	};
	const result: BodyResultJson = { clearance: null };
	if (clearance && 'minimum' in clearance) {
		const { first, left, right, origin, before, minimum } = clearance;
		const band = { left, right, reference: first - 1 };
		// 부제의 끝 획이 바탕 표본에 남기도 한다. 바로 아래가 같은 단색으로 비었다면 그 줄을 바탕으로 쓴다.
		const edge = (band.reference * width + left) * 4;
		const blank = (x: number) => {
			const at = (first * width + x) * 4;
			return rgba[at] === rgba[edge] && rgba[at + 1] === rgba[edge + 1] && rgba[at + 2] === rgba[edge + 2];
		};
		let x = left;
		while (x < right && blank(x)) x += 1;
		if (x === right) band.reference = first;
		let top = first;
		if (alreadyDrawn(rgba, width, left, right, before, first)) top = origin;
		else while (top < height && !drawn(top, band)) top += 1;
		result.clearance = top === height ? { reason: 'no-figure' } : { gap: Math.round((top - origin) * clip.scale), minimum };
	} else result.clearance = clearance;
	if (balance === null) return result;
	const first = next(balance + TITLE_EDGE, true);
	if (first >= height) return result;
	let last = height - 1;
	while (!drawn(last)) last -= 1;
	const above = (first - balance) * clip.scale;
	const below = (height - 1 - last) * clip.scale;
	if (Math.min(above, below) < TOUCHING) return result;
	result.body = { above, below };
	const end = next(first, false);
	if (above <= RULE.near && (end - first) * clip.scale <= RULE.thick && end <= last) {
		const underRule = (next(end, true) - end) * clip.scale;
		if (Math.abs(underRule - below) < Math.abs(above - below)) result.body.above = underRule;
	}
	return result;
}

/** 배선(src/apps/cli/print-deck.ts)이 capture 의 포트에 넣는다 */
export const measureBody = { find: bodyInPage, measure };
