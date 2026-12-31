import { afterEach, expect, it, vi } from 'vitest';
import { LogicalCanvas } from './canvas.values.ts';
import { deckPlace, findObjects, labelData, paragraph, readText, textPlace, type Canvases } from './object.client.ts';
import { standingPicture } from './request-desk-harness.client.ts';

// 화면에서 물체를 찾는 일은 실제 브라우저의 시험(tests/e2e/request-objects.spec.ts)이 본다.

it('장면이 적은 자리는 덱에 그 값이 있을 때만 돌려준다', () => {
	const props = { title: '', rows: [[1, 2], [3, 0]], 'a/b': { '~': null } };
	for (const from of ['/title', '/rows/1', '/rows/1/1', '/a~1b/~0']) expect(deckPlace(props, from), from).toBe(from);
	for (const from of ['/titel', '/rows/2', '/rows/0/length', '/title/0', '/a/b', '/', '', 'title', null, undefined]) {
		expect(deckPlace(props, from), String(from)).toBeNull();
	}
});

it('화면의 글이 적힌 자리는 덱에 같은 글이 하나일 때만 말한다', () => {
	const props = { title: '두 줄로\n적은 제목', items: [{ name: '막대' }, { name: '점' }], note: '점' };
	expect(['두 줄로 적은 제목', ' 적은  제목 ', '두줄로', '막대'].map((text) => textPlace(props, text))).toEqual(['/title', '/title', '/title', '/items/0/name']);
	expect(['점', '제목', '', ' ', null].map((text) => textPlace(props, text))).toEqual([null, null, null, null, null]);
});

it('덱의 글 하나를 나눠 담았으면 그 글을 모두 담은 가장 안쪽 요소로 고른다', () => {
	const props = { title: '왜 그럴까?', body: '첫 줄은\n길다', items: [{ name: '막대' }], count: '3', label: '그' };
	document.body.innerHTML = `<main>
		<h2 data-code="a"><span id="title" data-code="b"><b data-code="c"><i data-code="d">왜</i> </b><b data-code="c"><i id="letter" data-code="d">그</i><i data-code="d">럴까?</i></b></span></h2>
		<svg><text id="body" data-code="e"><tspan id="row" data-code="f">첫</tspan><tspan data-code="f">줄은</tspan></text></svg>
		<li data-code="g"><span id="name" data-code="h">막대</span></li>
		<p id="made" data-code="i">모두 <strong id="count" data-code="j">3</strong>개 <em id="bold">굵게</em></p>
	</main>`;
	const target = document.querySelector('main');
	const chosen = (id: string) => {
		const element = document.getElementById(id);
		if (!element || !target) throw new Error('시험의 결함: 요소가 없다');
		return paragraph(element, target, props).id;
	};
	expect(['letter', 'row', 'name', 'count', 'bold'].map(chosen)).toEqual(['title', 'body', 'name', 'count', 'made']);
	document.body.replaceChildren();
});

it('글자마다 폭이 없는 문자를 함께 둔 숫자도 덱에 적은 숫자 하나로 고르고, 그 문자는 자료에 싣지 않는다', () => {
	const props = { figure: '20.9', unit: '시간' };
	const cells = ['2', '0', '.', '9'].map((letter) => `<span data-code="c"><i id="at${letter}" data-code="d">${letter}</i><b>\u200b</b></span>`).join('');
	document.body.innerHTML = `<main><p data-code="a"><span id="figure" data-code="b">${cells}</span><span data-code="e">시간</span></p></main>`;
	const [target, letter, figure] = [document.querySelector('main'), document.getElementById('at0'), document.getElementById('figure')];
	if (!target || !letter || !figure) throw new Error('요소가 없다');
	expect(paragraph(letter, target, props).id).toBe('figure');
	expect(textPlace(props, figure.textContent)).toBe('/figure');
	expect(labelData({ text: figure.textContent })).toEqual({ text: '20.9' });
	document.body.replaceChildren();
});

it('나눠 담아 빈칸이 끼거나 빠진 글은 덱에 적힌 대로 읽고, 적은 띄어쓰기가 여럿이면 화면의 글을 그대로 둔다', () => {
	expect(readText({ figure: '20.9' }, ' 2 \n 0\u200b . 9 ')).toBe('20.9');
	expect(readText({ title: '낮에 쓰고\n밤에 돌려준다' }, '낮에쓰고밤에돌려준다')).toBe('낮에 쓰고 밤에 돌려준다');
	expect(readText({ title: '낮에 쓰고\n밤에 돌려준다' }, '밤에돌려준다')).toBe('밤에 돌려준다');
	expect(readText({ a: '한줄', b: '한 줄' }, '한  줄')).toBe('한 줄');
	expect(readText({ a: '한 줄', b: '한 줄' }, '한줄')).toBe('한 줄');
	expect(readText({ a: '다른 글' }, ' 2 0 . 9 ')).toBe('2 0 . 9');
	expect(readText({ a: '' }, null)).toBe('');
});

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

