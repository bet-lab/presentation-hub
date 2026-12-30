import { describe, expect, it } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { FORGETFUL, type Memory } from './memory.client.ts';
import { createNotes } from './notes.client.ts';
import { closeView, openView } from './view-harness.client.ts';

// 긴 노트 읽기: 칸을 넘으면 더 있다고 알리고, Shift+아래·위 방향키로 내려 읽고, 글자 크기를 바꿔 이 브라우저에 기억한다.

const kept = (saved = new Map<string, string>()): Memory => ({
	get: (name) => saved.get(name) ?? null,
	set: (name, value) => void (value === null ? saved.delete(name) : saved.set(name, value))
});

/** 노트 칸의 높이를 정한다. jsdom 은 배치를 하지 않는다 */
function sized(v: ReturnType<typeof openView>, content: number, room: number): HTMLElement {
	const body = v.q<HTMLElement>('.ph-presenter-notes-body');
	Object.defineProperties(body, {
		scrollHeight: { configurable: true, get: () => content },
		clientHeight: { configurable: true, get: () => room }
	});
	return body;
}
const shift = (code: string, on: Element = document.body): boolean =>
	on.dispatchEvent(new KeyboardEvent('keydown', { code, shiftKey: true, bubbles: true, cancelable: true }));
const more = (v: ReturnType<typeof openView>): HTMLButtonElement => v.q('.ph-presenter-notes-more');
const scale = (v: ReturnType<typeof openView>): string => v.q<HTMLElement>('.ph-presenter-notes').style.getPropertyValue('--ph-notes-scale');

