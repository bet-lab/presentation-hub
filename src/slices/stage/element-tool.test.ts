// 무대의 요소를 고르고 잰다. jsdom 은 배치를 하지 않으므로 요소마다 놓일 상자를 data-box 에 적고, 무대는 절반으로 줄여 창의 (10, 20)에
// 놓은 것으로 친다. 실제 엔진에서 상자와 전환이 맞는지는 e2e(element-tool.spec.ts)가 본다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LogicalCanvas } from './canvas.values.ts';
import { readAdjust } from './deck-plan.wire.ts';
import { SegmentIndex, ThemeName } from './deck.values.ts';
import { createElementTool, type ElementTool } from './element-tool.client.ts';
import type { ColumnsJson, ElementCommandJson, PickedJson } from './element-tool.wire.ts';
import { createStageFrame, type StageFrame } from './mount.client.ts';
import { SegmentOverlay } from './overlay.model.ts';
import { InvalidValue, SceneProps } from './scene-input.values.ts';

const SCALE = 0.5;
const must = <T>(value: T | InvalidValue): T => {
	if (value instanceof InvalidValue) throw new Error('시험의 값이 맞지 않다');
	return value;
};
type Item = Record<string, unknown>;
type Act = Omit<Extract<ElementCommandJson, { act: 'look' }>, 'act' | 'place'>;
const stamp: Act = { type: 'element-tool', generation: '1'.repeat(16), document: '2'.repeat(32), segment: 'a', load: 1, seq: 1, batch: 1, serial: 1 };

const opened: { frame: StageFrame; tool: ElementTool }[] = [];

/** 장면 하나를 그린 무대와 그 요소 도구 */
function open(html: string, props: Item = {}, adjust: Item[] = []) {
	const canvas = LogicalCanvas.parse(1280, 720);
	if (!(canvas instanceof LogicalCanvas)) throw new Error('캔버스 크기');
	const frame = createStageFrame({
		root: document.body, view: { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1 }, canvas, scene: canvas, theme: must(ThemeName.parse('paper')),
		overlay: new SegmentOverlay(must(SegmentIndex.parse(0)), null, adjust.length === 0 ? [] : must(readAdjust(adjust)), must(SceneProps.parse(props)))
	});
	frame.target.innerHTML = html;
	frame.sync();
	const tool = createElementTool(frame);
	opened.push({ frame, tool });
	const picked = async (command: ElementCommandJson): Promise<PickedJson | null> => {
		const answer = await tool.run(command);
		if (answer === null || !('picked' in answer)) throw new Error('고른 답이 없다');
		return answer.picked;
	};
	return {
		frame, tool,
		pick: (x: number, y: number) => picked({ ...stamp, act: 'pick', x, y }),
		up: () => picked({ ...stamp, act: 'up' }),
		look: (place: { at: string; text?: string; tag?: string; of?: number } | null) => picked({ ...stamp, act: 'look', place }),
		hover: (x: number, y: number) => tool.run({ ...stamp, act: 'hover', x, y }),
		wear: (next: Item[] | null) => tool.run({ ...stamp, act: 'try', adjust: next }),
		columns: async (place: { at: string; tag?: string } | null = null): Promise<ColumnsJson | null> => {
			const answer = await tool.run({ ...stamp, act: 'look', place });
			return answer !== null && 'columns' in answer ? answer.columns : null;
		}
	};
}

const closeAll = (): void => {
	for (const { frame, tool } of opened.splice(0)) {
		tool.close();
		frame.remove();
	}
};
const at = (id: string): HTMLElement => {
	const element = document.getElementById(id);
	if (element === null) throw new Error(`요소가 없다: ${id}`);
	return element;
};
const readBox = (text: string | null | undefined): [number, number, number, number] | null => {
	const [x, y, w, h] = text?.split(' ').map(Number) ?? [];
	return x === undefined || y === undefined || w === undefined || h === undefined ? null : [x, y, w, h];
};
const boxOf = (element: Element) => readBox(element.getAttribute('data-box'));
const rect = ([x, y, w, h]: [number, number, number, number]): DOMRect => new DOMRect(10 + x * SCALE, 20 + y * SCALE, w * SCALE, h * SCALE);
/** 옮긴 자리만큼 상자도 옮긴다. data-lean 은 가로 1 이 옮기는 x y 와 세로 1 이 옮기는 x y 다. 글 속의 조각은 옮겨지지 않는다 */
function moved(element: Element, [x, y, w, h]: [number, number, number, number]): [number, number, number, number] {
	const { display, translate } = getComputedStyle(element);
	const [dx = 0, dy = 0] = display === 'inline' && element instanceof HTMLElement ? [] : translate.split(' ').map((part) => Number.parseFloat(part) || 0);
	const [a = 1, b = 0, c = 0, d = 1] = element.getAttribute('data-lean')?.split(' ').map(Number) ?? [];
	return [x + dx * a + dy * c, y + dx * b + dy * d, w, h];
}

