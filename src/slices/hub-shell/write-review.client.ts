import { readWriteMessage, readWriteReview, type WriteAction, type WriteReviewJson } from './write-review.wire.ts';

export async function loadWriteReview(url: string, signal: AbortSignal, request = fetch): Promise<WriteReviewJson | null> {
	const response = await request(url, { cache: 'no-store', redirect: 'error', signal });
	if (response.status === 404) return null;
	if (!response.ok) throw new Error('Write review is unavailable');
	const review = readWriteReview(await response.json(), response.headers.get('etag'));
	if (!review) throw new Error('Invalid write review');
	return review;
}

export async function applyWriteReview(url: string, action: WriteAction, tag: string, request = fetch) {
	const response = await request(url, {
		method: 'POST',
		cache: 'no-store',
		redirect: 'error',
		headers: { 'content-type': 'application/json', 'if-match': tag },
		body: JSON.stringify({ action })
	});
	if (response.ok) return { outcome: 'resolved' } as const;
	if (response.status === 412) return { outcome: 'stale' } as const;
	if (response.status === 422) {
		const raw: unknown = await response.json().catch(() => null);
		return { outcome: 'rejected', message: readWriteMessage(raw) } as const;
	}
	throw new Error('Unknown write review outcome');
}
