/** 같은 보관 폴더를 쓰는 프로세스끼리 덱 하나의 게시와 이전 판 정리만 직렬화한다. */
import { withProcessLock } from './bake-lock.server.ts';

export { publicationAvailable } from './bake-lock.server.ts';

export function withPublicationLock<T>(
	dir: string, run: (ownsLock: () => boolean) => Promise<T>, onBusy?: () => void
): Promise<T | null> {
	return withProcessLock<T | null>(dir, 'publish', (_, owns) => run(owns), () => {
		onBusy?.();
		return null;
	});
}
