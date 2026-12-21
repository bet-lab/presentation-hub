/** 잘림과 겹침은 같은 화면 좌표에서 판정한다. 합성 그림에 붙일 때만 변형 전 앵커 좌표로 환산한다. */
type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

function intersects(a: Bounds, b: Bounds): boolean {
	return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function intersect(a: Bounds, b: Bounds): Bounds {
	return {
		left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
		top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom)
	};
}

/** 박스가 투명해도 글줄이나 자식은 그릴 수 있고, 그 반대도 가능하다. */
function paints(node: Element, css: CSSStyleDeclaration): boolean {
	if (node.matches('img,canvas,svg,video,iframe,object,embed,input,textarea,select,button,progress,meter,hr')) return true;
	if (css.backgroundColor !== 'rgba(0, 0, 0, 0)' || css.backgroundImage !== 'none' ||
		css.boxShadow !== 'none' || css.outlineStyle !== 'none' || css.backdropFilter && css.backdropFilter !== 'none') return true;
	if ([css.borderTopWidth, css.borderBottomWidth, css.borderLeftWidth, css.borderRightWidth].some((width) => parseFloat(width))) return true;
	return ['::before', '::after'].some((pseudo) => {
		const content = getComputedStyle(node, pseudo).content;
		return content && content !== 'none' && content !== 'normal';
	});
}

// 같은 부모 아래에서 위치를 지정한 단순한 두 면만 쌓는 순서를 비교한다.
function paintOrder(source: HTMLElement, other: Element, css: CSSStyleDeclaration): number {
	if (source.parentElement !== other.parentElement || source.childElementCount || other.childElementCount ||
		css.position !== 'absolute' || other.hasAttribute('data-anchor')) return 0;
	const anchor = getComputedStyle(source);
	if ((anchor.position !== 'absolute' && anchor.position !== 'relative') || anchor.order !== css.order) return 0;
	const level = (z: string) => z === 'auto' ? 0 : Number(z);
	return level(css.zIndex) - level(anchor.zIndex) ||
		(source.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1);
}

/** 단색의 불투명한 직사각형만 겹친 부분을 잘라 낼 수 있다. */
function solid(node: Element, css: CSSStyleDeclaration): boolean {
	if (!(node instanceof HTMLDivElement) || node.hasChildNodes() || css.opacity !== '1' ||
		!css.backgroundColor.startsWith('rgb(') || css.backgroundClip !== 'border-box' || css.borderRadius !== '0px' ||
		css.clip !== 'auto' || css.mixBlendMode !== 'normal' || css.rotate !== 'none' ||
		[css.backgroundImage, css.clipPath, css.maskImage, css.filter, css.boxShadow].some((v) => v !== 'none')) return false;
	if (css.transform === 'none') return true;
	const m = new DOMMatrixReadOnly(css.transform);
	return m.is2D && m.b === 0 && m.c === 0;
}

/** inert인 무대와 pointer-events:none인 덮개는 hit test에 나오지 않는다. 다른 가지의 그림과 글줄을 직접 대조한다. */
function overlay(source: HTMLElement, target: HTMLElement, area: Bounds, range: Range): Bounds | string | undefined {
	const touches = (rect: DOMRect) => rect.width > 0 && rect.height > 0 && intersects(area, rect);
	let cut: Bounds | undefined;
	function visit(node: Node): boolean {
		if (node instanceof Text && node.data.trim()) {
			range.selectNodeContents(node);
			return [...(range.getClientRects?.() ?? [])].some(touches);
		}
		if (!(node instanceof Element)) return false;
		const box = [...node.getClientRects()].find(touches);
		if (!box && !node.hasChildNodes()) return false;
		const css = getComputedStyle(node);
		if (css.display === 'none' || css.opacity === '0') return false;
		if (box && css.visibility === 'visible') {
			const order = paintOrder(source, node, css);
			if (order < 0 && node instanceof HTMLImageElement) return false;
			if (paints(node, css)) {
				if (order <= 0 || cut || !solid(node, css)) return true;
				if (box.left <= area.left && box.right >= area.right && box.top <= area.top && box.bottom >= area.bottom) return true;
				cut = box;
			}
		}
		if (css.contentVisibility !== 'hidden') {
			for (const child of node.childNodes) {
				if (child instanceof Text && css.visibility !== 'visible') continue;
				if (visit(child)) return true;
			}
		}
		return false;
	}
	for (let branch: Element = source; branch !== target && branch.parentElement; branch = branch.parentElement) {
		for (const child of branch.parentElement.childNodes) {
			if (child !== branch && visit(child)) return '다른 요소의 그림이나 글자와 겹친다';
		}
	}
	return cut;
}

