// 쪽 틀: 편 덱의 정지 자리에서 쪽 틀을 읽고, 프레임마다 구간에 붙이고, 테마 뿌리 안에 층으로 그린다.
// 덱 길이 화면이 구간마다 그리고 걷는 것은 segments.test.ts 가, 실제 테마로 놓이는 자리는 e2e 가 본다.
import { afterEach, describe, expect, it } from 'vitest';
import { PlanRejected } from './deck.model.ts';
import { readPlan, type ExpandedDeckJson } from './deck-plan.wire.ts';
import { PageNumber, SourceText } from './deck.values.ts';
import { readFrame } from './frame.wire.ts';
import { createPageFrameLayer } from './page-frame.client.ts';
import { InvalidValue, Mode, Progress } from './scene-input.values.ts';
import { frameSegments } from './segment.decide.ts';
import { NoPageFrame, NoSourceLine, PageFrame } from './segment.model.ts';

type StopJson = ExpandedDeckJson['stops'][number];

/** 시험이 지은 값이 값 클래스가 받는 값이 아니면 시험의 결함이다 */
const must = <T>(value: T | InvalidValue): T => {
	if (value instanceof InvalidValue) throw new Error('시험의 값이 맞지 않다');
	return value;
};

/** 쪽 번호 page 와 출처 줄 source(없으면 null)의 쪽 틀 */
const frameOf = (page: number, source: string | null = null): PageFrame =>
	new PageFrame(must(PageNumber.parse(page)), source === null ? new NoSourceLine() : must(SourceText.parse(source)));

/** 구간 셋(장면 a·b·c)에 정지 자리 stops 를 둔 편 덱 */
const deck = (stops: StopJson[]): ExpandedDeckJson => ({
	canvas: { w: 1280, h: 720 },
	theme: 'default',
	segments: ['a', 'b', 'c'].map((scene, i) => ({ scene, seed: i + 1, props: {}, enter: { kind: 'cut', ease: 'ease-in-out' }, continueFrom: null })),
	stops
});

const stop = (segment: number, progress: number, pageFrame: StopJson['pageFrame']): StopJson => ({ segment, progress, at: segment, pageFrame });

/** 쪽 틀을 읽은 결과를 견주기 쉬운 값으로: 쪽 번호와 출처 줄, 쪽 틀이 없으면 null */
const told = (frame: PageFrame | NoPageFrame): { page: number; source: string | null } | null =>
	frame instanceof NoPageFrame ? null : { page: frame.page.value, source: frame.source instanceof NoSourceLine ? null : frame.source.text };

describe('편 덱에서 쪽 틀 읽기', () => {
	it('정지 자리마다 쪽 번호와 출처 줄을 읽고, null 은 쪽 틀이 없는 자리로 읽는다', () => {
		const plan = readPlan(
			deck([stop(0, 0, { page: 1, source: '기상청, 2024' }), stop(0, 1, { page: 1, source: '기상청, 2024' }), stop(1, 0, null), stop(2, 0, { page: 3, source: null })])
		);
		if (plan instanceof PlanRejected) throw new Error(plan.detail.text);
		expect(plan.stops.map((s) => told(s.pageFrame))).toEqual([
			{ page: 1, source: '기상청, 2024' },
			{ page: 1, source: '기상청, 2024' },
			null,
			{ page: 3, source: null }
		]);
	});

	it('쪽 번호가 1 이상의 정수가 아니거나 출처 줄이 빈 글이면 그 칸을 적어 거절한다', () => {
		const rejected = (pageFrame: unknown): string => {
			// 덱을 편 쪽과 판이 어긋난 값이 창 사이 메시지로 닿은 것처럼 글로 옮겨 넣는다(undefined 는 열쇠가 빠진다)
			const bad: StopJson = JSON.parse(JSON.stringify({ ...stop(1, 0, null), pageFrame }));
			const plan = readPlan(deck([stop(0, 0, null), bad]));
			return plan instanceof PlanRejected ? plan.detail.text : '받았다';
		};
		for (const pageFrame of [{ page: 0, source: null }, { page: 1.5, source: null }, { page: '2', source: null }, { page: 2, source: '' }, { page: 2, source: '  ' }, { page: 2 }, 'on', undefined]) {
			expect(rejected(pageFrame), JSON.stringify(pageFrame)).toBe('펴 놓은 덱의 값이 맞지 않다: stops.1.pageFrame');
		}
	});
});

