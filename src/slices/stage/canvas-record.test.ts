import { afterEach, expect, it, vi } from 'vitest';
import { opaque, recordCanvases } from './canvas-record.client.ts';

// 적은 것을 다시 그려 물체를 찾는 일은 실제 브라우저의 시험(tests/e2e/request-objects.spec.ts)이 본다.

const own = HTMLCanvasElement.prototype.getContext;
afterEach(() => {
	HTMLCanvasElement.prototype.getContext = own;
	vi.unstubAllGlobals();
});

it('앞의 그림을 다 가리는 칠만 불투명하다. filter 가 없는 브라우저에서도 가린다', () => {
	const paint = (more: object): CanvasRenderingContext2D =>
		Object.assign(Object.create(null), { globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '#ffffff', ...more });
	expect([{}, { filter: 'none' }].map((more) => opaque(paint(more)))).toEqual([true, true]);
	expect([
		{ filter: 'opacity(0%)' }, { globalAlpha: 0.5 }, { globalCompositeOperation: 'destination-over' }, { fillStyle: 'rgba(0, 0, 0, 0.5)' }, { fillStyle: {} }
	].map((more) => opaque(paint(more)))).toEqual([false, false, false, false, false]);
});

it('마친 기록을 다시 멈춰도 그사이 시작한 기록은 이어지고, 모두 멈추면 브라우저의 getContext 가 돌아온다', () => {
	for (const name of ['CanvasRenderingContext2D', 'WebGLRenderingContext', 'WebGL2RenderingContext']) vi.stubGlobal(name, function () {});
	const browser = () => ({});
	Reflect.set(HTMLCanvasElement.prototype, 'getContext', browser);
	const first = recordCanvases(document.body);
	first.stop();
	const second = recordCanvases(document.body);
	first.stop();
	const canvas = document.createElement('canvas');
	canvas.getContext('webgl');
	expect(second.drawing(canvas)).toBe('fades');
	second.stop();
	expect(HTMLCanvasElement.prototype.getContext).toBe(browser);
});