beforeEach(() => {
	const style = document.createElement('style');
	style.textContent = '.ph-theme { --font-sans: serif; } * { opacity: 1; font-size: 20px; font-weight: 400; font-family: serif; text-align: start; direction: ltr; }';
	document.head.append(style);
	Object.defineProperty(document, 'fonts', {
		configurable: true,
		value: { forEach: (each: (face: unknown) => void) => { for (const family of ['paper__body', 'paper__title']) each({ family, status: 'loaded', loaded: Promise.resolve() }); } }
	});
	vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
		return this.className === 'ph-theme' ? rect([0, 0, 1280, 720]) : rect(moved(this, boxOf(this) ?? [0, 0, 0, 0]));
	});
	vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
		// 폭을 걸면 상자도 그 폭이 된다
		return Number.parseFloat(getComputedStyle(this).width) || (boxOf(this)?.[2] ?? 0);
	});
	Object.defineProperty(Element.prototype, 'computedStyleMap', {
		configurable: true, value(this: Element) { return { get: (name: string) => getComputedStyle(this).getPropertyValue(name) || 'auto' }; }
	});
	// 글이 차지한 줄. data-lines 가 없으면 글을 담은 요소의 상자가 한 줄이다
	Object.defineProperty(Range.prototype, 'getClientRects', {
		configurable: true,
		value(this: Range) {
			const holder = this.startContainer.parentElement;
			const { textAlign = '', justifySelf = '' } = holder ? getComputedStyle(holder) : {};
			// data-room 은 글이 상자 안에서, data-gap 은 상자가 부모 안에서 옮겨 갈 수 있는 거리다
			const start = (textAlign === 'right' ? Number(holder?.dataset.room ?? 0) : 0) + (justifySelf === 'end' ? Number(holder?.dataset.gap ?? 0) : 0);
			return (holder?.dataset.lines?.split(';') ?? [holder?.dataset.box]).map((line) => {
				const [x, y, w, h] = readBox(line) ?? [0, 0, 0, 0];
				return rect([x + start, y, w, h]);
			});
		}
	});
});
afterEach(() => {
	closeAll();
	document.head.replaceChildren();
	document.body.replaceChildren();
	Reflect.deleteProperty(document, 'fonts');
	Reflect.deleteProperty(Range.prototype, 'getClientRects');
	Reflect.deleteProperty(Element.prototype, 'computedStyleMap');
	vi.restoreAllMocks();
	expect(document.adoptedStyleSheets).toHaveLength(0);
});

