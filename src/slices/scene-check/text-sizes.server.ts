// 화면에 보이는 글의 크기와, 장면이 그래프 글자라고 밝힌 글의 강약 읽기. 덱 검사(hub deck check)가 멈춤점마다 부른다. 여기서는 재기만
// 하고, 무엇을 알릴지는 덱 검사가 정한다.
// 크기를 맞출 까닭이 없는 글은 처음부터 싣지 않는다: 쪽 번호와 출처, 편집기에서 값을 덧씌운 글, 장면이 일부러 다르게 두었다고 표시한 글
// (data-free-size), 지수와 아래첨자, 기울인 수식 기호, 더 큰 글에 붙은 짧은 글(단위, 지수), 글자가 없는 기호, 눕거나 기울어진 면에 그린 글.

/** px 는 화면에서 보이는 크기를 논리 캔버스 px 로 바꾼 값이다. SVG 의 viewBox 와 transform 이 줄이거나 키운 것도 들어 있다 */
type TextSizesJson = {
	/** 테마가 글자 크기로 정한 값. 덱이 글자를 키웠으면 키운 값이다 */
	steps: { name: string; px: number }[];
	/** plot 은 장면이 그래프 글자라고 밝힌 글인지 */
	texts: { text: string; px: number; plot: boolean }[];
	/**
	 * 장면이 data-plot-text 로 역할을 밝힌 글. 밝히지 않은 글은 도식의 이름일 수도 있어 싣지 않는다. px 는 눕거나 기울어진 글이면 null 이다.
	 * contrast 는 바탕과의 명암비다. 바탕이 그림이라 모르거나, 계열의 색으로 쓴 이름처럼 색이 강약을 뜻하지 않으면 null 이다
	 */
	plot: { role: string; text: string; px: number | null; weight: number; contrast: number | null }[];
	/** 굵은 글자로 볼 굵기. 테마의 --font-weight-semibold 이고, 덱이 본문을 그만큼 굵게 정했으면 본문보다 굵은 것만 굵다 */
	heavy: number;
};

/** 테마 계약에서 글자 크기를 담는 이름 */
const SIZE_NAME = /font-size|^--font-(?:title|subtitle|body|number)/;

