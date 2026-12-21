import { MorphTitle, type MorphRect } from './morph.values.ts';

// 살아 있는 요소를 옮기거나 속성째 복제하지 않는다. 장면의 id·입력·초점·매체 주소가 문서에 둘 생기지 않아야 한다.
// 그림을 안전하게 떼어 낼 수 없는 요소가 섞이면 그 앵커는 원래 화면에 남긴다.
const unsupported = 'canvas,video,audio,iframe,object,embed,script,style,link,input,textarea,select,button,details,dialog,slot';

function copyNode(source: HTMLElement): HTMLElement | string {
	if (source.matches(unsupported) || source.localName.includes('-') || source.shadowRoot) return '따로 복제할 수 없는 요소가 있다';
	const css = getComputedStyle(source);
	for (const pseudo of ['::before', '::after']) {
		const content = getComputedStyle(source, pseudo).content;
		if (content && content !== 'none' && content !== 'normal') return '가상 요소의 그림이 있다';
	}
	const doc = source.ownerDocument;
	let copy: HTMLElement;
	if (source instanceof HTMLImageElement) {
		// src를 다시 읽으면 해독이 끝나는 시점에 따라 화면이 달라진다. object-fit과 object-position은 복사한 스타일을 쓴다.
		if (!source.complete || !source.naturalWidth || !source.naturalHeight) return '그림을 읽지 못했다';
		const canvas = doc.createElement('canvas');
		canvas.width = source.naturalWidth;
		canvas.height = source.naturalHeight;
		const context = canvas.getContext('2d');
		if (!context) return '그림을 담을 버퍼가 없다';
		context.drawImage(source, 0, 0);
		copy = canvas;
	} else {
		copy = doc.createElement(source.localName);
		for (const child of source.childNodes) {
			if (child.nodeType === Node.TEXT_NODE) copy.append(child.textContent ?? '');
			else if (child instanceof HTMLElement) {
				const part = copyNode(child);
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
	if (source.lang) copy.lang = source.lang;
	copy.style.animation = 'none';
	copy.style.transition = 'none';
	copy.style.pointerEvents = 'none';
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

/** 조상에서 잘린 그림을 떼어 내면 가려져 있던 부분까지 나타난다. 무대의 바깥 경계는 합성층이 똑같이 자른다. */
function clipped(node: HTMLElement, css: CSSStyleDeclaration, box: DOMRect): boolean {
	if ([css.clipPath, css.maskImage, css.filter].some((value) => value && value !== 'none')) return true;
	const x = css.overflowX && css.overflowX !== 'visible';
	const y = css.overflowY && css.overflowY !== 'visible';
	if (!x && !y) return false;
	const parent = node.getBoundingClientRect();
	return Boolean((x && (box.left < parent.left || box.right > parent.right)) ||
		(y && (box.top < parent.top || box.bottom > parent.bottom)));
}

function borderSize(css: CSSStyleDeclaration, dimension: 'width' | 'height', fallback: number): number {
	const size = css[dimension];
	if (!size.endsWith('px')) return fallback;
	const n = Number.parseFloat(size);
	if (css.boxSizing === 'border-box') return n;
	const sides = dimension === 'width' ? ['left', 'right'] : ['top', 'bottom'];
	const px = (property: string): number => Number.parseFloat(css.getPropertyValue(property)) || 0;
	return sides.reduce((value, side) => value + px(`padding-${side}`) + px(`border-${side}-width`), n);
}

/** 무대가 잠시 감춘 불투명도는 .ph-stage에 있다. .ph-theme부터 앵커까지의 불투명도만 그림에 넣는다. */
export function freezeDom(source: HTMLElement, target: HTMLElement, box: DOMRect, rect: MorphRect): HTMLElement | string {
	if (source.querySelector('[data-anchor]')) return '다른 앵커를 포함한다';
	if (source.getClientRects().length > 1) return '여러 조각으로 나뉜 요소다';
	let opacity = 1;
	for (let node: HTMLElement | null = source; node; node = node.parentElement) {
		const css = getComputedStyle(node);
		opacity *= Number(css.opacity || 1);
		if (css.display === 'none' || css.contentVisibility === 'hidden' || opacity === 0 ||
			(node === source && css.visibility !== 'visible')) return '보이지 않는 요소다';
		if (!axisAligned(css)) return '회전이나 기울임이 있다';
		if (node !== source && clipped(node, css, box)) return '상위 요소의 자르기나 효과가 걸려 있다';
		if (node === target) break;
	}
	const copy = copyNode(source);
	if (typeof copy === 'string') return copy;
	// 줄바꿈은 변형 전의 상자 안에서 결정된다. CSS 배율이 여러 겹이어도 글을 다시 배치하지 않고 마지막에 그림만 늘린다.
	const css = getComputedStyle(source);
	const width = borderSize(css, 'width', rect.width);
	const height = borderSize(css, 'height', rect.height);
	if (!(width > 0 && height > 0)) return '빈 상자다';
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