describe('고르기', () => {
	it('누른 자리에서 2px 안에 든 것 가운데 가장 작은 글을 고르고, 상자는 캔버스의 px 로 낸다', async () => {
		const { pick, hover } = open(
			'<main data-box="0 0 1280 720"><h1 data-box="100 80 600 60">제목</h1><p data-box="100 100 200 40">안쪽 글</p></main>', { title: '제목', note: '안쪽 글' }
		);
		expect(await pick(120, 110)).toMatchObject({ place: { at: '/note' }, name: '글', text: '안쪽 글', box: { x: 100, y: 100, w: 200, h: 40 }, unit: 1 });
		expect(await pick(98.5, 90)).toMatchObject({ place: { at: '/title' }, name: '제목' });
		expect(await pick(97, 90)).toBeNull();
		expect(await hover(400, 90)).toEqual({ act: 'hover', over: { x: 100, y: 80, w: 600, h: 60 } });
		expect(await hover(900, 600)).toEqual({ act: 'hover', over: null });
	});

	it('그림은 글보다 뒤로 치고, 글에 가리지 않은 자리에서 고른다', async () => {
		const { pick } = open(
			'<figure data-box="0 0 500 400"><img data-box="0 0 100 100"><figcaption data-box="0 0 400 300">설명</figcaption></figure><canvas data-box="600 0 100 100"></canvas><video data-box="800 0 100 100"></video>'
		);
		expect(await pick(50, 50)).toMatchObject({ name: '설명 글', place: { at: '1/2', tag: 'figcaption', of: 1, text: '설명' } });
		expect(await pick(650, 50)).toMatchObject({ name: '그림', text: '', place: { at: '2', tag: 'canvas', of: 1 }, letters: null });
		expect(await pick(850, 50)).toMatchObject({ name: '영상' });
	});

	it('자판으로 보이는 글만 차례로 고르고 마지막 다음에는 첫 글로 간다', async () => {
		const { tool } = open('<p data-box="0 0 40 40">앞</p><img data-box="20 0 50 50"><p data-box="10 10 30 30" hidden>숨김</p><p data-box="0 60 40 40">뒤</p>');
		for (const text of ['앞', '뒤', '앞']) {
			expect(await tool.run({ ...stamp, act: 'next-text' })).toMatchObject({ picked: { text } });
		}
	});

	it('보이지 않는 글은 고르지 않는다. 조상이 흐리거나 숨은 글도 같다', async () => {
		const { pick } = open(`
			<div data-box="0 0 900 90"><p data-box="0 0 50 50" style="opacity: 0.04">투명</p>
			<p data-box="0 0 60 50" style="visibility: hidden">숨음</p>
			<div style="opacity: 0.2"><div style="opacity: 0.2"><p data-box="0 0 70 50">겹쳐 흐림</p></div></div>
			<div style="display: none"><p data-box="0 0 80 50">없음</p></div>
			<p data-box="0 0 90 50" style="opacity: 0.06">보임</p></div>`);
		expect(await pick(10, 10)).toMatchObject({ text: '보임' });
	});

	it('글 속의 강조는 그 글을 고른다. 글을 온통 감싼 요소는 그 요소를 고른다', async () => {
		const { pick } = open(
			'<p data-box="0 0 400 40">앞 <em data-box="100 0 50 40"><b data-box="100 0 50 40">강조</b></em> 뒤</p><h2 data-box="0 100 400 40"><b data-box="0 100 80 40">온 글</b></h2>',
			{ note: '앞 강조 뒤', title: '온 글' }
		);
		expect(await pick(120, 10)).toMatchObject({ place: { at: '/note' }, name: '글', text: '앞 강조 뒤' });
		expect(await pick(10, 110)).toMatchObject({ place: { at: '/title' }, name: '글' });
	});

	it('글을 조각으로 쪼개 그렸으면 온 글을 고른다. 조각이 다른 칸의 글과 같아도 같다', async () => {
		const { pick } = open(
			'<h2 data-box="0 0 400 40"><span data-box="0 0 200 40"><i style="display: inline-block" data-box="0 0 20 40">가</i> <i data-box="30 0 20 40">나</i></span></h2>',
			{ question: '가 나', label: '가' }
		);
		expect(await pick(5, 5)).toMatchObject({ place: { at: '/question' }, text: '가 나', box: { x: 0, y: 0, w: 200, h: 40 } });
	});

	it('강조 표시를 걷어 내고 쪼개 그린 글도 온 글을 고른다. 번호 옆에 통째로 그린 글은 그 글이다', async () => {
		const { pick } = open(
			'<p data-box="0 0 400 40"><i data-box="0 0 90 40">핵심</i> <i data-box="100 0 90 40">값</i></p>'
			+ '<div data-box="0 100 400 40"><b data-box="0 100 40 40">1</b><h3 data-box="50 100 300 40">제목</h3></div>',
			{ lead: '**핵심** 값', titles: ['제목'] }
		);
		expect(await pick(10, 10)).toMatchObject({ name: '글', text: '핵심 값', place: { at: '/lead' } });
		expect(await pick(60, 110)).toMatchObject({ name: '소제목', text: '제목', place: { at: '/titles/0', text: '제목' } });
	});

	it('어느 칸인지 모르는 쪼갠 글도 묶음이 아니라 글이다. 자식 차례와 그 글을 적어, 같은 자리에 선 다른 글에는 걸리지 않는다', async () => {
		const props = { lead: '핵심 값', note: '핵심 값', next: '다음 글' };
		const { pick } = open('<div data-box="0 0 400 40"><i data-box="0 0 90 40">핵심</i> <i data-box="100 0 90 40">값</i></div>', props);
		const place = { at: '1', tag: 'div', of: 1, text: '핵심 값' };
		expect(await pick(10, 10)).toMatchObject({ name: '글', text: '핵심 값', place });
		closeAll();
		const { frame } = open('<div id="a" data-box="0 0 400 40"><i>다음</i> <i>글</i></div>', { ...props, lead: '새 글', note: '새 글' }, [{ ...place, size: 90 }]);
		expect(frame.missing()).toHaveLength(1);
		expect(getComputedStyle(at('a')).fontSize).toBe('20px');
	});

	it('장면이 자리를 적은 요소는 글 속에 있어도 그대로 고른다. 그 안의 조각은 그 요소로 올린다', async () => {
		const { pick } = open(
			'<p data-box="0 0 300 80">약 <b data-box="50 0 90 80" data-object-from="/value"><i data-box="50 0 30 80">7</i><i data-box="80 0 30 80">2</i></b> 퍼센트</p>', { value: 72 }
		);
		expect(await pick(60, 10)).toMatchObject({ place: { at: '/value' }, text: '72' });
		expect(await pick(10, 10)).toMatchObject({ name: '글', text: '약 72 퍼센트' });
		closeAll();
		const { pick: whole } = open('<div data-box="50 0 90 80" data-object-from="/value"><i data-box="50 0 30 80">72</i></div>', { value: 72 });
		expect(await whole(60, 10)).toMatchObject({ place: { at: '/value' }, text: '72' });
	});

	it('SVG 의 글은 도형보다 먼저 고르고, 값 1 이 캔버스의 몇 px 인지 함께 낸다', async () => {
		Object.defineProperty(SVGGraphicsElement.prototype, 'getScreenCTM', { configurable: true, value: () => ({ a: 0, b: 0.75 }) });
		const { pick, up } = open(`<svg data-box="0 0 600 300"><g data-box="0 0 90 30"><text data-box="10 0 80 30" x="4">축 <tspan data-box="40 0 40 30">이름</tspan></text></g>
			<text data-box="200 0 80 30"><tspan data-box="200 0 40 30">120%</tspan><tspan data-box="240 0 40 30">등급</tspan></text><path/></svg>`, { value: '120%' });
		expect(await pick(50, 10)).toMatchObject({ name: '도형 안의 글', text: '축 이름', unit: 1.5, place: { at: '1/1/1', tag: 'text', of: 1, text: '축 이름' } });
		// 조각만으로 이루어진 글도 온 글이다. 조각에는 옮긴 자리가 걸리지 않는다
		expect(await pick(205, 10)).toMatchObject({ name: '도형 안의 글', text: '120%등급', place: { at: '1/2', tag: 'text', of: 1, text: '120%등급' } });
		expect(await pick(300, 200)).toMatchObject({ name: '도형', unit: 1, place: { at: '1', tag: 'svg', of: 1 }, width: { now: 600 } });
		// 도형 안의 요소에는 폭이 듣지 않는다
		for (const act of [() => pick(50, 10), up]) expect((await act())?.width).toBeNull();
		Reflect.deleteProperty(SVGGraphicsElement.prototype, 'getScreenCTM');
	});

	it('장면이 확대해 놓은 묶음 안의 값 1 은 그 배율만큼이다', async () => {
		const { pick } = open('<div style="transform: matrix(0, 2, -2, 0, 5, 5)"><div style="scale: 1.5"><p style="transform: matrix(9, 0, 0, 9, 0, 0)" data-box="0 0 300 40">글</p></div></div>');
		vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
		expect(await pick(5, 5)).toMatchObject({ unit: 3, width: { now: 100 } });
	});

	it('정렬이 듣는지는 다른 쪽으로 맞춰 보고 안다. 줄이 움직일 자리가 없는 상자는 부모 안에서 놓인 쪽이 지금의 정렬이다', async () => {
		const { look } = open(`
			<div><p data-box="0 0 400 40" data-room="300">넓은 글</p></div>
			<div style="display: flex"><p data-box="0 50 90 40">가로</p></div>
			<div style="display: grid; justify-items: start"><p data-box="0 100 90 40" data-gap="300">머리글</p></div>
			<div style="display: grid; justify-items: center"><p data-box="0 150 90 40" data-gap="300">가운데</p></div>
			<div style="display: grid; justify-items: center"><p data-box="0 200 400 40" data-room="300" style="width: 400px">정한 폭</p></div>`,
			{ wide: '넓은 글', row: '가로', label: '머리글', middle: '가운데', fixed: '정한 폭' }, [{ at: '/label', align: 'right' }]);
		expect(await look({ at: '/wide' })).toMatchObject({ aligns: true, letters: { now: { align: 'left' } } });
		expect(await look({ at: '/row' })).toMatchObject({ aligns: false });
		expect(await look({ at: '/label' })).toMatchObject({ aligns: true, letters: { now: { align: 'right' }, without: { align: 'left' }, scene: { align: 'left' } } });
		expect(await look({ at: '/middle' })).toMatchObject({ aligns: true, letters: { now: { align: 'center' } } });
		expect(await look({ at: '/fixed' })).toMatchObject({ aligns: true, letters: { now: { align: 'left' } } });
	});

	it('도형 안에 놓은 HTML 의 값 1 에는 도형의 배율도 든다', async () => {
		Object.defineProperty(SVGGraphicsElement.prototype, 'getScreenCTM', { configurable: true, value: () => ({ a: 2, b: 0 }) });
		const { pick } = open('<svg><foreignObject><div style="scale: 1.5"><p data-box="0 0 300 40">글</p></div></foreignObject></svg>');
		expect(await pick(5, 5)).toMatchObject({ unit: 6 });
		Reflect.deleteProperty(SVGGraphicsElement.prototype, 'getScreenCTM');
	});

	it('옮긴 자리의 가로 1 과 세로 1 이 캔버스에서 옮기는 거리를 낸다. 재고 나면 스타일은 그대로다', async () => {
		Object.defineProperty(SVGGraphicsElement.prototype, 'getScreenCTM', { configurable: true, value: () => null });
		const { pick, look, frame } = open(
			`<p data-box="0 0 90 40" data-lean="0 1 -1 0" style="color: red">돌린 글</p><p data-box="0 50 90 40" data-lean="0.7 0.35 -0.7 0.35">기울인 글</p>
			<p data-box="0 100 90 40">옮긴 글</p><p data-box="0 150 90 40" data-lean="0 0 0 0">옮겨지지 않는 글</p>
			<svg data-box="0 200 90 40"><text data-box="0 200 90 40" data-lean="2 0 0 2">두 배</text></svg><b data-box="0 250 90 40">글 속의 조각</b>`,
			{ note: '옮긴 글' }, [{ at: '/note', move: [30, 5] }]
		);
		const drawn = frame.target.innerHTML;
		const shiftAt = async (y: number) => (await pick(45, y))?.shift;
		expect(await shiftAt(20)).toEqual({ x: [0, 1], y: [-1, 0] });
		expect(await shiftAt(70)).toEqual({ x: [0.7, 0.35], y: [-0.7, 0.35] });
		// 이미 옮겨 놓은 요소도 지금 자리에서가 아니라 처음 자리에서 잰다
		expect(await shiftAt(120)).toEqual({ x: [1, 0], y: [0, 1] });
		expect((await look({ at: '/note' }))?.box).toMatchObject({ x: 30, y: 105 });
		expect(await shiftAt(170)).toBeNull();
		expect(await shiftAt(220)).toEqual({ x: [2, 0], y: [0, 2] });
		expect(await shiftAt(270)).toEqual({ x: [1, 0], y: [0, 1] });
		expect(frame.target.innerHTML).toBe(drawn);
		Reflect.deleteProperty(SVGGraphicsElement.prototype, 'getScreenCTM');
	});

	it('이름은 요소의 종류로 짓는다', async () => {
		const names: Record<string, string> = {
			h1: '제목', h2: '제목', h3: '소제목', h4: '소제목', h5: '글', p: '글', figcaption: '설명 글', div: '글', blockquote: '글'
		};
		for (const [tag, name] of Object.entries(names)) {
			const { pick } = open(`<${tag} data-box="0 0 90 20">글</${tag}>`);
			expect([tag, (await pick(5, 5))?.name]).toEqual([tag, name]);
			closeAll();
		}
	});
});

