/** 잘림과 겹침은 같은 화면 좌표에서 판정한다. 합성 그림에 붙일 때만 변형 전 앵커 좌표로 환산한다. */
type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

// 배치는 1/64픽셀 단위라 이보다 얇게 겹친 것은 배율을 곱하며 생긴 반올림이다. 문장 속 앵커는 앞뒤 글과 맞붙어 있어 이 차이로도 겹쳐 보인다.
const ROUNDING = 0.01;

function intersects(a: Bounds, b: Bounds): boolean {
	return Math.min(a.right, b.right) - Math.max(a.left, b.left) > ROUNDING &&
		Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > ROUNDING;
}

function intersect(a: Bounds, b: Bounds): Bounds {
	return {
		left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
		top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom)
	};
}

/** 내용 상자와 테두리 상자 사이의 두 변을 합한다. */
export function edges(css: CSSStyleDeclaration, dimension: 'width' | 'height'): number {
	const sides = dimension === 'width' ? ['left', 'right'] : ['top', 'bottom'];
	const px = (property: string): number => Number.parseFloat(css.getPropertyValue(property)) || 0;
	return sides.reduce((value, side) => value + px(`padding-${side}`) + px(`border-${side}-width`), 0);
}

/** 계산 너비·높이가 내용 기준이면 안 여백과 테두리를 더한다. */
export function borderSize(css: CSSStyleDeclaration, dimension: 'width' | 'height', fallback: number): number {
	const size = css[dimension];
	if (!size.endsWith('px')) return fallback;
	return parseFloat(size) + (css.boxSizing === 'border-box' ? 0 : edges(css, dimension));
}

function pixels(value: string, size: number): number {
	return value.endsWith('%') ? parseFloat(value) * size / 100 : parseFloat(value);
}

/** 배경이나 테두리만으로도 글자 없는 가상 요소가 앵커를 가릴 수 있다. */
function paintsBox(css: CSSStyleDeclaration): boolean {
	if (css.backgroundColor !== 'rgba(0, 0, 0, 0)' || css.backgroundImage !== 'none' ||
		css.boxShadow !== 'none' || css.outlineStyle !== 'none' || css.backdropFilter && css.backdropFilter !== 'none') return true;
	return [css.borderTopWidth, css.borderBottomWidth, css.borderLeftWidth, css.borderRightWidth].some((width) => parseFloat(width));
}

/** 그림자와 윤곽선은 상자의 크기에 들지 않는다. 변형 전 상자의 왼쪽 위를 원점으로 실제로 칠하는 자리를 모두 낸다. */
function inked(css: CSSStyleDeclaration, width: number, height: number): Bounds[] {
	const boxes = [{ left: 0, top: 0, right: width, bottom: height }];
	const add = (x: number, y: number, spread: number, blur: number) => {
		// 퍼짐이 음수여서 남는 넓이가 없으면 흐림도 그리지 않는다.
		if (width + 2 * spread <= 0 || height + 2 * spread <= 0) return;
		const reach = spread + blur;
		boxes.push({ left: x - reach, top: y - reach, right: x + width + reach, bottom: y + height + reach });
	};
	for (const shadow of (css.boxShadow || 'none').split(/,(?![^(]*\))/)) {
		if (shadow === 'none' || /\binset\b|rgba\([^)]*, 0\)|\/ 0\)/.test(shadow)) continue;
		const [x = 0, y = 0, blur = 0, spread = 0] = [...shadow.matchAll(/(-?[\d.]+(?:e-?\d+)?)px/g)].map((m) => Number(m[1]));
		add(x, y, spread, blur);
	}
	if (css.outlineStyle && css.outlineStyle !== 'none') {
		add(0, 0, (parseFloat(css.outlineWidth) || 0) + (parseFloat(css.outlineOffset) || 0), 0);
	}
	return boxes;
}

/** 요소 자신의 변형을 기준점 둘레로 적용한다. 돌려주는 좌표의 원점은 변형 전 상자의 왼쪽 위다. */
function transformed(css: CSSStyleDeclaration, width: number, height: number, boxes: readonly Bounds[]): Bounds[] {
	const [ox, oy] = css.transformOrigin.split(' ').map((v) => parseFloat(v));
	const [tx, ty = '0'] = css.translate === 'none' ? ['0'] : css.translate.split(' ');
	const [kx, ky = kx] = css.scale === 'none' ? [1] : css.scale.split(' ').map(Number);
	const matrix = new DOMMatrix().translate(pixels(tx, width), pixels(ty, height))
		.rotate(parseFloat(css.rotate) || 0).scale(kx, ky);
	if (css.transform !== 'none') matrix.multiplySelf(new DOMMatrixReadOnly(css.transform));
	return boxes.map(({ left, top, right, bottom }) => {
		const points = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([u, v]) =>
			matrix.transformPoint({ x: u - ox, y: v - oy }));
		const xs = points.map((p) => p.x + ox);
		const ys = points.map((p) => p.y + oy);
		return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
	});
}

