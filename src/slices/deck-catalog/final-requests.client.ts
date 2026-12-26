/** 최종본 목록을 받고, 보관하고, 이름을 바꾸고, 지우고, 되돌린다. 답을 받지 못한 쓰기는 다시 보내지 않고 목록에서 확인하게 한다. */
import { readFinal, readFinalList, readKeepAnswer, type FinalListJson, type FinalRow, type KeepAnswer } from './final.wire.ts';

type Failed = { ok: false; message: string };
type Request = typeof fetch;

/** 허브가 검사를 마치기를 기다리며 다시 묻는 간격 */
const AGAIN_MS = 1_500;

/** revision 은 이 목록을 읽을 때까지 허브가 보낸 알림의 판이다. 답이 200 이 아니거나 꼴이 틀리거나 닿지 못하면 null 이다 */
export async function loadFinals(
	url: string, signal: AbortSignal, request: Request = fetch
): Promise<(FinalListJson & { revision: string | null }) | null> {
	try {
		const response = await request(url, { cache: 'no-store', redirect: 'error', signal });
		const list = response.status === 200 ? readFinalList(await response.json()) : null;
		return list && { ...list, revision: response.headers.get('X-Hub-Event-Revision') };
	} catch {
		return null;
	}
}

/** 거절한 답의 글. 서버가 적은 문장이 있으면 그것이다 */
function reason(raw: unknown, fallback: string): string {
	return raw && typeof raw === 'object' && 'message' in raw && typeof raw.message === 'string' && raw.message ? raw.message : fallback;
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
	const timer = setTimeout(done, ms);
	function done() {
		clearTimeout(timer);
		signal.removeEventListener('abort', done);
		resolve();
	}
	signal.addEventListener('abort', done);
	if (signal.aborted) done();
});

export type Kept = Extract<KeepAnswer, { state: 'kept' | 'refused' }> | { state: 'failed'; message: string };

/**
 * 지금 저장된 판을 허브가 아직 검사하고 있으면 끝날 때까지 같은 요청을 다시 보낸다. 그동안 checking 을 부른다. anyway 는 까닭을 보고도
 * 그대로 보관하겠다고 한 구운 파일의 해시다
 */
export async function keepFinal(
	{ url, deck, etag, name, anyway, signal, checking, request = fetch, pause = wait }: {
		url: string; deck: string; etag: string; name: string; anyway?: string; signal: AbortSignal;
		checking(): void; request?: Request; pause?: typeof wait;
	}
): Promise<Kept> {
	const unknown = '보관했는지 확인하지 못했습니다. 최종본 목록을 확인해 주세요.';
	const body = JSON.stringify({ deck, etag, name, anyway });
	while (!signal.aborted) {
		try {
			const response = await request(url, {
				method: 'POST', redirect: 'error', signal, body, headers: { 'Content-Type': 'application/json' }
			});
			const raw: unknown = await response.json().catch(() => null);
			if (response.status === 412) return { state: 'failed', message: '그사이 덱이 바뀌어 보관하지 않았습니다. 다시 보관해 주세요.' };
			const answer = readKeepAnswer(raw);
			if (answer?.state === 'kept' || answer?.state === 'refused') return answer;
			if (answer === null) {
				return { state: 'failed', message: response.ok || response.status >= 500 ? unknown : reason(raw, '최종본을 보관하지 못했습니다.') };
			}
		} catch {
			return { state: 'failed', message: unknown };
		}
		checking();
		await pause(AGAIN_MS, signal);
	}
	return { state: 'failed', message: '보관을 멈췄습니다.' };
}

/** 요청 하나를 보내고 성공이면 read 가 읽은 값을 준다 */
async function send<T>(
	url: string, { read, failed, unknown, request, ...init }: RequestInit & {
		read(raw: unknown): T | null; failed: string; unknown: string; request: Request;
	}
): Promise<{ ok: true; value: T } | Failed> {
	try {
		const response = await request(url, { ...init, redirect: 'error' });
		const raw: unknown = await response.json().catch(() => null);
		const value = response.ok ? read(raw) : null;
		if (value !== null) return { ok: true, value };
		return { ok: false, message: response.ok || response.status >= 500 ? unknown : reason(raw, failed) };
	} catch {
		return { ok: false, message: unknown };
	}
}

const JSON_BODY = { 'Content-Type': 'application/json' };
type Target = { url: string; signal: AbortSignal; request?: Request };

export const renameFinal = ({ url, etag, name, signal, request = fetch }: Target & { etag: string; name: string }) => send<FinalRow>(url, {
	method: 'PUT', signal, request, body: JSON.stringify({ name }), headers: { ...JSON_BODY, 'If-Match': etag }, read: readFinal,
	failed: '이름을 바꾸지 못했습니다.', unknown: '이름이 바뀌었는지 확인하지 못했습니다. 목록을 확인해 주세요.'
});

export const removeFinal = ({ url, etag, signal, request = fetch }: Target & { etag: string }) => send<string>(url, {
	method: 'DELETE', signal, request,
	// 본문이 없어도 형식을 적는다. SvelteKit은 형식 없는 DELETE를 폼 전송으로 보고 거절한다.
	headers: { 'Content-Type': 'application/octet-stream', 'If-Match': etag },
	read: (raw) => raw && typeof raw === 'object' && 'commit' in raw && typeof raw.commit === 'string' ? raw.commit : null,
	failed: '최종본을 삭제하지 못했습니다.', unknown: '최종본이 삭제됐는지 확인하지 못했습니다. 목록을 확인해 주세요.'
});

export const restoreFinal = ({ url, commit, signal, request = fetch }: Target & { commit: string }) => send<FinalRow>(url, {
	method: 'POST', signal, request, body: JSON.stringify({ undelete: commit }), headers: { ...JSON_BODY, 'If-None-Match': '*' }, read: readFinal,
	failed: '최종본을 되돌리지 못했습니다.', unknown: '최종본을 되돌렸는지 확인하지 못했습니다. 목록을 확인해 주세요.'
});