describe('위로 올라가기', () => {
	const nested = `<main data-box="0 0 1280 720"><section data-box="100 100 900 500"><div style="display: contents"><div data-box="100 100 400.5 40"><div data-box="100 100 400 40">
		<h1 data-box="100 100 400 40">제목</h1></div></div></div><p data-box="100 200 300 40">본문</p></section></main>`;
	const props = { title: '제목', body: '본문' };

	it('크기가 같은 껍데기를 건너뛴 바로 위 묶음을 고른다. 묶음의 글은 안의 글을 이은 것이다', async () => {
		const { pick, up } = open(nested, props);
		expect(await up()).toBeNull();
		expect(await pick(110, 110)).toMatchObject({ name: '제목', top: false });
		expect(await up()).toMatchObject({ name: '그룹', text: '제목 본문', place: { at: '1/1', tag: 'section', of: 1 }, top: false });
		expect(await up()).toMatchObject({ place: { at: '1', tag: 'main', of: 1 }, top: true });
		expect(await up()).toMatchObject({ place: { at: '1', tag: 'main', of: 1 }, top: true });
	});

	it('같은 요소를 다시 누르면 한 단계씩 올라가고, 맨 위에서는 처음 요소로 돌아온다. 다른 요소를 누르면 그 요소다', async () => {
		const { pick, look } = open(nested, props);
		const places = [];
		for (let i = 0; i < 4; i++) places.push((await pick(110, 110))?.place.at);
		expect(places).toEqual(['/title', '1/1', '1', '/title']);
		expect((await pick(110, 210))?.place.at).toBe('/body');
		expect((await pick(110, 110))?.place.at).toBe('/title');
		// 자리로 다시 고르면 앞에 누른 기억은 없다
		await look({ at: '/title' });
		expect((await pick(110, 110))?.place.at).toBe('/title');
	});
});

