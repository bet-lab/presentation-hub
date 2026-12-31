import type { CaptureScreens } from './ports.ts';
import {
	CanvasOverflow,
	Drawn,
	Jumped,
	ObjectsMisnamed,
	RenderFailed,
	Returned,
	Revisited,
	Rewound,
	Shot,
	Walked,
	type Rendering,
	type Route
} from './check.model.ts';
import { Detail, Progress, type Canvas } from './check.values.ts';
import type { PngCodec } from './png.server.ts';

// 캡처 문서를 Chrome 으로 열어 찍는다. 플레이어의 캡처 창구(window.__deck)로 정지 자리를 옮기고, 자리마다 화면을 찍고 넘침을 잰다.
// 촬영은 배선이 건 포트로 요청하고 여기서는 경로와 넘침을 정한다.
//
// 찍는 길. 한 구간짜리 덱에서 진행도 0·0.5·1 에 해당하는 정지 자리를 찾는다. 화면마다 닿은 길을 달고, 견줄 기준은 그 길이 정한다
// (compare.decide.ts 의 referenceOf).
// - 걷는 문서: 열어 선 0, 차례로 0.5, 1 을 찍는다(걸어서 처음 닿은 화면. 견줄 때의 기준이고 넘침도 여기서 잰다).
//   그 뒤 0.5 와 0 으로 되감아 다시 찍는다(Rewound).
// - 건너뛰는 문서: 새 문서를 열어 0.5 를 거치지 않고 바로 1 로 가서 찍고(Jumped), 거기서 바로 0 으로 되감아 찍고(Rewound),
//   다시 1 을 밟아 찍고(Revisited), 끝에서 처음으로 0.5 로 돌아와 찍는다(Returned). 이 문서는 0.5 를 그 전에 본 적이 없다.
// 견주는 두 화면은 모두 같은 방법으로 찍는다: 문서 전체를 다시 그리게 한 뒤 찍는다. Chrome 의 합성기는 바뀐 곳만 다시 그려, 같은
// 내용이라도 어떤 화면에서 왔는지에 따라 가장자리 화소가 달라질 수 있다. 다시 그리게 하면 화면이 지금의 DOM 과 스타일만으로 정해져,
// 같은 엔진 안에서 화소 하나까지 같은지를 물을 수 있다.

/**
 * 문서 안에서 돈다. 보이는 구간의 장면이 넘치는 곳을 요소마다 한 줄로 돌려준다. 기준은 보이는 무대(.ph-stage)가 장면에 내준
 * 상자(.ph-theme)다. 그 아래 모든 요소(맨 위 요소 여럿과 그 자손, SVG 요소도)는 캔버스 밖으로 나가지 않으며, 글을 담은 블록은
 * 제 상자 밖으로 글이 넘치지 않는다. 일부러 잘라 보이는 창(overflow 가 visible 이 아닌 조상) 안의 요소는 자리를 재지 않고 글만
 * 본다. 다만 캔버스를 다 덮는 자르는 상자는 창이 아니라 무대와 같은 틀이라, 그 안의 글은 캔버스 가장자리에서 잘리는지도
 * 본다. 보이지 않는 요소(visibility 가 hidden·collapse)는 재지 않고, 글 속 인라인 조각은 세로로 글자 상자의 가운데 띠만 캔버스에
 * 들면 된다. 세로로 잘라 내는 블록의 글도 같은 띠가 잘라 내는 가장자리 안에 드는지로 본다. 자리는 논리 캔버스 px 로 잰다.
 * 기준 상자가 없거나 캔버스 크기가 아니면 장면이 아니라 허브의 결함이라, 그 까닭을 글 하나로 돌려준다(그 캔버스의 render-failed).
 * 만든 비율이 무대와 다른 구간은 줄여 놓은 상자(.ph-fit)가 기준이고, 자리도 그 상자의 크기로 잰다. quote 를 주면 요소 이름 뒤에 그
 * 글의 앞부분을 붙이고, 투명한 요소는 재지 않는다(덱 검사)
 */
