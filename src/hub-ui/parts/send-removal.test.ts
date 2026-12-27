/** 답을 잃은 삭제를 다시 시키지 않고 마쳤는지만 묻는지, 답의 뜻을 잘못 읽어 안 지웠다고 알리지 않는지 본다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sendRemoval } from './send-removal.ts';

const ask = vi.fn<Parameters<typeof sendRemoval>[0]>();
beforeEach(() => { vi.useFakeTimers(); ask.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

/** 답의 commit이 글이면 읽는다. */
const read = (raw: unknown) => typeof raw === 'object' && raw !== null && 'commit' in raw && typeof raw.commit === 'string' ? raw.commit : null;
async function sent() {
	const reply = sendRemoval(ask, read);
	await vi.advanceTimersByTimeAsync(12_000);
	return reply;
}
const answer = (status: number, body: object = { message: '까닭' }) => async () => Response.json(body, { status });
const cut = () => Promise.reject(new TypeError('끊김'));
/** 보낸 요청마다 붙인 머리글이다. */
const headers = () => ask.mock.calls.map(([, check]) => check);
const CHECK = { 'X-Hub-Removal-Check': '1' };

it.each<[string, () => Promise<Response>]>([
	['연결이 끊겼으면', cut], ['서버가 도중에 실패했으면', answer(500)], ['성공한 답을 읽을 수 없으면', async () => new Response('', { status: 200 })]
])('%s 다시 지우라고 하지 않고, 마쳤는지 물어 그 답을 받는다', async (_, lost) => {
	ask.mockImplementationOnce(lost).mockImplementationOnce(lost).mockImplementation(answer(200, { commit: 'c' }));
	expect(await sent()).toEqual({ ok: true, value: 'c' });
	expect(headers()).toEqual([{}, CHECK, CHECK]);
});

it('처음 요청을 거절한 답은 묻지 않고 그대로 준다', async () => {
	ask.mockImplementation(answer(409, { message: '쓰는 곳' }));
	expect(await sent()).toEqual({ ok: false, sure: true, same: true, raw: { message: '쓰는 곳' } });
	expect(headers()).toEqual([{}]);
});

it.each([[403, true], [404, false], [409, true], [412, false], [422, true]])('처음 요청을 %i로 거절하면 같은 것을 다시 고를 수 있는지 알려 준다', async (status, same) => {
	ask.mockImplementation(answer(status));
	expect(await sent()).toEqual({ ok: false, sure: true, same, raw: { message: '까닭' } });
});

it('물었을 때는 지우지 않았다는 412만 믿고, 잠겼거나 권한이 없다는 답에는 끝까지 묻고 모른다고 한다', async () => {
	ask.mockImplementationOnce(cut).mockImplementation(answer(412, { message: '삭제되지 않았습니다.' }));
	expect(await sent()).toEqual({ ok: false, sure: true, same: false, raw: { message: '삭제되지 않았습니다.' } });
	for (const status of [403, 409, 404, 503]) {
		ask.mockReset().mockImplementationOnce(cut).mockImplementation(answer(status));
		expect(await sent(), String(status)).toEqual({ ok: false, sure: false, same: false, raw: null });
		expect(headers()).toEqual([{}, CHECK, CHECK]);
	}
});

it('답이 오지 않는 요청은 5분 뒤에 끊고 묻는다', async () => {
	vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
		const controller = new AbortController();
		setTimeout(() => controller.abort(new DOMException('시간', 'TimeoutError')), ms);
		return controller.signal;
	});
	ask.mockImplementationOnce((signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
		.mockImplementation(answer(200, { commit: 'c' }));
	const reply = sendRemoval(ask, read);
	await vi.advanceTimersByTimeAsync(299_000);
	expect(ask).toHaveBeenCalledOnce();
	await vi.advanceTimersByTimeAsync(3_000);
	expect(await reply).toEqual({ ok: true, value: 'c' });
	vi.mocked(AbortSignal.timeout).mockRestore();
});