describe('자리로 고르기', () => {
	const props = { titles: ['하나', '둘'], note: '셋' };

	it('그 자리의 보이는 요소를 고른다. 없거나 보이지 않으면 고른 것이 없다', async () => {
		const { look } = open('<h1 data-box="0 0 90 40" style="opacity: 0">하나</h1><h1 data-box="0 50 90 40">둘</h1>', props);
		expect(await look({ at: '/titles/1', text: '둘' })).toMatchObject({ place: { at: '/titles/1', text: '둘' }, list: { at: '/titles', shown: 0 } });
		// 칸 전체를 가리키면 지금 보이는 항목이다
		expect(await look({ at: '/titles' })).toMatchObject({ place: { at: '/titles/1', text: '둘' } });
		for (const place of [{ at: '/titles/0', text: '하나' }, { at: '/note' }, { at: '4', tag: 'p' }, null]) expect(await look(place)).toBeNull();
	});

	it('함께 보이는 같은 목록의 다른 항목을 센다', async () => {
		const { pick } = open('<li data-box="0 0 90 20">하나</li><li data-box="0 30 90 20">둘</li>', props);
		expect(await pick(5, 5)).toMatchObject({ name: '목록 항목', list: { at: '/titles', shown: 1 } });
	});

	it('장면이 자리를 적은 항목도 칸 전체의 값을 알아본다. 보이는 글이 내용과 달라도 같다', async () => {
		const { pick } = open('<h1 data-box="0 0 90 20" data-object-from="/titles/0">핵심(값)</h1>', { titles: ['*핵심* 값', '둘'] }, [{ at: '/titles', size: 77 }]);
		expect(await pick(5, 5)).toMatchObject({ list: { at: '/titles', shown: 0 }, own: null, all: 0, letters: { now: { size: 77 }, scene: { size: 20 } } });
	});

	it('덱이 읽지 못하는 자리에는 답하지 않는다', async () => {
		const { tool } = open('<p>글</p>');
		for (const place of [{ at: 'title' }, { at: '1' }, { at: '/a', tag: 'p' }]) expect(await tool.run({ ...stamp, act: 'look', place })).toBeNull();
	});

	it('장면이 화면을 바꾸면 고른 것과 고를 것을 다시 읽는다', async () => {
		const { pick, up, frame } = open('<div data-box="0 0 200 200"><p data-box="0 0 90 20">하나</p></div>', props);
		await pick(5, 5);
		frame.target.innerHTML = '<p data-box="0 0 90 20">둘</p>';
		expect(await up()).toBeNull();
		expect(await pick(5, 5)).toMatchObject({ text: '둘' });
	});

	it('장면 대신 놓은 상자에서는 아무것도 고르지 않는다', async () => {
		const { frame } = open('<p data-box="0 0 90 20">장면이 없다</p>');
		const tool = createElementTool({ ...frame, overlay: SegmentOverlay.none() });
		expect(await tool.run({ ...stamp, act: 'pick', x: 5, y: 5 })).toEqual({ act: 'pick', picked: null, columns: null });
		tool.close();
	});
});

