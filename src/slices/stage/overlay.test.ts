// 무대 틀에 덧씌운 값을 건다. 값이 없는 틀은 전과 같고, 값은 장면의 인라인 스타일과 자식 순서를 고치지 않고 걸린다.
// 실제 엔진에서 놓이는 자리와 크기는 e2e(overlay-values.spec.ts)가 본다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LogicalCanvas } from './canvas.values.ts';
import { NoTheme } from './deck.model.ts';
import { SegmentIndex, ThemeName } from './deck.values.ts';
import { readAdjust, readDeckType } from './deck-plan.wire.ts';
import { createStageFrame, type StageFrame } from './mount.client.ts';
import { readScreen } from './overlay-find.client.ts';
import { SegmentOverlay } from './overlay.model.ts';
import { InvalidValue, SceneProps } from './scene-input.values.ts';

const THEME = `.ph-theme[data-theme="paper"] {
	--font-sans: paper__body, sans-serif; --font-heading: paper__title, serif; --font-mono: monospace;
	--font-size-base: 24px; --font-size-5xl: 64px; --font-size-xs: clamp(10px, 1em, 20px);
	--font-weight-title: 600; --color-slide-bg: rgb(250, 240, 230); font-family: var(--font-sans); }`;

const must = <T>(value: T | InvalidValue): T => {
	if (value instanceof InvalidValue) throw new Error('시험의 값이 맞지 않다');
	return value;
};
const canvas = (height: number): LogicalCanvas => {
	const value = LogicalCanvas.parse(1280, height);
	if (!(value instanceof LogicalCanvas)) throw new Error('캔버스 크기');
	return value;
};
const view = { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1 };

type Case = {
	deck?: number;
	scene?: number;
	theme?: string | null;
	type?: unknown;
	adjust?: Record<string, unknown>[];
	props?: Record<string, unknown>;
	html?: string;
	changed?: () => void;
};

/** 틀 하나를 세우고 장면 자리에 html 을 그린 뒤 값을 건다 */
function open({ deck = 720, scene = deck, theme = 'paper', type, adjust, props = {}, html = '', changed }: Case): StageFrame {
	const overlay = new SegmentOverlay(
		must(SegmentIndex.parse(3)),
		type === undefined ? null : must(readDeckType(type)),
		adjust === undefined ? [] : must(readAdjust(adjust)),
		must(SceneProps.parse(props))
	);
	const frame = createStageFrame({
		root: document.body, view, canvas: canvas(deck), scene: canvas(scene),
		theme: theme === null ? new NoTheme() : must(ThemeName.parse(theme)), overlay, changed
	});
	frames.push(frame);
	frame.target.innerHTML = html;
	frame.sync();
	return frame;
}

const frames: StageFrame[] = [];
const at = (id: string): HTMLElement => {
	const element = document.getElementById(id);
	if (element === null) throw new Error(`요소가 없다: ${id}`);
	return element;
};
const css = (id: string): CSSStyleDeclaration => getComputedStyle(at(id));
const themeRoot = (frame: StageFrame): HTMLElement => {
	const root = frame.stage.firstElementChild;
	if (!(root instanceof HTMLElement) || root.className !== 'ph-theme') throw new Error('테마 뿌리가 없다');
	return root;
};

let families: string[] = [];
beforeEach(() => {
	families = ['paper__body', '"paper__title"', 'other__body'];
	const style = document.createElement('style');
	style.textContent = THEME;
	document.head.append(style);
	Object.defineProperty(document, 'fonts', {
		configurable: true,
		value: { forEach: (each: (face: unknown) => void) => { for (const family of families) each({ family, status: 'loaded', loaded: Promise.resolve() }); } }
	});
	// jsdom 에 없는 것이다. 배치를 하지 않으므로 적힌 값이 그대로 나온다
	Object.defineProperty(Element.prototype, 'computedStyleMap', {
		configurable: true, value(this: Element) { return { get: (name: string) => getComputedStyle(this).getPropertyValue(name) || 'auto' }; }
	});
});
afterEach(() => {
	for (const frame of frames.splice(0)) frame.remove();
	document.head.replaceChildren();
	document.body.replaceChildren();
	Reflect.deleteProperty(document, 'fonts');
	Reflect.deleteProperty(Element.prototype, 'computedStyleMap');
	vi.restoreAllMocks();
	expect(document.adoptedStyleSheets).toHaveLength(0);
});

