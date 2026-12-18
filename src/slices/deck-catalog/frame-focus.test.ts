import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepFocusOut } from './frame-focus.client.ts';

/**
 * 허브 화면의 입력 칸과 단추, 카드의 iframe 하나. 미루는 일은 시험이 모아 두었다가 flush 로 돌린다.
 * iframe 의 문서가 아직 읽히지 않은 때다: 지킴이가 그 문서의 창을 듣지 않는다
 */
const mount = () => {
	const input = document.createElement('input');
	const button = document.createElement('button');
	const frame = document.createElement('iframe');
	frame.tabIndex = -1;
	document.body.append(input, button, frame);
	const queue: (() => void)[] = [];
	const flush = (): void => {
		for (let run = queue.shift(); run !== undefined; run = queue.shift()) run();
	};
	const stop = keepFocusOut(frame, (run) => {
		queue.push(run);
	});
	/**
	 * iframe 의 문서가 스스로 초점을 가져간다: 허브 화면의 초점이 iframe 으로 가고 그 창이 focus 를 받는다.
	 * jsdom 은 iframe 에 초점을 주면 그 안의 창에 focus 를 보낸다
	 */
	const take = (): void => {
		frame.focus();
	};
	return { input, button, frame, flush, stop, take };
};

/** iframe 의 문서가 읽힌 뒤다: 지킴이가 그 문서의 창을 듣는다 */
const setup = () => {
	const parts = mount();
	parts.frame.dispatchEvent(new Event('load'));
	return parts;
};

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe('카드의 iframe 에 초점이 머물지 않게 한다', () => {
	it('iframe 의 문서가 초점을 가져가면, 미룬 뒤에 허브 화면에서 마지막으로 초점을 가졌던 요소로 돌려준다', () => {
		const { input, frame, flush, take } = setup();
		input.focus();
		take();
		expect(document.activeElement).toBe(frame);
		flush();
		expect(document.activeElement).toBe(input);
	});

	it('초점이 다른 허브 요소로 옮겨 갔으면 그 요소로 돌려준다', () => {
		const { input, button, flush, take } = setup();
		input.focus();
		button.focus();
		flush();
		take();
		flush();
		expect(document.activeElement).toBe(button);
	});

	// jsdom 에는 창의 focus() 가 없어 초점이 iframe 에서 허브 문서의 몸으로 오는 것을 볼 수 없다. 그래서 아래 두 시험은 지킴이가 허브의
	// 창에 초점을 주었는지를 보고, 초점이 실제로 문서 몸으로 오는지는 브라우저 테스트(tests/e2e/decks.spec.ts)가 본다
	it('허브 화면에서 초점을 가졌던 요소가 없으면 iframe 에서 초점만 뺀다', () => {
		const { flush, take } = setup();
		const toWindow = vi.spyOn(window, 'focus').mockImplementation(() => {});
		take();
		expect(toWindow).not.toHaveBeenCalled();
		flush();
		expect(toWindow).toHaveBeenCalledTimes(1);
	});

	it('사용자가 초점을 놓아 문서 몸으로 간 뒤에 가져가면, 오래전에 초점을 가졌던 요소로 돌려주지 않고 iframe 에서 초점만 뺀다', () => {
		const { input, flush, take } = setup();
		input.focus();
		input.blur();
		flush();
		expect(document.activeElement).toBe(document.body);
		const toWindow = vi.spyOn(window, 'focus').mockImplementation(() => {});
		take();
		flush();
		expect(document.activeElement).not.toBe(input);
		expect(toWindow).toHaveBeenCalledTimes(1);
	});

	it('문서가 읽히기 전에 이미 초점을 가져갔으면 load 때 돌려준다', () => {
		const { input, frame, flush, take } = mount();
		input.focus();
		take();
		flush();
		expect(document.activeElement).toBe(frame);
		frame.dispatchEvent(new Event('load'));
		flush();
		expect(document.activeElement).toBe(input);
	});

	it('문서의 창에 듣기를 걸다가 던져도 초점 지키기는 이어진다', () => {
		const { input, button, frame, flush, stop } = setup();
		// 다른 출처의 문서(브라우저의 연결 오류 문서 등)를 띄운 창은 듣기를 걸거나 걷으면 던진다
		const refuse = (): never => {
			throw new DOMException('다른 출처의 창이다', 'SecurityError');
		};
		Object.defineProperty(frame, 'contentWindow', { configurable: true, get: () => ({ addEventListener: refuse, removeEventListener: refuse }) });
		// load 처리기가 던지면 문서가 창의 error 사건으로 알린다
		const errors: unknown[] = [];
		const onError = (event: ErrorEvent): void => {
			errors.push(event.error);
			event.preventDefault();
		};
		window.addEventListener('error', onError);
		try {
			// 그 문서가 읽힐 때 이미 가져간 초점은 돌려준다
			input.focus();
			frame.focus();
			frame.dispatchEvent(new Event('load'));
			flush();
			expect(document.activeElement).toBe(input);

			// 허브 문서 쪽의 듣기는 그대로라, 그 뒤에 옮긴 초점을 기억해 그리로 돌려준다
			button.focus();
			flush();
			frame.focus();
			frame.dispatchEvent(new Event('load'));
			flush();
			expect(document.activeElement).toBe(button);

			expect(() => stop()).not.toThrow();
			expect(errors).toEqual([]);
		} finally {
			window.removeEventListener('error', onError);
		}
	});

	it('문서의 창에서 듣기를 걷다가 던져도 초점 지키기는 이어진다', () => {
		const { input, frame, flush, stop } = setup();
		// 듣기는 걸리지만 걷을 때 던지는 창. 듣기를 건 뒤에 다른 출처의 문서로 바뀐 창이 그렇다
		let removals = 0;
		const inner = {
			addEventListener: (): void => {},
			removeEventListener: (): never => {
				removals += 1;
				throw new DOMException('다른 출처의 창이다', 'SecurityError');
			}
		};
		Object.defineProperty(frame, 'contentWindow', { configurable: true, get: () => inner });
		// load 처리기가 던지면 문서가 창의 error 사건으로 알린다
		const errors: unknown[] = [];
		const onError = (event: ErrorEvent): void => {
			errors.push(event.error);
			event.preventDefault();
		};
		window.addEventListener('error', onError);
		try {
			// 이 load 에서 그 창에 듣기를 건다
			frame.dispatchEvent(new Event('load'));
			expect(removals).toBe(0);

			// 다음 load 에서 앞에 건 듣기를 걷다가 던진다. 그래도 그 문서가 이미 가져간 초점은 돌려준다
			input.focus();
			frame.focus();
			frame.dispatchEvent(new Event('load'));
			flush();
			expect(removals).toBe(1);
			expect(document.activeElement).toBe(input);

			// 그만 볼 때 걷다가 던져도 밖으로 던지지 않는다
			expect(() => stop()).not.toThrow();
			expect(removals).toBe(2);
			expect(errors).toEqual([]);
		} finally {
			window.removeEventListener('error', onError);
		}
	});

	it('그만 본 뒤에는 초점을 돌려주지 않는다', () => {
		const { input, frame, flush, stop, take } = setup();
		input.focus();
		take();
		stop();
		flush();
		expect(document.activeElement).toBe(frame);
	});
});
