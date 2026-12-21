import { visiblePart } from './morph-bounds.client.ts';
import { MorphTitle, type MorphRect } from './morph.values.ts';

// 살아 있는 요소를 옮기거나 속성째 복제하지 않는다. 장면의 id·입력·초점·매체 주소가 문서에 둘 생기지 않아야 한다.
// 그림을 안전하게 떼어 낼 수 없는 요소가 섞이면 그 앵커는 원래 화면에 남긴다.
const unsupported = 'canvas,video,audio,iframe,object,embed,script,style,link,base,meta,input,textarea,select,button,details,dialog,slot';

/** 원본의 화면 좌표를 복제본의 변형 전 테두리 상자 안으로 되돌릴 때 쓴다. */
type Layout = {
	readonly root: HTMLElement;
	readonly box: DOMRect;
	readonly width: number;
	readonly height: number;
};

/** 번호와 셀 배치는 계산 스타일에 없다. 주소·식별자·이벤트 등 나머지 속성은 읽어 오지 않는다. */
function copyStructure(source: HTMLElement, copy: HTMLElement): void {
	if (source instanceof HTMLOListElement && copy instanceof HTMLOListElement) {
		if (source.hasAttribute('start')) copy.start = source.start;
		copy.reversed = source.reversed;
	} else if (source instanceof HTMLLIElement && copy instanceof HTMLLIElement && source.hasAttribute('value')) {
		copy.value = source.value;
	} else if (source instanceof HTMLTableCellElement && copy instanceof HTMLTableCellElement) {
		copy.colSpan = source.colSpan;
		copy.rowSpan = source.rowSpan;
	} else if (source instanceof HTMLTableColElement && copy instanceof HTMLTableColElement && source.hasAttribute('span')) {
		copy.span = source.span;
	}
}

/** 정적 앵커 밖을 기준으로 놓였던 자식만 새 기준(앵커의 안쪽 테두리)으로 옮긴다. */
function rebase(source: HTMLElement, copy: HTMLElement, layout: Layout): string | null {
	const { root, box, width, height } = layout;
	if (source === root || root.contains(source.offsetParent)) return null;
	const css = copy.style;
	if (css.position === 'fixed' || [css.transform, css.translate, css.rotate, css.scale].some((v) => v && v !== 'none')) {
		return '바깥을 기준으로 변형한 자식이 있다';
	}
	const child = source.getBoundingClientRect();
	const parent = getComputedStyle(root);
	const x = (child.left - box.left) * width / box.width - (parseFloat(parent.borderLeftWidth) || 0);
	const y = (child.top - box.top) * height / box.height - (parseFloat(parent.borderTopWidth) || 0);
	Object.assign(css, { inset: 'auto', left: `${x}px`, top: `${y}px`, margin: '0' });
	return null;
}