/** 변형 전 1px이 화면에서 차지하는 길이다. 크기가 0인 상자 바깥에도 그릴 수 있어 그 축은 조상에서 잰다. */
function scaleOf(start: Element | null): readonly [number, number] {
	let sx = 0, sy = 0;
	for (let node = start; node && (!sx || !sy); node = node.parentElement) {
		const box = node.getBoundingClientRect();
		const css = getComputedStyle(node);
		const w = borderSize(css, 'width', 0);
		const h = borderSize(css, 'height', 0);
		if (w) sx ||= box.width / w;
		if (h) sy ||= box.height / h;
	}
	return [sx, sy];
}

/** 요소의 상자는 브라우저가 화면 좌표로 알려 준다. 그 상자를 기준으로 그림자와 윤곽선의 자리만 더 구한다. */
function paintedBoxes(node: Element, css: CSSStyleDeclaration): Bounds[] {
	const rects: Bounds[] = [...node.getClientRects()];
	if ((!css.boxShadow || css.boxShadow === 'none') && (!css.outlineStyle || css.outlineStyle === 'none')) return rects;
	const [sx, sy] = scaleOf(node.parentElement);
	if (!sx || !sy) return rects;
	return rects.flatMap((rect) => {
		// 인라인 조각에는 계산된 크기도 변형도 없다.
		const inline = !css.width.endsWith('px') || !css.height.endsWith('px');
		const width = borderSize(css, 'width', (rect.right - rect.left) / sx);
		const height = borderSize(css, 'height', (rect.bottom - rect.top) / sy);
		const boxes = inked(css, width, height);
		const [own, ...extra] = inline ? boxes : transformed(css, width, height, boxes);
		return [rect, ...extra.map((box) => ({
			left: rect.left + (box.left - own.left) * sx, right: rect.right + (box.right - own.right) * sx,
			top: rect.top + (box.top - own.top) * sy, bottom: rect.bottom + (box.bottom - own.bottom) * sy
		}))];
	});
}

function paints(node: Element, css: CSSStyleDeclaration): boolean {
	return node.matches('img,canvas,svg,video,iframe,object,embed,input,textarea,select,button,progress,meter,hr') || paintsBox(css);
}

/** 상자를 만들지 않는 display:contents를 건너뛴 가장 가까운 조상이다. */
function boxed(node: Element | null): Element | null {
	while (node && getComputedStyle(node).display === 'contents') node = node.parentElement;
	return node;
}

/** 그리드와 플렉스의 항목은 위치를 지정하지 않아도 z-index를 받고 order로 그리는 차례를 바꾼다. */
function arrangesItems(node: Element | null): boolean {
	const box = boxed(node);
	return box !== null && /flex|grid/.test(getComputedStyle(box).display);
}

/** z-index와 무관하게 쌓임 맥락을 만들어 위치를 지정한 0층에 함께 그리는 속성이다. */
function stacks(css: CSSStyleDeclaration): boolean {
	return css.opacity !== '1' || css.isolation === 'isolate' || css.position === 'fixed' || css.position === 'sticky' ||
		/layout|paint|content|strict/.test(css.contain) || /opacity|transform|translate|rotate|scale|filter|perspective/.test(css.willChange) ||
		Boolean(css.mixBlendMode && css.mixBlendMode !== 'normal') ||
		[css.transform, css.scale, css.rotate, css.translate, css.filter, css.backdropFilter, css.perspective, css.clipPath, css.maskImage]
			.some((v) => v && v !== 'none');
}

/** 두 가지가 갈라진 곳에서 가장 바깥 쌓임 맥락을 비교한다. 안쪽의 z-index는 바깥 맥락을 벗어나지 않는다. */
function layer(node: Element, parent: Element, pseudo?: CSSStyleDeclaration): number | undefined {
	let level: number | undefined;
	function include(css: CSSStyleDeclaration, container: Element | null) {
		if (css.display === 'contents') return;
		const positioned = css.position !== 'static';
		if (css.zIndex !== 'auto' && (positioned || arrangesItems(container))) level = Number(css.zIndex);
		else if (stacks(css)) level = 0;
		else if (positioned) level ??= 0;
	}
	if (pseudo) include(pseudo, node);
	for (let current: Element | null = node; current && current !== parent; current = current.parentElement) {
		include(getComputedStyle(current), current.parentElement);
	}
	return level;
}

