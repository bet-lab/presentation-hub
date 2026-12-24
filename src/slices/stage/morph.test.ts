import type { SceneAnchor } from '@presentation-hub/scene-kit/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LogicalCanvas } from './canvas.values.ts';
import { AnchorName, Fraction, ThemeName } from './deck.values.ts';
import { composeMorph } from './morph.client.ts';
import { enteringOpacity } from './morph.decide.ts';
import { MorphRect, MorphTitle } from './morph.values.ts';
import { createStageFrame } from './mount.client.ts';
import { SegmentOverlay } from './overlay.model.ts';
import type { Placed } from './place.client.ts';
import { InvalidValue } from './scene-input.values.ts';
import { Hidden } from './segment.model.ts';

function names(...raw: string[]): AnchorName[] {
	return raw.map((text) => {
		const result = AnchorName.parse(text);
		if (result instanceof InvalidValue) throw new Error('빈 이름');
		return result;
	});
}

const half = Fraction.one().through(0, 2);
const view = { innerWidth: 640, innerHeight: 500, devicePixelRatio: 2 };

const canvasOf = (height: number): LogicalCanvas => {
	const canvas = LogicalCanvas.parse(1280, height);
	if (!(canvas instanceof LogicalCanvas)) throw new Error('캔버스 크기');
	return canvas;
};

function scene(collectAnchor?: (name: string) => SceneAnchor | null, made = 720): Placed {
	const canvas = canvasOf(720);
	const frame = createStageFrame({
		root: document.body, view, canvas, scene: canvasOf(made), theme: ThemeName.fallback(), overlay: SegmentOverlay.none()
	});
	// 창 맞춤과 바깥 요소의 배율까지 합친 화면 좌표
	frame.stage.getBoundingClientRect = () => new DOMRect(10, 70, 320, 360);
	return { frame, mounted: { collectAnchor, update() {}, destroy() {} }, links: [] };
}

function heading(placed: Placed, name: string, text: string, bounds = new DOMRect(15, 100, 90, 40)): HTMLElement {
	const title = document.createElement('h2');
	title.textContent = text;
	title.dataset.anchor = name;
	title.getBoundingClientRect = () => bounds;
	placed.frame.target.append(title);
	return title;
}

function layer(): HTMLElement {
	const element = document.querySelector('.ph-morph');
	if (!(element instanceof HTMLElement)) throw new Error('모핑층이 없다');
	return element;
}

const scale = vi.fn();
beforeEach(() => {
	// jsdom은 가상 요소와 그리기 버퍼가 없다.
	const computed = window.getComputedStyle;
	vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
		pseudo ? document.createElement('div').style : computed(element));
	vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2);
	const create = document.createElement.bind(document);
	vi.spyOn(document, 'createElement').mockImplementation((tag) => {
		const node = create(tag);
		if (node instanceof HTMLCanvasElement) Object.defineProperty(node, 'getContext', { value: () => ({ scale }) });
		return node;
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	scale.mockClear();
	document.body.replaceChildren();
});

it('사각형의 양끝과 중간을 보간한다. 크기와 좌표 모두 유한해야 한다', () => {
	const first = MorphRect.parse(-10, 15, 10, 20);
	const last = MorphRect.parse(30, 35, 20, 40);
	if (first instanceof InvalidValue || last instanceof InvalidValue) throw new Error('사각형');
	expect(first.toward(last, Fraction.zero())).toEqual(first);
	expect(first.toward(last, Fraction.one())).toEqual(last);
	expect(first.toward(last, half)).toEqual(MorphRect.parse(10, 25, 15, 30));
	expect(MorphRect.parse(NaN, 1, 1, 1)).toBeInstanceOf(InvalidValue);
	expect(MorphRect.parse(0, 0, Infinity, 1)).toBeInstanceOf(InvalidValue);
	expect(MorphRect.parse(0, 0, 1, 0)).toBeInstanceOf(InvalidValue);
});

