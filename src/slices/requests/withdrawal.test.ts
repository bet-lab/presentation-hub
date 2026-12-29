import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatRequest, requestPath, type RequestJson, type RequestRow } from './index.ts';
import { isWithdrawn, settle, withdraw } from './withdrawal.svelte.ts';

const { showFailure, showResult } = vi.hoisted(() => ({
	showFailure: vi.fn<(message: string, run: () => void, action?: string, id?: string, closed?: () => void) => void>(),
	showResult: vi.fn<(message: string, options?: { closed?: () => void; action?: { label: string; run(): void } }) => void>()
}));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking: vi.fn(), hideResult: vi.fn() }));

const commit = 'c'.repeat(40);
const send = vi.fn<typeof fetch>();
const refresh = vi.fn(async () => {});
const open = vi.fn();
const screen = { base: '/hub', refresh, open };
let count = 0;

/** 파일마다 다른 요청이라 시험끼리 숨긴 줄을 나누지 않는다. */
function row(text = '제목 아래 여백을 조금 더 주세요.', tag = 'a'): RequestRow {
	const id = `edc47f50-3188-4ad8-8020-1268eb15${String(count).padStart(4, '0')}`;
	const request: RequestJson = { id, at: '2026-12-22T08:00:00Z', target: { segment: 'first' }, text, status: 'open' };
	return { workspace: 'paper', file: requestPath('book', id) ?? '', deck: 'book', id, etag: '"' + tag.repeat(64) + '"', raw: formatRequest(request), request, issues: [] };
}

beforeEach(() => {
	count += 1;
	vi.clearAllMocks();
	vi.stubGlobal('fetch', send);
});
afterEach(() => vi.unstubAllGlobals());

it('답을 기다리지 않고 목록에서 빼고, 되돌리면 지운 커밋을 지목해 다시 보인다', async () => {
	const one = row('\n  둘레의 여백을 스물네 글자보다 길게 적은 요청의 첫 줄입니다.\n둘째 줄');
	const url = '/hub/api/w/paper/requests/decks/book/' + one.id;
	let reply: (response: Response) => void = () => undefined;
	send.mockReturnValueOnce(new Promise((resolve) => { reply = resolve; }));
	const work = withdraw(one, screen);
	expect(isWithdrawn(one)).toBe(true);
	void withdraw(one, screen);
	reply(Response.json({ commit }));
	await work;
	expect(send).toHaveBeenCalledTimes(1);
	const [address, init] = send.mock.calls[0];
	expect([address, init?.method, new Headers(init?.headers).get('if-match')]).toEqual([url, 'DELETE', one.etag]);
	expect(new Headers(init?.headers).get('content-type')).toBe('application/octet-stream');
	expect(refresh).toHaveBeenCalledOnce();
	const [message, options] = showResult.mock.calls[0];
	expect(message).toBe('「둘레의 여백을 스물네 글자보다 길게 적은 요…」 요청을 삭제했습니다.');
	expect(options?.action?.label).toBe('되돌리기');

	send.mockResolvedValueOnce(new Response(null, { status: 201 }));
	options?.action?.run();
	await expect.poll(() => isWithdrawn(one)).toBe(false);
	expect([send.mock.calls[1][0], send.mock.calls[1][1]?.method, send.mock.calls[1][1]?.body]).toEqual([url, 'POST', JSON.stringify({ undelete: commit })]);
	expect(showFailure).not.toHaveBeenCalled();
});

it('그 사이 에이전트가 답했으면 줄을 되살리고 서버가 준 이유와 요청으로 가는 단추를 보인다', async () => {
	const one = row();
	const message = '그 사이 요청이 바뀌어 취소하지 않았습니다. 최신 내용을 확인해 주세요.';
	send.mockResolvedValueOnce(Response.json({ message }, { status: 412 }));
	await withdraw(one, screen);
	expect(refresh).toHaveBeenCalledOnce();
	expect(isWithdrawn(one)).toBe(false);
	expect(showResult).not.toHaveBeenCalled();
	const [text, run, action] = showFailure.mock.calls[0];
	expect([text, action]).toEqual(['「제목 아래 여백을 조금 더 주세요.」: ' + message, '요청 보기']);
	run();
	expect(open).toHaveBeenCalledOnce();
});

it('연결이 끊기거나 서버가 결과를 모르면 거두었다고 하지 않고, 목록을 읽은 뒤에 알린다', async () => {
	for (const lost of [() => Promise.reject(new Error('끊김')), () => Promise.resolve(Response.json({ message: '저장 중' }, { status: 503 }))]) {
		count += 1;
		const one = row();
		vi.clearAllMocks();
		send.mockImplementationOnce(lost);
		refresh.mockImplementationOnce(async () => { expect(showFailure).not.toHaveBeenCalled(); });
		await withdraw(one, screen);
		expect(showFailure.mock.calls[0][0]).toContain('요청을 삭제했는지 확인하지 못했습니다.');
		expect(isWithdrawn(one)).toBe(false);
	}
});

it('숨긴 것은 거둔 그 판뿐이고, 새 목록에서 빠지면 더 숨기지 않는다', async () => {
	const one = row();
	send.mockResolvedValueOnce(Response.json({ commit }));
	await withdraw(one, screen);
	expect(isWithdrawn({ ...one, etag: '"' + 'b'.repeat(64) + '"' })).toBe(false);
	// 새 목록을 아직 읽지 못했거나 다른 작업 공간의 목록이면 그대로 숨긴다.
	settle('paper', [one]);
	settle(null, []);
	expect(isWithdrawn(one)).toBe(true);
	settle('paper', []);
	expect(isWithdrawn(one)).toBe(false);
});

it('삭제 알림을 닫거나 기한이 끝났을 때만 대기를 끝낸다. 복원 중과 다시 시도할 때도 알린다', async () => {
	vi.useFakeTimers();
	try {
		const row1 = row();
		const response = () => Response.json({ commit }, { headers: { 'X-Hub-Request-Undo': 'open' } });
		const waiting = () => new Response(null, { status: 204 });
		send.mockImplementation(async () => waiting()).mockResolvedValueOnce(response());
		await withdraw(row1, screen);
		const headers = (i: number) => new Headers(send.mock.calls[i]?.[1]?.headers);
		expect(headers(0).get('x-hub-request-undo')).toBe('watch');
		await vi.advanceTimersByTimeAsync(20_000);
		expect(headers(1).get('x-hub-request-undo')).toBe('open');
		expect(send.mock.calls[1][1]?.body).toBe(JSON.stringify({ toast: commit }));
		expect(headers(1).get('if-none-match')).toBe('*');
		const held = Promise.withResolvers<Response>();
		send.mockReturnValueOnce(held.promise);
		const offer = showResult.mock.calls[0][1];
		offer?.action?.run();
		offer?.closed?.();
		await vi.advanceTimersByTimeAsync(20_000);
		expect(headers(3).get('x-hub-request-undo')).toBe('open');
		held.resolve(Response.json({ message: '다시 시도하세요.' }, { status: 503 }));
		await vi.advanceTimersByTimeAsync(20_000);
		expect(headers(4).get('x-hub-request-undo')).toBe('open');
		showFailure.mock.calls[0][4]?.();
		expect(headers(5).get('x-hub-request-undo')).toBe('closed');
		await vi.advanceTimersByTimeAsync(60_000);
		expect(send.mock.calls).toHaveLength(6);
	} finally {
		vi.useRealTimers();
	}
});
