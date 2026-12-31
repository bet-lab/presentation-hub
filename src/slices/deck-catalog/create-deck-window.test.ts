/** 만드는 몇 초 동안 창을 닫거나 다시 열 때 새 덱 창이 무엇을 채우고 알리는지 본다. */
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import type { ChosenSlides } from './create-deck.client.ts';
import { showCreateDeck } from './create-deck-harness.client.ts';

const { showResult, showWorking } = vi.hoisted(() => ({ showResult: vi.fn(), showWorking: vi.fn() }));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure: vi.fn() }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking, hideResult: vi.fn() }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
afterEach(() => { vi.clearAllMocks(); });

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const etag = '"' + 'a'.repeat(64) + '"';

/** 서버의 답과 편집기로 가는 이동을 붙들어 둔 새 덱 창. 둘째 덱부터는 답이 오지 않는다 */
function screen() {
	const answer = Promise.withResolvers<{ ok: true; etag: string }>();
	const createDeckFile = vi.fn<(input: { id: string }) => typeof answer.promise>(() => new Promise(() => {})).mockReturnValueOnce(answer.promise);
	const shown = showCreateDeck({
		ports: { languages: { choices: [], rank: () => 0, note: () => '', refusal: () => '', warning: () => '' }, deckIdIssue: () => null, createDeckFile, openEditor: () => new Promise(() => {}), openList: async () => {} },
		writable: true, taken: () => false, retry: () => {}
	});
	onTestFinished(shown.close);
	const field = (id: string) => {
		const found = document.getElementById(id);
		if (!(found instanceof HTMLInputElement)) throw new Error(id + ' 칸이 없다');
		return found;
	};
	return {
		answer, createDeckFile, field,
		text: () => document.querySelector('[role=dialog]')?.textContent ?? '',
		async open(title: string, chosen?: ChosenSlides) {
			shown.open(chosen);
			await settle();
			field('deck-title').value = title;
			field('deck-title').dispatchEvent(new Event('input', { bubbles: true }));
			await settle();
		},
		async press(name: string) {
			const button = [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find((one) => one.textContent.trim() === name);
			if (!button) throw new Error(name + ' 단추가 없다');
			button.click();
			await settle();
		}
	};
}

it('앞의 덱을 만드는 동안 다시 열면 그 id를 비켜 채워 곧바로 만들 수 있다', async () => {
	const { answer, createDeckFile, field, open, press } = screen();
	onTestFinished(() => answer.resolve({ ok: true, etag }));
	await open('세포 자동자');
	const first = field('deck-id').value;
	await press('만들기');
	await press('닫기');
	await open('건물 에너지');
	const second = field('deck-id').value;
	expect(second).not.toBe(first);
	await press('만들기');
	expect(createDeckFile.mock.calls.map(([{ id }]) => id)).toEqual([first, second]);
});

it('편집기를 여는 사이에 닫으면 만든 덱을 여는 알림을 남긴다', async () => {
	const { answer, open, press, text } = screen();
	await open('하나');
	await press('만들기');
	expect(text()).toContain('저장하는 중입니다');
	answer.resolve({ ok: true, etag });
	await vi.waitFor(() => { expect(text()).toContain('편집기를 여는 중입니다'); });
	await press('닫기');
	expect(showWorking).not.toHaveBeenCalled();
	const [message, options] = showResult.mock.calls[0] ?? [];
	expect([message, options?.action.label]).toEqual(['「하나」 덱을 만들었습니다.', '덱 열기']);
	expect(showResult).toHaveBeenCalledOnce();
});

it('편집기로 가는 이동이 늦는 동안 다음 덱을 만들면 그 덱은 아직 만드는 중으로 보이고, 닫아도 만들었다고 알리지 않는다', async () => {
	const { answer, open, press, text } = screen();
	await open('하나');
	await press('만들기');
	answer.resolve({ ok: true, etag });
	await vi.waitFor(() => { expect(text()).toContain('편집기를 여는 중입니다'); });
	await press('닫기');
	showResult.mockClear();
	await open('둘');
	await press('만들기');
	expect(text()).toContain('저장하는 중입니다');
	await press('닫기');
	expect(showResult).not.toHaveBeenCalled();
	expect(showWorking.mock.calls.map(([, message]) => message)).toEqual(['「둘」 덱을 만드는 중입니다.']);
});

it('고른 슬라이드로 열면 창과 장수, 테마가 바로 뜨고, 내용을 읽을 때까지 「만들기」만 기다린다', async () => {
	const { createDeckFile, field, open, press, text } = screen();
	const read = Promise.withResolvers<Awaited<ReturnType<ChosenSlides['read']>>>();
	await open('묶음', { count: 3, theme: 'night', read: () => read.promise });
	expect(text()).toContain('고른 슬라이드 3장으로 시작합니다.');
	expect(document.querySelector<HTMLSelectElement>('#deck-theme')?.value).toBe('night');
	field('deck-id').value = 'kit';
	field('deck-id').dispatchEvent(new Event('input', { bubbles: true }));
	await press('만들기');
	expect(createDeckFile).not.toHaveBeenCalled();
	const deck = { v: 1 as const, id: 'new-deck', title: '새 덱', canvas: { w: 1280 as const, h: 720 as const }, theme: 'night', segments: [] };
	read.resolve({ ok: true, deck });
	await settle();
	await press('만들기');
	expect(createDeckFile.mock.calls).toMatchObject([[{ id: 'kit', source: { deck: { ...deck, id: 'kit', title: '묶음' } } }]]);
});

it('고른 슬라이드를 읽지 못하면 까닭을 보이고 만들지 않는다. 다시 연 빈 덱 창에는 남지 않는다', async () => {
	const { createDeckFile, open, press, text } = screen();
	await open('묶음', { count: 1, theme: 'default', read: async () => ({ ok: false, message: '고른 슬라이드가 바뀌었습니다.' }) });
	expect(text()).toContain('고른 슬라이드가 바뀌었습니다.');
	await press('만들기');
	expect(createDeckFile).not.toHaveBeenCalled();
	await press('취소');
	await open('빈 덱');
	expect(text()).toContain('빈 덱을 만듭니다.');
	expect(text()).not.toContain('고른 슬라이드가 바뀌었습니다.');
});