it('문장이 다른 두 제목에서만 도착 제목을 먼저 드러낸다', () => {
	const old = MorphTitle.read('오늘의 기온');
	const fresh = MorphTitle.read('내일의 기온');
	expect(enteringOpacity(old, fresh, half).value).toBe(0.875);
	expect(enteringOpacity(old, fresh, Fraction.zero()).value).toBe(0);
	expect(enteringOpacity(old, fresh, Fraction.one()).value).toBe(1);
	expect(enteringOpacity(old, MorphTitle.read('오늘의\n  기온'), half)).toBe(half);
	expect(enteringOpacity(old, null, half)).toBe(half);
	expect(enteringOpacity(null, null, half)).toBe(half);
});

it('무대가 숨긴 장면도 수집하고 원점과 두 축의 배율을 되돌린다. 복제본에 id·입력·움직임을 옮기지 않는다', () => {
	const a = scene();
	const b = scene();
	b.frame.setVisibility(new Hidden());
	const name = '앞"뒤]';
	const first = heading(a, name, '여름');
	first.style.cssText = 'opacity: .7 !important; transition: opacity .2s; animation: fade 3s';
	first.id = 'source';
	const child = document.createElement('a');
	child.setAttribute('href', '#move');
	child.setAttribute('onclick', 'go()');
	child.id = 'link';
	child.textContent = ' 기온';
	first.append(child);
	const last = heading(b, name, '겨울', new DOMRect(110, 120, 45, 80));
	const original = first.outerHTML;
	const result = composeMorph(a, b, names(name));
	expect(result.matched).toEqual([name]);
	expect(result.excluded).toEqual([]);
	expect(layer().hasAttribute('inert')).toBe(true);
	expect(layer().querySelector('[id],[data-anchor],[onclick],[href]')).toBeNull();
	expect(layer().querySelector('h2')?.style.animation).toBe('none');
	expect(first.style.opacity).toBe('0');
	expect(last.style.opacity).toBe('0');
	result.draw(half);
	const middle = layer().innerHTML;
	const [from, to] = layer().querySelectorAll<HTMLElement>('[data-morph-anchor]');
	expect(from.style.transform).toBe('translate(210px, 80px) scale(0.75, 1.5)');
	expect(to.style.transform).toBe('translate(210px, 80px) scale(1.5, 0.75)');
	expect(from.style.opacity).toBe('0.125');
	expect(to.style.opacity).toBe('0.875');
	last.textContent = '다음';
	result.draw(Fraction.one());
	result.draw(half);
	expect(layer().innerHTML).toBe(middle);
	result.close();
	result.close();
	expect(first.outerHTML).toBe(original);
	expect(last.getAttribute('style')).toBeNull();
	expect(document.querySelector('.ph-morph')).toBeNull();
});

it('미표시·화면 밖·중복·복제할 수 없는 그림과 누락은 그 이름만 뺀다. 남는 짝이 없으면 층도 없다', () => {
	const a = scene();
	const b = scene();
	const keys = names('duplicate', 'hidden', 'outside', 'video', 'absent');
	for (const key of keys) heading(a, key.text, '앞');
	heading(b, 'duplicate', '뒤');
	heading(b, 'duplicate', '뒤');
	const parent = document.createElement('div');
	parent.style.opacity = '0';
	parent.append(heading(b, 'hidden', '뒤'));
	b.frame.target.append(parent);
	heading(b, 'outside', '뒤', new DOMRect(-40, 70, 50, 20));
	heading(b, 'video', '뒤').append(document.createElement('video'));
	const result = composeMorph(a, b, keys);
	expect(result.matched).toEqual([]);
	expect(result.excluded.map(({ name }) => name)).toEqual(keys.map(({ text }) => text));
	for (const item of result.excluded) expect(item.reason).toContain('뒤 장면');
	expect(a.frame.target.querySelector('[inert]')).toBeNull();
	expect(document.querySelector('.ph-morph')).toBeNull();
	result.draw(half);
	result.close();
});

