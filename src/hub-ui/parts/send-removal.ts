/**
 * 지우기 요청은 한 번만 보낸다. 답을 잃으면 무엇을 되돌릴지 알 수 없으므로 앞의 삭제를 마쳤는지 따로 묻는다. 삭제를 다시 보내면 그 사이 다른 창에서
 * 되돌린 자료를 또 지울 수 있다.
 */
/** 묻기 전에 쉬는 시간이다. 허브를 다시 띄우는 동안을 넘긴다. */
const WAITS_MS = [2_000, 10_000];
/** 한 번을 기다리는 시간이다. 서버는 남은 내용을 모두 짓고 검사한 뒤에 답한다. */
const ANSWER_MS = 5 * 60_000;

/** sure가 참이면 지우지 않은 것이고 raw는 까닭을 적은 답의 본문이다. 거짓이면 지웠는지 알 수 없다. same은 고른 자료가 바뀌거나 없어진 것이 아니어서 같은 것을 다시 고를 수 있다는 뜻이다. */
export type Reply<T> = { ok: true; value: T } | { ok: false; sure: boolean; same: boolean; raw: unknown };

/**
 * remove는 삭제를 한 번 보내고 ask는 마쳤는지 묻는 GET을 보낸다. signal이 끊기면 그만둔다. 삭제마다 새 번호를 지어 머리글로 보내고 물을 때는 그
 * 번호만 보낸다. 서버가 커밋에 적어 두므로, 되돌린 뒤 다른 창이 다시 지운 커밋을 이 화면의 삭제로 받지 않는다. read가 읽지 못한 성공은 답을 잃은
 * 것과 같다. 5xx는 저장을 마친 뒤에도 나올 수 있어 묻는다. 묻는 요청은 412일 때만 삭제가 남아 있지 않은 것이다. 잠겼거나 권한이 없다는 답은 앞의
 * 삭제가 어떻게 됐는지 알려 주지 않는다.
 */
export async function sendRemoval<T>(
	{ remove, ask }: {
		remove(signal: AbortSignal, headers: Record<string, string>): Promise<Response>; ask(signal: AbortSignal, search: string): Promise<Response>;
	}, read: (raw: unknown) => T | null
): Promise<Reply<T>> {
	const number = crypto.randomUUID();
	for (const wait of [0, ...WAITS_MS]) {
		if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
		try {
			const signal = AbortSignal.timeout(ANSWER_MS);
			const response = await (wait ? ask(signal, '?number=' + number) : remove(signal, { 'X-Hub-Removal': number }));
			const raw: unknown = await response.json().catch(() => null);
			const value = response.ok ? read(raw) : null;
			if (value !== null) return { ok: true, value };
			if (wait ? response.status === 412 : response.status >= 400 && response.status < 500) return { ok: false, sure: true, same: ![404, 412].includes(response.status), raw };
		} catch {
			// 연결이 끊겼거나 기다리는 시간을 넘겼다.
		}
	}
	return { ok: false, sure: false, same: false, raw: null };
}
