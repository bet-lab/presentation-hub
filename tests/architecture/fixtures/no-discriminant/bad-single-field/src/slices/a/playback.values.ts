export interface PlaybackState { active: boolean }
export type Toggle = { enabled: boolean };
export type PlaybackMode = { mode: 'playing' | 'paused' };

// 함수의 시그니처에 드러나지 않는 타입 리터럴도 검사한다.
export function initialState(): boolean {
	const state: { active: boolean } = { active: false };
	return state.active;
}
