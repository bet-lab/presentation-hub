import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeView, openView } from './view-harness.client.ts';

// 발표자 보기의 확대. 미리보기의 틀은 640×360 으로 보고(덱 캔버스는 1280×720), 화면의 1px 이 캔버스의 2px 이다.

type View = ReturnType<typeof openView>;
const control = (v: View): HTMLButtonElement => v.q('.ph-presenter-zoom');
const layer = (v: View): HTMLElement => v.q('.ph-zoom-layer');
const box = (v: View): HTMLElement => v.q('.ph-zoom-box');
const pointer = (on: EventTarget, type: string, x: number, y: number): boolean => on.dispatchEvent(new PointerEvent(type, {
	bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y
}));
const drag = (v: View, from: readonly [number, number], to: readonly [number, number]): void => {
	pointer(layer(v), 'pointerdown', ...from);
	pointer(document, 'pointermove', ...to);
	pointer(document, 'pointerup', ...to);
};
const open = (state: Parameters<View['state']>[0] = { at: 1 }): View => {
	const v = openView();
	v.state(state);
	return v;
};
const MIDDLE = { x: 320, y: 180, w: 640, h: 360 };

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 360));
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('발표자 보기의 확대', () => {
	it('Z 나 단추로 고르기 시작하고, 미리보기를 누르면 그 자리를 두 배로 확대하라고 보낸다', () => {
		const v = open();
		v.key('KeyZ');
		expect([layer(v).dataset.mode, control(v).textContent, v.sent]).toEqual(['pick', '확대 취소', [['aim', 1]]]);
		drag(v, [320, 180], [320, 180]);
		expect(v.sent).toEqual([['aim', 1], ['zoom', 1]]);
		expect(v.zooms).toEqual([MIDDLE]);
		// 확대했는지는 발표 화면의 답으로만 그린다
		expect(control(v).textContent).toBe('확대');
		v.state({ at: 1, zoom: MIDDLE });
		expect(control(v).textContent).toBe('200% 원래 크기');
		expect([box(v).hidden, box(v).style.left, box(v).style.top, box(v).style.width, box(v).style.height]).toEqual([false, '25%', '25%', '50%', '50%']);
	});

	it('끌어 두른 네모를 캔버스의 좌표로 보낸다', () => {
		const v = open();
		control(v).click();
		drag(v, [400, 100], [300, 40]);
		expect(v.zooms).toEqual([{ x: 600, y: 80, w: 200, h: 120 }]);
	});

	it('확대한 동안 끌면 영역을 옮긴다. 끄는 동안에는 묶어 보내고 마지막 자리는 꼭 보낸다', () => {
		const v = open({ at: 1, zoom: MIDDLE });
		pointer(layer(v), 'pointerdown', 320, 180);
		for (let x = 325; x <= 360; x += 5) pointer(document, 'pointermove', x, 180);
		expect(v.zooms).toEqual([]);
		expect(box(v).style.left).toBe('31.25%');
		vi.advanceTimersByTime(50);
		expect(v.zooms).toEqual([{ ...MIDDLE, x: 400 }]);
		// 늦은 답이 끄는 틀을 되돌리지 않는다
		v.state({ at: 1, zoom: MIDDLE });
		expect(box(v).style.left).toBe('31.25%');
		pointer(document, 'pointerup', 700, 180);
		pointer(document, 'pointermove', 900, 180);
		vi.advanceTimersByTime(500);
		expect(v.zooms).toHaveLength(2);
	});

	it('끄는 동안 청중 화면이 원래 크기로 돌아가면 끌던 것과 보내려던 영역을 버린다', () => {
		const v = open({ at: 1, zoom: MIDDLE });
		pointer(layer(v), 'pointerdown', 320, 180);
		pointer(document, 'pointermove', 340, 180);
		v.state({ at: 1 });
		expect([box(v).hidden, layer(v).dataset.mode]).toEqual([true, '']);
		vi.advanceTimersByTime(500);
		pointer(document, 'pointermove', 360, 180);
		pointer(document, 'pointerup', 360, 180);
		vi.advanceTimersByTime(500);
		expect(v.sent).toEqual([]);
	});

	it('네모를 끄는 동안 다른 창이 확대하거나 차례가 바뀌면 누른 것과 틀을 함께 버린다. 되돌아온 뒤에 떼도 보내지 않는다', () => {
		const ends: Record<string, Parameters<View['state']>[0][]> = {
			'다른 창의 확대': [{ at: 1, zoomTurn: 5, zoom: MIDDLE }],
			'다른 창의 확대와 복귀': [{ at: 1, zoomTurn: 5, zoom: MIDDLE }, { at: 1, zoomTurn: 6 }],
			'차례를 모르는 발표 화면의 확대와 복귀': [{ at: 1, zoom: MIDDLE }, { at: 1 }],
			'요청 도구': [{ at: 1, zoomTurn: 5 }],
			'가렸다가 걷음': [{ at: 1, zoomTurn: 5, cover: 'black' }, { at: 1, zoomTurn: 6 }]
		};
		for (const [name, states] of Object.entries(ends)) {
			const v = open(name.startsWith('차례를 모르는') ? { at: 1 } : { at: 1, zoomTurn: 4 });
			v.key('KeyZ');
			pointer(layer(v), 'pointerdown', 100, 100);
			pointer(document, 'pointermove', 200, 160);
			for (const state of states) v.state(state);
			const zoom = states.at(-1)?.zoom;
			expect([name, layer(v).dataset.mode, box(v).hidden, box(v).style.left]).toEqual([name, zoom ? 'move' : '', !zoom, zoom ? '25%' : box(v).style.left]);
			pointer(document, 'pointermove', 220, 160);
			pointer(document, 'pointerup', 220, 160);
			vi.advanceTimersByTime(3000);
			expect([name, v.sent]).toEqual([name, [['aim', 1]]]);
			closeView();
		}
	});

	it('끌어 옮기는 동안 다른 창이 되돌렸다가 새로 확대한 것만 보여도 앞 영역을 옮기던 것을 버린다', () => {
		const v = open({ at: 1, zoomTurn: 4, zoom: MIDDLE });
		pointer(layer(v), 'pointerdown', 320, 180);
		pointer(document, 'pointermove', 340, 180);
		v.state({ at: 1, zoomTurn: 6, zoom: { x: 0, y: 0, w: 320, h: 180 } });
		expect([box(v).style.left, box(v).style.width]).toEqual(['0%', '25%']);
		pointer(document, 'pointerup', 360, 180);
		vi.advanceTimersByTime(500);
		expect(v.sent).toEqual([]);
	});

	it('고르는 안내는 그림 밖의 머리줄에 적고, 고르기를 마치면 거둔다', () => {
		const v = open();
		const tip = v.q<HTMLElement>('.ph-zoom-tip');
		expect([tip.textContent, tip.closest('.ph-presenter-head') !== null, tip.closest('.ph-presenter-frame')]).toEqual(['', true, null]);
		v.key('KeyZ');
		expect(tip.textContent).toBe('확대할 곳을 누르거나 끌어서 고르세요');
		drag(v, [320, 180], [320, 180]);
		expect(tip.textContent).toBe('');
	});

	it('확대한 동안 다른 곳을 누르면 같은 배율로 그 자리를 보인다', () => {
		const v = open({ at: 1, zoom: { x: 0, y: 0, w: 320, h: 180 } });
		drag(v, [640, 360], [640, 360]);
		expect(v.zooms).toEqual([{ x: 960, y: 540, w: 320, h: 180 }]);
	});

	it('Z 와 Esc 와 단추로 원래 크기로 되돌리고, 고르는 중이면 그만둔다고 알린다', () => {
		const v = open({ at: 1, zoom: MIDDLE });
		v.key('KeyZ');
		v.key('Escape');
		control(v).click();
		expect(v.sent.map(([action]) => action)).toEqual(['unzoom', 'unzoom', 'unzoom']);
		v.state({ at: 1 });
		expect(box(v).hidden).toBe(true);
		v.key('Escape');
		v.key('KeyZ');
		v.key('Escape');
		expect(layer(v).dataset.mode).toBe('');
		expect(v.sent.slice(3)).toEqual([['aim', 1], ['unzoom', undefined]]);
	});

	it('자리가 바뀌면 고르던 것을 버린다. 덱을 넘기는 키는 그대로 듣는다', () => {
		const v = open();
		v.key('KeyZ');
		pointer(layer(v), 'pointerdown', 100, 100);
		v.key('ArrowRight');
		v.state({ at: 2 });
		pointer(document, 'pointerup', 100, 100);
		expect(layer(v).dataset.mode).toBe('');
		expect(v.sent).toEqual([['aim', 1], ['next', undefined]]);
	});

	it('고르는 동안 1초마다 다시 알리고, 고르거나 그만두거나 더 고를 수 없으면 멈춘다', () => {
		const ends: Record<string, (v: View) => void> = {
			고름: (v) => drag(v, [320, 180], [320, 180]),
			그만둠: (v) => v.key('Escape'),
			'자리가 바뀜': (v) => v.state({ at: 2 }),
			가림: (v) => v.state({ at: 1, cover: 'black' }),
			끊김: (v) => v.state({ at: 1, connected: false }),
			'청중 화면에서 확대함': (v) => v.state({ at: 1, zoom: MIDDLE }),
			닫음: () => closeView()
		};
		for (const [name, end] of Object.entries(ends)) {
			const v = open();
			const aims = (): number => v.sent.filter(([action, at]) => action === 'aim' && at === 1).length;
			v.key('KeyZ');
			vi.advanceTimersByTime(2000);
			// 그사이 받는 상태는 고르기를 끊지 않는다
			v.state({ at: 1 });
			vi.advanceTimersByTime(1000);
			expect([name, aims()]).toEqual([name, 4]);
			end(v);
			vi.advanceTimersByTime(5000);
			expect([name, aims()]).toEqual([name, 4]);
			closeView();
		}
	});

	it('가린 동안과 끊긴 동안에는 확대하지 않고 틀도 보이지 않는다. 이어지면 가림과 영역을 함께 되살린다', () => {
		const v = open({ at: 1, zoom: MIDDLE });
		v.state({ at: 1, zoom: MIDDLE, connected: false });
		expect([control(v).disabled, box(v).hidden]).toEqual([true, true]);
		v.state({ at: 1, zoom: MIDDLE, cover: 'black' });
		expect([control(v).disabled, box(v).hidden, v.text('.ph-presenter-covered')]).toEqual([true, true, '청중 화면을 검게 가렸습니다']);
		v.key('KeyZ');
		expect(v.sent).toEqual([]);
		v.state({ at: 1, zoom: MIDDLE });
		expect([control(v).disabled, box(v).hidden]).toEqual([false, false]);
	});

	it('확대를 모르는 발표 화면이면 확대되지 않은 채로 남는다', () => {
		const v = open();
		v.key('KeyZ');
		drag(v, [320, 180], [320, 180]);
		v.state({ at: 1 });
		expect([control(v).textContent, box(v).hidden, layer(v).dataset.mode]).toEqual(['확대', true, '']);
	});
});
