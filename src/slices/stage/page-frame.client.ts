import { NoPageFrame, NoSourceLine, type PageFrame } from './segment.model.ts';

// 쪽 틀은 쪽 번호와 출처 줄, 공통 바닥글이다. 장면이 아니라 무대가 그린다(설계 13절). 구간의 테마 뿌리(.ph-theme) 안에 장면 위로 겹친 층 하나라,
// 그 구간의 무대 틀과 함께 겹치고 숨고 걷힌다. 자리와 글자는 테마 계약의 --layout-page-number-* 넷과 --layout-source-* 넷을 읽고,
// 두 줄 모두 좌우 바깥 여백(--layout-margin-left, --layout-margin-right) 사이에 놓는다. 글꼴은 본문 글꼴(--font-sans)이다.
// 테마를 걸지 못한 화면에서도 자리를 잡도록 이름마다 기본 테마와 같은 값을 대체값으로 둔다.
// 층에는 CSS 움직임이 없다. 그래서 기준 시각에 움직임을 멈추는 일(animations.client.ts)과 되감기 불변식에 걸리지 않는다.

// 테마 뿌리는 장면이 그리는 자리(mount 의 target)이기도 하다. 그 자리의 자식은 장면의 것이라, 장면은 통째로 비우며 다시 그릴 수도
// (target.replaceChildren(), innerHTML) 자식이 바뀌는 것을 지켜볼 수도 있다. 그래서 층은 테마 뿌리의 자식으로 두지 않고 테마 뿌리의
// 그림자 트리에 둔다. 그림자 트리에는 장면의 자식을 그대로 보이는 slot 하나와 그 뒤의 층이 든다. 장면이 제 자리에 무엇을 하든 층에
// 닿지 않고, 층을 붙이고 걷는 일도 장면의 자리를 바꾸지 않는다. 테마가 테마 뿌리에 건 값(사용자 정의 속성)은 그림자 트리로 물려진다.
// 그림자 뿌리는 쪽 틀을 처음 그릴 때 붙인다. 쪽 틀이 없는 무대의 테마 뿌리에는 아무것도 붙이지 않는다.
// 한계: 요소 하나의 그림자 뿌리는 하나뿐이다. 장면이 제 자리 자체에 그림자 뿌리를 먼저 붙였으면 쪽 틀을 그리지 못하고, 무대가
// 붙인 뒤에 장면이 붙이려 하면 브라우저가 거절한다. slot 은 이름 없는 것 하나라, 맨 위 요소에 slot 속성을 단 장면은 그 요소가
// 보이지 않는다. 그림자 트리가 필요한 장면은 제 자리 안에 제 요소를 두고 거기에 붙인다.

/** 쪽 틀을 그리는 층 */
export type PageFrameLayer = {
	/**
	 * 그릴 쪽 틀을 맞춘다. 쪽 틀이 없으면 층을 걷는다. 그려 둔 것과 같은 쪽 틀이면 그 층을 그대로 둔다. 장면이 제 자리에
	 * 그림자 뿌리를 먼저 붙여 둔 테마 뿌리에는 층을 둘 곳이 없어 그리지 않는다
	 */
	set(frame: PageFrame | NoPageFrame): void;
};

/** 장면이 쌓는 차례를 얼마로 두든 그 위에 온다(무대 뿌리의 쌓임 맥락 안에서 가장 큰 값) */
const TOP = '2147483647';
/** 출처 줄이 쪽 번호와 같은 높이에 놓일 때 쪽 번호의 자리로 비워 두는 폭(쪽 번호 글자 크기의 배수) */
const NUMBER_ROOM = 6;

const MARGIN_LEFT = 'var(--layout-margin-left, 80px)';
const MARGIN_RIGHT = 'var(--layout-margin-right, 80px)';
const NUMBER_SIZE = 'var(--layout-page-number-font-size, 16px)';

const SOURCE_STYLE = {
	bottom: 'var(--layout-source-bottom, 24px)',
	align: 'var(--layout-source-align, start)',
	size: 'var(--layout-source-font-size, 16px)',
	color: 'var(--layout-source-color, currentColor)'
};

