// 구간 목록의 그림을 크게 볼지 작게 볼지와, 넓게 보기를 끝낼 때 내용 칸을 펼칠지. 덱이 아니라 보는 사람의 것이라 이 브라우저에만 남긴다.
export type ListLook = 'large' | 'small';

const KEY = 'deck-list-look';

export function readLook(storage: () => Pick<Storage, 'getItem'> = () => localStorage): ListLook {
	try {
		return storage().getItem(KEY) === 'small' ? 'small' : 'large';
	} catch {
		return 'large';
	}
}

export function keepLook(look: ListLook, storage: () => Pick<Storage, 'setItem'> = () => localStorage) {
	try { storage().setItem(KEY, look); } catch { /* 저장 공간을 쓸 수 없어도 이 탭에서는 고른 대로 보인다. */ }
}

const REOPEN = 'deck-details-reopen';

export function readReopen(storage: () => Pick<Storage, 'getItem'> = () => localStorage): boolean {
	try {
		return storage().getItem(REOPEN) !== 'no';
	} catch {
		return true;
	}
}

export function keepReopen(reopen: boolean, storage: () => Pick<Storage, 'setItem'> = () => localStorage) {
	try { storage().setItem(REOPEN, reopen ? 'yes' : 'no'); } catch { /* 저장 공간을 쓸 수 없어도 이 탭에서는 기억한다. */ }
}

/** 같은 브라우저라도 실험과 라이브, 덱마다 따로 기억한다. */
export function foldedSections(key: string): string[] {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
		return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
	} catch { return []; }
}

export function keepSections(key: string, ids: string[]) {
	try { localStorage.setItem(key, JSON.stringify(ids)); } catch { /* 이 탭에서만 접어 둔다. */ }
}
