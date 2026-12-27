// 슬라이드를 지우는 단추의 글과 버전이 함께 사라졌을 때의 알림을 본다.
import { beforeEach, expect, it, vi } from 'vitest';
import type { EditJson } from './edit.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import { removalText, removeSlides } from './removal.svelte.ts';

const { showResult } = vi.hoisted(() => ({ showResult: vi.fn<(message: string, options?: { action?: { run(): void } }) => void>() }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, hideResult: vi.fn() }));
beforeEach(() => showResult.mockClear());

const look = { scene: 'map', sceneVersion: 1, seed: 1, props: {}, beats: [] };
const USED: { use: true } = { use: true };
const takes = (count: number) => Array.from({ length: count }, (_, at) =>
	(at ? { id: 'v' + at, name: `버전 ${at + 1}`, ...look } : { id: 'v0', name: '버전 1', ...USED }));
const deck: DeckJson = {
	v: 1, id: 'demo', title: '도시', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [{ id: 'a', ...look }, { id: 'b', ...look, takes: takes(3) }, { id: 'c', ...look, takes: takes(2) }]
};
function part(chosen: string[], commits = true) {
	const view: EditorView = {
		deck, chosen, segment: null, target: null, warnings: [], preview: null, writable: true, peek: null, readOnly: false, savedTag: null, revision: 1,
		library: 0, generation: { id: 'a'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [] } }, previews: {}
	};
	const commit = vi.fn<(op: EditJson) => boolean>(() => commits);
	const takeBack = vi.fn(() => true);
	const part: EditorPart = { view, actions: {
		commit, takeBack, select: vi.fn(), choose: vi.fn(), current: () => view, cancel: vi.fn(), notify: vi.fn(), preview: () => false,
		freshId: () => 'new', media: async () => ({ ok: false, message: '매체 없음' }), draft: () => () => undefined, lost: vi.fn(),
		saved: async () => true, presentCopy: vi.fn(), withCommit: (run) => run(), transfer: vi.fn(), stands: vi.fn(), forget: vi.fn(), unsent: () => false
	} };
	return { ...part, commit, takeBack };
}
/** 마지막 알림의 글과 단추 */
const told = () => {
	const [message, options] = showResult.mock.calls.at(-1) ?? [];
	return { message, action: options?.action };
};

it.each([
	['a', { name: '슬라이드 삭제', versions: '' }],
	['b', { name: '슬라이드 삭제', versions: '버전 3개 모두' }],
	['ac', { name: '슬라이드 2장 삭제', versions: '버전 2개 포함' }],
	['abc', { name: '슬라이드 3장 삭제', versions: '버전 5개 포함' }]
])('고른 것이 %s이면 함께 사라지는 버전을 세어 적는다', (chosen, text) => {
	expect(removalText({ deck, chosen: [...chosen] })).toEqual(text);
});

it('버전이 함께 사라졌을 때만 알리고, 되돌리기는 지운 그 연산에만 듣는다', () => {
	expect(removeSlides(part(['a']))).toBe(true);
	expect(showResult).not.toHaveBeenCalled();
	const one = part(['b']);
	expect(removeSlides(one)).toBe(true);
	expect(told().message).toBe('2번 슬라이드를 버전 3개와 함께 삭제했습니다.');
	told().action?.run();
	expect(one.takeBack).toHaveBeenCalledExactlyOnceWith(one.commit.mock.calls[0][0]);
	expect(showResult).toHaveBeenCalledOnce();
	expect(removeSlides(part(['b', 'c']))).toBe(true);
	expect(told().message).toBe('슬라이드 2장을 버전 5개와 함께 삭제했습니다.');
});

it('뒤에 다른 편집이 있으면 되돌리지 않은 까닭을 알리고, 지우지 못했으면 알리지 않는다', () => {
	const one = part(['b']);
	one.takeBack.mockReturnValue(false);
	removeSlides(one);
	told().action?.run();
	expect(told().message).toBe('그 뒤에 덱이 바뀌어 되돌리지 않았습니다.');
	showResult.mockClear();
	expect(removeSlides(part(['b'], false))).toBe(false);
	expect(showResult).not.toHaveBeenCalled();
});