describe('값이 없는 틀', () => {
	it('상자도 감시도 스타일시트도 두지 않고 테마 뿌리를 고치지 않는다', () => {
		const watch = vi.spyOn(MutationObserver.prototype, 'observe');
		const frame = open({ html: '<h1 id="a">제목</h1>' });
		expect(frame.target).toBe(themeRoot(frame));
		expect(frame.scene).toEqual(canvas(720));
		expect(themeRoot(frame).getAttribute('style')).toBe('position: absolute; left: 0px; top: 0px; width: 100%; height: 100%;');
		expect(watch).not.toHaveBeenCalled();
		expect(document.adoptedStyleSheets).toHaveLength(0);
		expect(at('a').outerHTML).toBe('<h1 id="a">제목</h1>');
		expect(frame.missing()).toEqual([]);
	});
});

describe('만든 비율이 다른 구간', () => {
	const inner = (frame: StageFrame): string => {
		const { width, height, transform, overflow } = frame.target.style;
		return [frame.target.className, width, height, transform, overflow].join(' | ');
	};

	it('16:9 로 만든 구간은 16:10 무대의 가운데에 제 크기로 선다', () => {
		const frame = open({ deck: 800, scene: 720 });
		expect(frame.target.parentElement).toBe(themeRoot(frame));
		expect(inner(frame)).toBe('ph-fit | 1280px | 720px | translate(0px, 40px) scale(1) | hidden');
		expect(frame.stage.style.height).toBe('800px');
	});

	it('16:10 으로 만든 구간은 16:9 무대에 비율을 지켜 줄여 넣는다', () => {
		expect(inner(open({ deck: 720, scene: 800 }))).toBe('ph-fit | 1280px | 800px | translate(64px) scale(0.9) | hidden');
	});

	it('남는 여백은 장면이 칠한 불투명한 바탕색이고, 없으면 테마의 슬라이드 바탕색이다', () => {
		const color = (html: string): string => themeRoot(open({ deck: 800, scene: 720, html })).style.background;
		expect(color('<main style="background: rgb(1, 2, 3)"></main>')).toBe('rgb(1, 2, 3)');
		expect(color('<main><section style="background: rgb(4, 5, 6)"></section></main>')).toBe('rgb(4, 5, 6)');
		expect(color('<main style="background: rgba(1, 2, 3, 0.5)"></main>')).toBe('var(--color-slide-bg)');
	});

	it('여백의 색은 장면을 덮는 요소에서만 읽고, 장면이 준비를 마치며 칠한 바탕도 읽는다', async () => {
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
			const [left, top, right, bottom] = this.id === 'badge' ? [40, 80, 130, 110] : [0, 40, 1280, 760];
			return { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top, toJSON: () => ({}) };
		});
		const frame = open({ deck: 800, scene: 720, html: '<main id="m"><b id="badge" style="background: rgb(200, 60, 0)">새 소식</b></main>' });
		expect(themeRoot(frame).style.background).toBe('var(--color-slide-bg)');
		at('m').style.background = 'rgb(7, 8, 9)';
		await frame.settled();
		expect(themeRoot(frame).style.background).toBe('rgb(7, 8, 9)');
	});
});

