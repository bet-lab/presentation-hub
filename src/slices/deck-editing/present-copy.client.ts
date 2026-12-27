/** 지금 화면의 덱을 발표할 사본으로 서버에 적는다. 저장과 따로 보내므로 저장이 도는 중이거나 실패했어도 된다. */
import { fitsRequest, readFailure } from './save-api.wire.ts';
import { TOO_LARGE } from './save.client.ts';

export const PRESENT_FAILED = '서버에 연결하지 못해 발표를 열지 않았습니다. 다시 시도해 주세요.';

/** tag는 서버에 있다고 아는 판이다. 새로 넣은 파일을 이 덱에 묶는 데만 쓰고, 그사이 판이 바뀌었어도 거절되지 않는다. */
export async function sendPresentCopy(
	{ url, text, tag, signal, request }: { url: string; text: string; tag: string; signal: AbortSignal; request: typeof fetch }
): Promise<{ ok: true; copy: string } | { ok: false; message: string }> {
	if (!fitsRequest(text)) return { ok: false, message: TOO_LARGE };
	try {
		const response = await request(url + '/present', {
			method: 'POST', body: text, headers: { 'Content-Type': 'application/json', 'If-Match': tag }, redirect: 'error', signal
		});
		const raw: unknown = await response.json().catch(() => null);
		if (response.status === 201 && raw && typeof raw === 'object' && 'copy' in raw && typeof raw.copy === 'string' && /^[0-9a-f]{64}$/.test(raw.copy)) {
			return { ok: true, copy: raw.copy };
		}
		return { ok: false, message: readFailure(raw, PRESENT_FAILED) };
	} catch {
		return { ok: false, message: PRESENT_FAILED };
	}
}