it('겹친 차트 두 계열의 점을 앞에서 뒤 차례로 모두 찾고, 안 겹친 점에서는 뒤의 선을 후보로 섞지 않는다', async () => {
	const canvas = LogicalCanvas.parse(1280, 720);
	if (!(canvas instanceof LogicalCanvas)) throw new Error('캔버스가 아니다');
	const picture = await standingPicture();
	const { stage, target } = picture.segment.placed.frame;
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	const circle = (id: string, from: string, series: string, category: string, value: string, rect: DOMRect): SVGCircleElement => {
		const el = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
		el.setAttribute('data-object', '점');
		el.setAttribute('data-object-id', id);
		el.setAttribute('data-object-from', from);
		el.setAttribute('data-object-범주', category);
		el.setAttribute('data-object-계열', series);
		el.setAttribute('data-object-값', value);
		el.setAttribute('data-code', 'hub/src/scenes/chart/Scene.svelte:153:9');
		vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect);
		return el;
	};
	const lineEl = document.createElementNS('http://www.w3.org/2000/svg', 'line');
	lineEl.style.stroke = '#2b7a78';
	lineEl.style.strokeOpacity = '1';
	lineEl.style.strokeWidth = '3px';
	vi.spyOn(lineEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 200, 120, 4));
	const p11 = circle('1-1', '/values/0/0', '규칙 30', '0세대', '49.4', new DOMRect(100, 200, 5, 5));
	const p21 = circle('2-1', '/values/1/0', '규칙 110', '0세대', '49.4', new DOMRect(100, 200, 5, 5));
	const p12 = circle('1-2', '/values/0/1', '규칙 30', '20세대', '52.7', new DOMRect(200, 180, 5, 5));
	svg.append(lineEl, p11, p21, p12);
	target.append(svg);
	vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 360));
	vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 360));
	const prevVisible = Object.getOwnPropertyDescriptor(Element.prototype, 'checkVisibility');
	const prevElementsFromPoint = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
	Object.defineProperty(Element.prototype, 'checkVisibility', { configurable: true, value: () => true });
	const hit = (x: number, y: number): Element[] => {
		if (Math.hypot(x - 102, y - 202) <= 3) return [p21, lineEl, p11, svg, target];
		if (Math.hypot(x - 202, y - 182) <= 3) return [p12, lineEl, svg, target];
		return [svg, target];
	};
	Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: hit });
	const props = { values: [[49.4, 52.7], [49.4, 57.7]] };
	const on = { ...picture, id: 'density', scene: 'chart', props, canvas };
	const canvases: Canvases = { ask: () => 'clear', drawing: () => 'none' };

	try {
		// 0세대: 겹친 두 점(2-1 규칙 110, 1-1 규칙 30)을 차례로 모두 찾는다
		const stacked = findObjects(on, canvases, 102, 202);
		expect(stacked).not.toBe('later');
		if (stacked !== 'later') {
			expect(stacked.map(({ object }) => [object.id, object.data.계열, object.from])).toEqual([
				['2-1', '규칙 110', '/values/1/0'],
				['1-1', '규칙 30', '/values/0/0']
			]);
		}

		// 20세대: 겹치지 않은 점은 1개만 돌려주고 뒤의 선은 후보로 섞지 않는다
		const single = findObjects(on, canvases, 202, 182);
		expect(single).not.toBe('later');
		if (single !== 'later') {
			expect(single.map(({ object }) => object.id)).toEqual(['1-2']);
		}

		// 터치 반경(18px): 3px 점에서 10px 떨어진 곳을 눌러도 겹친 두 후보를 찾아낸다
		const touched = findObjects(on, canvases, 112, 202, 18);
		expect(touched).not.toBe('later');
		if (touched !== 'later') {
			expect(touched.map(({ object }) => object.id)).toEqual(['2-1', '1-1']);
		}
	} finally {
		if (prevVisible) Object.defineProperty(Element.prototype, 'checkVisibility', prevVisible);
		else Reflect.deleteProperty(Element.prototype, 'checkVisibility');
		if (prevElementsFromPoint) Object.defineProperty(document, 'elementsFromPoint', prevElementsFromPoint);
		else Reflect.deleteProperty(document, 'elementsFromPoint');
	}
});