describe('프레임의 구간마다 쪽 틀', () => {
	const plan = (() => {
		const read = readPlan(deck([stop(0, 0, { page: 1, source: '가' }), stop(1, 0, null), stop(1, 1, null), stop(2, 0, { page: 3, source: null })]));
		if (read instanceof PlanRejected) throw new Error(read.detail.text);
		return read;
	})();
	const draws = (json: Parameters<typeof readFrame>[0]) => {
		const frame = must(readFrame(json));
		return frameSegments(plan, frame, must(Progress.parse(0)), (_ease, t) => t, Mode.present()).map((d) => [d.segment.index.value, told(d.pageFrame)]);
	};

	it('지금 구간과 미리 띄운 앞뒤 구간이 저마다 제 쪽 틀을 갖는다', () => {
		expect(draws({ stop: 1, t: 1, time: 1, transition: null })).toEqual([
			[0, { page: 1, source: '가' }],
			[1, null],
			[2, { page: 3, source: null }]
		]);
	});

	it('전환 중에는 나가는 구간과 들어오는 구간이 저마다 제 쪽 틀을 갖는다', () => {
		expect(draws({ stop: 3, t: 0.5, time: 2, transition: { from: 0, t: 0.5 } })).toEqual([
			[0, { page: 1, source: '가' }],
			[1, null],
			[2, { page: 3, source: null }]
		]);
	});
});