/** 좌우 바깥 여백 사이에, 캔버스 아래 가장자리에서 bottom 만큼 띄운 줄 하나 */
const row = (doc: Document, name: string, o: { bottom: string; align: string; size: string; color: string }): HTMLElement => {
	const line = doc.createElement('div');
	line.className = name;
	line.style.position = 'absolute';
	line.style.left = MARGIN_LEFT;
	line.style.right = MARGIN_RIGHT;
	line.style.bottom = o.bottom;
	line.style.margin = '0';
	line.style.textAlign = o.align;
	line.style.fontSize = o.size;
	line.style.color = o.color;
	return line;
};

/** 쪽 틀 하나를 그린 층. 공통 문구와 날짜가 없으면 기존 출처 줄의 자리와 줄바꿈을 그대로 쓴다 */
const draw = (doc: Document, frame: PageFrame): HTMLElement => {
	const layer = doc.createElement('div');
	layer.className = 'ph-page-frame';
	layer.style.position = 'absolute';
	layer.style.inset = '0';
	layer.style.zIndex = TOP;
	// 장면의 조작(누르기, 고르기)을 가로채지 않는다
	layer.style.pointerEvents = 'none';
	layer.style.fontFamily = 'var(--font-sans)';
	layer.style.lineHeight = '1.4';
	if (frame.footer) {
		const lines = row(doc, 'ph-page-lines', SOURCE_STYLE);
		lines.style.overflowWrap = 'anywhere';
		lines.style.whiteSpace = 'pre-wrap';
		const footer = doc.createElement('div');
		footer.className = 'ph-page-footer';
		footer.textContent = frame.footer.text;
		lines.append(footer);
		if (!(frame.source instanceof NoSourceLine)) {
			const source = doc.createElement('div');
			source.className = 'ph-page-source';
			source.textContent = frame.source.text;
			lines.prepend(source);
		}
		layer.append(lines);
	} else if (!(frame.source instanceof NoSourceLine)) {
		const source = row(doc, 'ph-page-source', SOURCE_STYLE);
		// 긴 출처는 쪽 번호의 자리를 남기고 줄을 바꿔 위로 자란다
		const text = doc.createElement('span');
		text.style.display = 'inline-block';
		text.style.maxWidth = `calc(100% - ${NUMBER_ROOM} * ${NUMBER_SIZE})`;
		text.style.overflowWrap = 'anywhere';
		text.textContent = frame.source.text;
		source.append(text);
		layer.append(source);
	}
	if (!frame.page) return layer;
	const number = row(doc, 'ph-page-number', {
		bottom: 'var(--layout-page-number-bottom, 24px)',
		align: 'var(--layout-page-number-align, end)',
		size: NUMBER_SIZE,
		color: 'var(--layout-page-number-color, currentColor)'
	});
	number.style.whiteSpace = 'nowrap';
	// 자릿수가 같은 쪽 번호는 폭이 같아, 쪽을 넘겨도 번호의 자리가 흔들리지 않는다
	number.style.fontVariantNumeric = 'tabular-nums';
	number.textContent = String(frame.page.value);
	layer.append(number);
	return layer;
};

