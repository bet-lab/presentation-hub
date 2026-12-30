/** 판정의 저장은 몇 초 걸린다. 그사이 다른 테마로 넘어가도 저장하지 못한 것을 놓치지 않아야 한다. */
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { showThemes } from './compare-harness.svelte.ts';
import { legacyTheme } from './theme.wire.ts';
import { unsavedState, warnUnsaved } from './unsaved.svelte.ts';

const { showFailure } = vi.hoisted(() => ({ showFailure: vi.fn() }));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure, clearFailure: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); showFailure.mockClear(); });

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const themes = ['paper', 'night'].map((id) => ({ ...legacyTheme(id), name: id }));

it('저장하는 동안 다른 테마로 넘어간 뒤 실패하면 그 테마로 가는 알림을 띄우고 줄에 저장 안 됨을 적는다', async () => {
	vi.stubGlobal('fetch', async (url: string) => url === '/api/themes'
		? Response.json({ themes, reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [], writable: true, held: false })
		: Response.json({ decks: [] }));
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('EventSource', { CLOSED: 2 });
	const answer = Promise.withResolvers<void>();
	const moves: string[] = [];
	const nothing = async () => {};
	const { target, close, look } = showThemes({
		eventsUrl: '/events', query: '?theme=paper', move: async (search) => { moves.push(search); }, refresh: nothing, pending: false,
		generation: { id: 'one', scenes: [], themeErrors: [], themeStyles: {} },
		openEditor: ({ url }) => {
			const value = themes.find(({ id }) => url.endsWith('/' + id));
			return {
				base: value ? { tag: 'one', value } : null, remote: null, draft: null, editable: true, saving: false, saved: false, failure: '', readError: '',
				change(patch) { Object.assign(this, { draft: patch }); }, discard() {}, refresh: nothing, reload: nothing,
				async submit() { await answer.promise; Object.assign(this, { failure: '저장 오류입니다.' }); }
			};
		},
		keepDrafts: vi.fn(), openEvents: () => Object.assign(new EventTarget(), { readyState: 1, close() {} }),
		watchPicture: () => () => {}, format: () => null, readDirectory: () => null
	});
	onTestFinished(close);
	await settle();
	const press = async (name: string) => {
		const button = [...target.querySelectorAll<HTMLButtonElement>('[data-review] button')].find((one) => one.textContent.trim() === name);
		if (!button) throw new Error(name + ' 단추가 없다');
		button.click();
		await settle();
	};
	await press('좋아요');
	await press('저장');
	look('?theme=night');
	await settle();
	expect(target.querySelector('[data-theme-row="paper"] [data-unsaved]')?.textContent).toMatch(/^평가 저장/);
	expect(showFailure).not.toHaveBeenCalled();
	answer.resolve();
	await vi.waitFor(() => { expect(showFailure).toHaveBeenCalledOnce(); });
	const [message, open, action] = showFailure.mock.calls[0] ?? [];
	expect([message, action]).toEqual(['「paper」의 평가를 저장하지 못했습니다. 저장 오류입니다.', '열기']);
	open();
	expect(moves.map((search) => new URLSearchParams(search).get('theme'))).toEqual(['paper']);
});

it('저장한 적 없는 초안의 파일을 다시 읽지 못한 것은 저장하지 못했다고 알리지 않는다', () => {
	const editor = { draft: { favorite: true }, saving: false, failure: '', readError: '파일을 다시 불러오지 못했습니다.', remote: null };
	expect(unsavedState(editor)).toBe('저장 안 됨');
	warnUnsaved(themes[0], editor, () => {});
	expect(showFailure).not.toHaveBeenCalled();
	warnUnsaved(themes[0], { ...editor, remote: {} }, () => {});
	expect(showFailure.mock.calls[0]?.[0]).toBe('「paper」의 평가를 저장하지 못했습니다. 다른 곳에서 먼저 바꿨습니다.');
});