describe('재기', () => {
	const list = '<ul><li id="a" data-box="0 0 90 20">가</li><li id="b" data-box="0 30 90 20">나</li></ul>';
	const props = { points: ['가', '나'] };

	it('칸 전체와 항목에 모두 값이 있으면 지금 값, 제 값을 뺀 값, 모두 뺀 값을 나누어 낸다', async () => {
		const { pick } = open(list, props, [
			{ at: '/points', size: 30, align: 'center', width: 500 }, { at: '/points/1', text: '나', size: 40, weight: 700, font: 'body', width: 300 }
		]);
		const item = await pick(5, 35);
		expect(item).toMatchObject({ own: 1, all: 0, width: { now: 300, without: 500 } });
		expect(item?.letters).toEqual({
			now: { family: 'body', size: 40, weight: 700, align: 'center' },
			without: { family: null, role: 'sans', size: 30, weight: 400, align: 'center' },
			scene: { family: null, role: 'sans', size: 20, weight: 400, align: 'left' }
		});
		// 제 항목이 없는 요소는 칸 전체의 값만 받는다
		const other = await pick(5, 5);
		expect(other).toMatchObject({ own: null, all: 0, width: { now: 500, without: 500 } });
		expect(other?.letters).toMatchObject({ now: { size: 30 }, without: { size: 30 }, scene: { size: 20 } });
	});

	it('보이는 항목이 하나뿐이어도 칸 전체의 값은 이 요소의 값이 아니다', async () => {
		const { pick } = open('<h1 data-box="0 0 90 20">가</h1>', props, [{ at: '/points', size: 30 }]);
		expect(await pick(5, 5)).toMatchObject({ own: null, all: 0 });
	});

	it('같은 요소를 여러 항목이 가리키면 덮는 항목이 제 것이다', async () => {
		const { pick } = open('<h1 data-box="0 0 90 20">가</h1>', { title: '가' }, [{ at: '1', tag: 'h1', of: 1, size: 40 }, { at: '/title', size: 30 }]);
		expect(await pick(5, 5)).toMatchObject({ own: 0, all: null, letters: { now: { size: 40 }, without: { size: 30 }, scene: { size: 20 } } });
	});

	it('묶음에 건 값을 물려받은 글도 모두 뺀 값을 따로 낸다. 제 항목이 없으면 제 값을 뺀 값은 지금 값이다', async () => {
		const { look } = open('<div data-box="0 0 400 400"><h1 data-box="0 0 90 20">제목</h1><p id="b" data-box="0 30 90 20">글</p></div><p data-box="0 500 90 20">밖</p>', {}, [{ at: '1', tag: 'div', align: 'center', size: 30 }]);
		const letters = async (at: string, tag: string) => (await look({ at, tag }))?.letters;
		expect(await look({ at: '1/2', tag: 'p' })).toMatchObject({ letterItems: [0] });
		expect(await letters('1/2', 'p')).toMatchObject({ now: { size: 30, align: 'center' }, without: { size: 30, align: 'center' }, scene: { size: 20, align: 'left' } });
		expect(await letters('2', 'p')).toMatchObject({ now: { size: 20 }, without: { size: 20 }, scene: { size: 20 } });
	});

	it('묶음의 글자 값은 안의 보이는 첫 글에서 읽는다', async () => {
		const { look } = open('<div data-box="0 0 400 400"><p data-box="0 0 90 20" style="opacity: 0; font-size: 11px">숨은 글</p><p data-box="0 30 90 20" style="font-size: 33px">첫 글</p></div>');
		expect((await look({ at: '1', tag: 'div' }))?.letters?.now.size).toBe(33);
	});

	it('붙을 자리는 고른 것의 안팎이 아닌 요소와 화면 가운데다', async () => {
		const { pick } = open(`<main data-box="0 0 1280 720"><h1 id="a" data-box="100 50 400 40">제목 <b data-box="120 50 9 9">속</b></h1>
			<p data-box="100 200 200 41">글</p><p data-box="0 0 10 10" style="opacity: 0">숨음</p><img data-box="1000 200 500 100"></main>`);
		expect((await pick(300, 60))?.lines).toEqual({ x: [100, 200, 300, 640, 1000, 1250], y: [200, 220.5, 241, 250, 300, 360] });
	});
});