/** 확실히 앵커보다 먼저 그리는 것만 뒤에 있다고 본다. 차례를 가릴 수 없으면 앞에 있는 것으로 다룬다. */
function isBehind(source: HTMLElement, parent: Element, node: Element, pseudo?: '::before' | '::after'): boolean {
	const css = pseudo && getComputedStyle(node, pseudo);
	const anchor = layer(source, parent);
	const cover = layer(node, parent, css);
	// 일반 흐름의 내용은 음수 층 위, 위치를 지정한 0층 아래에 그려진다.
	if (cover === undefined) return anchor !== undefined && anchor >= 0;
	if (anchor === undefined) return cover < 0;
	if (cover !== anchor) return cover < anchor;
	if (arrangesItems(parent)) {
		const branch = (from: Element) => {
			let child = from;
			while (child.parentElement && child.parentElement !== parent) child = child.parentElement;
			return getComputedStyle(child).order;
		};
		if ([branch(source), css && node === parent ? css.order : branch(node)].some((order) => order && order !== '0')) return false;
	}
	return node === parent ? pseudo === '::before' :
		Boolean(node.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING);
}

/** 무대의 변형은 fixed의 배치 기준도 만든다. static인 생성 주체의 상자와 배치 기준이 다를 수 있다. */
function containingBlock(host: HTMLElement, position: string): HTMLElement | undefined {
	if (position !== 'absolute' && position !== 'fixed') return;
	for (let node: HTMLElement | null = host; node; node = node.parentElement) {
		const css = getComputedStyle(node);
		if (css.display === 'contents') continue;
		if (position === 'absolute' && css.position !== 'static' || /layout|paint|content|strict/.test(css.contain) ||
			[css.transform, css.scale, css.rotate, css.translate, css.filter, css.perspective].some((v) => v && v !== 'none')) return node;
	}
}

/** 그리드의 칸을 지정한 절대 위치의 상자는 그리드의 상자가 아니라 그 칸을 기준으로 놓인다. */
function placedInGridArea(css: CSSStyleDeclaration, block: CSSStyleDeclaration): boolean {
	return /grid/.test(block.display) &&
		[css.gridRowStart, css.gridRowEnd, css.gridColumnStart, css.gridColumnEnd].some((line) => line && line !== 'auto');
}

// 넘치더라도 시작 쪽으로는 나가지 않는 맞춤이다. 여기 없는 값은 나갈 수 있다고 본다.
const FORWARD = ['', 'normal', 'stretch', 'start', 'flex-start', 'space-between', 'baseline', 'first baseline'];

/**
 * 그리드와 플렉스가 맞춤 때문에 시작 쪽으로 넘칠 수 있는 가장 큰 길이다. 그쪽은 스크롤 크기에 잡히지 않는다. 다른 배치에서는 0이고,
 * 픽셀로 풀 수 없는 값이 섞이면 끝없이 넘친다고 본다. own은 이 배치의 항목인 생성 상자다.
 */
