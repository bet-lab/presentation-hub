// 구간 목록의 그림을 크게 볼지 작게 볼지. 덱이 아니라 보는 사람의 것이라 이 브라우저에만 남긴다.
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
