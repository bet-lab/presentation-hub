import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { attachWindow, isMaking, startDeck } from './deck-creation.svelte.ts';
import type { DeckCreation } from './ports.ts';

const { showFailure, showResult, showWorking, hideResult } = vi.hoisted(() => ({
	showFailure: vi.fn<(message: string, retry: () => void, action?: string, id?: string) => void>(),
	showResult: vi.fn<(message: string, options?: { id?: string; action?: { label: string; run(): void } }) => void>(),
	showWorking: vi.fn<(id: string, message: string) => void>(),
	hideResult: vi.fn<(id: string) => void>()
}));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking, hideResult }));

const etag = '"' + 'a'.repeat(64) + '"';
const reason = '허브 밖에서 바뀐 파일이나 중단 기록을 먼저 확인해 주세요.';
const exists = async () => false;
const theme = 'default';
type Answer = Awaited<ReturnType<DeckCreation['createDeckFile']>>;

/** 서버의 답을 붙들어 둔 배선 */
function held(workspace?: string) {
	const { promise, resolve } = Promise.withResolvers<Answer>();
	const ports = {
		workspace, languages: { choices: [], rank: () => 0, note: () => '', refusal: () => '', warning: () => '' }, deckIdIssue: () => null, createDeckFile: vi.fn(() => promise),
		openEditor: vi.fn(async () => {}), openList: vi.fn(async () => {})
	};
	return { ports, answer: resolve };
}

beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() }); });
afterEach(() => {
	vi.clearAllMocks();
	vi.unstubAllGlobals();
});

it('창이 지켜보는 동안에는 알리지 않고 답을 창에 넘긴다. 만드는 중인 id는 쓰인 것으로 본다', async () => {
	const { ports, answer } = held('draft');
	const work = startDeck({ draft: { id: 'one', title: '하나', theme, copy: null }, ports, exists });
	expect([isMaking('one', 'draft'), isMaking('one'), isMaking('two', 'draft')]).toEqual([true, false, false]);
	answer({ ok: true, etag });
	expect(await work.answer).toBeNull();
	expect(isMaking('one', 'draft')).toBe(false);
	work.leave();
	for (const toast of [showWorking, showResult, showFailure]) expect(toast).not.toHaveBeenCalled();
	expect(ports.openEditor).not.toHaveBeenCalled();
	// 편집기가 열리기 전에 닫았을 때만 창이 따로 부른다
	work.announce();
	expect(showResult).toHaveBeenCalledExactlyOnceWith('「하나」 덱을 만들었습니다.', expect.objectContaining({ id: 'deck-creation:draft/one' }));
});

it('창을 닫으면 요청을 이어 가고, 끝나면 같은 자리의 알림에서 덱을 연다', async () => {
	const { ports, answer } = held();
	const work = startDeck({ draft: { id: 'one', title: ' 하나 ', theme, copy: null }, ports, exists });
	work.leave();
	expect(showWorking).toHaveBeenCalledExactlyOnceWith('deck-creation:/one', '「하나」 덱을 만드는 중입니다.');
	answer({ ok: true, etag });
	await work.answer;
	expect(ports.createDeckFile).toHaveBeenCalledOnce();
	expect(ports.openEditor).not.toHaveBeenCalled();
	const [message, options] = showResult.mock.calls[0] ?? [];
	expect([message, options?.id, options?.action?.label]).toEqual(['「하나」 덱을 만들었습니다.', 'deck-creation:/one', '덱 열기']);
	options?.action?.run();
	expect(ports.openEditor).toHaveBeenCalledExactlyOnceWith('one');
});

it.each(['목록에 있을 때', '다른 화면에 있을 때'])('창을 닫은 뒤 실패하면 적은 것을 잃지 않고 다시 연다: %s', async (place) => {
	const { ports, answer } = held('draft');
	const draft = { id: 'two', title: '하나 사본', theme, copy: { from: 'one', name: '하나', etag } };
	const open = vi.fn();
	const listed = place === '목록에 있을 때';
	let detach = attachWindow('draft', open);
	const work = startDeck({ draft, ports, exists });
	work.leave();
	if (!listed) detach();
	answer({ ok: false, message: reason });
	await work.answer;
	expect(hideResult).toHaveBeenCalledWith('deck-creation:draft/two');
	const [message, retry, action] = showFailure.mock.calls[0] ?? [];
	expect([message, action]).toEqual([`「하나 사본」: ${reason}`, '다시 열기']);
	retry?.();
	if (!listed) {
		expect(open).not.toHaveBeenCalled();
		expect(ports.openList).toHaveBeenCalledOnce();
		detach = attachWindow('draft', open);
	}
	expect(open).toHaveBeenCalledExactlyOnceWith(draft, { message: reason });
	detach();
	// 이어받은 창은 한 번만 연다
	attachWindow('draft', open)();
	expect(open).toHaveBeenCalledOnce();
});

it('만드는 데 걸린 시간을 다음에 보일 수 있게 적고, 실패한 시간은 적지 않는다', async () => {
	vi.useFakeTimers({ toFake: ['performance'] });
	try {
		const failed = held();
		const first = startDeck({ draft: { id: 'one', title: '하나', theme, copy: null }, ports: failed.ports, exists });
		vi.advanceTimersByTime(3_000);
		failed.answer({ ok: false, message: reason });
		await first.answer;
		expect(localStorage.setItem).not.toHaveBeenCalled();
		const { ports, answer } = held();
		const second = startDeck({ draft: { id: 'one', title: '하나', theme, copy: null }, ports, exists });
		vi.advanceTimersByTime(9_400);
		answer({ ok: true, etag });
		await second.answer;
		expect(localStorage.setItem).toHaveBeenCalledExactlyOnceWith('ph-deck-creation-ms', '9400');
	} finally {
		vi.useRealTimers();
	}
});