describe('덱 전체 글자', () => {
	const variable = (frame: StageFrame, name: string): string => themeRoot(frame).style.getPropertyValue(name);

	it('배율은 테마의 글자 크기 단계에 곱하고, px 이 아닌 값은 calc 로 곱한다', () => {
		const frame = open({ type: { scale: 1.1 } });
		expect(variable(frame, '--font-size-base')).toBe('26.4px');
		expect(variable(frame, '--font-size-5xl')).toBe('70.4px');
		expect(variable(frame, '--font-size-xs')).toBe('calc((clamp(10px, 1em, 20px)) * 1.1)');
		// 테마가 정의하지 않은 단계에는 값을 만들지 않는다
		expect(variable(frame, '--font-size-7xl')).toBe('');
		expect(variable(frame, '--font-sans')).toBe('');
	});

	it('제목과 본문의 글꼴·굵기를 테마의 변수에 건다. 본문 굵기는 글자에도 건다', () => {
		const frame = open({ type: { title: { font: 'body', weight: 700 }, body: { font: 'title', weight: 300 } } });
		expect(variable(frame, '--font-heading')).toBe('"paper__body", paper__body, sans-serif');
		expect(variable(frame, '--font-weight-title')).toBe('700');
		expect(variable(frame, '--font-sans')).toBe('"paper__title", paper__body, sans-serif');
		expect(['--font-weight-body', '--font-weight-normal', 'font-weight'].map((name) => variable(frame, name))).toEqual(['300', '300', '300']);
		expect(frame.missing()).toEqual([]);
	});

	it('제목과 본문의 역할을 서로 바꿔도 테마의 값을 쓴다', () => {
		const frame = open({ type: { title: { font: 'sans' }, body: { font: 'heading' } } });
		expect(variable(frame, '--font-heading')).toBe('paper__body, sans-serif');
		expect(variable(frame, '--font-sans')).toBe('paper__title, serif');
	});

	it('테마에 없는 글꼴은 걸지 않고 알린다. 굵기는 건다', () => {
		const frame = open({ type: { body: { font: 'nowhere', weight: 500 } } });
		expect(variable(frame, '--font-sans')).toBe('');
		expect(variable(frame, '--font-weight-body')).toBe('500');
		expect(frame.missing()).toEqual([{ segment: null, item: null, font: 'nowhere' }]);
	});

	it('테마 없이 그린 무대에서는 가족을 찾지 못한 것이다', () => {
		expect(open({ theme: null, type: { scale: 2, title: { font: 'title' } } }).missing()).toEqual([{ segment: null, item: null, font: 'title' }]);
	});
});

