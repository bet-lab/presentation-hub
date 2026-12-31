import { readBody, type BodyClipJson, type SkippedJson } from './body-pixels.wire.ts';

// 부제 아래의 간격과 본문의 세로 균형을 잴 자리를 문서에서 찾는다. 덱 검사(hub deck check)와 테마의 덱 전체 비교가 함께 쓴다.

/** 문서 안에서 돈다. 보이는 구간의 본문 자리를 찾는다. 만든 비율이 무대와 다른 구간은 줄여 놓은 상자(.ph-fit)에서 찾는다 */
export const bodyInPage = (settled: boolean): BodyClipJson | SkippedJson | null => {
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
	// 여러 줄로 올라온 공통 바닥글이 있으면 그 위 끝까지만 본문 자리다
	const footer = theme.shadowRoot?.querySelector('.ph-page-lines')?.getBoundingClientRect();
	const bottom = Math.floor(Math.min(box.top + foot * scale, footer?.top ?? Infinity));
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
			// 그림으로 바꾸면 정수가 아닌 크기는 화면 배율에 맞춰 조금 달라진다
			return Math.max(Math.abs(box.x - now.x), Math.abs(box.y - now.y), Math.abs(box.width - now.width), Math.abs(box.height - now.height)) < 0.5;
		}
	};
}

/** 전체 비교에서만 무대를 잠시 옮겨 그린다. 화소를 읽지 못하면 쏠림과 부제 간격만 미확인으로 남긴다. */
export async function stageGaps() {
	const clip = bodyInPage(true);
	if (!clip || 'reason' in clip) return null;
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
		return readBody({ width, height, rgba: pen.getImageData(x, y, width, height).data }, clip);
	} finally {
		if (stage.parentElement === canvas) canvas.parentElement?.moveBefore(stage, canvas);
		for (const picture of pictures) picture?.restore();
		stage.removeAttribute('drawable');
		if (footer) footer.style.visibility = was;
		canvas.remove();
	}
}
