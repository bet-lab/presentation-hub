// 전체 보기의 그림을 받는 줄. 처음 찍는 그림은 허브가 브라우저를 하나 더 띄워 찍으므로, 전체 보기를 연 동안에만 한 번에 하나씩 받는다.
// 보이는 칸을 먼저 받고 나머지는 지금 자리에서 가까운 차례로 받는다. 닫으면 받던 요청까지 거두고, 받은 그림은 다시 청하지 않는다.
import type { PictureAddress } from './boot.values.ts';

/** 그 자리의 그림. 'missing' 은 그 자리만 못 받은 것이고, 'stale' 은 이 문서의 판이 지나가 나머지도 받을 수 없는 것이다 */
export type LoadPicture = (at: number, signal: AbortSignal) => Promise<HTMLImageElement | 'missing' | 'stale'>;

/** 그림 요소의 주소를 지워도 받던 요청을 끊지 않는 브라우저가 있어 fetch 로 받는다. 그릴 준비까지 끝낸 요소를 돌려준다 */
export function fetchPictures(win: Window, address: PictureAddress, saved?: () => Promise<string | undefined>): LoadPicture {
	return async (at, signal) => {
		const urlAt = new URL(address.of(at));
		const current = urlAt.searchParams.has('copy') ? undefined : saved;
		const comparison = await current?.();
		if (comparison) urlAt.searchParams.set('comparison', comparison);
		if (signal.aborted) return 'missing';
		let response = await win.fetch(urlAt.href, { signal });
		if (response.status === 409 && current && !signal.aborted) {
			// 저장 직전에 보낸 요청이면 새로 확인한 비교값으로만 한 번 다시 받는다.
			await response.body?.cancel();
			const after = await current();
			if (signal.aborted || !after || after === urlAt.searchParams.get('comparison')) return 'stale';
			urlAt.searchParams.set('comparison', after);
			response = await win.fetch(urlAt.href, { signal });
		}
		if (!response.ok) {
			await response.body?.cancel();
			return response.status === 409 ? 'stale' : 'missing';
		}
		const url = URL.createObjectURL(await response.blob());
		try {
			const image = win.document.createElement('img');
			image.alt = '';
			image.decoding = 'async';
			image.src = url;
			await image.decode();
			return image;
		} finally {
			URL.revokeObjectURL(url);
		}
	};
}

export type PictureLine = {
	/** 지금 자리에서 가까운 차례로 받기 시작한다 */
	open(from: number): void;
	/** 보이는 칸이 바뀌었다 */
	see(at: number, visible: boolean): void;
	close(): void;
};

/** stops 개의 자리를 load 로 받아 show 로 넘긴다. 받지 못한 자리는 다음에 열 때 다시 청한다 */
export function createPictureLine(
	stops: number, load: LoadPicture, show: (at: number, image: HTMLImageElement) => void,
	failed?: (at: number, reason: 'missing' | 'stale') => void
): PictureLine {
	const shown = new Set<number>();
	const visible = new Set<number>();
	let waiting: number[] = [];
	let request: AbortController | null = null;

	const take = (): number | undefined => {
		const seen = waiting.findIndex((at) => visible.has(at));
		return waiting.splice(Math.max(0, seen), 1)[0];
	};

	const run = async (signal: AbortSignal): Promise<void> => {
		for (let at = take(); at !== undefined; at = take()) {
			const got = await load(at, signal).catch(() => 'missing' as const);
			if (signal.aborted) return;
			if (typeof got === 'string') {
				failed?.(at, got);
				if (got === 'stale') return;
				continue;
			}
			shown.add(at);
			show(at, got);
		}
	};

	return {
		open: (from) => {
			request?.abort();
			request = new AbortController();
			waiting = Array.from({ length: stops }, (_, at) => at)
				.filter((at) => !shown.has(at))
				.toSorted((a, b) => Math.abs(a - from) - Math.abs(b - from));
			void run(request.signal);
		},
		see: (at, seen) => {
			if (seen) visible.add(at);
			else visible.delete(at);
		},
		close: () => {
			request?.abort();
			request = null;
		}
	};
}
