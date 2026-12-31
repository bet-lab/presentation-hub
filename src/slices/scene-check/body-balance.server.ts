// 덱 검사가 이미 그린 화면에서 부제 아래의 빈자리를 잰다. 구간의 마지막 화면에서는 본문의 세로 균형도 함께 본다.
import { loadPngCodec } from './png.server.ts';

type ExcludedJson = { reason: 'no-subtitle' | 'intentional-overlap' };
type ClearanceJson = { gap: number; minimum: number } | ExcludedJson | null;
/** 간격을 잴 때는 바탕색을 읽을 한 줄을 앞에 더 찍는다. balance 는 쏠림을 잴 첫 줄이다 */
type BodyClipJson = {
	x: number; y: number; width: number; height: number; scale: number;
	balance: number | null; clearance: { minimum: number } | ExcludedJson | null;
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
const bodyInPage = (settled: boolean): BodyClipJson | ExcludedJson | null => {
	const shown = [...document.querySelectorAll('.ph-stage')].find((stage) => !stage.hasAttribute('inert'));
	const theme = shown?.querySelector<HTMLElement>(':scope > .ph-theme');
	if (!theme) return null;
	const root = theme.querySelector<HTMLElement>(':scope > .ph-fit') ?? theme;
	// Svelte 는 끈 켜기/끄기 칸을 그대로 묶은 속성을 "false" 로 적는다
	const balance = settled && !root.querySelector('[data-off-center]:not([data-off-center="false"])');
	const overlap = root.querySelector('[data-subtitle-overlap]:not([data-subtitle-overlap="false"])');
	const excluded: ExcludedJson = { reason: overlap ? 'intentional-overlap' : 'no-subtitle' };
	if (overlap && !balance) return excluded;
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
			el, left, middle: (left + right) / 2, top: (r.top - box.top) / scale, bottom: (r.bottom - box.top) / scale,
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
	const title = largest(linesOf((framed ?? root).querySelectorAll('h1, h2, h3, [role="heading"]')))
		?? largest(header.filter(({ size }) => size >= 28));
	// 제목과 바로 아래 부제 하나를 찾는다. 한 요소에서 줄바꿈한 글은 Range가 마지막 줄까지 담는다.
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
			last = line;
		}
		return last;
	};
	const last = lastLine();
	const subtitle = !overlap && last && last.look !== title?.look ? last.bottom : null;
	const head = framed && header.length ? (framed.getBoundingClientRect().bottom - box.top) / scale : last?.bottom;
	if (subtitle === null && (!balance || head === undefined)) return excluded;
	const probe = document.createElement('i');
	probe.style.cssText = 'position: absolute; visibility: hidden; height: calc(var(--layout-source-bottom) + 1.4 * var(--layout-source-font-size))';
	root.append(probe);
	const foot = root.offsetHeight - probe.offsetHeight;
	probe.style.height = 'var(--layout-title-clearance)';
	const minimum = Number.parseFloat(getComputedStyle(probe).height);
	probe.remove();
	const row = (value: number) => Math.ceil(box.top + value * scale);
	// 그림이 첫 줄부터 폭을 채워도 바탕색을 읽도록 부제의 마지막 줄을 한 화소 더 찍는다
	const from = subtitle === null ? row(head ?? 0) : row(subtitle) - 1;
	const height = Math.floor(box.top + foot * scale) - from;
	if (height <= 0) return subtitle === null ? excluded : null;
	return {
		x: Math.round(box.left), y: from, width: Math.round(box.width), height, scale: 1 / scale,
		balance: balance && head !== undefined ? Math.max(0, row(head) - from) : null,
		clearance: subtitle === null ? excluded : Number.isFinite(minimum) && minimum > 0 ? { minimum } : null
	};
};

/** 그림 위의 첫 줄은 부제 간격에 그대로 쓴다. 쏠림을 잴 때만 가장자리에 닿은 그림과 제목 밑줄을 따로 다룬다 */
async function measure(png: Uint8Array, clip: BodyClipJson): Promise<BodyResultJson> {
	const { width, height, rgba } = (await loadPngCodec()).decode(png);
	const { clearance, balance } = clip;
	const sample = Math.min((balance ?? 0) + TITLE_EDGE, height - 1) * width * 4;
	const drawn = (row: number, start = sample): boolean => {
		let count = 0;
		for (let at = row * width * 4; at < (row + 1) * width * 4; at += 4) {
			for (let channel = 0; channel < 3; channel += 1) {
				if (Math.abs((rgba[at + channel] ?? 0) - (rgba[start + channel] ?? 0)) <= DIFFERENT) continue;
				count += 1;
				break;
			}
			if (count === 2) return true;
		}
		return false;
	};
	const next = (from: number, wanted: boolean, start = sample): number => {
		let row = from;
		while (row < height && drawn(row, start) !== wanted) row += 1;
		return row;
	};
	const result: BodyResultJson = { clearance: null };
	if (clearance && 'minimum' in clearance) {
		const top = next(1, true, 0);
		if (top < height) result.clearance = { gap: Math.round((top - 1) * clip.scale), minimum: clearance.minimum };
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
