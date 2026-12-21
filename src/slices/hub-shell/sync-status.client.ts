import { readSyncSnapshot } from './sync-status.wire.ts';

/** Read a fresh snapshot or request one sync cycle. A lost response always throws for a read-only follow-up. */
export async function requestSyncStatus(url: string, method: 'GET' | 'POST', signal: AbortSignal, request = fetch) {
	// 로컬 HTTP에서도 폼 제출과 구별한다. 본문은 비워 두고 서버에서 브라우저의 출처를 대조한다.
	const headers = method === 'POST' ? { 'content-type': 'application/json' } : undefined;
	const response = await request(url, { method, headers, cache: 'no-store', redirect: 'error', signal });
	if (response.status === 404 || response.status === 405) return null;
	if (!response.ok && !(method === 'POST' && (response.status === 409 || response.status === 423))) {
		throw new Error('Sync status is unavailable');
	}
	const next = readSyncSnapshot(await response.json());
	if (!next) throw new Error('Invalid sync status');
	return next;
}
