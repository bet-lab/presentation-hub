// 본문의 세로 균형 재기. 덱 검사(hub deck check)가 구간마다 다 든 화면에서 부른다. 본문 자리는 제목 덩어리의 아래 끝에서 출처 줄의 위 끝까지다.
// 제목 덩어리는 장면이 공용 틀(scene-kit 의 centeredBody)을 썼으면 그 첫 자식이고, 아니면 제목과 바로 아래 부제 하나다.
// 틀을 벗어나는 장도 있으므로, 재는 뜻이 없는 장은 null 로 두고 알리지 않는다: 장면이 일부러 치우치게 두었다고 표시한 장, 위쪽에 제목이 없는
// 장, 본문이 빈 장, 그림이 본문 자리의 위나 아래 끝에 닿는 장(화면을 채운 장, 바탕이 고르지 않은 장).
import { loadPngCodec } from './png.server.ts';

/** 화면에서 본문 자리만 잘라 낸 네모(화면 px)와, 화면 px 하나가 논리 캔버스 px 의 몇 배인지 */
type BodyClipJson = { x: number; y: number; width: number; height: number; scale: number };
/** 그림의 위와 아래에 남은 빈자리(논리 캔버스 px) */
type BodyGapsJson = { above: number; below: number };

/** 제목 글자의 가장자리가 번진 줄은 본문으로 세지 않는다 */
const TITLE_EDGE = 2;
/** 바탕과 이만큼 넘게 다른 화소가 한 줄에 둘 이상이면 그 줄에 그림이 있다 */
const DIFFERENT = 6;
/** 빈자리가 이보다 좁으면 그림이 본문 자리의 끝에 닿은 것으로 본다 */
const TOUCHING = 6;
/** 본문의 맨 위에 홀로 있는 이만큼 얇은 선은 제목 밑줄일 수 있다. 제목에서 이만큼 안에 있을 때만 그렇게 본다 */
const RULE = { thick: 4, near: 24 };

/** 문서 안에서 돈다. 보이는 구간의 본문 자리를 찾는다. 만든 비율이 무대와 다른 구간은 줄여 놓은 상자(.ph-fit)에서 찾는다 */
const bodyInPage = (): BodyClipJson | null => {
	const shown = [...document.querySelectorAll('.ph-stage')].find((stage) => !stage.hasAttribute('inert'));
	const theme = shown?.querySelector<HTMLElement>(':scope > .ph-theme');
	if (!theme) return null;
	const root = theme.querySelector<HTMLElement>(':scope > .ph-fit') ?? theme;
	// Svelte 는 끈 켜기/끄기 칸을 그대로 묶은 속성을 "false" 로 적는다
	if (root.querySelector('[data-off-center]:not([data-off-center="false"])')) return null;
	const box = root.getBoundingClientRect();
	const scale = box.height / root.offsetHeight;
	const visible = (el: Element): boolean => {
		if (getComputedStyle(el).visibility !== 'visible') return false;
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
	/** 제목 덩어리의 아래 끝. 제목이 없으면 null 이다 */
	const headBottom = (): number | null => {
		const framed = root.querySelector('[style*="--centered-body"]')?.firstElementChild;
		if (framed) return texts.some(({ el }) => framed.contains(el)) ? (framed.getBoundingClientRect().bottom - box.top) / scale : null;
		// 제목 요소가 여럿이면 머리말이나 이름표보다 큰 것이 제목이다. 제목을 h1~h3으로 적지 않은 장면은 위쪽의 가장 큰 글로 찾는다
		const title = largest(linesOf(root.querySelectorAll('h1, h2, h3, [role="heading"]'))) ?? largest(texts.filter(({ size }) => size >= 28));
		if (title === undefined) return null;
		// 제목의 다음 줄과 부제 하나까지가 제목 덩어리다. 이어지는 줄은 글자 모양이 같고 바로 붙어 있다. 그 아래의 글은 그림의 이름표나 본문이다
		let last = title;
		for (const line of texts) {
			const aligned = Math.min(Math.abs(line.left - title.left), Math.abs(line.middle - title.middle)) < 6;
			const gap = line.top - last.bottom;
			if (title.el.contains(line.el) || !aligned || gap < -14 || line.bottom <= last.bottom) continue;
			const goesOn = line.look === last.look && gap < line.size * 0.6;
			const subtitle = last.look === title.look && line.size < title.size && line.size >= 18 && gap < 22;
			if (!goesOn && !subtitle) break;
			last = line;
		}
		return last.bottom;
	};
	const head = headBottom();
	if (head === null) return null;
	const probe = document.createElement('i');
	probe.style.cssText = 'position: absolute; visibility: hidden; height: calc(var(--layout-source-bottom) + 1.4 * var(--layout-source-font-size))';
	root.append(probe);
	const foot = root.offsetHeight - probe.offsetHeight;
	probe.remove();
	const from = Math.ceil(box.top + head * scale);
	const footer = theme.shadowRoot?.querySelector('.ph-page-lines')?.getBoundingClientRect();
	const height = Math.floor(Math.min(box.top + foot * scale, footer?.top ?? Infinity)) - from;
	return height > 0 ? { x: Math.round(box.left), y: from, width: Math.round(box.width), height, scale: 1 / scale } : null;
};

/**
 * 본문 자리만 찍은 그림에서 바탕과 다른 첫 줄과 마지막 줄을 찾아 위아래의 빈자리를 잰다. 바탕은 왼쪽 위 화소의 색이다. 맨 위에 홀로 있는 얇은
 * 선은 제목 밑줄인지 그림의 윗선인지 화소로 가리지 못하므로, 둘 가운데 덜 치우친 쪽으로 읽는다
 */
export async function bodyGaps(png: Uint8Array, clip: Pick<BodyClipJson, 'scale'>): Promise<BodyGapsJson | null> {
	const { width, height, rgba } = (await loadPngCodec()).decode(png);
	const start = TITLE_EDGE * width * 4;
	const drawn = (row: number): boolean => {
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
	const next = (from: number, wanted: boolean): number => {
		let row = from;
		while (row < height && drawn(row) !== wanted) row += 1;
		return row;
	};
	const first = next(TITLE_EDGE, true);
	if (first >= height) return null;
	let last = height - 1;
	while (!drawn(last)) last -= 1;
	const [above, below] = [first * clip.scale, (height - 1 - last) * clip.scale];
	if (Math.min(above, below) < TOUCHING) return null;
	const end = next(first, false);
	if (above > RULE.near || (end - first) * clip.scale > RULE.thick || end > last) return { above, below };
	const underRule = (next(end, true) - end) * clip.scale;
	return Math.abs(underRule - below) < Math.abs(above - below) ? { above: underRule, below } : { above, below };
}

/** 배선(src/apps/cli/print-deck.ts)이 capture 의 포트에 넣는다 */
export const measureBody = { find: bodyInPage, measure: bodyGaps };
