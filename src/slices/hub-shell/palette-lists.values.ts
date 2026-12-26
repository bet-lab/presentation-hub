// 명령 팔레트가 보이는 목록의 형편. 받는 중이거나 받지 못한 목록이 있으면 찾는 것이 정말 없는지 아직 모른다.

export type ListState = 'loading' | 'ready' | 'failed';

/** 목록의 형편을 적은 글 */
export const statusOf = (list: string, state: ListState): string =>
	state === 'failed' ? `${list} 목록을 불러오지 못했습니다.` : state === 'loading' ? `${list} 목록을 불러오는 중입니다.` : '';