/** inset의 반지름 백분율은 앵커와 조상의 크기가 다를 때 기준이 달라진다. 조상에서 픽셀로 풀어 쓴다. */
function corners(css: CSSStyleDeclaration, width: number, height: number): string | null {
	const x: string[] = [];
	const y: string[] = [];
	const length = (value: string, size: number) => value.endsWith('%') ? parseFloat(value) * size / 100 : parseFloat(value);
	for (const corner of [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomRightRadius, css.borderBottomLeftRadius]) {
		const [horizontal, vertical = horizontal] = corner.split(' ');
		const w = length(horizontal, width);
		const h = length(vertical, height);
		if (!Number.isFinite(w + h)) return null;
		x.push(w + 'px');
		y.push(h + 'px');
	}
	return x.join(' ') + ' / ' + y.join(' ');
}

type Crop = {
	readonly node: HTMLElement;
	readonly css: CSSStyleDeclaration;
	readonly width: number;
	readonly height: number;
};

/** 자식이 앵커 밖으로 넘칠 수 있어 테두리 상자가 꼭 맞는 경우에도 실제 잘림을 옮긴다. */
export function visiblePart(
	source: HTMLElement, target: HTMLElement, box: DOMRect, stage: DOMRect, crops: readonly Crop[], sx: number, sy: number
): { clipPath?: string } | string {
	let region: Bounds = stage;
	let round: { box: DOMRect; radius: string } | undefined;
	for (const { node, css, width, height } of crops) {
		const parent = node.getBoundingClientRect();
		const dx = parent.width / width;
		const dy = parent.height / height;
		if (!(width > 0 && height > 0)) return '상위 요소의 잘림 영역이 비었다';
		const x = css.overflowX !== 'visible';
		const y = css.overflowY !== 'visible';
		const borders = [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth]
			.map((value) => parseFloat(value) || 0);
		if (css.borderRadius && css.borderRadius !== '0px' && css.borderRadius !== '0%') {
			const radius = corners(css, width, height);
			if (round || !radius || !x || !y || borders.some((b) => b > 0) ||
				Math.abs(width - parent.width * sx) > 0.01 || Math.abs(height - parent.height * sy) > 0.01) {
				return '상위 요소의 둥근 잘림을 옮길 수 없다';
			}
			round = { box: parent, radius };
		}
		region = intersect(region, {
			left: x ? parent.left + borders[3] * dx : region.left, right: x ? parent.right - borders[1] * dx : region.right,
			top: y ? parent.top + borders[0] * dy : region.top, bottom: y ? parent.bottom - borders[2] * dy : region.bottom
		});
	}
	if (!intersects(box, region) || region.left >= region.right || region.top >= region.bottom) return '상위 요소에 가려진 그림이다';
	if (round && (round.box.left !== region.left || round.box.top !== region.top ||
		round.box.right !== region.right || round.box.bottom !== region.bottom)) return '둥근 잘림에 다른 잘림이 겹친다';

	// 테두리 바깥으로 나온 자식과 글줄도 장면의 다른 그림에 가려질 수 있다.
	const range = source.ownerDocument.createRange();
	range.selectNodeContents(source);
	const content = range.getBoundingClientRect?.();
	const area = content?.width && content.height ? {
		left: Math.min(box.left, content.left), top: Math.min(box.top, content.top),
		right: Math.max(box.right, content.right), bottom: Math.max(box.bottom, content.bottom)
	} : box;
	const cover = overlay(source, target, intersect(area, region), range);
	if (typeof cover === 'string') return cover;
	if (!cover && !crops.length && area.left >= stage.left && area.top >= stage.top &&
		area.right <= stage.right && area.bottom <= stage.bottom) return {};
	if (getComputedStyle(source).clipPath !== 'none') return '앵커와 상위 요소의 잘림이 겹친다';
	if (cover) {
		if (round) return '둥근 잘림에 다른 요소가 겹친다';
		// 반투명한 가장자리를 안티앨리어싱한 두 면을 다시 겹치면 가려졌던 가장자리 한 줄이 드러난다.
		const dpr = source.ownerDocument.defaultView?.devicePixelRatio || 1;
		if ([cover.left, cover.top, cover.right, cover.bottom].some((edge) => !Number.isInteger(edge * dpr))) {
			return '다른 요소와 겹친 경계가 물리 픽셀 사이에 있다';
		}
		const rect = (r: Bounds) => {
			const x = (n: number) => (n - box.left) * sx;
			const y = (n: number) => (n - box.top) * sy;
			return `M ${x(r.left)} ${y(r.top)} H ${x(r.right)} V ${y(r.bottom)} H ${x(r.left)} Z`;
		};
		// 바깥 영역과 덮개가 겹친 부분만 비운다. 덮개 자체는 원래 무대의 배경과 함께 교차한다.
		return { clipPath: `path(evenodd, "${rect(region)} ${rect(intersect(region, cover))}")` };
	}
	const inset = [(region.top - box.top) * sy, (box.right - region.right) * sx,
		(box.bottom - region.bottom) * sy, (region.left - box.left) * sx];
	const radius = round ? ' round ' + round.radius : '';
	return { clipPath: `inset(${inset.map((n) => n + 'px').join(' ')}${radius})` };
}
