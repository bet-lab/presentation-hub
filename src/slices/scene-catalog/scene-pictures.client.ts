// 서버가 한꺼번에 찍는 두 장까지만 청해, 장면을 바꿀 때 무대가 쓸 연결을 남긴다.
const LIMIT = 2;

export type WatchPicture = (image: HTMLImageElement, src: string) => () => void;

/** 목록마다 하나를 둔다. 보이는 그림만 줄을 서고, 받기 시작한 그림은 스크롤해도 끝까지 받는다. */
export function createPictureQueue(priority?: (image: HTMLImageElement) => number): WatchPicture {
	const sources = new Map<HTMLImageElement, string>();
	const waiting = new Set<HTMLImageElement>();
	const running = new Set<HTMLImageElement>();
	let observer: IntersectionObserver | undefined;

	function fill(): void {
		// 테마를 바꾸면 다음 빈 자리에 지금 비교하는 그림을 먼저 보낸다. 이미 시작한 촬영은 다시 청하지 않는다.
		const next = priority ? [...waiting].sort((a, b) => priority(b) - priority(a)) : waiting;
		for (const image of next) {
			if (running.size >= LIMIT) break;
			waiting.delete(image);
			const src = sources.get(image);
			if (src === undefined) continue;
			observer?.unobserve(image);
			running.add(image);
			image.src = src;
		}
	}

	function seen(entries: IntersectionObserverEntry[]): void {
		for (const { target, isIntersecting } of entries) {
			if (!(target instanceof HTMLImageElement) || !sources.has(target) || running.has(target)) continue;
			if (isIntersecting) waiting.add(target);
			else waiting.delete(target);
		}
		fill();
	}

	return (image, src) => {
		sources.set(image, src);
		observer ??= new IntersectionObserver(seen);
		observer.observe(image);
		return () => {
			observer?.unobserve(image);
			sources.delete(image);
			waiting.delete(image);
			// 세대가 바뀔 때는 앞 세대의 그림을 모두 걷은 뒤에 다음 요청을 고른다.
			if (running.delete(image)) queueMicrotask(fill);
			if (sources.size === 0) {
				observer?.disconnect();
				observer = undefined;
			}
		};
	};
}