export const overflowsInPage = (o: { w: number; h: number; quote?: boolean }): string | string[] => {
	const shown = [...document.querySelectorAll('.ph-stage')].find((stage) => !stage.hasAttribute('inert'));
	const theme = shown?.querySelector(':scope > .ph-theme');
	if (shown === undefined || theme === null || theme === undefined) return '보이는 무대에 장면을 담는 상자(.ph-stage > .ph-theme)가 없다';
	const fit = theme.querySelector<HTMLElement>(':scope > .ph-fit');
	const root = fit ?? theme;
	const { w, h } = fit ? { w: fit.offsetWidth, h: fit.offsetHeight } : o;
	const box = (fit ?? shown).getBoundingClientRect();
	const scale = box.width / w;
	const round = (value: number): number => Math.round(value * 10) / 10;
	const at = (el: Element): { left: number; top: number; right: number; bottom: number } => {
		const r = el.getBoundingClientRect();
		return {
			left: round((r.left - box.left) / scale),
			top: round((r.top - box.top) / scale),
			right: round((r.right - box.left) / scale),
			bottom: round((r.bottom - box.top) / scale)
		};
	};
	const quoted = (el: Element): string => {
		const letters = o.quote && !(el instanceof SVGElement) ? [...(el.textContent ?? '').trim().replace(/\s+/g, ' ')] : [];
		return letters.length === 0 ? '' : ` 「${letters.slice(0, 30).join('')}${letters.length > 30 ? '…' : ''}」`;
	};
	const name = (el: Element): string =>
		[el.tagName.toLowerCase(), ...[...el.classList].filter((c) => !c.startsWith('svelte-'))].join('.') + quoted(el);
	const place = (r: { left: number; top: number; right: number; bottom: number }): string =>
		`왼쪽 ${r.left}, 위 ${r.top}, 오른쪽 ${r.right}, 아래 ${r.bottom}`;
	const whole = at(root);
	if ([whole.left, whole.top, whole.right - w, whole.bottom - h].some((d) => Math.abs(d) > 0.5)) {
		return `무대가 장면에 내준 상자(.ph-theme)가 캔버스(${w}×${h})와 다르다(${place(whole)})`;
	}
	const problems: string[] = [];
	const footer = shown.getAttribute('data-footer-warning');
	if (footer) problems.push(footer);
	/** 요소와 그 조상의 불투명도를 모두 곱한 값 */
	const opacityOf = (el: Element): number => {
		let opacity = 1;
		for (let p: Element | null = el; p !== null && p !== root; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity);
		return opacity;
	};
	// 보이지 않는 요소(계산된 visibility 가 hidden·collapse)는 자리도 글도 재지 않는다. 글 너비를 재려고 숨겨 둔 요소가 그렇다.
	// visibility 는 물려받는 값이라 요소마다 제 값을 본다: 숨긴 조상 안에서 visible 로 되돌린 자손은 잰다.
	// 덱 검사(quote)는 투명해서 보이지 않는 요소도 뺀다. 나타나기 전에 캔버스 밖에서 기다리는 글은 그 멈춤점의 문제가 아니다
	const unseen = (el: Element): boolean =>
		['hidden', 'collapse'].includes(getComputedStyle(el).visibility) || (o.quote === true && opacityOf(el) < 0.01);
	const crops = (el: Element): boolean => {
		const { overflowX, overflowY } = getComputedStyle(el);
		return overflowX !== 'visible' || overflowY !== 'visible';
	};
	// 조상 찾기는 기준 상자에서 멈춘다. 무대 자체가 잘라 보이는 것은 장면이 일부러 잘라 보이는 창이 아니다
	const cropped = (el: Element): boolean => {
		for (let p = el.parentElement; p !== null && p !== root; p = p.parentElement) if (crops(p)) return true;
		return false;
	};
	/** 계산된 rotate 값을 변형 함수로 적은 것. 그 값은 「각」, 「축 이름 각」, 「x y z 각」 가운데 하나다 */
	const spinOf = (rotate: string): string => {
		const spin = rotate.split(' ');
		const angle = spin.at(-1) ?? '0deg';
		const [axis = 'z', y = '0', z = '0'] = spin;
		if (spin.length === 1) return `rotate(${angle})`;
		if (spin.length === 2) return `rotate${axis.toUpperCase()}(${angle})`;
		return `rotate3d(${axis}, ${y}, ${z}, ${angle})`;
	};
	/**
	 * 요소 하나에 걸린 변형. rotate, scale, transform 을 브라우저가 거는 차례로 곱한 것이다. 평면의 값(각 하나, 배율 둘 이하)은 평면의
	 * 함수로 적어, 곱한 행렬이 평면인지(is2D)가 값 그대로 남게 한다
	 */
	const ownTurn = (style: CSSStyleDeclaration): DOMMatrix => {
		const [sx = '1', sy = sx, sz] = style.scale.split(' ');
		const parts = [
			style.rotate === 'none' ? '' : spinOf(style.rotate),
			style.scale === 'none' ? '' : sz === undefined ? `scale(${sx}, ${sy})` : `scale3d(${sx}, ${sy}, ${sz})`,
			style.transform === 'none' ? '' : style.transform
		].filter((part) => part !== '');
		return parts.length === 0 ? new DOMMatrix() : new DOMMatrix(parts.join(' '));
	};
	// 변형은 상자 하나로 놓이는 요소에만 걸린다. 상자를 만들지 않는 요소(display: contents)와 줄을 따라 놓이는 인라인 상자(inline,
	// inline list-item, ruby, ruby-text)에 적은 rotate·scale·transform 은 계산된 값에는 남지만 화면에 걸리지 않는다
	const FLOWED = ['inline', 'contents', 'inline list-item', 'ruby', 'ruby-text'];
	/** 요소와 그 조상(기준 상자 아래)의 변형을 모두 곱한 것. 변형이 걸리지 않는 조상(FLOWED)의 값은 곱하지 않는다 */
	const turnOf = (el: Element): DOMMatrix => {
		const chain: Element[] = [];
		for (let p: Element | null = el; p !== null && p !== root; p = p.parentElement) {
			if (!FLOWED.includes(getComputedStyle(p).display)) chain.unshift(p);
		}
		return chain.reduce((matrix, p) => matrix.multiply(ownTurn(getComputedStyle(p))), new DOMMatrix());
	};
	/** 가로쓰기한 글을 돌리거나 뒤집지 않고 옮기거나 늘이고 줄이기만 했으면 그 배율(가로, 세로). 아니면 null 이다 */
	const stretchOf = (el: Element): readonly [number, number] | null => {
		const m = turnOf(el);
		const level = getComputedStyle(el).writingMode === 'horizontal-tb' && m.m34 === 0 && Math.max(Math.abs(m.b), Math.abs(m.c)) < 1e-3;
		return level && m.a > 0 && m.d > 0 ? [m.a, m.d] : null;
	};
	// 돌리거나 늘인 상자와 세로쓰기 안에서는 화면에 놓인 높이가 글의 세로가 아니다. 변형을 모두 곱한 결과가 옮기기뿐이면 곧게 선
	// 것이다. 1 배(scale: 1)나 0 도로 적은 변형, 서로 지우는 변형도 그렇다
	const upright = (el: Element): boolean => stretchOf(el)?.every((by) => Math.abs(by - 1) < 1e-3) ?? false;
	// 글자 상자(인라인 조각이나 글 마디가 한 줄에서 차지하는 상자) 하나에서 꼭 보여야 하는 세로 띠. 글자 상자는 글꼴이 정해 줄
	// 상자보다 위아래로 조금 크다(64px 글자에 76px. 줄 70.4px 이면 위아래로 3px 씩 나간다). 줄 높이를 정한 글은 줄 높이와 글자 크기
	// 가운데 큰 것만큼의 가운데 띠가 보이면 글자가 잘리지 않은 것으로 본다. 줄 높이가 normal 이면 줄 상자가 곧 글자 상자라 전부가
	// 보여야 한다. 곧게 서지 않은 것(whole)도 전부로 본다. 자리는 기준 상자의 위에서 잰 논리 캔버스 px 다.
	// 계산된 줄 높이와 글자 크기는 확대·축소(CSS zoom)하기 전의 값이고 화면의 글자 상자는 한 뒤의 값이라, 그 글에 걸린 배율(zoom:
	// 그 요소와 조상의 zoom 을 모두 곱한 currentCSSZoom)을 곱해 견준다. 2 배로 키운 64px 글은 128px 의 띠가 보여야 한다
	const band = (rect: DOMRect, style: CSSStyleDeclaration, whole: boolean, zoom: number): { top: number; bottom: number } => {
		const height = rect.height / scale;
		const kept =
			whole || style.lineHeight === 'normal'
				? height
				: zoom * Math.max(Number.parseFloat(style.lineHeight), Number.parseFloat(style.fontSize));
		const slack = Math.max(0, (height - kept) / 2);
		return { top: (rect.top - box.top) / scale + slack, bottom: (rect.bottom - box.top) / scale - slack };
	};
	// 글 속 인라인 조각(옮기지 않은 인라인 HTML 요소. 그림·영상 같은 대체 요소는 아니다)은 세로로 그 띠만 캔버스에 들면 된다. 캔버스
	// 위 끝에 붙인 64px·줄 70.4px 제목의 <span> 은 글자 상자가 위로 3px 나가도 띠는 캔버스 안이다. 줄보다 훨씬 큰 글자의 조각이나
	// 캔버스 밖에 놓인 조각은 띠가 나가 걸린다. 옮긴 인라인(position 이 static 이 아님), inline-block·inline-flex, 대체 요소, SVG
	// 요소는 상자 그대로 두 축을 잰다
	const REPLACED = new Set(['IMG', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'EMBED', 'OBJECT', 'INPUT', 'TEXTAREA', 'SELECT']);
	const inlineRun = (el: Element): boolean => {
		if (!(el instanceof HTMLElement) || REPLACED.has(el.tagName)) return false;
		const style = getComputedStyle(el);
		return style.display === 'inline' && style.position === 'static';
	};
	const runOut = (el: Element): boolean => {
		const style = getComputedStyle(el);
		const whole = !upright(el);
		return [...el.getClientRects()].some((rect) => {
			if (rect.width <= 0 || rect.height <= 0) return false;
			const kept = band(rect, style, whole, el.currentCSSZoom);
			return kept.top < -0.5 || kept.bottom > h + 0.5;
		});
	};
	const out: { el: Element; r: ReturnType<typeof at> }[] = [];
	for (const el of root.querySelectorAll('*')) {
		if (unseen(el)) continue;
		const r = at(el);
		const sized = r.right - r.left > 0 && r.bottom - r.top > 0;
		const across = r.left < -0.5 || r.right > w + 0.5;
		const down = (r.top < -0.5 || r.bottom > h + 0.5) && (!inlineRun(el) || runOut(el));
		if (sized && !cropped(el) && (across || down)) out.push({ el, r });
	}
	// 글이 아래로 넘치면 그 글을 담아 함께 늘어난 상자도 같은 자리까지 나간다. 덱 검사(quote)는 그런 상자를 빼고 안쪽 요소만 알린다
	const beyond = (r: ReturnType<typeof at>): number[] => [-r.left, -r.top, r.right - w, r.bottom - h].map((by) => Math.max(0, by));
	const carries = (a: (typeof out)[number], b: (typeof out)[number]): boolean => {
		const inner = beyond(b.r);
		return a.el !== b.el && a.el.contains(b.el) && !inlineRun(b.el) && beyond(a.r).every((by, side) => Math.abs(by - (inner[side] ?? 0)) < 1);
	};
	for (const one of out) {
		if (o.quote && out.some((other) => carries(one, other))) continue;
		problems.push(`${name(one.el)} 가 캔버스(${w}×${h}) 밖으로 나간다(${place(one.r)})`);
	}

	// 글 상자. 비지 않은 글 마디마다 그 글을 담는 블록(인라인이 아닌 가장 가까운 조상)이다. 글이 <strong>·<span> 같은 인라인
	// 자손 안에만 있어도 그 블록을 본다. 그보다 위의 조상은 보지 않는다(일부러 움직이는 판이 제 글을 넘는다고 걸리지 않게).
	// SVG 안의 글은 보지 않는다(그림의 일부다). 보이지 않는 글(그 글을 둔 요소가 보이지 않는다)도 보지 않는다
	const inline = (el: Element): boolean => ['inline', 'contents'].includes(getComputedStyle(el).display);
	const texts = new Map<HTMLElement, Text[]>();
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		if (!(node instanceof Text) || node.data.trim() === '' || node.parentElement === null) continue;
		if (node.parentElement.closest('svg') !== null || unseen(node.parentElement)) continue;
		let holder: Element | null = node.parentElement;
		while (holder !== null && holder !== root && inline(holder)) holder = holder.parentElement;
		if (holder instanceof HTMLElement && holder !== root) texts.set(holder, [...(texts.get(holder) ?? []), node]);
	}
	/** 글 마디(의 한 토막)가 화면에 놓인 글자 상자들(줄마다 하나 이상) */
	const fragmentsOf = (node: Text, from = 0, to = node.length): DOMRect[] => {
		const range = document.createRange();
		range.setStart(node, from);
		range.setEnd(node, to);
		return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
	};
	/**
	 * 글을 자르는 의도한 창들. 글을 담은 블록에서 시작해 자리를 정하는 상자(containing block)를 따라 올라간다. 그 줄에 없는 조상과 인라인
	 * 상자의 overflow 는 글을 자르지 않는다. offsetParent 는 zoom 이 달라지는 조상에서도 멈춰, 그 상자는 창으로 보고 지나친다. 캔버스를
	 * 다 덮는 상자는 창이 아니라 틀이라 뺀다. clip-path 로 오려 낸 글이면 모양을 셈하지 않고 null 을 돌려준다
	 */
	const windowsOf = (el: Element): { box: Element; edges: ReturnType<typeof at>; x: boolean; y: boolean }[] | null => {
		const windows = [];
		for (let p: Element | null = el, next: Element | null; p !== null && p !== root && root.contains(p); p = next) {
			const { display, position, clipPath, overflowX, overflowY } = getComputedStyle(p);
			next = position === 'absolute' && p instanceof HTMLElement ? p.offsetParent : p.parentElement;
			if (FLOWED.includes(display)) continue;
			if (clipPath !== 'none') return null;
			const edges = at(p), x = overflowX !== 'visible', y = overflowY !== 'visible';
			const frame = edges.left <= 0.5 && edges.top <= 0.5 && edges.right >= w - 0.5 && edges.bottom >= h - 0.5;
			if ((x || y) && !frame) windows.push({ box: p, edges, x, y });
		}
		return windows;
	};
	/**
	 * 틀 안에서 캔버스 가장자리에 걸려 일부만 보이는 글의 자리. 걸리지 않으면 null 이다. 틀은 캔버스를 다 덮는 자르는 상자다. 틀 안의
	 * 요소는 자리를 재지 않는다. 밖에서 기다리는 도형과 그림, 가장자리에 걸친 장식이 있기 때문이다. 글은 일부만 보이면 읽을 수 없어
	 * 따로 잰다. 가장 바깥의 자르는 조상이 글을 실제로 자르는 창이면 보지 않는다. 그 안쪽에 따로 둔 창으로는 글을 먼저 자르고 남은
	 * 자리로 본다. 창이 캔버스 안에 있으면 남은 자리도 캔버스 안이다. 글이 모두 캔버스 밖에 있으면 기다리는 글이고, 투명한 글은 보이지
	 * 않는다. 글은 낱말마다 재서 빈칸이 나간 것은 세지 않는다. 곧게 서거나 줄이고 키우기만 한 글의 세로는 띠(band)로 재고, 블록에 바로
	 * 쓴 글은 블록 상자 안쪽만 본다. 상자가 캔버스 안에 있으면 줄 높이를 좁게 잡은 글자의 상자가 조금 나가도 글자는 보인다. 돌린 글과
	 * 세로쓰기는 글자 상자의 여백이 어느 쪽으로 가는지 알 수 없어, 네 변을 글자 크기의 1/4 씩 안으로 들여 잰다. 네 가장자리 모두 반올림에
	 * 1px 를 둔다
	 */
	const cutAtEdge = (el: HTMLElement, nodes: readonly Text[]): string | null => {
		let outermost: Element | null = null;
		for (let p: Element | null = el; p !== null && p !== root; p = p.parentElement) if (crops(p)) outermost = p;
		const windows = windowsOf(el);
		if (outermost === null || windows === null || windows.some((window) => window.box === outermost)) return null;
		const m = turnOf(el);
		const [, taller] = stretchOf(el) ?? [];
		const own = at(el);
		const inOwn = taller !== undefined && own.bottom > own.top;
		const parts = nodes.flatMap((node) => {
			const holder = node.parentElement ?? el;
			if (opacityOf(holder) < 0.01) return [];
			const style = getComputedStyle(holder);
			const size = holder.currentCSSZoom * (taller ?? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)));
			const margin = taller === undefined ? Number.parseFloat(style.fontSize) * size / 4 : 0;
			const limits = inOwn && holder === el ? [...windows, { edges: own, x: false, y: true }] : windows;
			return [...node.data.matchAll(/\S+/g)].flatMap(({ index, 0: word }) => fragmentsOf(node, index, index + word.length)).map((rect) => {
				const kept = band(rect, style, taller === undefined, size);
				const part = {
					left: (rect.left - box.left) / scale + margin,
					right: (rect.right - box.left) / scale - margin,
					top: kept.top + margin,
					bottom: kept.bottom - margin
				};
				for (const { edges, x, y } of limits) {
					if (x) [part.left, part.right] = [Math.max(part.left, edges.left), Math.min(part.right, edges.right)];
					if (y) [part.top, part.bottom] = [Math.max(part.top, edges.top), Math.min(part.bottom, edges.bottom)];
				}
				return part;
			});
		}).filter((part) => part.right - part.left > 1 && part.bottom - part.top > 1);
		const shows = parts.some((part) => part.left < w - 1 && part.right > 1 && part.top < h - 1 && part.bottom > 1);
		const cut = parts.some((part) => part.left < -1 || part.right > w + 1 || part.top < -1 || part.bottom > h + 1);
		if (!shows || !cut) return null;
		return place({
			left: round(Math.min(...parts.map((part) => part.left))),
			top: round(Math.min(...parts.map((part) => part.top))),
			right: round(Math.max(...parts.map((part) => part.right))),
			bottom: round(Math.max(...parts.map((part) => part.bottom)))
		});
	};
	// 돌리거나 늘인 상자는 화면에서 줄 사이가 달라지고(0.4 배로 줄인 48px 줄은 19.2px 떨어진다), 한 줄의 조각도 줄 방향으로 갈수록
	// 위아래로 어긋난다(10도 돌린 줄은 100px 마다 17px). 그래서 그 상자와 조상(기준 상자 아래)의 변형을 거꾸로 걸어, 변형하기 전의
	// 세로 자리(at)를 잰다. 옮기는 양과 변형의 중심은 두 자리 사이의 거리를 바꾸지 않아 보지 않는다. 화면의 상자는 변형한 네모를 두른
	// 상자라 그 가운데가 변형하기 전 네모의 가운데이고, 그 점을 잰다. 곱한 변형이 모두 평면의 것이고 거꾸로 걸 수 있으면
	// 그 자리는 정확하다(flat). 입체로 돌리거나 원근을 건 변형은 평면의 성분만 거꾸로 걸어 어림이고, 거꾸로 걸 수 없는 변형(넓이를
	// 0 으로 만든다)은 화면의 자리 그대로 둔다
	const unturned = (el: Element): { flat: boolean; at: (rect: DOMRect) => number } => {
		const m = turnOf(el);
		const det = m.a * m.d - m.b * m.c;
		if (Math.abs(det) < 1e-6) return { flat: false, at: (rect) => rect.top + rect.height / 2 };
		return { flat: m.is2D, at: (rect) => (m.a * (rect.top + rect.height / 2) - m.b * (rect.left + rect.width / 2)) / det };
	};
	/** 글 마디들이 놓인 줄의 수. 글 조각의 세로 자리(at)가 그 줄의 첫 조각보다 줄 높이의 절반 이상 아래면 새 줄이다 */
	const linesOf = (nodes: readonly Text[], lineHeight: number, at: (rect: DOMRect) => number): number => {
		const tops = nodes
			.flatMap((node) => fragmentsOf(node).map((r) => at(r) / scale))
			.toSorted((a, b) => a - b);
		let lines = 0;
		let lineTop = Number.NEGATIVE_INFINITY;
		for (const top of tops) {
			if (top - lineTop < lineHeight / 2) continue;
			lines += 1;
			lineTop = top;
		}
		return lines;
	};
	for (const [el, nodes] of texts) {
		const edge = cutAtEdge(el, nodes);
		if (edge !== null) problems.push(`${name(el)} 의 글이 캔버스(${w}×${h}) 가장자리에서 잘린다(${edge})`);
		if (el.clientWidth <= 0) continue;
		const style = getComputedStyle(el);
		const fontSize = Number.parseFloat(style.fontSize);
		const lineHeight = style.lineHeight === 'normal' ? fontSize * 1.2 : Number.parseFloat(style.lineHeight);
		// 글 조각의 자리는 확대·축소한 뒤의 것이라, 줄을 가르는 높이도 상자의 배율을 곱한 줄 높이로 견준다. 곧게 선 상자는 화면에 놓인
		// 조각의 위 자리로, 돌리거나 늘인 상자는 변형하기 전의 자리로 줄을 가른다
		const straight = upright(el);
		const local = unturned(el);
		const lines = linesOf(nodes, lineHeight * el.currentCSSZoom, straight ? (rect) => rect.top : local.at);
		const wide = el.scrollWidth > el.clientWidth + 1;
		// 잘라 내지 않는 상자는 세로로 1px 넘게 넘치면 넘침이다. 다만 상자가 글의 줄 상자를 모두 담고(줄 수 × 줄 높이, 반올림에 1px)
		// 넘친 것이 글자 크기의 절반 이하면 둔다: 줄 높이를 글자보다 좁게 잡은 제목은 글자의 상자가 마지막 줄 상자를 조금 넘을 뿐 잘리거나
		// 밀려나지 않는다. Chrome 에서 잰 그런 제목은 1~3px 넘쳤다(글자 64px·줄 70.4px 상자 70 에 글 73, 80px·88px 상자 88 에 글 91,
		// 80px·92px 상자 92 에 글 93). 줄이 하나 더 생기면(글 132, 상자 44, 줄 셋) 걸린다
		const excess = el.scrollHeight - el.clientHeight;
		const holdsLines = el.clientHeight >= lines * lineHeight - 1;
		const spills = excess > 1 && !(holdsLines && excess <= Math.max(1, fontSize / 2));
		// 세로로 잘라 내는 상자(overflow-y 가 visible 이 아님)는 그 여유 없이, 글 마디마다 꼭 보여야 하는 띠(band)가 잘라 내는 위아래
		// 가장자리(안여백 상자) 안에 드는지를 잰다(반올림에 1px). 위 안여백이 줄을 민 상자(줄 72px, 상자 72 가운데 안여백 24), 글자가
		// 줄보다 큰 상자(글자 80px·줄 48px, 상자 48), 글꼴이 정한 줄보다 낮은 상자(글자 48px·줄 normal 약 58, 상자 50), 앞에 놓인
		// 블록이 글을 민 상자는 걸린다. 줄 높이를 글자보다 조금 넓게 잡은 상자(글자 64px·줄 70.4px, 상자 70.4), 큰 수 옆에 작은 단위를
		// 둔 한 줄, 글은 다 보이고 장식만 가장자리를 넘는 상자는 든다. 안여백 상자의 가장자리라 overflow 가 hidden 이든 clip 이든 같다.
		// 계산된 테두리 두께도 확대·축소하기 전의 값이라 상자의 배율을 곱하고, 띠는 글 마디를 둔 요소의 배율로 잰다
		const clips = style.overflowY !== 'visible';
		const cutsText = (): boolean => {
			const rect = el.getBoundingClientRect();
			const top = (rect.top - box.top) / scale + Number.parseFloat(style.borderTopWidth) * el.currentCSSZoom;
			const bottom = (rect.bottom - box.top) / scale - Number.parseFloat(style.borderBottomWidth) * el.currentCSSZoom;
			return nodes.some((node) => {
				const holder = node.parentElement ?? el;
				const written = getComputedStyle(holder);
				return fragmentsOf(node).some((fragment) => {
					const kept = band(fragment, written, false, holder.currentCSSZoom);
					return kept.top < top - 1 || kept.bottom > bottom + 1;
				});
			});
		};
		// 돌리거나 늘인 상자는 화면의 글자 상자로 잴 수 없어 상자 안의 치수로 본다. 줄 높이를 정했으면 위의 넘침에 더해, 줄마다 줄
		// 높이와 글자 크기 가운데 큰 것이 위 안여백 아래에 드는지 센다. 다만 줄 수는 글 조각의 가운데로 어림한 것이라(크기가 크게 다른
		// 글이 섞인 한 줄을 둘로 셀 수 있다), 줄이 글자 이상이고 내용이 실제로 넘치지 않았으면(1px 이하) 어림만으로 걸지 않는다. 줄 높이가 normal 이면
		// 글꼴이 정한 줄을 어림할 수 없어(글자 100px 에 119px) 상자 안의 내용 높이(scrollHeight)를 본다. 그 값에는 스크롤 상자
		// (hidden·auto·scroll)일 때만 아래 안여백이 든다(clip 은 들지 않는다). 글이 아닌 자손이 있으면 내용 높이가 글의 높이가 아니라
		// 위의 넘침으로 본다
		const turnedCut = (): boolean => {
			if (style.lineHeight !== 'normal') {
				const room = el.clientHeight - Number.parseFloat(style.paddingTop);
				const short = lines * Math.max(lineHeight, fontSize) > room + 1;
				return spills || (short && !(lineHeight >= fontSize && excess <= 1));
			}
			if (![...el.querySelectorAll('*')].every(inlineRun)) return spills;
			const padded = style.overflowY === 'clip' ? 0 : Number.parseFloat(style.paddingBottom);
			return el.scrollHeight - padded > el.clientHeight + 1;
		};
		// 줄 수와 상자 안의 치수로는 보이지 않는 잘림이 있다: 줄보다 큰 글자가 위로 잘린 한 줄(글자 64px·줄 48px 을 위에 붙인 상자),
		// 큰 조각이나 아래로 옮긴 조각이 글자 크기의 절반 안쪽으로 넘친 한 줄. 그래서 변형을 정확히 거꾸로 걸 수 있는 가로쓰기 상자는
		// 글 조각의 가운데를 상자 안의 자리로 되돌려(테두리 상자의 가운데에서 잰다), 그 조각의 글자 크기만큼의 띠가 잘라 내는 위아래
		// 가장자리(안여백 상자) 안에 드는지도 잰다(반올림에 1px). 글자 상자의 높이는 되돌릴 수 없어 띠는 글자 크기뿐이다. 곧게 선
		// 상자의 띠(줄 높이와 글자 크기 가운데 큰 것)보다 좁으므로, 줄 높이를 글자보다 넓게 잡은 글이 그 차이만큼 잘리는 것은 놓친다
		const turnedOut = (): boolean => {
			if (!local.flat || style.writingMode !== 'horizontal-tb') return false;
			const middle = local.at(el.getBoundingClientRect());
			const half = (el.offsetHeight / 2) * el.currentCSSZoom;
			const top = Number.parseFloat(style.borderTopWidth) * el.currentCSSZoom - half;
			const bottom = half - Number.parseFloat(style.borderBottomWidth) * el.currentCSSZoom;
			return nodes.some((node) => {
				const holder = node.parentElement ?? el;
				const kept = (Number.parseFloat(getComputedStyle(holder).fontSize) * holder.currentCSSZoom) / 2;
				return fragmentsOf(node).some((fragment) => {
					const y = (local.at(fragment) - middle) / scale;
					return y - kept < top - 1 || y + kept > bottom + 1;
				});
			});
		};
		const tall = clips ? (straight ? cutsText() : turnedCut() || turnedOut()) : spills;
		if (wide || tall) {
			problems.push(`${name(el)} 의 글이 상자를 넘친다(글 ${el.scrollWidth}×${el.scrollHeight}, 상자 ${el.clientWidth}×${el.clientHeight})`);
		}
	}
	return problems;
};