describe('칸을 넘는 노트', () => {
	it('긴 노트는 끝까지 읽어도 초점과 읽기 키를 유지하고, 방향키와 클리커로 장면을 넘긴다', () => {
		const v = openView();
		const body = sized(v, 700, 400);
		v.state({ at: 1 });
		expect(body.tabIndex).toBe(0);
		expect(body.getAttribute('aria-labelledby')).toBe(v.q('.ph-presenter-notes .ph-presenter-label').id);
		expect(body.getAttribute('aria-keyshortcuts')).toBe('Shift+ArrowDown Shift+ArrowUp');
		body.focus();
		expect(document.activeElement).toBe(body);
		shift('ArrowDown', body);
		expect(more(v).hidden).toBe(true);
		expect(body.tabIndex).toBe(0);
		shift('ArrowUp', body);
		expect(body.scrollTop).toBe(0);
		expect(v.sent).toEqual([]);
		for (const code of ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp']) {
			body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
			body.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
		}
		expect(v.sent.map(([action]) => action)).toEqual(['next', 'prev', 'next', 'prev']);
	});

	it('편집하거나 노트가 칸에 다 들어가면 본문에 탭으로 멈추지 않는다', () => {
		const v = openView({ writer: {
			start: (ready) => { ready(true); return () => {}; },
			save: async () => null, matches: () => false
		} });
		const body = sized(v, 600, 400);
		v.state({ at: 0 });
		expect(body.tabIndex).toBe(0);
		v.q<HTMLButtonElement>('.ph-note-edit').click();
		expect(body.hasAttribute('tabindex')).toBe(false);
		expect(body.hasAttribute('aria-keyshortcuts')).toBe(false);
		v.q('.ph-note-editor textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(body.tabIndex).toBe(0);
		sized(v, 400, 400);
		v.key('Minus');
		expect(body.hasAttribute('tabindex')).toBe(false);
		expect(body.hasAttribute('aria-description')).toBe(false);
	});

	it('아래에 글이 남았으면 더 읽기 단추를 보이고, 끝까지 내리면 감춘다', () => {
		const v = openView();
		const body = sized(v, 600, 400);
		v.state({ at: 0 });
		expect(more(v).hidden).toBe(false);
		body.scrollTop = 200;
		body.dispatchEvent(new Event('scroll'));
		expect(more(v).hidden).toBe(true);
	});

	it('칸에 다 들어가면 단추가 없다', () => {
		const v = openView();
		sized(v, 400, 400);
		v.state({ at: 0 });
		expect(more(v).hidden).toBe(true);
	});

	it('Shift+아래 방향키로 내려 읽고 위 방향키로 올린다. 덱은 넘기지 않으며 누르고 있으면 이어서 내린다', () => {
		const v = openView();
		const body = sized(v, 2000, 400);
		v.state({ at: 0 });
		expect(shift('ArrowDown')).toBe(false);
		const once = body.scrollTop;
		expect(once).toBeGreaterThan(100);
		// 앞에서 보이던 마지막 줄이 남을 만큼만 내린다
		expect(once).toBeLessThan(400);
		shift('ArrowDown');
		expect(body.scrollTop).toBe(once * 2);
		shift('ArrowUp');
		expect(body.scrollTop).toBe(once);
		expect(v.sent).toEqual([]);
	});

	it('더 읽기를 누르면 한 번 내리고, 단추에 초점을 남기지 않는다', () => {
		const v = openView();
		const body = sized(v, 2000, 400);
		v.state({ at: 0 });
		more(v).focus();
		more(v).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
		expect(body.scrollTop).toBeGreaterThan(100);
		expect(document.activeElement).toBe(document.body);
	});
});

describe('노트의 글자 크기', () => {
	it('슬라이드 노트와 장면 노트의 글자 중 라틴 문자가 더 많을 때만 라틴 글자 크기를 쓴다', () => {
		const cases = [
			{ notes: 'Café, déjà vu! 1234567890 ✨', beatNotes: '설명', latin: true },
			{ notes: '다음 슬라이드에서 무늬가 만들어집니다.', beatNotes: 'Café', latin: false },
			{ notes: null, beatNotes: 'Été', latin: true },
			{ notes: '1970–2026 ✦', beatNotes: null, latin: false },
			{ notes: 'A가', beatNotes: null, latin: false },
			{ notes: null, beatNotes: null, latin: false }
		];
		const deck = readPresenterBoot(JSON.stringify({
			mode: 'presenter', title: '노트', canvas: { w: 1280, h: 720 }, frame: '/decks/demo/card',
			stops: cases.map(({ notes, beatNotes }, beat) => ({ segment: 0, beat, notes, beatNotes }))
		}), 'https://hub.test/decks/demo/presenter');
		if (!(deck instanceof PresenterDeck)) throw new Error('시험 덱을 읽지 못했다');
		const notes = createNotes(document, FORGETFUL);
		try {
			const body = notes.element.querySelector('.ph-presenter-notes-body');
			deck.stops.forEach((stop, i) => {
				notes.draw(stop);
				expect(body?.hasAttribute('data-latin')).toBe(cases[i].latin);
				expect(body?.hasAttribute('lang')).toBe(false);
			});
		} finally {
			notes.stop();
		}
	});

	it('단추와 +, - 키로 한 단계씩 바꾸고, 끝에서는 단추가 꺼진다', () => {
		const v = openView();
		v.state({ at: 0 });
		const [smaller, larger] = [...v.root.querySelectorAll<HTMLButtonElement>('.ph-presenter-notes-size button')];
		expect(scale(v)).toBe('1');
		larger?.click();
		const first = Number(scale(v));
		expect(first).toBeGreaterThan(1);
		v.key('Equal');
		expect(Number(scale(v))).toBeGreaterThan(first);
		v.key('Minus');
		v.key('NumpadSubtract');
		expect(scale(v)).toBe('1');
		for (let i = 0; i < 12; i++) v.key('NumpadAdd');
		expect(larger?.disabled).toBe(true);
		for (let i = 0; i < 20; i++) smaller?.click();
		expect(smaller?.disabled).toBe(true);
		expect(Number(scale(v))).toBeLessThan(1);
		expect(v.sent).toEqual([]);
	});

	it('정한 크기를 이 브라우저에 기억해 다른 덱에서도 쓴다', () => {
		const memory = kept();
		const first = openView({ memory });
		first.key('Equal');
		const chosen = scale(first);
		closeView();
		expect(scale(openView({ memory }))).toBe(chosen);
	});

	it('적힌 값이 없는 크기면 보통 크기로 연다', () => {
		expect(scale(openView({ memory: kept(new Map([['notes-size', '9']])) }))).toBe('1');
	});
});