it('명령형 장면은 모두 그린 뒤에만 가린다. 한쪽 가리기와 복구가 실패해도 다른 짝과 원본을 지킨다', () => {
	const events: string[] = [];
	const rect = { x: 0, y: 10, width: 80, height: 40 };
	const side = (label: string): Placed => scene((name) => {
		if (name === 'missing' && label === 'b') return null;
		if (name === 'error' && label === 'a') throw new Error('수집 오류');
		return {
			rect: name === 'empty' ? { ...rect, width: 0 } : rect,
			draw() {
				if (name === 'broken') throw new Error('그림 오류');
				events.push(`그림 ${label} ${name}`);
			},
			hide() {
				if (name === 'fail' && label === 'b') throw new Error('가리기 오류');
				events.push(`가림 ${label} ${name}`);
				return () => {
					events.push(`복구 ${label} ${name}`);
					if (label === 'a' && name !== 'fine') throw new Error('복구 오류');
				};
			}
		};
	});
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	const a = side('a');
	const b = side('b');
	heading(a, 'both', '중복');
	const result = composeMorph(a, b, names('fail', 'keep', 'missing', 'broken', 'error', 'empty', 'both', 'fine'));
	expect(result.matched).toEqual(['keep', 'fine']);
	expect(result.excluded.map((skip) => skip.name).sort()).toEqual(['both', 'broken', 'empty', 'error', 'fail', 'missing']);
	expect(events.slice(events.findIndex((s) => s.startsWith('가림')))).toEqual([
		'가림 a fail', '복구 a fail', '가림 a keep', '가림 b keep', '가림 a fine', '가림 b fine'
	]);
	const buffers = [...layer().querySelectorAll('canvas')];
	expect(buffers.map((c) => [c.width, c.height])).toEqual(Array(4).fill([40, 40]));
	expect(scale).toHaveBeenCalledWith(0.5, 1);
	const before = events.slice();
	rect.x = 150;
	result.draw(half);
	result.draw(half);
	expect(events).toEqual(before);
	expect(layer().querySelector<HTMLElement>('[data-morph-side="entering"]')?.style.transform).toContain('translate(0px, 10px)');
	result.close();
	result.close();
	expect(events.slice(before.length)).toEqual(['복구 a keep', '복구 b keep', '복구 a fine', '복구 b fine']);
	expect(log).toHaveBeenCalledTimes(2);
	expect(buffers.every((canvas) => canvas.width === 0)).toBe(true);
});

it('DOM과 명령형을 한 짝으로 쓸 수 있다. 무대 자체가 숨긴 장면은 받고 장면이 스스로 감춘 그림은 뺀다', () => {
	const a = scene();
	const restore = vi.fn();
	const hide = vi.fn(() => restore);
	const b = scene(() => ({ rect: { x: 100, y: 10, width: 80, height: 40 }, draw() {}, hide }));
	b.frame.setVisibility(new Hidden());
	const source = heading(a, 'panel', '앞');
	const first = composeMorph(a, b, names('panel'));
	first.draw(half);
	expect(layer().querySelector('canvas')?.parentElement?.style.opacity).toBe('0.5');
	first.close();
	expect(restore).toHaveBeenCalledOnce();
	b.frame.target.style.opacity = '0';
	const second = composeMorph(a, b, names('panel'));
	expect(second.matched).toEqual([]);
	expect(second.excluded[0].reason).toContain('보이지 않는다');
	expect(hide).toHaveBeenCalledOnce();
	expect(source.style.opacity).toBe('');
	second.close();
});

it('줄여 놓은 장면이 제 좌표로 답한 사각형은 무대의 자리로 옮기고, 그림은 장면의 크기로 그린다', () => {
	const drawn = { rect: { x: 100, y: 10, width: 80, height: 40 }, draw: vi.fn(), hide: () => () => {} };
	const [a, b] = [scene(() => drawn, 800), scene(() => drawn, 800)];
	const result = composeMorph(a, b, names('panel'));
	result.draw(half);
	const box = layer().querySelector<HTMLElement>('canvas')?.parentElement;
	// 16:9 무대의 16:10 장면은 0.9 배로 줄어 왼쪽에서 64px 떨어진 자리에 놓인다
	expect(box?.style.transform).toContain('translate(154px, 9px)');
	expect([box?.style.width, box?.style.height]).toEqual(['72px', '36px']);
	// 무대 1px 이 화면에서 0.25 × 0.5 CSS px, 화면 배율은 2 다. 버퍼는 72 × 36 의 자리에 맞고 장면은 80 × 40 을 그린다
	expect(scale).toHaveBeenLastCalledWith(36 / 80, 36 / 40);
	result.close();
});