function startOverflow(base: HTMLElement, css: CSSStyleDeclaration, own?: CSSStyleDeclaration): [number, number] {
	const grid = /grid/.test(css.display);
	if (!grid && !/flex/.test(css.display)) return [0, 0];
	if (css.writingMode && css.writingMode !== 'horizontal-tb') return [Infinity, Infinity];
	const px = (value: string) => parseFloat(value) || 0;
	const over = (size: number, room: number) => Number.isNaN(size - room) ? Infinity : Math.max(0, size - room);
	const outer = (item: CSSStyleDeclaration): [number, number] => [
		borderSize(item, 'width', NaN) + px(item.marginLeft) + px(item.marginRight),
		borderSize(item, 'height', NaN) + px(item.marginTop) + px(item.marginBottom)
	];
	/** 플렉스에 놓인 것들의 여백까지 더한 크기다. 벌거벗은 글도 항목이고, 여러 줄이면 상자의 너비를 다 쓴다고 본다. */
	const items = (rooms: readonly [number, number]): [number, number][] => {
		const [sx, sy] = scaleOf(base);
		const styles = (['::before', '::after'] as const).map((pseudo) => getComputedStyle(base, pseudo))
			.filter(({ content }) => content && content !== 'none' && content !== 'normal');
		const texts: [number, number][] = [];
		for (const node of base.childNodes) {
			if (node instanceof Element) styles.push(getComputedStyle(node));
			else if (node instanceof Text && node.data.trim()) {
				const range = base.ownerDocument.createRange();
				range.selectNodeContents(node);
				const box = range.getBoundingClientRect();
				texts.push([Math.max(box.width / sx, range.getClientRects().length > 1 ? rooms[0] : 0), box.height / sy]);
			}
		}
		return [...texts, ...styles.filter((item) => item.display !== 'none' && item.position !== 'absolute' && item.position !== 'fixed')
			.map((item): [number, number] => item.display === 'contents' ? [NaN, NaN] : outer(item))];
	};
	const rooms: [number, number] = [
		borderSize(css, 'width', base.offsetWidth) - edges(css, 'width'), borderSize(css, 'height', base.offsetHeight) - edges(css, 'height')
	];
	const [horizontal, vertical] = ([0, 1] as const).map((axis): number => {
		const room = rooms[axis];
		const gap = axis ? css.rowGap : css.columnGap;
		const total = (sizes: readonly number[]) => sizes.reduce((sum, size) => sum + size, 0) + (sizes.length < 2 ? 0 :
			(sizes.length - 1) * (!gap || gap === 'normal' ? 0 : /^[\d.e-]+(px|%)$/.test(gap) ? pixels(gap, room) : NaN));
		const content = axis ? css.alignContent : css.justifyContent;
		// 플렉스의 항목은 어느 축이 교차축이든 align으로 맞춘다.
		const align = axis === 1 || !grid;
		const auto = own && (align ? own.alignSelf : own.justifySelf);
		const self = auto === 'auto' ? align ? css.alignItems : css.justifyItems : auto;
		if (grid) {
			// 계산된 목록에는 저절로 생긴 칸까지 픽셀로 들어 있다. 대괄호는 선의 이름이다.
			const tracks = (axis ? css.gridTemplateRows : css.gridTemplateColumns).replace(/\[[^\]]*\]/g, ' ').trim().split(/\s+/).map(parseFloat);
			return (FORWARD.includes(content) ? 0 : over(total(tracks), room)) +
				(own && self !== undefined && !FORWARD.includes(self) ? over(outer(own)[axis], Math.min(...tracks)) : 0);
		}
		const single = css.flexWrap === 'nowrap';
		if (css.flexDirection.startsWith('row') === (axis === 0)) {
			if (FORWARD.includes(css.justifyContent) && !css.flexDirection.endsWith('reverse')) return 0;
			const sizes = items(rooms).map((size) => size[axis]);
			// 줄을 바꾸면 한 항목이 줄보다 길 때만 넘친다.
			return over(single ? total(sizes) : Math.max(...sizes), room);
		}
		if (single) return own && self !== undefined && !FORWARD.includes(self) ? over(outer(own)[axis], room) : 0;
		if (FORWARD.includes(css.alignContent) && css.flexWrap !== 'wrap-reverse') return 0;
		// 줄이 몇인지 몰라 항목마다 한 줄이라고 본다.
		return over(total(items(rooms).map((size) => size[axis])), room);
	});
	return [horizontal, vertical];
}

/**
 * 상대 위치가 한 축에서 옮길 수 있는 거리의 범위다. 한쪽만 지정했으면 반대쪽은 부호를 바꾼 값이다.
 * 둘 다 지정하면 글의 방향이 하나를 고르므로 둘 다 품는다.
 */
function relativeShift(start: string, end: string): [number, number] {
	const shifts = [parseFloat(start), -parseFloat(end)].filter(Number.isFinite);
	return shifts.length ? [Math.min(...shifts), Math.max(...shifts)] : [0, 0];
}

/**
 * 생성 상자에는 getBoundingClientRect가 없다. 절대 위치는 계산된 픽셀값으로 정확한 자리를 구한다.
 * 일반 흐름이나 그리드의 칸처럼 기준 자리를 알 수 없으면 배치 기준의 상자 안 어디에나 있다고 보고, 넘치거나 옮긴 만큼 넓힌다.
 */
