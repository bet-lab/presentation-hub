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
	segments: ['a', 'b', 'c'].map((scene, i) => ({ scene, seed: i + 1, props: {}, enter: { kind: 'cut', ease: 'ease-in-out' }, continueFrom: null, morphCandidates: [] })),
	stops
});

const stop = (segment: number, progress: number, pageFrame: StopJson['pageFrame']): StopJson => ({ segment, progress, at: segment, pageFrame });

/** 쪽 틀을 읽은 결과를 견주기 쉬운 값으로: 쪽 번호와 출처 줄, 쪽 틀이 없으면 null */
const told = (frame: PageFrame | NoPageFrame): { page: number | null; source: string | null } | null =>
	frame instanceof NoPageFrame ? null : { page: frame.page?.value ?? null, source: frame.source instanceof NoSourceLine ? null : frame.source.text };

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
		for (const pageFrame of [{ page: null, source: null }, { page: 0, source: null }, { page: 1.5, source: null }, { page: '2', source: null }, { page: 2, source: '' }, { page: 2, source: '  ' }, { page: 2 }, 'on', undefined]) {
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
	/** 테마 뿌리의 그림자 트리에 든 쪽 틀 층 전부 */
	const layersOf = (root: HTMLElement): HTMLElement[] => [...(root.shadowRoot?.querySelectorAll<HTMLElement>('.ph-page-frame') ?? [])];
	const layerOf = (root: HTMLElement): HTMLElement | null => layersOf(root).at(0) ?? null;
	/** 쪽 틀 층 안의 줄 하나 */
	const lineOf = (root: HTMLElement, name: string): HTMLElement | null => layerOf(root)?.querySelector<HTMLElement>(`.${name}`) ?? null;

	it('번호가 없는 미리보기에서는 출처만 그린다', () => {
		const plan = readPlan(deck([stop(0, 0, { page: null, source: '출처 A' })]));
		if (plan instanceof PlanRejected) throw new Error(plan.detail.text);
		const root = themeRoot();
		const layer = createPageFrameLayer(root);
		layer.set(frameOf(1, '출처 A'));
		layer.set(plan.stops[0].pageFrame);
		expect(lineOf(root, 'ph-page-source')?.textContent).toBe('출처 A');
		expect(lineOf(root, 'ph-page-number')).toBeNull();
	});

	it('쪽 번호와 출처 줄을 테마 뿌리의 그림자 트리에, 장면이 그린 것을 보이는 slot 뒤에 둔 층 하나에 적는다', () => {
		const root = themeRoot();
		createPageFrameLayer(root).set(frameOf(12, '기상청, 2024'));
		const layer = layerOf(root);
		// 테마 뿌리의 자식은 장면이 그린 것뿐이다
		expect(root.children).toHaveLength(1);
		expect(root.textContent).toBe('장면');
		expect([...(root.shadowRoot?.children ?? [])].map((el) => el.localName)).toEqual(['slot', 'div']);
		expect(root.shadowRoot?.lastElementChild).toBe(layer);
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
		const number = lineOf(root, 'ph-page-number');
		const source = lineOf(root, 'ph-page-source');
		const read =(el: HTMLElement | null) => [el?.style.bottom, el?.style.textAlign, el?.style.fontSize, el?.style.color, el?.style.left, el?.style.right];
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
		expect(lineOf(root, 'ph-page-number')?.textContent).toBe('2');
		expect(lineOf(root, 'ph-page-source')).toBeNull();
	});

	it('쪽 틀이 없으면 테마 뿌리에 아무것도 붙이지 않고, 그려 둔 층은 걷는다', () => {
		const root = themeRoot();
		const layer = createPageFrameLayer(root);
		layer.set(new NoPageFrame());
		// 쪽 틀을 한 번도 그리지 않은 테마 뿌리는 그림자 뿌리도 없다
		expect(root.shadowRoot).toBeNull();
		expect(root.children).toHaveLength(1);
		layer.set(frameOf(1));
		expect(layerOf(root)).not.toBeNull();
		layer.set(new NoPageFrame());
		expect(layersOf(root)).toEqual([]);
		// 장면이 그린 것을 보이는 slot 은 남는다
		expect([...(root.shadowRoot?.children ?? [])].map((el) => el.localName)).toEqual(['slot']);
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
			expect(layersOf(root)).toHaveLength(1);
		}
		expect(lineOf(root, 'ph-page-number')?.textContent).toBe('5');
		expect(lineOf(root, 'ph-page-source')).toBeNull();
	});

	/** 지켜보던 쪽(MutationObserver)이 밀린 일을 마칠 때까지 기다린다 */
	const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

	it('장면이 제 자리를 어떻게 비우고 다시 그려도 층은 그대로 하나이고, 장면의 자리에 섞이지 않는다', async () => {
		const root = themeRoot();
		const layer = createPageFrameLayer(root);
		layer.set(frameOf(7, '가'));
		const first = layerOf(root);
		const section = (text: string): HTMLElement => {
			const el = document.createElement('section');
			el.textContent = text;
			return el;
		};
		/** 그려 둔 바로 그 층이 하나 그대로이고, 장면의 자리에는 장면이 둔 것만 있는지 본다 */
		const kept = (html: string): void => {
			expect(layersOf(root)).toHaveLength(1);
			expect(layersOf(root).at(0)).toBe(first);
			expect(root.shadowRoot?.lastElementChild).toBe(first);
			expect(root.innerHTML).toBe(html);
		};
		// 통째로 갈아 끼운다
		root.replaceChildren(section('다시 그린 장면'));
		kept('<section>다시 그린 장면</section>');
		// 글로 갈아 쓰고, 글을 이어 붙인다(이어 붙이기는 자리 안의 것을 모두 새로 만든다)
		root.innerHTML = '<section>글로 그린 장면</section>';
		kept('<section>글로 그린 장면</section>');
		root.innerHTML += '<aside>덧붙인 것</aside>';
		kept('<section>글로 그린 장면</section><aside>덧붙인 것</aside>');
		// 비워 두었다가 뒤늦게 다시 그린다
		root.replaceChildren();
		kept('');
		await settled();
		root.append(section('늦게 그린 장면'));
		kept('<section>늦게 그린 장면</section>');
		// 쪽 틀을 걷으면 어디에도 층이 남지 않는다
		layer.set(new NoPageFrame());
		expect(layersOf(root)).toEqual([]);
		expect(root.innerHTML).toBe('<section>늦게 그린 장면</section>');
	});

	it('층을 붙이고 바꾸고 걷는 일은 테마 뿌리의 자식을 건드리지 않는다. 제 자리를 지켜보는 장면이 볼 변화가 없다', async () => {
		const root = themeRoot();
		const seen: MutationRecord[] = [];
		const watcher = new MutationObserver((records) => seen.push(...records));
		watcher.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
		const layer = createPageFrameLayer(root);
		layer.set(frameOf(1, '가'));
		layer.set(frameOf(2, '나'));
		layer.set(frameOf(2));
		layer.set(new NoPageFrame());
		await settled();
		watcher.disconnect();
		expect(seen).toEqual([]);
	});

	const MODES: ShadowRootMode[] = ['open', 'closed'];

	it.each(MODES)('장면이 제 자리에 그림자 뿌리(%s)를 먼저 붙였으면 쪽 틀을 그리지 않고, 장면이 붙인 것을 그대로 둔다', (mode) => {
		const root = themeRoot();
		const own = root.attachShadow({ mode });
		own.append(document.createElement('slot'));
		const layer = createPageFrameLayer(root);
		expect(() => layer.set(frameOf(3, '가'))).not.toThrow();
		expect(() => layer.set(frameOf(4))).not.toThrow();
		expect([...own.children].map((el) => el.localName)).toEqual(['slot']);
		expect(root.innerHTML).toBe('<section>장면</section>');
		expect(() => layer.set(new NoPageFrame())).not.toThrow();
	});
});