describe('경고', () => {
	const text = (id: string, box: string, lines = box) => `<p id="${id}" data-box="${box}" data-lines="${lines}">${id}</p>`;
	const props = { one: 'one', two: 'two' };
	const warn = async (html: string, adjust: Item[] = [{ at: '/one', move: [0, 1] }]) => {
		closeAll();
		const { look } = open(html, props, adjust);
		return (await look({ at: '/one' }))?.warn;
	};

	it('글의 줄이 화면 밖으로 1px 넘게 나가면 알린다. 글보다 넓은 상자는 세지 않는다', async () => {
		expect(await warn(text('one', '1000 0 500 40', '1000 0 280.9 40'))).toEqual([]);
		expect(await warn(text('one', '1000 0 500 40', '1000 0 90 40;1000 40 282 40'))).toEqual(['outside']);
	});

	it('다른 글의 줄과 가로 2px, 낮은 줄의 높이 30% 를 넘게 겹치면 알린다', async () => {
		const other = text('two', '100 0 100 40');
		expect(await warn(text('one', '0 0 102 40') + other)).toEqual([]);
		expect(await warn(text('one', '0 0 103 40') + other)).toEqual(['overlap']);
		expect(await warn(text('one', '0 34 200 20') + other)).toEqual([]);
		expect(await warn(text('one', '0 33 200 20') + other)).toEqual(['overlap']);
		expect(await warn(text('one', '0 0 200 40') + '<p style="opacity: 0" data-box="0 0 200 40">숨은 글</p>')).toEqual([]);
	});

	it('값을 빼면 안에 있던 다른 글이 밖에 있으면 밀어냈다고 알린다. 원래 밖에 있던 글은 세지 않는다', async () => {
		const html = text('one', '0 0 90 20') + text('two', '0 690 90 40');
		const plain = Range.prototype.getClientRects;
		expect(await warn(html)).toEqual([]);
		vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
			const pushed = getComputedStyle(at('one')).translate === '0px 1px';
			return this.startContainer.parentElement?.id === 'two' && !pushed ? Object.assign([rect([0, 600, 90, 40])], { item: () => null }) : plain.call(this);
		});
		expect(await warn(html)).toEqual(['pushes']);
	});

	it('값을 덧씌우지 않은 요소에는 세지 않는다', async () => {
		expect(await warn(text('one', '-90 0 200 40') + text('two', '0 0 90 40'), [{ at: '/two', size: 30 }])).toEqual([]);
	});
});

describe('단 묶음', () => {
	const grid = (columns: string, inside: string, id = 'g') =>
		`<div id="${id}" data-box="100 100 1000 400" style="display: grid; grid-template-columns: ${columns}; column-gap: 40px; padding-left: 10px">${inside}</div>`;
	const two = '<p data-box="110 100 600 40">왼쪽</p><p data-box="750 100 340 40">오른쪽</p>';

	it('두 단의 폭과 사이의 가운데를 낸다. 고른 것이 없어도 첫 묶음을 낸다', async () => {
		const { columns } = open(grid('600px 340px', two));
		expect(await columns()).toEqual({
			place: { at: '1', tag: 'div', of: 1 }, own: null, box: { x: 100, y: 100, w: 1000, h: 400 }, split: 730,
			widths: [600, 340], base: [600, 340], pair: true, swapped: false
		});
	});

	it('단이 둘이 아니거나 좁은 묶음은 단으로 치지 않는다', async () => {
		for (const columns of ['600px', '200px 200px 200px', '39px 900px', 'none']) {
			expect(await open(grid(columns, two)).columns()).toBeNull();
			closeAll();
		}
		expect(await open(`<div style="display: grid; grid-template-columns: 200px 200px" data-box="0 0 479 90">${two}</div>`).columns()).toBeNull();
	});

	it('고른 요소를 품은 가장 가까운 묶음이 먼저다', async () => {
		const inner = grid('300px 200px', '<p id="in" data-box="0 0 9 9">안</p><p>밖</p>', 'inner');
		const { columns } = open(grid('500px 500px', '<b>가</b><b>나</b>') + grid('600px 340px', `${inner}<p id="out" data-box="0 0 9 9">곁</p>`, 'outer'));
		expect((await columns())?.widths).toEqual([500, 500]);
		expect((await columns({ at: '2/1/1', tag: 'p' }))?.widths).toEqual([300, 200]);
		expect((await columns({ at: '2/2', tag: 'p' }))?.widths).toEqual([600, 340]);
	});

	it('흐름에서 자리를 차지하고 보이는 자식이 정확히 둘일 때만 좌우를 바꿀 수 있다', async () => {
		const pair = async (extra: string) => {
			const result = await open(grid('600px 340px', two + extra)).columns();
			closeAll();
			return result?.pair;
		};
		expect(await pair('<i style="position: absolute">장식</i><i style="display: none">없음</i>')).toBe(true);
		expect(await pair('<p>셋째</p>')).toBe(false);
		expect(await pair('<p style="opacity: 0">자리는 차지한다</p>')).toBe(false);
		expect(await open(grid('600px 340px', '<p>하나</p><p style="opacity: 0">숨음</p>')).columns()).toMatchObject({ pair: false });
	});

	it('장면이 자식의 단을 정해 놓았으면 차례를 바꿔도 그대로라 좌우를 바꿀 수 없다', async () => {
		for (const [left, right] of [['1', '2'], ['1 / -1', 'auto'], ['auto', '1']] as const) {
			const { columns } = open(grid('600px 340px', `<p style="grid-column: ${left}">왼쪽</p><p style="grid-column: ${right}">오른쪽</p>`));
			expect((await columns())?.pair, `${left} | ${right}`).toBe(false);
			closeAll();
		}
	});

	it('비율과 좌우를 바꾼 묶음은 제 항목과 값을 뺀 폭을 함께 낸다', async () => {
		const { columns } = open(grid('600px 340px', two), {}, [{ at: '1/1', tag: 'p', size: 30 }, { at: '1', tag: 'div', of: 1, cols: [1, 2], swap: true }]);
		const plain = window.getComputedStyle.bind(window);
		vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
			const css = plain(element);
			// jsdom 은 단의 비율을 px 로 풀지 않는다
			if (css.gridTemplateColumns.includes('fr')) Object.defineProperty(css, 'gridTemplateColumns', { value: '320px 620px' });
			return css;
		});
		expect(await columns()).toMatchObject({ own: 1, widths: [320, 620], base: [600, 340], swapped: true, split: 450 });
	});
});

