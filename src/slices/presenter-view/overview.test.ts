import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { newMark, openMarks } from './marks.client.ts';
import type { LoadPicture } from './pictures.client.ts';
import { startView, type LinkAction, type LinkState } from './view.client.ts';

/** 전체 보기가 지켜보는 칸과, 그 칸이 보이게 됐다고 알리는 함수. jsdom 에는 IntersectionObserver 가 없다 */
let watched: Element[] = [];
let show: (target: Element) => void = () => undefined;
const watcher = vi.fn(function (notify: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
	watched = [];
	show = (target) => notify([{ target, isIntersecting: true }]);
	return { observe: (target: Element) => watched.push(target), disconnect: () => { watched = []; } };
});

let close: (() => void) | null = null;
beforeEach(() => {
	Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
	vi.stubGlobal('IntersectionObserver', watcher);
	// jsdom 은 배치를 하지 않는다. 한 줄에 칸 셋이 놓인 것으로 둔다
	vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
		return Math.floor([...(this.parentElement?.children ?? [])].indexOf(this) / 3) * 100;
	});
});
afterEach(() => {
	close?.();
	close = null;
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const stop = (segment: number, beat: number, notes: string | null = null, beatNotes: string | null = null) => ({
	segment, beat, notes, beatNotes, anchor: { id: 'scene-' + segment, progress: beat / 2 }
});

/** 정지 자리 여덟의 덱을 발표 화면과 이은 채로 연다 */
function open(loadPicture?: LoadPicture, revision?: string) {
	const deck = readPresenterBoot(
		JSON.stringify({
			mode: 'presenter',
			title: '작은 규칙',
			canvas: { w: 1280, h: 720 },
			stops: [
				stop(0, 0, '첫 줄\n둘째 줄'), stop(0, 1, '구간 노트', '멈춤점 노트'), stop(1, 0), stop(2, 0),
				stop(3, 0), stop(3, 1), stop(4, 0), stop(5, 0)
			],
			frame: '/decks/sample/card' + (revision ? '?input=' + revision : '')
		}),
		'https://hub.test/decks/sample/presenter'
	);
	if (!(deck instanceof PresenterDeck)) throw new Error('시험 덱을 읽지 못했다');
	let receive: ((state: LinkState) => void) | null = null;
	const sent: [LinkAction, number | undefined][] = [];
	const root = document.createElement('div');
	document.body.append(root);
	close = startView(root, deck, {
		loadPicture,
		connect: (onState) => {
			receive = onState;
			return { send: (action, at) => sent.push([action, at]), reopen: () => undefined, close: () => undefined };
		},
		now: () => 0,
		every: () => () => undefined
	});
	const state = (s: Partial<LinkState> = {}): void => receive?.({ at: 2, total: 8, time: 0, elapsedMs: 0, connected: true, ...s });
	const q = <E extends Element>(selector: string): E => {
		const found = root.querySelector<E>(selector);
		if (found === null) throw new Error(`${selector} 가 없다`);
		return found;
	};
	state();
	return {
		root, sent, state, q,
		toggle: q<HTMLButtonElement>('.ph-presenter-steps [aria-controls]'),
		panel: q<HTMLElement>('.ph-overview'),
		tiles: () => [...root.querySelectorAll<HTMLButtonElement>('.ph-overview-tile')],
		/** 초점이 놓인 칸의 자리 */
		focused: () => (document.activeElement instanceof HTMLElement ? document.activeElement.dataset.at : undefined),
		key: (code: string) => {
			const target = document.activeElement ?? document.body;
			target.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
			target.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
		}
	};
}

describe('전체 보기', () => {
	it('같은 판의 표시를 자리마다 하나씩 보이고 다른 창의 변경을 목록이 열릴 때 반영한다', () => {
		const scope = { deck: 'sample', workspace: null, baked: false, revision: 'a'.repeat(64) };
		const v = open(undefined, scope.revision);
		const other = openMarks(window, scope);
		const target = { at: 0, segment: 0, beat: 0, segmentId: 'scene-0', progress: 0 };
		const place = { run: 'practice', clockWaiting: false, target, from: null };
		const first = { ...newMark(scope, place, 0), memo: '개인 메모 원문' };
		const duplicate = newMark(scope, place, 10);
		const old = newMark({ ...scope, revision: 'b'.repeat(64) }, {
			...place, target: { ...target, at: 1, beat: 1, progress: 0.5 }
		}, 0);
		const changed = newMark(scope, {
			...place, target: { ...target, at: 2, segment: 1, segmentId: 'scene-1', progress: 0.5 }
		}, 0);
		const notify = () => window.dispatchEvent(new StorageEvent('storage'));
		const marked = () => v.tiles().filter((tile) => tile.hasAttribute('data-marked')).map((tile) => tile.dataset.at);
		try {
			for (const item of [first, old, changed]) other.save(item);
			notify();
			expect(v.tiles()).toEqual([]);
			v.key('KeyO');
			expect(marked()).toEqual(['0']);
			expect(v.tiles()[0]?.getAttribute('aria-description')).toBe('표시한 장면');
			expect(v.tiles()[0]?.getAttribute('aria-label')).toBe('슬라이드 1, 1 / 2, 첫 줄');
			expect(v.q('.ph-overview-list').textContent).not.toContain(first.memo);

			other.save(duplicate);
			other.remove(first);
			notify();
			expect(marked()).toEqual(['0']);

			const filter = v.q<HTMLButtonElement>('.ph-review-filter');
			filter.click();
			other.remove(duplicate);
			notify();
			expect(marked()).toEqual(['0']);
			filter.click();
			expect(marked()).toEqual([]);
			expect(v.tiles()[0]?.hasAttribute('aria-description')).toBe(false);

			other.save(first);
			notify();
			expect(marked()).toEqual(['0']);
			v.key('Escape');
			other.remove(first);
			notify();
			expect(marked()).toEqual(['0']);
			v.key('KeyO');
			expect(marked()).toEqual([]);
		} finally {
			other.close();
			localStorage.clear();
		}
	});

	it('열기 전에는 칸을 만들지 않고, 열면 지금 자리에 초점이 가며, 덮인 구역만 감춘다', () => {
		const v = open();
		expect(v.tiles()).toEqual([]);
		expect([v.panel.hidden, v.toggle.getAttribute('aria-expanded'), v.toggle.getAttribute('aria-controls')]).toEqual([true, 'false', v.panel.id]);
		const frame = v.q('.ph-presenter-now iframe');
		v.key('KeyO');
		expect([v.panel.hidden, v.toggle.getAttribute('aria-expanded'), v.focused()]).toEqual([false, 'true', '2']);
		expect(v.tiles().map((tile) => tile.getAttribute('aria-current')).indexOf('step')).toBe(2);
		expect(v.q('.ph-presenter-now .ph-presenter-fit').hasAttribute('inert')).toBe(true);
		expect(v.q('.ph-presenter-notes').hasAttribute('inert')).toBe(true);
		expect(v.q('.ph-presenter-status').closest('[inert]')).toBeNull();
		expect(v.q('.ph-presenter-nav').closest('[inert]')).toBeNull();
		v.key('Escape');
		expect(v.panel.hidden).toBe(true);
		expect(v.root.querySelector('[inert]:not(iframe)')).toBeNull();
		expect(v.q('.ph-presenter-now iframe')).toBe(frame);
		expect(v.sent).toEqual([]);
	});

	it('칸은 슬라이드 번호와 그 안의 몇째인지, 노트 첫 줄을 보이고, 같은 슬라이드의 칸은 이어진다', () => {
		const v = open();
		v.toggle.click();
		const text = (selector: string): (string | null)[] => [...v.root.querySelectorAll(selector)].map((part) => part.textContent);
		expect(text('.ph-overview-large')).toEqual(['1', '1', '2', '3', '4', '4', '5', '6']);
		expect(text('.ph-overview-where')).toEqual(['1 / 2', '2 / 2', '', '', '1 / 2', '2 / 2', '', '']);
		expect(text('.ph-overview-note').slice(0, 3)).toEqual(['첫 줄', '멈춤점 노트', '']);
		expect(v.tiles()[1]?.getAttribute('aria-label')).toBe('슬라이드 1, 2 / 2, 멈춤점 노트');
		expect(v.tiles()[2]?.getAttribute('aria-label')).toBe('슬라이드 2');
		const joined = [...v.root.querySelectorAll<HTMLElement>('.ph-overview-item')].map((item) => item.dataset.joined !== undefined);
		expect(joined).toEqual([true, false, false, false, true, false, false, false]);
		expect(v.panel.dataset.pictures).toBe('none');
	});

	it('방향키는 초점만 옮긴다: 좌우는 한 칸, 위아래는 한 줄, 짧은 마지막 줄에서는 끝 칸', () => {
		const v = open();
		v.key('KeyO');
		const walk = (codes: string[]): (string | undefined)[] => codes.map((code) => {
			v.key(code);
			return v.focused();
		});
		expect(walk(['ArrowRight', 'ArrowUp', 'ArrowUp', 'ArrowLeft', 'ArrowDown'])).toEqual(['3', '0', '0', '0', '3']);
		expect(walk(['End', 'ArrowRight', 'ArrowDown', 'Home'])).toEqual(['7', '7', '7', '0']);
		expect(walk(['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown'])).toEqual(['1', '2', '5', '7']);
		expect(v.tiles().filter((tile) => tile.tabIndex === 0)).toHaveLength(1);
		expect(v.sent).toEqual([]);
	});

	it('고르면 그 자리로 보내고 닫으며, 이미 서 있는 자리를 고르면 닫기만 한다', () => {
		const v = open();
		v.key('KeyO');
		v.tiles()[5]?.click();
		expect(v.sent).toEqual([['goto', 5]]);
		expect(v.panel.hidden).toBe(true);
		v.key('KeyO');
		v.tiles()[2]?.click();
		expect(v.panel.hidden).toBe(true);
		expect(v.sent).toHaveLength(1);
	});

	it('고르지 않고 닫으면 초점이 열기 전 자리로 돌아간다. 초점 없이 열었으면 없는 채로 두어 스페이스가 덱을 넘긴다', () => {
		const v = open();
		const from = v.root.querySelectorAll<HTMLButtonElement>('.ph-presenter-stop')[4];
		from?.focus();
		v.key('KeyO');
		v.key('KeyO');
		expect(document.activeElement).toBe(from);
		from?.focus();
		v.key('KeyO');
		v.state({ connected: false });
		v.key('Escape');
		expect(document.activeElement).toBe(v.toggle);
		v.state();
		v.toggle.blur();
		v.key('KeyO');
		v.key('Escape');
		expect(document.activeElement).toBe(document.body);
		v.key('Space');
		expect([v.panel.hidden, v.sent]).toEqual([true, [['next', undefined]]]);
	});

	it('고르면 초점이 「다음」으로 간다. 이어 누른 스페이스가 전체 보기를 다시 열거나 앞서 누른 자리로 돌아가지 않는다', () => {
		const v = open();
		const [, next] = v.root.querySelectorAll<HTMLButtonElement>('.ph-presenter-step');
		for (const from of [v.toggle, v.q<HTMLButtonElement>('.ph-presenter-stop[data-at="4"]')]) {
			from.focus();
			v.key('KeyO');
			v.tiles()[6]?.click();
			expect(document.activeElement).toBe(next);
		}
		expect(v.sent).toEqual([['goto', 6], ['goto', 6]]);
	});

	it('마지막 자리에서 고르면 「다음」이 켜질 때 초점이 간다. 그사이 다른 곳에 둔 초점은 옮기지 않는다', () => {
		const v = open();
		const [prev, next] = v.root.querySelectorAll<HTMLButtonElement>('.ph-presenter-step');
		const pickFromLast = (): void => {
			v.state({ at: 7 });
			v.toggle.focus();
			v.key('KeyO');
			v.tiles()[2]?.click();
			expect([next?.disabled, document.activeElement]).toEqual([true, document.body]);
		};
		pickFromLast();
		// 같은 자리의 상태가 다시 와도 「다음」은 꺼져 있다
		v.state({ at: 7 });
		expect(document.activeElement).toBe(document.body);
		v.state({ at: 2 });
		expect(document.activeElement).toBe(next);
		// 한 번 옮긴 뒤에는 다시 옮기지 않는다
		next?.blur();
		v.state({ at: 3 });
		expect(document.activeElement).toBe(document.body);
		pickFromLast();
		prev?.focus();
		v.state({ at: 2 });
		expect(document.activeElement).toBe(prev);
		prev?.blur();
		v.state({ at: 3 });
		expect(document.activeElement).toBe(document.body);
	});

	it('마우스로 열었으면 닫은 뒤의 스페이스가 덱을 넘기고, 키보드로 열었으면 초점이 단추로 돌아간다', () => {
		const v = open();
		const click = (detail: number): boolean => {
			// Chrome 은 마우스로 누른 단추에 초점을 준다
			v.toggle.focus();
			return v.toggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
		};
		click(1);
		expect([v.panel.hidden, v.focused()]).toEqual([false, '2']);
		v.key('Escape');
		expect(document.activeElement).toBe(document.body);
		v.key('Space');
		expect([v.panel.hidden, v.sent]).toEqual([true, [['next', undefined]]]);
		click(0);
		v.key('Escape');
		expect(document.activeElement).toBe(v.toggle);
	});

	it('이어지지 않은 동안에는 둘러볼 수만 있고, 연 채로 덱이 넘어가면 지금 자리 표시가 따라간다', () => {
		const v = open();
		v.key('KeyO');
		v.state({ at: 3 });
		expect(v.tiles().map((tile) => tile.hasAttribute('aria-current')).indexOf(true)).toBe(3);
		expect(v.focused()).toBe('2');
		v.state({ at: 3, connected: false });
		expect(v.tiles().every((tile) => tile.getAttribute('aria-disabled') === 'true')).toBe(true);
		v.key('ArrowRight');
		v.tiles()[6]?.click();
		expect([v.focused(), v.panel.hidden, v.sent.length]).toEqual(['3', false, 0]);
		v.state({ at: 3, total: 9 });
		v.tiles()[6]?.click();
		expect(v.sent).toEqual([]);
		v.state({ at: 3 });
		expect(v.tiles().every((tile) => tile.getAttribute('aria-disabled') === 'false')).toBe(true);
	});

	it('발표 화면이 이 창에 없는 자리에 있어도 끝 칸에 초점을 두어 키보드로 둘러볼 수 있다', () => {
		const v = open();
		v.state({ at: 11, total: 12 });
		v.key('KeyO');
		expect([v.focused(), v.tiles().map((tile) => tile.tabIndex)]).toEqual(['7', [-1, -1, -1, -1, -1, -1, -1, 0]]);
		v.key('ArrowLeft');
		expect(v.focused()).toBe('6');
	});

	it('그림은 연 동안에만 받고, 온 자리에만 놓는다', async () => {
		const asked: number[] = [];
		const signals: AbortSignal[] = [];
		const v = open((at, signal) => {
			asked.push(at);
			signals.push(signal);
			if (at === 2) return Promise.resolve(document.createElement('img'));
			return at === 7 ? Promise.resolve('missing') : new Promise(() => undefined);
		});
		expect(asked).toEqual([]);
		v.key('KeyO');
		const target = v.tiles()[7];
		if (target === undefined) throw new Error('여덟째 칸이 없다');
		expect(watched).toEqual(v.tiles());
		show(target);
		await new Promise((done) => setTimeout(done));
		expect(asked).toEqual([2, 7, 1]);
		expect(v.tiles().map((tile) => tile.querySelector('img') !== null).lastIndexOf(true)).toBe(2);
		expect(v.tiles()[7]?.dataset.picture).toBeUndefined();
		v.key('Escape');
		expect(signals.at(-1)?.aborted).toBe(true);
		expect(v.tiles()[2]?.querySelector('img')).not.toBeNull();
	});
});