/** 출처를 먼저 놓고 남는 자리에 바닥글을 붙인다. 줄이 모자라면 두 번째 항목만 위로 보낸다. */
function arrangeFooter(layer: HTMLElement) {
	const lines = layer.querySelector<HTMLElement>('.ph-page-lines');
	if (!lines) return;
	const source = lines.querySelector<HTMLElement>('.ph-page-source');
	const footer = lines.querySelector<HTMLElement>('.ph-page-footer');
	if (!footer) return;
	const number = layer.querySelector<HTMLElement>('.ph-page-number');
	const side = number && getComputedStyle(number).textAlign;
	const align = getComputedStyle(lines).textAlign;
	const right = align === 'end' || align === 'right';
	const center = align === 'center';
	// 번호와 같은 글꼴의 0 한 자 폭으로 자릿수만큼 비운다. 글꼴이 늦게 와도 함께 바뀐다.
	const room = `calc(24px + ${number?.textContent.length ?? 0}ch)`;
	lines.style.fontSize = NUMBER_SIZE;
	lines.style.fontVariantNumeric = 'tabular-nums';
	for (const line of [source, footer]) {
		if (!line) continue;
		line.style.fontSize = SOURCE_STYLE.size;
		line.style.fontVariantNumeric = 'normal';
		line.style.minWidth = '0';
	}
	if (side === 'center') {
		// 번호 양옆으로 한 칸씩 둔다. 출처가 없으면 바닥글이 그 칸을 쓴다.
		lines.style.display = 'grid';
		lines.style.gridTemplateColumns = '1fr 1fr';
		lines.style.columnGap = `calc(${room} + 24px)`;
		lines.style.alignItems = 'end';
		const first = source ?? footer;
		first.style.gridArea = right ? '1 / 2' : '1 / 1';
		first.style.textAlign = right ? 'right' : 'left';
		if (source) {
			footer.style.gridArea = right ? '1 / 1' : '1 / 2';
			footer.style.textAlign = right ? 'left' : 'right';
			// 어느 한 칸이라도 한 줄을 넘으면 번호 옆에는 출처만 남긴다.
			if ([source, footer].some(line => line.offsetHeight > Number.parseFloat(getComputedStyle(line).lineHeight) + 1)) {
				source.style.gridRow = '2';
				footer.style.gridArea = '1 / 1 / 2 / -1';
				footer.style.textAlign = align;
			}
		}
		return;
	}
	if (number) {
		if (center) lines.style.paddingInline = room;
		else if (side === 'left' || side === 'start') lines.style.paddingLeft = room;
		else lines.style.paddingRight = room;
	}
	if (!source) return;
	if (/[\r\n]/.test(source.textContent + footer.textContent)) {
		lines.prepend(footer);
		return;
	}
	lines.style.display = 'flex';
	lines.style.flexFlow = (right ? 'row-reverse' : 'row') + ' wrap-reverse';
	lines.style.justifyContent = center ? 'center' : 'space-between';
	lines.style.columnGap = '24px';
}

/** 두 쪽 틀의 쪽 번호와 출처 줄, 바닥글이 모두 같은지. 같으면 그려 둔 층을 다시 그리지 않는다 */
const same = (a: PageFrame, b: PageFrame): boolean => {
	if (a.footer?.text !== b.footer?.text || a.page?.value !== b.page?.value) return false;
	if (a.source instanceof NoSourceLine) return b.source instanceof NoSourceLine;
	return !(b.source instanceof NoSourceLine) && a.source.is(b.source);
};

/**
 * 테마 뿌리에 그림자 뿌리를 붙이고, 장면의 자식이 그대로 보이게 slot 하나를 둔다. 붙이지 못하면 null 이다: 그림자 뿌리가 이미
 * 있으면(장면이 제 자리에 붙였다) attachShadow 가 던진다. 닫아 둔 그림자 뿌리는 미리 알아볼 길이 없어, 던지는 것으로 가린다
 */
const openShadowTree = (themeRoot: HTMLElement): ShadowRoot | null => {
	try {
		const tree = themeRoot.attachShadow({ mode: 'open' });
		tree.append(themeRoot.ownerDocument.createElement('slot'));
		return tree;
	} catch {
		return null;
	}
};

/**
 * 테마 뿌리 하나의 쪽 틀 층을 맡는다. 처음에는 아무것도 그리지 않고 테마 뿌리에 아무것도 붙이지 않는다. 쪽 틀을 처음 그릴 때
 * 테마 뿌리의 그림자 트리를 열고, 층은 그 안에서 장면의 자식을 보이는 slot 뒤에 놓는다
 */