/**
 * 검사할 세 진행도는 중간에 끼어든 기본 멈춤점을 건너뛴다. 걷기와 건너뛰기는 서로 다른 문서에서 시작한다. 그리기 실패는 그 장면의 그
 * 캔버스에서만 센다. names 가 켜지면 걸어서 닿은 화면마다 물체의 이름도 보고, 같은 잘못은 처음 나온 화면에서 한 번만 적는다
 */
export async function render(
	url: string, canvas: Canvas, codec: PngCodec, capture: CaptureScreens, stops: readonly number[], names = false
): Promise<Rendering> {
	const shots: Shot[] = [];
	const overflows: CanvasOverflow[] = [];
	const misnamed: ObjectsMisnamed[] = [];
	const told = new Set<string>();
	const draw = async (path: [number, Route][]): Promise<void> => {
		const result = await capture({
			url,
			canvas: { w: canvas.width, h: canvas.height },
			stops: stops.length,
			steps: path.map(([at, route]) => {
				const progress = Progress.STEPS[at];
				const index = progress && stops.indexOf(progress.value);
				if (index === undefined || index < 0) throw new Error('검사할 진행도의 정지 자리가 없다');
				return { at: index, inspect: route instanceof Walked, names: names && route instanceof Walked };
			})
		});
		if (!result.ok) {
			throw new Error(result.stop === null ? result.message : `정지 자리 ${result.stop + 1}: ${result.message}`);
		}
		for (const [step, [at, route]] of path.entries()) {
			const progress = Progress.STEPS[at];
			const frame = result.shots[step];
			if (progress === undefined || frame === undefined) throw new Error(`정지 자리 ${at + 1}의 화면이 없다`);
			const screen = codec.decode(frame.png);
			shots.push(new Shot(progress, route, screen));
			if (frame.findings.length > 0) overflows.push(new CanvasOverflow(canvas, progress, screen, frame.findings.map((line) => Detail.of(line))));
			const wrong = frame.misnamed.filter((line) => !told.has(line));
			for (const line of wrong) told.add(line);
			if (wrong.length > 0) misnamed.push(new ObjectsMisnamed(canvas, progress, wrong.map((line) => Detail.of(line))));
		}
	};
	try {
		await draw([[0, new Walked()], [1, new Walked()], [2, new Walked()], [1, new Rewound()], [0, new Rewound()]]);
		await draw([[2, new Jumped()], [0, new Rewound()], [2, new Revisited()], [1, new Returned()]]);
		return new Drawn(canvas, shots, overflows, misnamed);
	} catch (error) {
		return new RenderFailed(canvas, Detail.of(error instanceof Error ? error.message : String(error)));
	}
}
