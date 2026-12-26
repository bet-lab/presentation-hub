// 화면에 보이는 글의 크기 읽기. 덱 검사(hub deck check)가 멈춤점마다 부른다. 여기서는 재기만 하고, 무엇을 알릴지는 덱 검사가 정한다.
// 크기를 맞출 까닭이 없는 글은 처음부터 싣지 않는다: 쪽 번호와 출처, 편집기에서 값을 덧씌운 글, 장면이 일부러 다르게 두었다고 표시한 글
// (data-free-size), 지수와 아래첨자, 기울인 수식 기호, 더 큰 글에 붙은 짧은 글(단위, 지수), 글자가 없는 기호, 눕거나 기울어진 면에 그린 글.

/** px 는 화면에서 보이는 크기를 논리 캔버스 px 로 바꾼 값이다. SVG 의 viewBox 와 transform 이 줄이거나 키운 것도 들어 있다 */
type TextSizesJson = {
	/** 테마가 글자 크기로 정한 값. 덱이 글자를 키웠으면 키운 값이다 */
	steps: { name: string; px: number }[];
	texts: { text: string; px: number }[];
};

/** 테마 계약에서 글자 크기를 담는 이름 */
const SIZE_NAME = /font-size|^--font-(?:title|subtitle|body|number)/;

/** 문서 안에서 돈다. 보이는 구간의 글을 크기와 함께 적는다 */
const textSizesInPage = (tokens: readonly string[]): TextSizesJson | null => {
	/** 글은 알아볼 만큼만 적는다 */
	const QUOTE = 24;
	const NOT_READ = [
		'.ph-page-frame', 'title', 'desc', 'style', 'script', 'sup', 'sub', 'math', '[data-ph-value]', '[data-free-size]:not([data-free-size="false"])'
	].join();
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
	const visible = (el: Element, rect: DOMRect): boolean => {
		// 한 점으로 줄여 화면 낭독기에만 들려주는 글은 보이지 않는다
		if (rect.height <= 1 || rect.width === 0 || getComputedStyle(el).visibility !== 'visible') return false;
		const outside = (r: DOMRect): boolean => rect.right <= r.left || rect.left >= r.right || rect.bottom <= r.top || rect.top >= r.bottom;
		if (outside(box)) return false;
		let opacity = 1;
		// 띄운(absolute) 요소는 자리를 잡아 주지 않는 바깥 상자에 잘리지 않는다
		let floats = false;
		for (let p: Element | null = el; p !== null && p !== root; p = p.parentElement) {
			const css = getComputedStyle(p);
			opacity *= Number(css.opacity);
			const holds = !floats || css.position !== 'static' || css.transform !== 'none';
			const clips = css.overflow !== 'visible' && (css.display !== 'inline' || p instanceof SVGElement);
			if (holds && clips && outside(p.getBoundingClientRect())) return false;
			if (holds) floats = css.position === 'absolute' || css.position === 'fixed';
		}
		return opacity >= 0.5;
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

	const lines: { text: string; px: number; short: boolean; rect: DOMRect }[] = [];
	for (const el of root.querySelectorAll('*')) {
		if (el.closest(NOT_READ)) continue;
		const nodes = [...el.childNodes].filter((node): node is Text => node instanceof Text && node.data.trim() !== '');
		const text = nodes.map((node) => node.data).join(' ').replace(/\s+/g, ' ').trim();
		if (!/[\p{L}\p{N}]/u.test(text)) continue;
		const rect = rectOf(nodes);
		if (!visible(el, rect)) continue;
		const letters = [...text];
		const { fontSize, fontStyle } = getComputedStyle(el);
		const scale = scaleOf(el);
		if (scale === null || (fontStyle !== 'normal' && letters.length <= 2)) continue;
		lines.push({
			text: letters.length > QUOTE ? `${letters.slice(0, QUOTE).join('')}…` : text,
			px: Math.round(Number.parseFloat(fontSize) * scale * 10) / 10, short: letters.length <= 3, rect
		});
	}
	/** 더 큰 글의 옆에 띄어쓰기 한 칸 안쪽으로 붙은 짧은 글 */
	const attached = (a: (typeof lines)[number]): boolean => a.short && lines.some((b) => {
		const near = b.px * 0.3 * unit;
		return b.px > a.px && a.rect.left - b.rect.right < near && b.rect.left - a.rect.right < near
			&& a.rect.top < b.rect.bottom && b.rect.top < a.rect.bottom;
	});
	const texts = new Map(lines.filter((line) => !attached(line)).map(({ text, px }) => [`${px} ${text}`, { text, px }]));
	return { steps, texts: [...texts.values()] };
};

/** names 는 테마 계약의 이름 전부다. 배선(src/apps/cli/print-deck.ts)이 계약을 건네고 capture 의 포트에 넣는다 */
export const textSizes = (names: readonly string[]) => ({ tokens: names.filter((name) => SIZE_NAME.test(name)), read: textSizesInPage });