describe('쪽 틀 층', () => {
	afterEach(() => document.body.replaceChildren());

	/** 장면이 그린 것 하나가 든 테마 뿌리 */
	const themeRoot = (): HTMLElement => {
		const root = document.createElement('div');
		root.className = 'ph-theme';
		const scene = document.createElement('section');
		scene.textContent = '장면';
		root.append(scene);
		document.body.append(root);
		return root;
	};
	const layerOf = (root: HTMLElement): HTMLElement | null => root.querySelector<HTMLElement>(':scope > .ph-page-frame');

	it('쪽 번호와 출처 줄을 테마 뿌리 안, 장면이 그린 것 뒤에 둔 층 하나에 적는다', () => {
		const root = themeRoot();
		createPageFrameLayer(root).set(frameOf(12, '기상청, 2024'));
		const layer = layerOf(root);
		expect(root.children).toHaveLength(2);
		expect(root.lastElementChild).toBe(layer);
		expect(layer?.querySelector('.ph-page-number')?.textContent).toBe('12');
		expect(layer?.querySelector('.ph-page-source')?.textContent).toBe('기상청, 2024');
		// 장면 위에 겹치고 장면의 조작을 가로채지 않는다
		expect(layer?.style.position).toBe('absolute');
		expect(layer?.style.zIndex).toBe('2147483647');
		expect(layer?.style.pointerEvents).toBe('none');
	});

	it('자리와 글자는 테마 계약의 쪽 번호 넷과 출처 줄 넷, 좌우 바깥 여백을 읽는다', () => {
		const root = themeRoot();
		createPageFrameLayer(root).set(frameOf(3, '출처'));
		const number = root.querySelector<HTMLElement>('.ph-page-number');
		const source = root.querySelector<HTMLElement>('.ph-page-source');
		const read = (el: HTMLElement | null) => [el?.style.bottom, el?.style.textAlign, el?.style.fontSize, el?.style.color, el?.style.left, el?.style.right];
		expect(read(number)).toEqual([
			'var(--layout-page-number-bottom, 24px)',
			'var(--layout-page-number-align, end)',
			'var(--layout-page-number-font-size, 16px)',
			'var(--layout-page-number-color, currentColor)',
			'var(--layout-margin-left, 80px)',
			'var(--layout-margin-right, 80px)'
		]);
		expect(read(source)).toEqual([
			'var(--layout-source-bottom, 24px)',
			'var(--layout-source-align, start)',
			'var(--layout-source-font-size, 16px)',
			'var(--layout-source-color, currentColor)',
			'var(--layout-margin-left, 80px)',
			'var(--layout-margin-right, 80px)'
		]);
	});

	it('출처 줄이 없는 쪽 틀은 쪽 번호 줄만 둔다', () => {
		const root = themeRoot();
		createPageFrameLayer(root).set(frameOf(2));
		expect(root.querySelector('.ph-page-number')?.textContent).toBe('2');
		expect(root.querySelector('.ph-page-source')).toBeNull();
	});

	it('쪽 틀이 없으면 층을 두지 않고, 그려 둔 층은 걷는다', () => {
		const root = themeRoot();
		const layer = createPageFrameLayer(root);
		layer.set(new NoPageFrame());
		expect(root.children).toHaveLength(1);
		layer.set(frameOf(1));
		expect(layerOf(root)).not.toBeNull();
		layer.set(new NoPageFrame());
		expect(root.children).toHaveLength(1);
		expect(root.textContent).toBe('장면');
	});

	it('같은 쪽 틀을 다시 맞추면 그려 둔 층을 그대로 두고, 달라지면 새로 그린다', () => {
		const root = themeRoot();
		const layer = createPageFrameLayer(root);
		layer.set(frameOf(4, '가'));
		const first = layerOf(root);
		layer.set(frameOf(4, '가'));
		expect(layerOf(root)).toBe(first);
		for (const next of [frameOf(5, '가'), frameOf(5, '나'), frameOf(5)]) {
			const before = layerOf(root);
			layer.set(next);
			expect(layerOf(root)).not.toBe(before);
			expect(root.querySelectorAll('.ph-page-frame')).toHaveLength(1);
		}
		expect(root.querySelector('.ph-page-number')?.textContent).toBe('5');
		expect(root.querySelector('.ph-page-source')).toBeNull();
	});

	/** 테마 뿌리의 자식이 바뀐 것을 지켜보던 쪽이 일을 마칠 때까지 기다린다 */
	const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
	/** 장면이 제 자리를 통째로 비우고 다시 그린다 */
	const redraw = (root: HTMLElement, text: string): void => {
		const redrawn = document.createElement('section');
		redrawn.textContent = text;
		root.replaceChildren(redrawn);
	};

	it('장면이 테마 뿌리를 비워 층이 떨어지면, 쪽 틀을 다시 맞추지 않아도 그려 둔 층을 장면 뒤에 다시 붙인다', async () => {
		const root = themeRoot();
		const layer = createPageFrameLayer(root);
		layer.set(frameOf(7, '가'));
		const first = layerOf(root);
		redraw(root, '다시 그린 장면');
		expect(layerOf(root)).toBeNull();
		await settled();
		expect(layerOf(root)).toBe(first);
		expect(root.lastElementChild).toBe(first);
		expect(root.textContent).toBe('다시 그린 장면가7');
		// 몇 번을 비워도 층은 하나다
		redraw(root, '또 그린 장면');
		redraw(root, '끝으로 그린 장면');
		await settled();
		expect(root.querySelectorAll('.ph-page-frame')).toHaveLength(1);
		expect(root.lastElementChild).toBe(first);
	});

	it('층이 떨어진 사이에 같은 쪽 틀을 맞추면 그 자리에서 바로 다시 붙인다', () => {
		const root = themeRoot();
		const layer = createPageFrameLayer(root);
		layer.set(frameOf(7, '가'));
		const first = layerOf(root);
		redraw(root, '다시 그린 장면');
		layer.set(frameOf(7, '가'));
		expect(layerOf(root)).toBe(first);
		expect(root.lastElementChild).toBe(first);
	});

	it('쪽 틀을 걷은 뒤와 층을 치운 뒤에는 장면이 자리를 비워도 층을 다시 붙이지 않는다', async () => {
		const root = themeRoot();
		const layer = createPageFrameLayer(root);
		layer.set(frameOf(7, '가'));
		layer.set(new NoPageFrame());
		redraw(root, '쪽 틀 없이 그린 장면');
		await settled();
		expect(root.textContent).toBe('쪽 틀 없이 그린 장면');

		layer.set(frameOf(8));
		layer.remove();
		expect(layerOf(root)).toBeNull();
		redraw(root, '치운 뒤에 그린 장면');
		await settled();
		expect(root.textContent).toBe('치운 뒤에 그린 장면');
	});
});