describe('요소에 거는 값', () => {
	it('글꼴·크기·굵기·정렬·자리·폭을 장면보다 앞서 건다. 장면의 스타일과 자식 순서는 그대로다', () => {
		const html = '<main id="m"><h1 id="a" style="font-size: 10px; width: 5px">제목</h1><p id="b">본문</p></main>';
		const frame = open({
			html, props: { title: '제목' },
			adjust: [{ at: '/title', font: 'body', size: 64, weight: 700, align: 'center', move: [12, -4], width: 480 }]
		});
		const style = css('a');
		expect([style.fontFamily, style.fontSize, style.fontWeight, style.textAlign]).toEqual(['paper__body, paper__body, sans-serif', '64px', '700', 'center']);
		expect([style.translate, style.width, style.maxWidth]).toEqual(['12px -4px', '480px', 'none']);
		expect(at('a').getAttribute('style')).toBe('font-size: 10px; width: 5px');
		expect([...at('m').children].map((child) => child.id)).toEqual(['a', 'b']);
		expect(css('b').fontSize).not.toBe('64px');
		expect(frame.missing()).toEqual([]);
	});

	it('글꼴의 역할은 테마의 변수를 따른다', () => {
		open({ html: '<h1 id="a">제목</h1>', props: { title: '제목' }, adjust: [{ at: '/title', font: 'mono' }] });
		expect(css('a').fontFamily).toBe('monospace');
	});

	it('칸 전체, 목록의 항목, 자식 차례 순으로 덮는다. 적은 차례와는 무관하다', () => {
		open({
			html: '<li id="a">가</li><li id="b">나</li>', props: { points: ['가', '나'] },
			adjust: [
				{ at: '2', tag: 'li', size: 50 },
				{ at: '/points/1', text: '나', size: 40, weight: 700 },
				{ at: '/points', size: 30, weight: 300, align: 'right' }
			]
		});
		expect([css('a').fontSize, css('a').fontWeight, css('a').textAlign]).toEqual(['30px', '300', 'right']);
		expect([css('b').fontSize, css('b').fontWeight, css('b').textAlign]).toEqual(['50px', '700', 'right']);
	});

	it('글을 직접 갖지 않은 묶음에 준 글자 값은 그 안의 글에 모두 건다', () => {
		open({
			html: '<main id="m"><p id="a">가 <b id="b">나</b></p><div id="c"><span id="d">다</span></div><img id="e"></main>',
			adjust: [{ at: '1', tag: 'main', size: 40, align: 'center' }]
		});
		expect(['a', 'b', 'd'].map((id) => css(id).fontSize)).toEqual(['40px', '40px', '40px']);
		expect(at('m').matches('[data-ph-value]') && at('c').matches('[data-ph-value]')).toBe(true);
		expect(['m', 'c'].map((id) => css(id).textAlign)).toEqual(['center', 'center']);
		expect(css('m').fontSize).not.toBe('40px');
		expect(at('e').hasAttribute('data-ph-value')).toBe(false);
	});

	it('두 단의 비율과 좌우 바꾸기는 묶음과 그 첫 자식에 건다', () => {
		open({ html: '<div id="g"><p id="l">왼쪽</p><p id="r">오른쪽</p></div>', adjust: [{ at: '1', tag: 'div', cols: [2, 1], swap: true }] });
		expect(css('g').gridTemplateColumns).toBe('minmax(0px, 2fr) minmax(0px, 1fr)');
		expect([css('l').order, css('r').order]).toEqual(['1', '0']);
	});

	it('문장 안의 조각을 옮기거나 폭을 주면 상자로 바꿔야 값이 듣는다. 그림과 상자는 그대로 둔다', () => {
		open({
			html: '<p><span id="s">조각</span></p><img id="i"><div id="d">상자</div>',
			adjust: [{ at: '1/1', tag: 'span', move: [1, 2] }, { at: '2', tag: 'img', width: 40 }, { at: '3', tag: 'div', width: 40 }]
		});
		expect(['s', 'i', 'd'].map((id) => css(id).display)).toEqual(['inline-block', 'inline', 'block']);
	});

	it('폭을 준 요소에만 폭의 표시를 달고, 폭을 거두면 표시도 거둔다', () => {
		const frame = open({ html: '<img id="i"><p id="p">글</p>', adjust: [{ at: '1', tag: 'img', width: 40 }, { at: '2', tag: 'p', size: 40 }] });
		const wide = () => ['i', 'p'].map((id) => at(id).hasAttribute('data-ph-width'));
		expect(wide()).toEqual([true, false]);
		frame.values.wear([]);
		expect(wide()).toEqual([false, false]);
		frame.values.wear(null);
		expect(wide()).toEqual([true, false]);
	});

	it('문장 안의 조각에 준 정렬은 같은 글만 담은 가장 가까운 상자가 맡는다. 다른 글과 함께 든 상자는 그대로 둔다', () => {
		open({
			html: '<h2 id="h"><span id="a"><span id="w">질문</span></span></h2><p id="p"><span id="n">이름</span> 뒤의 글</p>',
			props: { question: '질문', name: '이름' },
			adjust: [{ at: '/question', align: 'right' }, { at: '/name', align: 'center' }]
		});
		expect([css('h').textAlign, css('w').display]).toEqual(['right', 'inline']);
		expect(at('p').hasAttribute('data-ph-value')).toBe(false);
	});

	it('조각에 폭도 주었으면 제 상자 안에서 맞추고, 바깥 상자에 따로 준 정렬이 먼저다', () => {
		const html = '<h2 id="h"><span id="w">질문</span></h2>';
		const props = { question: '질문' };
		open({ html, props, adjust: [{ at: '/question', align: 'right', width: 300 }] });
		expect([css('w').textAlign, css('w').display, at('h').hasAttribute('data-ph-value')]).toEqual(['right', 'inline-block', false]);
		frames.splice(0).forEach((frame) => frame.remove());
		const frame = open({ html, props, adjust: [{ at: '1', tag: 'h2', align: 'center' }, { at: '/question', align: 'right' }] });
		expect(css('h').textAlign).toBe('center');
		// 화면이 바뀌어 다시 걸어도 같다
		at('w').textContent = '질문';
		frame.sync();
		expect(css('h').textAlign).toBe('center');
	});

	it('글 폭만큼만 놓인 상자는 정렬을 주면 부모 안에서 함께 옮긴다. 늘여 놓은 상자와 가로로 늘어선 자식은 그대로 둔다', () => {
		const html = `
			<div style="display: grid; justify-items: start"><p id="label"><span>머리글</span></p><p id="own" style="justify-self: center">제 자리</p></div>
			<div style="display: grid; justify-items: stretch"><p id="wide">늘인 글</p></div>
			<div style="display: flex; flex-direction: column; align-items: flex-end"><p id="column">세로</p><p id="full" style="align-self: stretch">늘임</p></div>
			<div style="display: flex; align-items: center"><p id="row">가로</p></div>
			<div style="display: grid; justify-items: start; direction: rtl"><p id="rtl">방향</p></div>`;
		const props = { label: '머리글', own: '제 자리', wide: '늘인 글', column: '세로', full: '늘임', row: '가로', rtl: '방향' };
		open({ html, props, adjust: Object.keys(props).map((name) => ({ at: `/${name}`, align: name === 'column' ? 'left' : 'right' })) });
		const self = (id: string, name: string): string => css(id).getPropertyValue(name);
		expect(['label', 'own', 'wide', 'rtl'].map((id) => self(id, 'justify-self'))).toEqual(['end', 'end', 'auto', 'start']);
		expect(['column', 'full', 'row'].map((id) => self(id, 'align-self'))).toEqual(['start', 'stretch', 'auto']);
		expect(css('label').textAlign).toBe('right');
	});

	it('장면이 폭을 정했거나 가로로 비켜 세운 상자는 옮기지 않고 그 안의 글만 맞춘다. 덱이 준 폭은 장면이 정한 폭이 아니다', () => {
		const html = `<div style="display: grid; justify-items: start">
			<p id="fixed" style="width: 600px">정한 폭</p><p id="shifted" style="position: relative; left: 30%">비킨 글</p>
			<p id="lowered" style="position: relative; top: 30%">내린 글</p><p id="given">덱이 준 폭</p><p id="capped" style="max-width: 300px">가장 넓은 폭</p>
			<h2 id="title" style="width: 600px"><span id="piece">조각</span></h2><img id="picture" style="width: 200px"></div>`;
		const props = { fixed: '정한 폭', shifted: '비킨 글', lowered: '내린 글', given: '덱이 준 폭', capped: '가장 넓은 폭', piece: '조각' };
		const frame = open({
			html, props,
			adjust: [
				...Object.keys(props).map((name) => ({ at: `/${name}`, align: 'right', ...(name === 'given' ? { width: 400 } : {}) })),
				{ at: '1/7', tag: 'img', of: 1, align: 'right' }
			]
		});
		const sides = () => ['fixed', 'shifted', 'lowered', 'given', 'capped', 'title', 'picture'].map((id) => css(id).getPropertyValue('justify-self'));
		const expected = ['auto', 'auto', 'end', 'end', 'end', 'auto', 'end'];
		expect(sides()).toEqual(expected);
		expect(['fixed', 'shifted', 'title'].map((id) => css(id).textAlign)).toEqual(['right', 'right', 'right']);
		expect([css('fixed').width, css('given').width]).toEqual(['600px', '400px']);
		// 화면이 바뀌어 다시 걸어도 같다
		expect(document.adoptedStyleSheets).toHaveLength(1);
		at('given').textContent = '덱이 준 폭';
		frame.sync();
		expect(sides()).toEqual(expected);
	});

	it('폭만 준 글에 나중에 정렬을 걸어 보아도 장면이 폭을 정한 상자인지 가린다', () => {
		const { values } = open({
			html: '<div style="display: grid; justify-items: start"><p id="a" style="width: 600px">정한 폭</p><p id="b">맡긴 폭</p></div>',
			props: { a: '정한 폭', b: '맡긴 폭' }, adjust: [{ at: '/a', width: 300 }, { at: '/b', width: 300 }]
		});
		values.wear(must(readAdjust([{ at: '/a', width: 300, align: 'right' }, { at: '/b', width: 300, align: 'right' }])));
		expect(['a', 'b'].map((id) => css(id).getPropertyValue('justify-self'))).toEqual(['auto', 'end']);
		values.wear(null);
		expect(['a', 'b'].map((id) => css(id).getPropertyValue('justify-self'))).toEqual(['auto', 'auto']);
	});

	it('정렬을 얹어 읽은 뒤 되돌린다. 값이 없던 틀에는 표시도 감시도 스타일시트도 남지 않는다', () => {
		const { target, values } = open({ html: '<div style="display: grid; justify-items: start"><p id="a">글</p></div>', props: { a: '글' } });
		const [seen] = readScreen(target).all.filter(({ element }) => element.id === 'a');
		const [item] = must(readAdjust([{ at: '/a', align: 'right' }]));
		if (!seen || !item) throw new Error('얹을 값이 없다');
		expect(values.trying(seen, item, () => css('a').getPropertyValue('justify-self'))).toBe('end');
		expect(css('a').getPropertyValue('justify-self')).toBe('auto');
		expect(document.adoptedStyleSheets).toHaveLength(0);
		expect(document.querySelector('[data-ph-value]')).toBeNull();
	});

	it('가로로 늘어선 묶음의 자식은 늘거나 줄지 않게 해야 폭이 듣는다', () => {
		open({
			html: '<div style="display: flex"><p id="a" style="flex: 1">가</p></div><div style="display: flex; flex-direction: column"><p id="b" style="flex: 1">나</p></div>',
			adjust: [{ at: '1/1', tag: 'p', width: 300 }, { at: '2/1', tag: 'p', width: 300 }]
		});
		expect([css('a').flexGrow, css('b').flexGrow]).toEqual(['0', '1']);
	});

	it('숨은 채 찾은 요소는 장면이 보일 때 상자를 다시 읽는다', () => {
		const frame = open({
			html: '<p><span id="s" style="display: none">조각</span></p><div id="row" style="display: none"><p id="c" style="flex: 1">가</p></div>',
			adjust: [{ at: '1/1', tag: 'span', move: [1, 2] }, { at: '2/1', tag: 'p', width: 300 }]
		});
		expect(css('s').display).toBe('none');
		at('s').style.display = '';
		at('row').style.display = 'flex';
		frame.sync();
		expect([css('s').display, css('c').flexGrow]).toEqual(['inline-block', '0']);
	});
});

