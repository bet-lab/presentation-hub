import { afterEach, expect, it, vi } from 'vitest';
import { startBakedPresenterView } from './index.ts';
import { markRequests } from './mark-request.client.ts';
import { newMark, openMarks } from './marks.client.ts';
import { createLiveReview } from './review-live.client.ts';

vi.mock('./mark-request.client.ts', { spy: true });
vi.mock('./review-live.client.ts', { spy: true });

afterEach(() => {
	window.dispatchEvent(new PageTransitionEvent('pagehide'));
	document.body.replaceChildren();
	window.localStorage.clear();
	vi.unstubAllGlobals();
});

it('구운 덱은 허브 전용 동작을 만들지 않고 표시한 장면에서 개인 메모를 읽고 다시 연습한다', () => {
	Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
	const fetch = vi.fn();
	vi.stubGlobal('fetch', fetch);
	const baked = { deck: 'demo', revision: 'a'.repeat(64) };
	const stops = ['first', 'next'].map((id, segment) => ({
		segment, beat: 0, notes: '기존 노트', beatNotes: null, anchor: { id, progress: 0 }
	}));
	const scope = { ...baked, baked: true, workspace: null };
	const book = openMarks(window, scope);
	const target = { at: 1, segmentId: 'next', segment: 1, beat: 0, progress: 0 };
	const item = newMark(scope, { run: 'one', target, clockWaiting: false, from: null }, 1000);
	book.save({ ...item, memo: '두 번째 장면 메모' });
	book.close();

	const send = vi.fn();
	startBakedPresenterView(document.body, window, { title: '덱', canvas: { w: 1280, h: 720 }, stops, baked }, {
		connect(receive) {
			receive({ at: 0, total: 2, time: 0, elapsedMs: 8000, connected: true });
			return { send, reopen: vi.fn(), close: vi.fn() };
		}
	});
	const button = (name: string) => [...document.querySelectorAll('button')].find((el) => el.textContent === name);
	expect(document.querySelector('.ph-presenter-clock')?.textContent).toBe('00:08');
	button('전체 보기')?.click();
	button('표시한 장면만')?.click();
	expect(document.querySelector('.ph-review-entry')?.textContent).toContain('두 번째 장면 메모');
	for (const name of ['편집기 열기 ↗', '노트에 추가', '수정 요청', '답변 확인']) expect(button(name)).toBeUndefined();
	button('다시 발표해 확인함')?.click();
	expect(button('다시 발표해 확인함')?.getAttribute('aria-pressed')).toBe('true');
	button('여기서 다시 연습')?.click();
	expect(send).toHaveBeenCalledExactlyOnceWith('goto', 1);
	expect(markRequests).not.toHaveBeenCalled();
	expect(createLiveReview).not.toHaveBeenCalled();
	expect(fetch).not.toHaveBeenCalled();
});
