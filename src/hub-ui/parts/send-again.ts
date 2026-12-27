/**
 * 답을 받을 때까지 같은 요청을 다시 보낸다. 저장은 마쳤는데 답만 잃으면 무엇을 되돌릴지 알 수 없기 때문이다. 이미 한 일이면 서버가 앞서 준 답을
 * 다시 주는 요청에만 쓴다.
 */
/** 다시 보내기 전에 쉬는 시간이다. 허브를 다시 띄우는 동안을 넘긴다. */
const WAITS_MS = [2_000, 10_000];
/** 한 번을 기다리는 시간이다. 서버는 남은 내용을 모두 짓고 검사한 뒤에 답한다. */
const ANSWER_MS = 5 * 60_000;

/** raw는 거절한 답의 본문이다. sure가 거짓이면 서버가 그 일을 했는지 알 수 없다. */
export type Reply<T> = { ok: true; value: T } | { ok: false; raw: unknown; sure: boolean };

/**
 * ask는 요청을 한 번 보내는 일이고, signal이 끊기면 그만둔다. read가 읽지 못한 성공은 답을 잃은 것과 같다. 5xx는 저장을 마친 뒤에도 나올 수 있어
 * 다시 묻고, 마지막까지 그러면 그 답을 준다.
 */
export async function sendAgain<T>(ask: (signal: AbortSignal) => Promise<Response>, read: (raw: unknown) => T | null): Promise<Reply<T>> {
	let last: Reply<T> = { ok: false, raw: null, sure: false };
	for (const wait of [0, ...WAITS_MS]) {
		if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
		try {
			const response = await ask(AbortSignal.timeout(ANSWER_MS));
			const raw: unknown = await response.json().catch(() => null);
			const value = response.ok ? read(raw) : null;
			if (value !== null) return { ok: true, value };
			last = { ok: false, raw, sure: !response.ok && response.status < 500 };
			if (last.sure) return last;
		} catch {
			// 연결이 끊겼거나 기다리는 시간을 넘겼다.
		}
	}
	return last;
}