function generatedBoxes(host: HTMLElement, css: CSSStyleDeclaration): Bounds[] {
	const block = containingBlock(host, css.position);
	const base = block ?? boxed(host);
	if (!(base instanceof HTMLElement)) return [host.getBoundingClientRect()];
	const origin = base.getBoundingClientRect();
	const [sx, sy] = scaleOf(base);
	if (!sx || !sy) return [origin];
	const parent = getComputedStyle(base);
	const px = (value: string) => parseFloat(value) || 0;
	const width = borderSize(css, 'width', NaN);
	const height = borderSize(css, 'height', NaN);
	const sized = Number.isFinite(width + height);
	const [w, h] = sized ? [width, height] : [1, 1];
	// 끝 쪽으로 넘친 것은 스크롤 크기에 들어 있다. 오른쪽에서 왼쪽으로 쓰면 왼쪽이 끝이다.
	const [scrolledX, scrolledY] = [base.scrollWidth - base.clientWidth, base.scrollHeight - base.clientHeight];
	const rtl = parent.direction === 'rtl';

	let area: Bounds;
	if (block) {
		const left = parseFloat(css.left) + parseFloat(css.marginLeft) + parseFloat(parent.borderLeftWidth) - base.scrollLeft;
		const top = parseFloat(css.top) + parseFloat(css.marginTop) + parseFloat(parent.borderTopWidth) - base.scrollTop;
		if (!sized || !Number.isFinite(left + top)) return [origin];
		// 칸의 자리는 알 수 없으므로 그리드 안 어디에나 있다고 본다.
		const placed = placedInGridArea(css, parent);
		const [startX, startY] = placed ? startOverflow(base, parent) : [0, 0];
		area = {
			left: left - (placed ? Math.max(startX, scrolledX) : 0), top: top - startY,
			right: left + w + (placed ? base.clientWidth + Math.max(rtl ? startX : 0, scrolledX) : 0),
			bottom: top + h + (placed ? base.clientHeight + scrolledY : 0)
		};
	} else {
		const [hostWidth, hostHeight] = [origin.width / sx, origin.height / sy];
		const [startX, startY] = startOverflow(base, parent, css);
		const [wide, tall] = sized ? [w - hostWidth, h - hostHeight] : [0, 0];
		const overX = Math.max(startX, wide, rtl ? scrolledX : 0);
		const overY = Math.max(startY, tall);
		// 상대 위치는 배치를 마친 뒤 그림만 옮긴다. 스크롤 크기는 옮긴 뒤의 자리로 잰 값이라, 넘친 것을 안으로 끌어오면
		// 옮기기 전에 넘친 폭을 알 수 없다. 그래도 옮긴 뒤의 끝은 스크롤 크기 안이다.
		const relative = css.position === 'relative';
		const [minX, maxX] = relative ? relativeShift(css.left, css.right) : [0, 0];
		const [minY, maxY] = relative ? relativeShift(css.top, css.bottom) : [0, 0];
		area = {
			left: (rtl ? Math.min(minX - overX, -scrolledX) : minX - overX) + Math.min(0, px(css.marginLeft)),
			top: minY - overY + Math.min(0, px(css.marginTop)),
			right: hostWidth + Math.max(scrolledX, maxX + Math.max(rtl ? overX : wide, scrolledX)) - Math.min(0, px(css.marginRight)),
			bottom: hostHeight + Math.max(scrolledY, maxY + Math.max(tall, scrolledY)) - Math.min(0, px(css.marginBottom))
		};
	}

	const boxes = inked(css, w, h);
	const clip = {
		left: parent.overflowX === 'visible' ? -Infinity : origin.left + px(parent.borderLeftWidth) * sx,
		right: parent.overflowX === 'visible' ? Infinity : origin.right - px(parent.borderRightWidth) * sx,
		top: parent.overflowY === 'visible' ? -Infinity : origin.top + px(parent.borderTopWidth) * sy,
		bottom: parent.overflowY === 'visible' ? Infinity : origin.bottom - px(parent.borderBottomWidth) * sy
	};
	return (sized ? transformed(css, w, h, boxes) : boxes).map((box) => intersect({
		left: origin.left + (area.left + box.left) * sx, right: origin.left + (area.right - w + box.right) * sx,
		top: origin.top + (area.top + box.top) * sy, bottom: origin.top + (area.bottom - h + box.bottom) * sy
	}, clip));
}

