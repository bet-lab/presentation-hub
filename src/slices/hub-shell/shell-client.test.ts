import { afterEach, describe, expect, it } from 'vitest';
import { keyEventOf } from './key-press.client.ts';
import { rememberSidebarWidth } from './sidebar-width.client.ts';
import { SidebarWidth } from './sidebar-width.values.ts';

afterEach(() => {
	document.body.replaceChildren();
});

/** body 에 html 을 넣고 selector 의 요소에서 keydown 을 일으켜, 처리기가 받은 사건을 돌려준다 */
const keydownIn = (html: string, selector: string, init: KeyboardEventInit = { key: '?', code: 'Slash', shiftKey: true }): KeyboardEvent => {
	document.body.innerHTML = html;
	const target = document.querySelector(selector) ?? document.body;
	let seen: KeyboardEvent | null = null;
	const listen = (event: KeyboardEvent): void => {
		seen = event;
	};
	window.addEventListener('keydown', listen);
	target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
	window.removeEventListener('keydown', listen);
	if (seen === null) throw new Error('keydown 이 창까지 오지 않았다');
	return seen;
};

describe('키 사건의 값 읽기', () => {
	it('키와 물리 키, 수정자, 조합 중 표시를 옮긴다', () => {
		const event = keydownIn('<main><p tabindex="0">본문</p></main>', 'p', {
			key: 'ㅏ',
			code: 'KeyK',
			metaKey: true,
			ctrlKey: false,
			altKey: false,
			shiftKey: false,
			isComposing: true
		});
		expect(keyEventOf(event, false)).toEqual({
			key: 'ㅏ',
			code: 'KeyK',
			metaKey: true,
			ctrlKey: false,
			altKey: false,
			shiftKey: false,
			isComposing: true,
			place: 'page'
		});
	});

	it('입력 칸, 글 상자, 고르기, 편집 가능한 요소 안이면 field 다', () => {
		for (const [html, selector] of [
			['<input id="t">', '#t'],
			['<textarea id="t"></textarea>', '#t'],
			['<select id="t"><option>a</option></select>', '#t'],
			['<div contenteditable="true"><span id="t">글</span></div>', '#t']
		] as const) {
			expect(keyEventOf(keydownIn(html, selector), false).place, html).toBe('field');
		}
	});

	it('대화창과 명령 팔레트 안이면 layer 다', () => {
		expect(keyEventOf(keydownIn('<div role="dialog"><button id="t">닫기</button></div>', '#t'), false).place).toBe('layer');
		expect(keyEventOf(keydownIn('<div role="alertdialog"><button id="t">닫기</button></div>', '#t'), false).place).toBe('layer');
		expect(keyEventOf(keydownIn('<div data-slot="command"><div id="t" tabindex="0"></div></div>', '#t'), false).place).toBe('layer');
	});

	it('대화창 안의 입력 칸은 field 다(어느 쪽이든 한 글자 단축키를 듣지 않는다)', () => {
		expect(keyEventOf(keydownIn('<div role="dialog"><input id="t"></div>', '#t'), false).place).toBe('field');
	});

	it('사이드바 안이면 sidebar 다', () => {
		expect(keyEventOf(keydownIn('<div data-slot="sidebar"><a id="t" href="/decks">덱</a></div>', '#t'), false).place).toBe('sidebar');
	});

	it('그 밖의 자리는 page 다. 열린 층이 있으면 초점이 어디에 있든 layer 다', () => {
		expect(keyEventOf(keydownIn('<main><button id="t">찾기</button></main>', '#t'), false).place).toBe('page');
		expect(keyEventOf(keydownIn('<main></main>', 'body'), false).place).toBe('page');
		expect(keyEventOf(keydownIn('<main><button id="t">찾기</button></main>', '#t'), true).place).toBe('layer');
	});
});

describe('사이드바 너비 기억하기', () => {
	it('너비를 사이트 전체의 쿠키에 px 정수로 적는다', () => {
		const doc = { cookie: '' };
		rememberSidebarWidth(SidebarWidth.clamped(300.4), doc);
		expect(doc.cookie).toBe('sidebar_width=300; path=/; max-age=31536000; samesite=lax');
	});
});