it('합성층을 올리지 못하면 확정한 모든 짝의 가림을 되돌리고 한 번씩만 제외한다', () => {
	const a = scene();
	const b = scene();
	const first = heading(a, 'one', '하나');
	const last = heading(b, 'one', '둘');
	heading(a, 'two', '셋');
	heading(b, 'two', '넷');
	vi.spyOn(document.body, 'append').mockImplementationOnce(() => { throw new Error('붙이지 못했다'); });
	const result = composeMorph(a, b, names('one', 'two'));
	expect(result.matched).toEqual([]);
	expect(result.excluded.map(({ name }) => name)).toEqual(['one', 'two']);
	expect(first.getAttribute('style')).toBeNull();
	expect(last.getAttribute('style')).toBeNull();
	expect(document.querySelector('[inert], .ph-morph')).toBeNull();
	result.close();
});

it('0과 1은 실제 원본을 보이고 중간으로 돌아와도 그림을 다시 수집하지 않는다', () => {
	let visible = true;
	let drawn = 0;
	const a = scene(() => ({
		rect: { x: 80, y: 100, width: 83, height: 67 },
		draw() { drawn += 1; },
		hide() {
			visible = false;
			return () => { visible = true; };
		}
	}));
	const b = scene();
	const target = heading(b, 'photo', '사진');
	const result = composeMorph(a, b, names('photo'));
	for (const u of [Fraction.zero(), half, Fraction.one(), half, Fraction.zero()]) {
		result.draw(u);
		const original = u.value !== 0.5;
		expect(layer().style.opacity === '0').toBe(original);
		if (u.value !== 1) expect(visible).toBe(original);
		if (u.value !== 0) expect(target.style.opacity === '').toBe(original);
		expect(drawn).toBe(1);
	}
	result.close();
	expect(visible).toBe(true);
	expect(target.getAttribute('style')).toBeNull();
});

it('목록의 시작·역순·항목별 번호는 남기되 식별자·초점·이벤트 속성은 복제하지 않는다', () => {
	const a = scene();
	const b = scene();
	const source = heading(a, 'list', '');
	source.innerHTML = '<ol id="days" start="7" reversed tabindex="0"><li value="5" onclick="go()">목</li><li>수</li></ol>';
	const original = source.outerHTML;
	heading(b, 'list', '뒤');
	const result = composeMorph(a, b, names('list'));
	expect(result.matched).toEqual(['list']);
	result.draw(half);
	const list = layer().querySelector('ol');
	expect(list?.start).toBe(7);
	expect(list?.reversed).toBe(true);
	expect(list?.querySelector('li')?.value).toBe(5);
	expect(list?.querySelectorAll('li')[1].hasAttribute('value')).toBe(false);
	expect(layer().querySelector('[id],[tabindex],[onclick]')).toBeNull();
	result.close();
	expect(source.outerHTML).toBe(original);
});

it('복제할 수 없는 그림과 초점이 남은 원본을 그대로 두고 다른 짝만 옮긴다', () => {
	const a = scene();
	const b = scene();
	const skipped = ['input', 'script', 'video', 'focus', 'blend'];
	for (const key of [...skipped, 'plain']) {
		const source = heading(a, key, '앞');
		heading(b, key, '뒤');
		if (key === 'focus') {
			source.tabIndex = 0;
			source.focus();
		} else if (key === 'blend') source.style.mixBlendMode = 'multiply';
		else if (key !== 'plain') source.append(document.createElement(key));
	}
	const focused = document.activeElement;
	const original = a.frame.target.innerHTML;
	const result = composeMorph(a, b, names(...skipped, 'plain'));
	expect(result.matched).toEqual(['plain']);
	expect(result.excluded.map(({ name }) => name)).toEqual(skipped);
	expect(result.excluded.every(({ reason }) => reason.includes('앞 장면'))).toBe(true);
	result.draw(half);
	expect(layer().querySelector('input,script,video,[tabindex]')).toBeNull();
	expect(document.activeElement).toBe(focused);
	expect(a.frame.target.querySelectorAll('[inert]')).toHaveLength(1);
	result.close();
	expect(document.activeElement).toBe(focused);
	expect(a.frame.target.innerHTML).toBe(original);
});