describe('다시 찾기', () => {
	const props = { titles: ['하나', '둘'] };
	const adjust = [{ at: '/titles', size: 60 }];

	it('진행도를 바꾸며 새로 생긴 요소에도 바로 건다. 걸리지 않게 된 요소에서는 표시를 뗀다', () => {
		const frame = open({ html: '<h1 id="a">하나</h1>', props, adjust });
		const first = at('a');
		frame.target.innerHTML = '<h1 id="b">둘</h1>';
		frame.sync();
		expect(css('b').fontSize).toBe('60px');
		at('b').textContent = '다른 글';
		frame.target.append(first);
		frame.sync();
		expect(at('b').hasAttribute('data-ph-value')).toBe(false);
		expect(css('a').fontSize).toBe('60px');
	});

	it('장면이 나중에 스스로 바꾼 것은 감시가 알려 다시 걸고, 걸지 못한 값이 달라졌으면 알린다', async () => {
		const changed = vi.fn();
		const frame = open({ html: '<h1 id="a">하나</h1>', props, adjust, changed });
		expect(frame.missing()).toEqual([]);
		at('a').textContent = '';
		await Promise.resolve();
		expect(frame.missing()).toEqual([{ segment: 3, item: 0, font: null }]);
		at('a').append('둘');
		await Promise.resolve();
		expect(css('a').fontSize).toBe('60px');
		expect(changed).toHaveBeenCalledTimes(2);
		at('a').dataset.other = 'x';
		at('a').style.opacity = '0.5';
		await Promise.resolve();
		expect(changed).toHaveBeenCalledTimes(2);
	});

	it('화면의 요소와 글이 그대로면 다시 읽지 않는다', () => {
		const frame = open({ html: '<h1 id="a">하나</h1>', props, adjust });
		const read = vi.spyOn(Node.prototype, 'childNodes', 'get');
		at('a').style.opacity = '0.5';
		frame.sync();
		expect(read).not.toHaveBeenCalled();
		at('a').textContent = '둘';
		frame.sync();
		expect(read).toHaveBeenCalled();
	});

	it('찾지 못한 값과 테마에 없는 글꼴을 항목의 번호로 알린다', () => {
		const frame = open({
			html: '<h1 id="a">하나</h1>', props,
			adjust: [{ at: '/titles/0', font: 'nowhere', size: 40 }, { at: '/titles/1', size: 60 }, { at: '1', tag: 'p', size: 60 }]
		});
		expect(css('a').fontSize).toBe('40px');
		expect(frame.missing()).toEqual([
			{ segment: 3, item: 0, font: 'nowhere' }, { segment: 3, item: 1, font: null }, { segment: 3, item: 2, font: null }
		]);
	});

	it('같은 문서에 선 두 틀의 값이 섞이지 않는다', () => {
		open({ html: '<h1 id="a">하나</h1>', props, adjust });
		open({ html: '<h1 id="b">하나</h1>', props, adjust: [{ at: '/titles', size: 30 }] });
		expect([css('a').fontSize, css('b').fontSize]).toEqual(['60px', '30px']);
	});
});

