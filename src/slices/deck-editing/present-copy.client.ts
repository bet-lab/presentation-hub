/** 지금 화면의 덱을 발표할 사본으로 서버에 적는다. 저장과 따로 보내므로 저장이 도는 중이거나 실패했어도 된다. */
import { fitsRequest, readFailure } from './save-api.wire.ts';
import { TOO_LARGE } from './save.client.ts';

export const PRESENT_FAILED = '서버에 연결하지 못해 발표를 열지 않았습니다. 다시 시도해 주세요.';

/**
 * tag는 서버에 있다고 아는 판이고 sent는 저장하러 보내고 답을 받지 못한 본문이다. 서버는 저장된 덱이 이 둘인 동안에만 사본을 열고,
 * 이 편집이 저장된 뒤에는 저장된 덱을 연다. sent가 이 덱과 같으면 그것이 저장된 때부터다.
 */
export async function sendPresentCopy(
	{ url, text, tag, sent, signal, request }: {
		url: string; text: string; tag: string; sent: string | null; signal: AbortSignal; request: typeof fetch;
	}
): Promise<{ ok: true; copy: string } | { ok: false; message: string }> {
	if (!fitsRequest(text)) return { ok: false, message: TOO_LARGE };
	try {
		const headers = new Headers({ 'Content-Type': 'application/json', 'If-Match': tag });
		if (sent !== null && sent !== text) headers.set('X-Deck-Sent', await tagOf(sent));
		const response = await request(url + '/present', { method: 'POST', body: text, headers, redirect: 'error', signal });
		const raw: unknown = await response.json().catch(() => null);
		if (response.status === 201 && raw && typeof raw === 'object' && 'copy' in raw && typeof raw.copy === 'string' && /^[0-9a-f]{64}$/.test(raw.copy)) {
			return { ok: true, copy: raw.copy };
		}
		return { ok: false, message: readFailure(raw, PRESENT_FAILED) };
	} catch {
		return { ok: false, message: PRESENT_FAILED };
	}
}

/** 서버가 이 본문을 저장했을 때의 태그다. */
async function tagOf(text: string) {
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return '"' + Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('') + '"';
}