export function createPageFrameLayer(themeRoot: HTMLElement): PageFrameLayer {
	let drawn: { readonly frame: PageFrame; readonly layer: HTMLElement } | null = null;
	/** 층을 두는 그림자 트리. 쪽 틀을 처음 그릴 때 한 번 열어 본다. 열지 못했으면 null 로 남는다 */
	let tree: ShadowRoot | null = null;
	let tried = false;
	return {
		set: (frame) => {
			if (frame instanceof NoPageFrame) {
				drawn?.layer.remove();
				drawn = null;
				return;
			}
			if (drawn !== null && same(drawn.frame, frame)) return;
			if (!tried) {
				tree = openShadowTree(themeRoot);
				tried = true;
			}
			if (tree === null) return;
			drawn?.layer.remove();
			const layer = draw(themeRoot.ownerDocument, frame);
			tree.append(layer);
			if (frame.footer) arrangeFooter(layer);
			drawn = { frame, layer };
		}
	};
}

type Area = { left: number; top: number; right: number; bottom: number };

/** 잘라 보이는 조상(overflow)들 안에 남는 부분. 절대 위치로 놓은 요소는 기준이 아닌 조상에 잘리지 않는다 */
function unclipped({ left, top, right, bottom }: Area, from: Element | null, root: Element, position = 'static'): Area {
	let loose = position === 'absolute';
	for (let el = from; el && el !== root; el = el.parentElement) {
		const css = getComputedStyle(el);
		if (loose && css.position === 'static' && css.transform === 'none') continue;
		loose = css.position === 'absolute';
		const box = el.getBoundingClientRect();
		if (css.overflowX !== 'visible') [left, right] = [Math.max(left, box.left), Math.min(right, box.right)];
		if (css.overflowY !== 'visible') [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)];
	}
	return { left, top, right, bottom };
}

/** 글꼴과 장면이 모두 준비된 뒤, 실제로 줄이 바뀐 바닥글의 위 끝까지가 본문 자리다. */
export function footerWarning(stage: Element): string | null {
	const theme = stage.querySelector(':scope > .ph-theme');
	const lines = theme?.shadowRoot?.querySelector<HTMLElement>('.ph-page-lines');
	if (!theme || !lines) return null;
	const canvas = stage.getBoundingClientRect();
	const range = stage.ownerDocument.createRange();
	const ink = [...lines.children].flatMap(line => {
		range.selectNodeContents(line);
		return [...range.getClientRects()].filter(rect => rect.width && rect.height);
	});
	if (ink.some(rect => rect.top < canvas.top || rect.bottom > canvas.bottom || rect.left < canvas.left || rect.right > canvas.right)) {
		return '바닥글이 화면을 벗어납니다. 문구나 출처를 줄여 주세요.';
	}
	const overlaps = (rect: Area) => rect.right > rect.left && rect.bottom > rect.top && ink.some(area =>
		rect.bottom > area.top && rect.top < area.bottom && rect.right > area.left && rect.left < area.right);
	/** 잘려 보이지 않는 부분은 바닥글과 겹쳐도 화면에 나오지 않는다. 자리가 닿는 것만 조상을 따라가 잰다 */
	const meets = (rect: DOMRect, from: Element | null, position?: string) => overlaps(rect) && overlaps(unclipped(rect, from, theme, position));
	const clash = '바닥글이 본문과 겹칩니다. 문구를 줄이거나 본문을 위로 옮겨 주세요.';
	// 글자가 부모 상자 밖으로 넘칠 수 있으므로 상자와 별개로 잰다.
	for (const el of theme.querySelectorAll('*')) {
		if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
		for (const node of el.childNodes) {
			if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
			range.selectNodeContents(node);
			if ([...range.getClientRects()].some((rect) => meets(rect, el))) return clash;
		}
		const media = el.matches('img, video, canvas, svg');
		if (!media && (el.childNodes.length || !(el instanceof HTMLElement))) continue;
		const rect = el.getBoundingClientRect();
		if (!meets(rect, el.parentElement, getComputedStyle(el).position)) continue;
		const full = rect.width >= canvas.width - 1 && rect.height >= canvas.height - 1;
		if (!full && (media || getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)')) return clash;
	}
	return null;
}
