import { pixelGaps } from './body-pixels.wire.ts';

// 본문의 세로 균형 재기. 덱 검사(hub deck check)가 구간마다 다 든 화면에서 부른다. 본문 자리는 제목 덩어리의 아래 끝에서 출처 줄의 위 끝까지다.
// 제목 덩어리는 장면이 공용 틀(scene-kit 의 centeredBody)을 썼으면 그 첫 자식이고, 아니면 제목과 바로 아래 부제 하나다.
// 틀을 벗어나는 장도 있으므로, 재는 뜻이 없는 장은 null 로 두고 알리지 않는다: 장면이 일부러 치우치게 두었다고 표시한 장, 위쪽에 제목이 없는
// 장, 본문이 빈 장, 그림이 본문 자리의 위나 아래 끝에 닿는 장(화면을 채운 장, 바탕이 고르지 않은 장).

/** 화면에서 본문 자리만 잘라 낸 네모(화면 px)와, 화면 px 하나가 논리 캔버스 px 의 몇 배인지 */
type BodyClipJson = { x: number; y: number; width: number; height: number; scale: number };
/** 문서 안에서 돈다. 보이는 구간의 본문 자리를 찾는다. 만든 비율이 무대와 다른 구간은 줄여 놓은 상자(.ph-fit)에서 찾는다 */
export const bodyInPage = (): BodyClipJson | null => {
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
	const height = Math.floor(box.top + foot * scale) - from;
	return height > 0 ? { x: Math.round(box.left), y: from, width: Math.round(box.width), height, scale: 1 / scale } : null;
};

// drawElementImage는 안쪽 캔버스의 화소를 빼고 그린다. 같은 자리에 읽어 둔 그림을 넣어 크기·변환·가림과 겹치는 순서를 유지한다.
async function canvasPicture(inner: HTMLCanvasElement) {
	if (!inner.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !inner.width || !inner.height) return null;
	// 화면 표시 뒤 버퍼가 지워진 WebGL은 투명한 그림과 구별할 수 없다.
	if (!inner.getContext('2d')) {
		const gl = inner.getContext('webgl2') ?? inner.getContext('webgl');
		if (!gl?.getContextAttributes()?.preserveDrawingBuffer) throw new Error('캔버스의 화소가 보존되지 않았습니다.');
	}
	const picture = new Image();
	picture.src = inner.toDataURL();
	await picture.decode();
	const css = getComputedStyle(inner);
	for (const property of css) picture.style.setProperty(property, css.getPropertyValue(property), 'important');
	const box = inner.getBoundingClientRect();
	return {
		show() { inner.replaceWith(picture); },
		restore() { picture.replaceWith(inner); },
		matches() {
			const now = picture.getBoundingClientRect();
			return box.x === now.x && box.y === now.y && box.width === now.width && box.height === now.height;
		}
	};
}

/** 전체 비교에서만 무대를 잠시 옮겨 그린다. 화소를 읽지 못하면 본문 쏠림만 미확인으로 남긴다. */
export async function stageGaps() {
	const clip = bodyInPage();
	if (!clip) return null;
	const stage = document.querySelector<HTMLElement>('.ph-stage:not([inert])');
	const canvas = document.createElement('canvas');
	const pen = canvas.getContext('2d');
	if (!stage || !pen || !('drawElementImage' in pen) || typeof pen.drawElementImage !== 'function') {
		throw new Error('본문의 여백을 읽을 수 없습니다.');
	}
	canvas.width = stage.offsetWidth;
	canvas.height = stage.offsetHeight;
	canvas.setAttribute('content', 'drawable');
	canvas.setAttribute('layoutsubtree', '');
	const pictures = await Promise.all([...stage.querySelectorAll('canvas')].map(canvasPicture));
	const footer = stage.querySelector('.ph-theme')?.shadowRoot?.querySelector<HTMLElement>('.ph-page-frame');
	const was = footer?.style.visibility ?? '';
	if (footer) footer.style.visibility = 'hidden';
	stage.before(canvas);
	stage.setAttribute('drawable', '');
	try {
		for (const picture of pictures) picture?.show();
		if (pictures.some((picture) => picture && !picture.matches())) throw new Error('캔버스의 자리가 바뀌었습니다.');
		canvas.moveBefore(stage, null);
		await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		pen.drawElementImage(stage, 0, 0, canvas.width, canvas.height);
		const { x, y, width, height } = clip;
		return pixelGaps({ width, height, rgba: pen.getImageData(x, y, width, height).data }, clip);
	} finally {
		if (stage.parentElement === canvas) canvas.parentElement?.moveBefore(stage, canvas);
		for (const picture of pictures) picture?.restore();
		stage.removeAttribute('drawable');
		if (footer) footer.style.visibility = was;
		canvas.remove();
	}
}