/** 가상 요소에만 붙은 그림과 글꼴은 요소의 계산 스타일에 포함되지 않는다. */
function styledPseudo(source: HTMLElement, css: CSSStyleDeclaration): boolean {
	for (const pseudo of ['::before', '::after']) {
		const content = getComputedStyle(source, pseudo).content;
		if (content && content !== 'none' && content !== 'normal') return true;
	}
	for (const pseudo of ['::first-letter', '::first-line', '::marker']) {
		if (pseudo === '::marker' && !css.display.includes('list-item')) continue;
		const style = getComputedStyle(source, pseudo);
		if (pseudo === '::marker' && style.content && style.content !== 'normal') return true;
		// 배경과 여백은 본문에서 상속되지 않는다. 예를 들어 단락에만 배경이 있으면 첫 글자는 투명하다.
		if (pseudo !== '::marker') {
			if ((style.backgroundColor && style.backgroundColor !== 'rgba(0, 0, 0, 0)') ||
				[style.backgroundImage, style.cssFloat, style.textDecorationLine].some((v) => v && v !== 'none')) return true;
			for (const edge of ['top', 'right', 'bottom', 'left']) {
				for (const property of [`padding-${edge}`, `margin-${edge}`, `border-${edge}-width`]) {
					const value = style.getPropertyValue(property);
					if (value && value !== '0px') return true;
				}
			}
		}
		for (const property of ['color', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-shadow', 'text-transform', 'letter-spacing']) {
			const value = style.getPropertyValue(property);
			if (value && value !== css.getPropertyValue(property)) return true;
		}
	}
	return false;
}

/** 이미 픽셀로 된 그림은 원래 버퍼에서 한 번만 늘린다. 형식을 알 수 없는 매체 주소에는 SVG도 올 수 있다. */
function knownBitmap(source: HTMLImageElement): boolean {
	const url = source.currentSrc || source.src;
	if (url.startsWith('data:')) return /^data:image\/(?:png|jpe?g|webp|avif|gif)[;,]/i.test(url);
	return /\.(?:png|jpe?g|webp|avif|gif)$/i.test(url.split(/[?#]/, 1)[0]);
}

/** 해독된 그림을 다시 요청하지 않고 SVG는 표시 픽셀까지 확보한다. cover·contain은 고유 종횡비를 지킨다. */
function imageBuffer(source: HTMLImageElement, css: CSSStyleDeclaration): HTMLCanvasElement | string {
	const { naturalWidth, naturalHeight, ownerDocument } = source;
	if (!source.complete || !naturalWidth || !naturalHeight) return '그림을 읽지 못했다';
	const bounds = source.getBoundingClientRect();
	const ratio = ownerDocument.defaultView?.devicePixelRatio || 1;
	const w = bounds.width * ratio;
	const h = bounds.height * ratio;
	// 고유 픽셀을 담은 캔버스를 크게 줄이면 img와 다른 표본으로 그린다. 표시할 물리 픽셀의 네 배까지 대조했다.
	if (w && h && css.objectFit !== 'none') {
		const reduction = css.objectFit === 'cover' ? Math.min : Math.max;
		if (reduction(naturalWidth / w, naturalHeight / h) > 4) return '표시 크기에 비해 그림의 축소 비율이 크다';
	}
	const canvas = ownerDocument.createElement('canvas');
	// none·scale-down은 고유 크기 자체가 배치 기준이다. 그 밖의 확대에서는 SVG를 작은 비트맵으로 먼저 줄이지 않는다.
	if (knownBitmap(source) || css.objectFit === 'none' || css.objectFit === 'scale-down') {
		canvas.width = naturalWidth;
		canvas.height = naturalHeight;
	} else if (css.objectFit === 'fill') {
		canvas.width = Math.max(naturalWidth, Math.ceil(w));
		canvas.height = Math.max(naturalHeight, Math.ceil(h));
	} else {
		const fit = css.objectFit === 'cover' ? Math.max : Math.min;
		const scale = Math.max(1, Math.ceil(fit(w / naturalWidth, h / naturalHeight)));
		canvas.width = naturalWidth * scale;
		canvas.height = naturalHeight * scale;
	}
	const context = canvas.getContext('2d');
	if (!context) return '그림을 담을 버퍼가 없다';
	context.drawImage(source, 0, 0, canvas.width, canvas.height);
	if (context.isContextLost?.()) return '그림을 담을 버퍼를 잃었다';
	return canvas;
}

function backdrop(css: CSSStyleDeclaration): boolean {
	const value = css.backdropFilter || css.getPropertyValue('-webkit-backdrop-filter');
	return Boolean(value && value !== 'none');
}

/** 살아 있는 DOM의 동작을 복제하지 않고, 직접 옮길 수 없는 그림은 호출자에게 그 이유를 돌려준다. */
function copyNode(source: HTMLElement, layout: Layout): HTMLElement | string {
	if (source.matches(unsupported) || source.localName.includes('-') || source.shadowRoot) return '따로 복제할 수 없는 요소가 있다';
	if (source.matches('progress,meter')) return '브라우저가 그리는 진행률이나 측정값이 있다';
	if (source instanceof HTMLFieldSetElement) return '범례를 배치하는 필드셋이 있다';
	if (source.scrollLeft || source.scrollTop) return '스크롤한 내용이 있다';
	const css = getComputedStyle(source);
	if (backdrop(css)) return '배경 필터를 쓰는 요소가 있다';
	if (parseFloat(css.getPropertyValue('-webkit-line-clamp')) > 0 || parseFloat(css.getPropertyValue('line-clamp')) > 0) {
		return '글줄 수를 제한한 요소가 있다';
	}
	if (parseFloat(css.columnCount) > 1 || parseFloat(css.columnWidth) > 0) return '여러 단으로 나눠 그리는 글이 있다';
	if (parseFloat(css.webkitTextStrokeWidth) > 0 || css.backgroundClip === 'text') return '글자 테두리나 글자 모양 잘림이 있다';
	if (css.mixBlendMode && css.mixBlendMode !== 'normal') return '배경과 섞어 그리는 요소가 있다';
	if (styledPseudo(source, css)) return '가상 요소의 그림이 있다';
	const doc = source.ownerDocument;
	let copy: HTMLElement;
	if (source instanceof HTMLImageElement) {
		const buffer = imageBuffer(source, css);
		if (typeof buffer === 'string') return buffer;
		copy = buffer;
	} else {
		copy = doc.createElement(source.localName);
		copyStructure(source, copy);
		for (const child of source.childNodes) {
			if (child.nodeType === Node.TEXT_NODE) copy.append(child.textContent ?? '');
			else if (child instanceof HTMLElement) {
				const part = copyNode(child, layout);
				if (typeof part === 'string') return part;
				copy.append(part);
			} else if (child instanceof Element) return 'HTML 밖의 그림이 있다';
		}
	}
	// 상속과 멈춘 애니메이션까지 적용된 값이다. 새 트리에는 장면의 선택자나 움직임을 옮기지 않는다.
	for (const property of css) {
		if (property.startsWith('--')) continue;
		const value = css.getPropertyValue(property);
		if (/url\(/i.test(value)) return '주소를 다시 읽어야 하는 스타일이 있다';
		copy.style.setProperty(property, value);
	}
	// col의 계산 폭은 병합한 모든 열의 합이다. 그 폭을 열마다 지정하지 않고 셀의 너비로 배치한다.
	if (source instanceof HTMLTableColElement) {
		copy.style.width = 'auto';
		copy.style.inlineSize = 'auto';
	}
	// 뿌리에서만 장면 쪽으로 거슬러 올라간다. lang=""도 상속을 끊는 명시적인 값이다.
	const language = (source === layout.root ? source.closest('[lang]') : source)?.getAttribute('lang');
	if (language != null) copy.lang = language;
	copy.style.animation = 'none';
	copy.style.transition = 'none';
	copy.style.pointerEvents = 'none';
	if (css.position === 'absolute' || css.position === 'fixed') {
		const reason = rebase(source, copy, layout);
		if (reason) return reason;
	}
	return copy;
}

// 양의 축척과 이동은 사각형으로 환원할 수 있다. 회전·기울임까지 축에 평행한 사각형으로 늘리면 글이 달라진다.
function axisAligned(css: CSSStyleDeclaration): boolean {
	if (css.rotate && css.rotate !== 'none') return false;
	if (css.scale && css.scale !== 'none' && css.scale.includes('-')) return false;
	if (!css.transform || css.transform === 'none') return true;
	const m = new DOMMatrixReadOnly(css.transform);
	return m.is2D && m.a > 0 && m.d > 0 && m.b === 0 && m.c === 0;
}

/** 내용 상자와 테두리 상자 사이의 두 변을 합한다. */
function edges(css: CSSStyleDeclaration, dimension: 'width' | 'height'): number {
	const sides = dimension === 'width' ? ['left', 'right'] : ['top', 'bottom'];
	const px = (property: string): number => Number.parseFloat(css.getPropertyValue(property)) || 0;
	return sides.reduce((value, side) => value + px(`padding-${side}`) + px(`border-${side}-width`), 0);
}

/** 계산 너비·높이가 내용 기준이면 안 여백과 테두리를 더한다. */
function borderSize(css: CSSStyleDeclaration, dimension: 'width' | 'height', fallback: number): number {
	const size = css[dimension];
	if (!size.endsWith('px')) return fallback;
	return parseFloat(size) + (css.boxSizing === 'border-box' ? 0 : edges(css, dimension));
}

/** 인라인 글줄은 width·height가 auto여도 크기가 있다. 같은 배율을 받는 가장 가까운 블록으로 두 축을 환산한다. */
function inlineSize(source: HTMLElement, box: DOMRect, rect: MorphRect) {
	for (let node = source.parentElement; node; node = node.parentElement) {
		const css = getComputedStyle(node);
		if (css.display === 'inline' || css.display === 'contents') continue;
		const parent = node.getBoundingClientRect();
		const w = borderSize(css, 'width', 0);
		const h = borderSize(css, 'height', 0);
		if (parent.width && parent.height && w && h) {
			return { width: box.width * w / parent.width, height: box.height * h / parent.height };
		}
		break;
	}
	return rect;
}

/** 무대가 잠시 감춘 불투명도는 .ph-stage에 있다. .ph-theme부터 앵커까지의 불투명도만 그림에 넣는다. */
export function freezeDom(source: HTMLElement, target: HTMLElement, box: DOMRect, rect: MorphRect, stage: DOMRect): HTMLElement | string {
	if (source.querySelector('[data-anchor]')) return '다른 앵커를 포함한다';
	if (source.contains(source.ownerDocument.activeElement)) return '초점이 있는 요소다';
	const rootStyle = getComputedStyle(source);
	const inline = rootStyle.display === 'inline' && !(source instanceof HTMLImageElement);
	const vertical = rootStyle.writingMode.startsWith('vertical');
	const pieces = source.getClientRects();
	// Chrome은 강조 글자가 섞인 한 줄도 여러 사각형으로 돌려준다.
	if (pieces.length > 1 && (!inline || [...pieces].some((part) =>
		vertical ? part.left !== pieces[0].left : part.top !== pieces[0].top))) return '여러 줄로 나뉜 요소다';
	if (source instanceof HTMLLIElement && source.parentElement instanceof HTMLOListElement &&
		!source.hasAttribute('value') && getComputedStyle(source).listStyleType !== 'none') return '바깥 목록에서 번호를 매긴다';
	let opacity = 1;
	const parents = [];
	if (rootStyle.display.startsWith('table-')) return '표 안의 배치에 의존한다';
	for (let node: HTMLElement | null = source; node; node = node.parentElement) {
		const css = getComputedStyle(node);
		opacity *= Number(css.opacity || 1);
		if (css.display === 'none' || css.contentVisibility === 'hidden' || opacity === 0 ||
			(node === source && css.visibility !== 'visible')) return '보이지 않는 요소다';
		if (!axisAligned(css)) return '회전이나 기울임이 있다';
		if (node !== source) {
			if (backdrop(css)) return '상위 요소가 배경 필터를 쓴다';
			if (css.clip && css.clip !== 'auto' || /(?:paint|content|strict)/.test(css.contain)) return '상위 요소에 별도 잘림이 있다';
			if ([css.clipPath, css.maskImage, css.filter].some((v) => v && v !== 'none') ||
				(css.mixBlendMode && css.mixBlendMode !== 'normal')) return '상위 요소의 자르기나 효과가 걸려 있다';
			// 절대 위치 요소와 배치 기준 사이에 있는 정적 조상은 그 요소를 자르지 않는다.
			if (((css.overflowX && css.overflowX !== 'visible') || (css.overflowY && css.overflowY !== 'visible')) &&
				(rootStyle.position !== 'absolute' || node.contains(source.offsetParent))) {
				parents.push({ node, css, width: borderSize(css, 'width', 0), height: borderSize(css, 'height', 0) });
			}
		}
		if (node === target) break;
	}
	// 줄바꿈은 변형 전의 상자 안에서 결정된다. CSS 배율이 여러 겹이어도 글을 다시 배치하지 않고 마지막에 그림만 늘린다.
	const css = rootStyle;
	const { width, height } = inline ? inlineSize(source, box, rect) : {
		width: borderSize(css, 'width', rect.width), height: borderSize(css, 'height', rect.height)
	};
	if (!(width > 0 && height > 0)) return '빈 상자다';
	const visible = visiblePart(source, target, box, stage, parents, width / box.width, height / box.height);
	if (typeof visible === 'string') return visible;
	const layout = { root: source, box, width, height };
	const copy = copyNode(source, layout);
	if (typeof copy === 'string') return copy;
	if (visible.clipPath) {
		copy.style.clipPath = visible.clipPath;
		if (!copy.style.clipPath || copy.style.clipPath === 'none') return '상위 요소의 자르기를 옮길 수 없다';
	}
	// 단일 인라인 조각은 글꼴의 높이로 잰다. 절대 위치 블록이 되면서 줄 간격의 절반을 위에 다시 붙이지 않게 한다.
	if (inline) {
		// 같은 줄의 강조 글자는 뿌리와 함께 줄 높이를 바꾼다. 위·아래 첨자처럼 기준선을 밀면 원본에 남긴다.
		for (const child of copy.querySelectorAll<HTMLElement>('*')) {
			const style = child.style;
			if (style.display !== 'inline' || style.verticalAlign !== 'baseline' || parseFloat(style.fontSize) > parseFloat(css.fontSize)) {
				return '글자의 기준선이 다른 인라인 자식이 있다';
			}
			if (style.fontSize === css.fontSize) style.lineHeight = 'inherit';
			else if (style.lineHeight !== 'normal') return '글줄 높이가 다른 인라인 자식이 있다';
		}
		copy.style.lineHeight = `${vertical ? width - edges(css, 'width') : height - edges(css, 'height')}px`;
		copy.style.textWrapMode = 'nowrap';
	}
	Object.assign(copy.style, {
		position: 'absolute', inset: 'auto', left: '0', top: '0', margin: '0', boxSizing: 'border-box',
		minWidth: '0', maxWidth: 'none', minHeight: '0', maxHeight: 'none', width: `${width}px`, height: `${height}px`,
		translate: 'none', rotate: 'none', scale: 'none', zoom: '1', transformOrigin: '0 0',
		transform: `scale(${rect.width / width}, ${rect.height / height})`, opacity: String(opacity)
	});
	return copy;
}

export function titleOf(source: HTMLElement): MorphTitle | null {
	return source.matches('h1,h2,h3,h4,h5,h6,[role="heading"]') ? MorphTitle.read(source.innerText ?? source.textContent) : null;
}

/** 자식이 visibility를 직접 지정해도 다 가려야 한다. 원래의 transition이 가리기와 복구를 뒤늦게 그리지 않게 한다. */
export function hideDom(source: HTMLElement): () => void {
	const style = source.getAttribute('style');
	const inert = source.hasAttribute('inert');
	const opacity = source.style.opacity;
	const priority = source.style.getPropertyPriority('opacity');
	const restore = (): void => {
		source.toggleAttribute('inert', inert);
		source.style.setProperty('opacity', opacity, priority);
		// 원래 전환을 돌려주기 전에 불투명도를 먼저 복구한다.
		void getComputedStyle(source).opacity;
		source.setAttribute('style', style ?? '');
		// WebKit에서 CSSOM으로 바꾼 뒤 바로 removeAttribute하면 빈 style 속성이 남는다.
		if (style === null) source.removeAttribute('style');
	};
	try {
		source.style.setProperty('transition-property', 'none', 'important');
		source.style.setProperty('opacity', '0', 'important');
		source.toggleAttribute('inert', true);
		return restore;
	} catch (error) {
		restore();
		throw error;
	}
}