function generatedCover(source: HTMLElement, parent: Element, host: Element, area: Bounds): boolean {
	if (!(host instanceof HTMLElement)) return false;
	return (['::before', '::after'] as const).some((pseudo) => {
		const css = getComputedStyle(host, pseudo);
		if (!css.content || css.content === 'normal' || css.content === 'none' || css.display === 'none' ||
			css.visibility !== 'visible' || css.opacity === '0' || css.content === '""' && !paintsBox(css)) return false;
		return generatedBoxes(host, css).some((box) => box.left < box.right && box.top < box.bottom && intersects(area, box)) &&
			!isBehind(source, parent, host, pseudo);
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
		[css.backgroundImage, css.clipPath, css.maskImage, css.filter, css.boxShadow, css.outlineStyle].some((v) => v !== 'none')) return false;
	if (css.transform === 'none') return true;
	const m = new DOMMatrixReadOnly(css.transform);
	return m.is2D && m.b === 0 && m.c === 0;
}

/** inert인 무대와 pointer-events:none인 덮개는 hit test에 나오지 않는다. 다른 가지의 그림과 글줄을 직접 대조한다. */
function overlay(source: HTMLElement, target: HTMLElement, area: Bounds, range: Range): Bounds | string | undefined {
	const touches = (rect: Bounds) => rect.left < rect.right && rect.top < rect.bottom && intersects(area, rect);
	let cut: Bounds | undefined;
	const overlap = '다른 요소의 그림이나 글자와 겹친다';
	function visit(node: Node, parent: Element): string | undefined {
		if (node instanceof Text && node.data.trim()) {
			range.selectNodeContents(node);
			return [...(range.getClientRects?.() ?? [])].some(touches) ? overlap : undefined;
		}
		if (!(node instanceof Element)) return;
		const css = getComputedStyle(node);
		if (css.display === 'none' || css.opacity === '0') return;
		if (css.contentVisibility !== 'hidden' && generatedCover(source, parent, node, area)) return '다른 요소의 가상 요소와 겹친다';
		if (css.visibility === 'visible' && paints(node, css)) {
			const own = [...node.getClientRects()].some(touches);
			const box = paintedBoxes(node, css).find(touches);
			// 상자는 비켜나 있고 그림자만 앵커의 뒤로 지나가면 그 앵커를 따로 떼어 내도 보이는 그림이 같다.
			if (box && (own || !isBehind(source, parent, node))) {
				const order = paintOrder(source, node, css);
				if (order < 0 && node instanceof HTMLImageElement) return;
				if (order <= 0 || cut || !solid(node, css)) return overlap;
				if (box.left <= area.left && box.right >= area.right && box.top <= area.top && box.bottom >= area.bottom) return overlap;
				cut = box;
			}
		}
		if (css.contentVisibility !== 'hidden') {
			for (const child of node.childNodes) {
				if (child instanceof Text && css.visibility !== 'visible') continue;
				const reason = visit(child, parent);
				if (reason) return reason;
			}
		}
	}
	for (let branch: Element = source; branch !== target && branch.parentElement; branch = branch.parentElement) {
		const parent = branch.parentElement;
		if (generatedCover(source, parent, parent, area)) return '상위 요소의 가상 요소와 겹친다';
		for (const child of parent.childNodes) {
			if (child === branch) continue;
			const reason = visit(child, parent);
			if (reason) return reason;
		}
	}
	return cut;
}

/** inset의 반지름 백분율은 앵커와 조상의 크기가 다를 때 기준이 달라진다. 조상에서 픽셀로 풀어 쓴다. */
function corners(css: CSSStyleDeclaration, width: number, height: number): string | null {
	const x: string[] = [];
	const y: string[] = [];
	for (const corner of [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomRightRadius, css.borderBottomLeftRadius]) {
		const [horizontal, vertical = horizontal] = corner.split(' ');
		const w = pixels(horizontal, width);
		const h = pixels(vertical, height);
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

	// 테두리 바깥으로 나온 자식·글줄·그림자도 장면의 다른 그림에 가려질 수 있다.
	const range = source.ownerDocument.createRange();
	range.selectNodeContents(source);
	const content = range.getBoundingClientRect?.();
	const area = [...content?.width && content.height ? [content] : [], ...paintedBoxes(source, getComputedStyle(source))]
		.reduce<Bounds>((sum, part) => ({
			left: Math.min(sum.left, part.left), top: Math.min(sum.top, part.top),
			right: Math.max(sum.right, part.right), bottom: Math.max(sum.bottom, part.bottom)
		}), box);
	const cover = overlay(source, target, intersect(area, region), range);
	if (typeof cover === 'string') return cover;
	if (!cover && !crops.length && area.left >= stage.left && area.top >= stage.top &&
		area.right <= stage.right && area.bottom <= stage.bottom) return {};
	if (getComputedStyle(source).clipPath !== 'none') return '요소와 상위 요소의 잘림이 겹친다';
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