/** 문서 안에서 돈다. 보이는 구간의 글을 크기와 함께 적는다 */
const textSizesInPage = (tokens: readonly string[]): TextSizesJson | null => {
	/** 글은 알아볼 만큼만 적는다 */
	const QUOTE = 24;
	const NOT_READ = [
		'.ph-page-frame', 'title', 'desc', 'style', 'script', 'sup', 'sub', 'math'
	].join();
	/** 편집기에서 값을 덧씌운 요소. 그래프를 담은 바깥 상자에 덧씌웠으면 그 안의 강약은 본다 */
	const WORN = '[data-ph-value]';
	/** 장면이 일부러 다르게 둔 크기. 테마의 단계와는 견주지 않고, 그래프 글자끼리의 강약은 본다 */
	const FREE_SIZE = '[data-free-size]:not([data-free-size="false"])';
	const shown = [...document.querySelectorAll('.ph-stage')].find((stage) => !stage.hasAttribute('inert'));
	const theme = shown?.querySelector<HTMLElement>(':scope > .ph-theme');
	if (!theme) return null;
	const root = theme.querySelector<HTMLElement>(':scope > .ph-fit') ?? theme;
	const box = root.getBoundingClientRect();
	const unit = box.height / root.offsetHeight;

	const probe = document.createElement('i');
	probe.style.cssText = 'position: absolute; visibility: hidden';
	root.append(probe);
	const steps = tokens.map((name) => {
		probe.style.fontSize = `var(${name})`;
		return { name, px: Number.parseFloat(getComputedStyle(probe).fontSize) };
	});
	const weightOf = (name: string): number => {
		probe.style.fontWeight = `var(${name})`;
		return Number(getComputedStyle(probe).fontWeight);
	};
	const heavy = Math.max(weightOf('--font-weight-semibold'), weightOf('--font-weight-normal') + 1);
	probe.remove();

	/** 요소가 제 글을 그린 상자. 자식 요소의 글은 넣지 않는다 */
	const rectOf = (nodes: readonly Text[]): DOMRect => {
		const range = document.createRange();
		const rects = nodes.map((node) => {
			range.selectNodeContents(node);
			return range.getBoundingClientRect();
		});
		const [left, top] = [Math.min(...rects.map((r) => r.left)), Math.min(...rects.map((r) => r.top))];
		return new DOMRect(left, top, Math.max(...rects.map((r) => r.right)) - left, Math.max(...rects.map((r) => r.bottom)) - top);
	};
	/** 글이 얼마나 짙게 보이는지(조상의 투명도를 곱한 값). 보이지 않으면 0 이다 */
	const shownAt = (el: Element, rect: DOMRect): number => {
		// 한 점으로 줄여 화면 낭독기에만 들려주는 글은 보이지 않는다
		if (rect.height <= 1 || rect.width === 0 || getComputedStyle(el).visibility !== 'visible') return 0;
		const outside = (r: DOMRect): boolean => rect.right <= r.left || rect.left >= r.right || rect.bottom <= r.top || rect.top >= r.bottom;
		if (outside(box)) return 0;
		let opacity = el instanceof SVGElement ? Number(getComputedStyle(el).fillOpacity) : 1;
		// 띄운(absolute) 요소는 자리를 잡아 주지 않는 바깥 상자에 잘리지 않는다
		let floats = false;
		for (let p: Element | null = el; p !== null && p !== root; p = p.parentElement) {
			const css = getComputedStyle(p);
			opacity *= Number(css.opacity);
			const holds = !floats || css.position !== 'static' || css.transform !== 'none';
			const clips = css.overflow !== 'visible' && (css.display !== 'inline' || p instanceof SVGElement);
			if (holds && clips && outside(p.getBoundingClientRect())) return 0;
			if (holds) floats = css.position === 'absolute' || css.position === 'fixed';
		}
		return opacity >= 0.5 ? opacity : 0;
	};
	/** 글이 몇 배로 보이는지. 눕거나 기울어져 가로와 세로의 배율이 다르면 한 크기로 말할 수 없어 null 이다 */
	const scaleOf = (el: Element): number | null => {
		let matrix = new DOMMatrix();
		for (let p: Element | null = el; p !== null && p !== root; p = p.parentElement) {
			// SVG 에서는 바깥 상자의 변형까지 모두 곱한 값을 브라우저가 준다
			if (p instanceof SVGGraphicsElement) {
				const seen = p.getScreenCTM();
				if (seen === null) return null;
				matrix = new DOMMatrix([seen.a / unit, seen.b / unit, seen.c / unit, seen.d / unit, 0, 0]).multiply(matrix);
				break;
			}
			const { display, transform, scale, rotate, zoom } = getComputedStyle(p);
			const own = new DOMMatrix().scale(Number(zoom) || 1);
			// 줄 안의 요소에는 변형이 걸리지 않는다. 축을 적은 rotate 는 판을 눕히는 값이다
			if (display !== 'inline' && display !== 'contents') {
				if (rotate !== 'none') own.multiplySelf(new DOMMatrix(rotate.includes(' ') ? 'rotateX(90deg)' : `rotate(${rotate})`));
				if (scale !== 'none') own.multiplySelf(new DOMMatrix(`scale(${scale.split(' ').slice(0, 2).join(', ')})`));
				if (transform !== 'none') own.multiplySelf(new DOMMatrix(transform));
			}
			matrix = own.multiply(matrix);
		}
		const size = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));
		return Math.hypot(matrix.a - matrix.d, matrix.b + matrix.c) <= size * 0.02 ? size : null;
	};

	/** 브라우저가 읽는 어떤 색 표기든 0~1 의 빨강, 초록, 파랑과 투명도로 바꾼다. 색이 아닌 값(none, url(#무늬))은 투명으로 본다 */
	const pen = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
	const colorOf = (css: string): number[] => {
		if (!pen) return [0, 0, 0, 0];
		pen.clearRect(0, 0, 1, 1);
		// 읽지 못한 값은 앞의 색을 그대로 두므로 먼저 비운다
		pen.fillStyle = 'transparent';
		pen.fillStyle = css;
		pen.fillRect(0, 0, 1, 1);
		return [...pen.getImageData(0, 0, 1, 1).data].map((part) => part / 255);
	};
	/** 글 뒤의 불투명한 바탕색. 그림이나 반투명한 바탕이 끼면 한 색으로 말할 수 없어 null 이다 */
	const behind = (el: Element): number[] | null => {
		let found: number[] | null = null;
		for (let p: Element | null = el; p !== null; p = p.parentElement) {
			const { backgroundColor, backgroundImage, opacity } = getComputedStyle(p);
			if (found === null) {
				const color = colorOf(backgroundColor);
				if (backgroundImage !== 'none' || (color[3] !== 0 && color[3] !== 1)) return null;
				if (color[3] === 1) found = color;
			}
			// 바탕째 흐린 글은 그 뒤의 색까지 섞여 보인다
			if (found !== null && Number(opacity) < 1) return null;
			if (p === theme) break;
		}
		const color = found ?? colorOf(themeCss.getPropertyValue('--color-slide-bg'));
		return color[3] === 1 ? color : null;
	};
	const themeCss = getComputedStyle(root);
	/** 계열을 가리키는 색. 이름을 이 색으로 쓰면 짙기가 강약을 뜻하지 않는다 */
	const seriesInks = [...[1, 2, 3, 4, 5, 6].map((n) => `--chart-series-${n}`), '--chart-highlight-color', '--color-accent']
		.map((name) => colorOf(themeCss.getPropertyValue(name)).join());
	/** 상대 휘도(WCAG) */
	const light = (color: readonly number[]): number => {
		const [r = 0, g = 0, b = 0] = color.map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const contrastOf = (el: Element, opacity: number): number | null => {
		const css = getComputedStyle(el);
		const ink = colorOf(el instanceof SVGElement ? css.fill : css.color);
		const back = behind(el);
		// 짙은 회색과 푸른 회색은 채도가 낮다. 그보다 뚜렷한 색은 장면이 정한 계열의 색으로 본다
		if (back === null || !ink[3] || seriesInks.includes(ink.join()) || Math.max(...ink.slice(0, 3)) - Math.min(...ink.slice(0, 3)) > 0.25) return null;
		const seen = (ink[3] ?? 1) * opacity;
		const [a, b] = [light(ink.slice(0, 3).map((part, i) => part * seen + (back[i] ?? 0) * (1 - seen))), light(back)];
		return Math.round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) * 100) / 100;
	};

	const lines: { text: string; px: number; plot: boolean; short: boolean; rect: DOMRect }[] = [];
	const plot = new Map<string, TextSizesJson['plot'][number]>();
	for (const el of root.querySelectorAll('*')) {
		const marked = el.closest('[data-plot-text]');
		const worn = el.closest(WORN);
		if (el.closest(NOT_READ) || (worn && (!marked || marked.contains(worn)))) continue;
		const nodes = [...el.childNodes].filter((node): node is Text => node instanceof Text && node.data.trim() !== '');
		const text = nodes.map((node) => node.data).join(' ').replace(/\s+/g, ' ').trim();
		if (!/[\p{L}\p{N}]/u.test(text)) continue;
		const rect = rectOf(nodes);
		const opacity = shownAt(el, rect);
		if (opacity === 0) continue;
		const letters = [...text];
		const quoted = letters.length > QUOTE ? `${letters.slice(0, QUOTE).join('')}…` : text;
		const { fontSize, fontStyle, fontWeight } = getComputedStyle(el);
		const scale = scaleOf(el);
		const px = scale === null ? null : Math.round(Number.parseFloat(fontSize) * scale * 10) / 10;
		const role = marked?.getAttribute('data-plot-text') ?? null;
		if (role !== null) {
			const item = { role, text: quoted, px, weight: Number(fontWeight), contrast: contrastOf(el, opacity) };
			plot.set(Object.values(item).join(' '), item);
		}
		if (px === null || worn || el.closest(FREE_SIZE) || (fontStyle !== 'normal' && letters.length <= 2)) continue;
		lines.push({ text: quoted, px, plot: role !== null, short: letters.length <= 3, rect });
	}
	/** 더 큰 글의 옆에 띄어쓰기 한 칸 안쪽으로 붙은 짧은 글 */
	const attached = (a: (typeof lines)[number]): boolean => a.short && lines.some((b) => {
		const near = b.px * 0.3 * unit;
		return b.px > a.px && a.rect.left - b.rect.right < near && b.rect.left - a.rect.right < near
			&& a.rect.top < b.rect.bottom && b.rect.top < a.rect.bottom;
	});
	const texts = new Map(lines.filter((line) => !attached(line)).map(({ text, px, plot: named }) => [`${px} ${named} ${text}`, { text, px, plot: named }]));
	return { steps, texts: [...texts.values()], plot: [...plot.values()], heavy };
};

/** names 는 테마 계약의 이름 전부다. 배선(src/apps/cli/print-deck.ts)이 계약을 건네고 capture 의 포트에 넣는다 */
export const textSizes = (names: readonly string[]) => ({ tokens: names.filter((name) => SIZE_NAME.test(name)), read: textSizesInPage });
