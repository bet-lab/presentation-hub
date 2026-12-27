/** 저장은 끝났는데 답만 잃은 요청이 앞서 준 답을 받아 오는지 본다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sendAgain } from './send-again.ts';

const ask = vi.fn<Parameters<typeof sendAgain>[0]>();
beforeEach(() => { vi.useFakeTimers(); ask.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

/** 답의 commit이 글이면 읽는다. */
const read = (raw: unknown) => typeof raw === 'object' && raw !== null && 'commit' in raw && typeof raw.commit === 'string' ? raw.commit : null;
async function sent() {
	const reply = sendAgain(ask, read);
	await vi.advanceTimersByTimeAsync(12_000);
	return reply;
}
const done = () => Response.json({ commit: 'c' });

it.each<[string, () => Promise<Response>]>([
	['연결이 끊겼으면', () => Promise.reject(new TypeError('끊김'))], ['서버가 도중에 실패했으면', async () => Response.json({ message: '오류' }, { status: 500 })],
	['성공한 답을 읽을 수 없으면', async () => new Response('', { status: 200 })]
])('%s 같은 요청을 다시 보내 앞서 한 일의 답을 받는다', async (_, lost) => {
	ask.mockImplementationOnce(lost).mockImplementationOnce(lost).mockImplementation(async () => done());
	expect(await sent()).toEqual({ ok: true, value: 'c' });
	expect(ask).toHaveBeenCalledTimes(3);
});

it('거절한 답은 다시 묻지 않고 그대로 준다', async () => {
	ask.mockImplementation(async () => Response.json({ message: '쓰는 곳' }, { status: 409 }));
	expect(await sent()).toEqual({ ok: false, raw: { message: '쓰는 곳' }, sure: true });
	expect(ask).toHaveBeenCalledOnce();
});

it('답이 오지 않는 요청은 5분 뒤에 끊고 다시 보낸다', async () => {
	vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
		const controller = new AbortController();
		setTimeout(() => controller.abort(new DOMException('시간', 'TimeoutError')), ms);
		return controller.signal;
	});
	ask.mockImplementationOnce((signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
		.mockImplementation(async () => done());
	const reply = sendAgain(ask, read);
	await vi.advanceTimersByTimeAsync(299_000);
	expect(ask).toHaveBeenCalledOnce();
	await vi.advanceTimersByTimeAsync(3_000);
	expect(await reply).toEqual({ ok: true, value: 'c' });
	vi.mocked(AbortSignal.timeout).mockRestore();
});

it('끝내 답을 받지 못하면 그 일을 했는지 모른다고 알리고, 서버가 적은 마지막 까닭은 남긴다', async () => {
	ask.mockRejectedValue(new TypeError('끊김'));
	expect(await sent()).toEqual({ ok: false, raw: null, sure: false });
	ask.mockReset().mockImplementation(async () => Response.json({ message: '아직' }, { status: 503 }));
	expect(await sent()).toEqual({ ok: false, raw: { message: '아직' }, sure: false });
	expect(ask).toHaveBeenCalledTimes(3);
});
