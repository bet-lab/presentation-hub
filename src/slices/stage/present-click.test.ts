import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenPresentClick } from './present-click.client.ts';

// 발표 화면을 마우스 왼쪽으로 누르면 다음으로 간다. 창을 앞으로 가져온 누름, 끌기, 장면이 쓰는 누름, 터치는 넘기지 않는다.

let close: (() => void) | null = null;
afterEach(() => {
	close?.();
	close = null;
	document.body.replaceChildren();
});

function setup(html = '<p>글</p>') {
	document.body.innerHTML = html;
	const next = vi.fn();
	close = listenPresentClick(document, { next });
	/** ms 는 사건이 난 때다 */
	const at = <E extends Event>(event: E, ms: number): E => Object.defineProperty(event, 'timeStamp', { value: ms });
	const press = (o: { on?: string; x?: number; to?: number; ms?: number; type?: string; init?: MouseEventInit } = {}): void => {
		const target = document.querySelector(o.on ?? 'p');
		const { x = 100, ms = 10_000 } = o;
		const init = { bubbles: true, cancelable: true, button: 0, ...o.init };
		target?.dispatchEvent(at(new PointerEvent('pointerdown', { ...init, pointerType: o.type ?? 'mouse', clientX: x }), ms));
		target?.dispatchEvent(at(new MouseEvent('click', { ...init, clientX: o.to ?? x }), ms + 80));
	};
	const window_ = (type: 'focus' | 'blur', ms: number): void => void window.dispatchEvent(at(new Event(type), ms));
	return { next, press, window_ };
}

describe('발표 화면의 마우스 누름', () => {
	it('왼쪽 단추로 한 번 누르면 다음으로 한 번 간다', () => {
		const { next, press } = setup();
		press();
		expect(next).toHaveBeenCalledTimes(1);
	});

	it('창을 앞으로 가져오려고 누른 것은 넘기지 않고, 그 뒤에 누른 것부터 넘긴다', () => {
		const { next, press, window_ } = setup();
		window_('blur', 1000);
		// 브라우저에 따라 누름이 초점보다 먼저 온다
		press({ ms: 4990 });
		window_('focus', 5000);
		press({ ms: 5010 });
		expect(next).not.toHaveBeenCalled();
		press({ ms: 6000 });
		expect(next).toHaveBeenCalledTimes(1);
	});

	it('주석 도구로 물체를 고르는 동안에는 넘기지 않고, 도구를 끄면 다시 넘긴다', () => {
		const { next, press } = setup();
		document.documentElement.setAttribute('data-t3code-annotation-tool', 'select');
		press();
		expect(next).not.toHaveBeenCalled();
		document.documentElement.removeAttribute('data-t3code-annotation-tool');
		press();
		expect(next).toHaveBeenCalledTimes(1);
	});

	it.each([
		['끌기', { to: 160 }],
		['오른쪽 단추', { init: { button: 2 } }],
		['Ctrl 을 누른 채 누름', { init: { ctrlKey: true } }],
		['터치', { type: 'touch' }]
	])('%s: 넘기지 않는다', (_name, o) => {
		const { next, press } = setup();
		press(o);
		expect(next).not.toHaveBeenCalled();
	});

	it.each([
		['단추 안의 글', '<button><p>글</p></button>'],
		['링크', '<a href="#x"><p>글</p></a>'],
		['영상 조작', '<video controls></video>', 'video'],
		['누를 수 있다는 커서를 건 곳', '<div style="cursor: pointer"><p style="cursor: inherit">글</p></div>'],
		['장면이 기본 동작을 막은 누름', '<div onclick="event.preventDefault()"><p>글</p></div>']
	])('%s: 장면의 것이라 넘기지 않는다', (_name, html, on = 'p') => {
		const { next, press } = setup(html);
		document.querySelector('[onclick]')?.addEventListener('click', (event) => event.preventDefault());
		press({ on });
		expect(next).not.toHaveBeenCalled();
	});
});