describe('잠깐 거는 다른 목록', () => {
	const html = '<h1 id="a">하나</h1><p id="b">둘</p>';
	const props = { title: '하나', note: '둘' };
	const items = (...adjust: Record<string, unknown>[]) => must(readAdjust(adjust));
	const hush = (): boolean => document.adoptedStyleSheets.some((sheet) => [...sheet.cssRules].some((rule) => rule.cssText.includes('transition-duration')));

	it('덱의 값 대신 걸고, null 이면 덱의 값으로 돌아온다. 걸지 못한 값은 덱의 것만 센다', () => {
		const frame = open({ html, props, adjust: [{ at: '/title', size: 60 }, { at: '/none', size: 20 }] });
		frame.values.wear(items({ at: '/note', size: 30 }, { at: '/gone', size: 30 }));
		expect([css('a').fontSize === '60px', css('b').fontSize]).toEqual([false, '30px']);
		expect(at('a').hasAttribute('data-ph-value')).toBe(false);
		expect(frame.missing()).toEqual([{ segment: 3, item: 1, font: null }]);
		frame.values.wear([]);
		expect(css('b').fontSize).not.toBe('30px');
		frame.values.wear(null);
		expect(css('a').fontSize).toBe('60px');
		expect(at('b').hasAttribute('data-ph-value')).toBe(false);
		expect(hush()).toBe(false);
	});

	it('값이 없는 틀에도 걸고, 거두면 표시도 감시도 스타일시트도 남지 않는다', async () => {
		const frame = open({ html, props });
		const before = frame.stage.outerHTML;
		const stop = vi.spyOn(MutationObserver.prototype, 'disconnect');
		frame.values.wear(items({ at: '/title', size: 60, move: [3, 4] }));
		expect([css('a').fontSize, css('a').translate]).toEqual(['60px', '3px 4px']);
		// 거는 동안 장면이 스스로 그린 글도 따라간다
		at('a').textContent = '';
		at('b').textContent = '하나';
		await Promise.resolve();
		expect(css('b').fontSize).toBe('60px');
		at('a').textContent = '하나';
		at('b').textContent = '둘';
		frame.values.wear(null);
		expect(frame.stage.outerHTML).toBe(before);
		expect(document.adoptedStyleSheets).toHaveLength(0);
		expect(stop).toHaveBeenCalledTimes(1);
		at('a').textContent = '둘';
		frame.sync();
		expect(frame.stage.innerHTML).not.toContain('data-ph-value');
	});

	it('거둔 틀에는 걸지 않는다', () => {
		const frame = open({ html, props });
		frame.remove();
		frame.values.wear(items({ at: '/title', size: 60 }));
		expect(document.adoptedStyleSheets).toHaveLength(0);
	});

	it('건 값과 그 요소를 덮는 차례로 낸다. 장면이 바꾼 화면을 먼저 받아들인다', () => {
		const frame = open({ html, props, adjust: [{ at: '1', tag: 'h1', of: 1, size: 60 }, { at: '/title', size: 50 }] });
		const worn = () => frame.values.worn().map(({ index, seen }) => [index, ...seen.map(({ element }) => element.id)]);
		expect(worn()).toEqual([[1, 'a'], [0, 'a']]);
		at('a').textContent = '';
		at('b').textContent = '하나';
		expect(worn()).toEqual([[1, 'b'], [0, 'a']]);
	});

	it('값을 빼고 읽은 뒤 되돌린다. 그동안만 전환을 끄고, 표시는 고치지 않는다', async () => {
		const frame = open({ html, props, adjust: [{ at: '1', tag: 'h1', of: 1, size: 60 }, { at: '/title', size: 50 }, { at: '/note', size: 20 }] });
		const marks = vi.fn();
		const watch = new MutationObserver(marks);
		watch.observe(frame.stage, { attributes: true, childList: true, subtree: true });
		const sizes = (): string[] => ['a', 'b'].map((id) => css(id).fontSize);
		const read = frame.values.peek((hide) => {
			hide(({ index }) => index === 0);
			const without = [...sizes(), hush()];
			hide(() => true);
			return [without, [sizes().includes('50px'), sizes().includes('20px'), hush()]];
		});
		expect(read).toEqual([['50px', '20px', true], [false, false, true]]);
		expect([...sizes(), hush()]).toEqual(['60px', '20px', false]);
		expect(() => frame.values.peek((hide) => { hide(() => true); throw new Error('재다가 실패했다'); })).toThrow('재다가 실패했다');
		expect([...sizes(), hush()]).toEqual(['60px', '20px', false]);
		await Promise.resolve();
		expect(marks).not.toHaveBeenCalled();
		watch.disconnect();
	});

	it('조각의 정렬을 맡은 상자도 값을 뺀 만큼 따라 바뀌고, 되돌리면 표시가 남지 않는다', () => {
		const pick = { html: '<h2 id="h"><span id="w">질문</span></h2>', props: { question: '질문' } };
		const sides = (): boolean[] => ['w', 'h'].map((id) => css(id).textAlign === 'right');
		const alone = open({ ...pick, adjust: [{ at: '/question', align: 'right' }] });
		expect(sides()).toEqual([true, true]);
		expect(alone.values.peek((hide) => { hide(() => true); return sides(); })).toEqual([false, false]);
		expect(sides()).toEqual([true, true]);
		alone.remove();
		const wide = open({ ...pick, adjust: [{ at: '/question', width: 300 }, { at: '1/1', tag: 'span', align: 'right' }] });
		expect(sides()).toEqual([true, false]);
		expect(wide.values.peek((hide) => { hide(({ index }) => index === 0); return sides(); })).toEqual([true, true]);
		expect([sides(), at('h').hasAttribute('data-ph-value')]).toEqual([[true, false], false]);
	});
});

describe('준비', () => {
	it('덧씌운 값이 부른 글꼴을 다 읽을 때까지 기다리고, 읽지 못해도 끝난다', async () => {
		const loading = Promise.withResolvers<void>();
		const other = Promise.withResolvers<void>();
		const face = (family: string, promise: Promise<void>) => ({ family, status: 'loading', loaded: promise });
		Object.defineProperty(document, 'fonts', {
			configurable: true,
			value: { forEach: (each: (face: unknown) => void) => { each(face('paper__body', loading.promise)); each(face('other__body', other.promise)); } }
		});
		const frame = open({ html: '<h1>하나</h1>', props: { title: '하나' }, adjust: [{ at: '/title', font: 'body' }] });
		const done = vi.fn();
		void frame.settled().then(done);
		await new Promise((resolve) => setTimeout(resolve));
		expect(done).not.toHaveBeenCalled();
		loading.reject(new Error('글꼴을 받지 못했다'));
		await new Promise((resolve) => setTimeout(resolve));
		expect(done).toHaveBeenCalled();
	});
});