describe('잠깐 걸기', () => {
	const html = '<h1 id="a" data-box="0 0 90 40">하나</h1>';
	const props = { title: '하나' };

	it('목록을 바꿔 걸고 고른 요소의 상자를 답한다. null 이면 덱의 값으로 돌린다', async () => {
		const { pick, wear } = open(html, props, [{ at: '/title', size: 60 }]);
		expect(await wear([{ at: '/title', size: 50 }])).toEqual({ act: 'try', box: null });
		await pick(5, 5);
		expect(await wear([{ at: '/title', size: 70 }])).toEqual({ act: 'try', box: { x: 0, y: 0, w: 90, h: 40 } });
		expect(getComputedStyle(at('a')).fontSize).toBe('70px');
		// 걸어 둔 채로 고르면 own 은 건 목록의 차례다
		expect(await pick(5, 5)).toMatchObject({ own: 0, letters: { now: { size: 70 }, without: { size: 20 } } });
		await wear([]);
		expect(getComputedStyle(at('a')).fontSize).toBe('20px');
		await wear(null);
		expect(getComputedStyle(at('a')).fontSize).toBe('60px');
	});

	it('틀린 목록에는 답하지 않고 걸어 둔 값도 그대로다', async () => {
		const { wear } = open(html, props);
		await wear([{ at: '/title', size: 70 }]);
		for (const wrong of [[{ at: '/title' }], [{ at: 'x', size: 3 }], [{ at: '/title', size: 70 }, { at: '/title', size: 60 }]]) expect(await wear(wrong)).toBeNull();
		expect(getComputedStyle(at('a')).fontSize).toBe('70px');
	});

	it('글꼴을 다 읽은 뒤에 답하고, 그 사이 더 새 목록을 걸었거나 걷었으면 답하지 않는다', async () => {
		const { frame, tool, wear } = open(html, props);
		const waits: (() => void)[] = [];
		vi.spyOn(frame, 'settled').mockImplementation(() => new Promise<void>((resolve) => { waits.push(resolve); }));
		const answers = [wear([{ at: '/title', size: 50 }]), wear([{ at: '/title', size: 60 }]), wear([{ at: '/title', size: 70 }])];
		waits[0]?.();
		waits[1]?.();
		expect(await Promise.all(answers.slice(0, 2))).toEqual([null, null]);
		tool.close();
		waits[2]?.();
		expect(await answers[2]).toBeNull();
	});

	it('걷으면 표시도 감시도 스타일시트도 남지 않는다', async () => {
		const { frame, tool, pick, wear } = open(html, props);
		const before = frame.stage.outerHTML;
		const watch = vi.spyOn(MutationObserver.prototype, 'observe');
		const stop = vi.spyOn(MutationObserver.prototype, 'disconnect');
		await pick(5, 5);
		await wear([{ at: '/title', size: 50 }]);
		tool.close();
		expect(frame.stage.outerHTML).toBe(before);
		expect(document.adoptedStyleSheets).toHaveLength(0);
		// 값을 거는 층의 감시만 도구를 만든 뒤에 붙었고, 도구의 감시까지 둘을 끊는다
		expect([watch.mock.calls.length, stop.mock.calls.length]).toEqual([1, 2]);
	});
});
