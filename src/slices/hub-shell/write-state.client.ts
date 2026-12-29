/** 쓰기 상태 검토가 알아낸 라이브의 쓰기 중지를 본문 화면에 내려 준다. 본문이 같은 상태를 따로 조회하지 않게 한다. */
import { createContext } from 'svelte';

const [currentWriteState, setWriteState] = createContext<{
	/** 외부 변경, 중단 기록이나 관리자 확인으로 쓰기가 멈췄는지다. 아직 모르거나 작업 공간 화면이면 null이다. */
	readonly stopped: boolean | null;
}>();

export { currentWriteState };

export const shareWriteState = (get: () => boolean | null) => setWriteState({ get stopped() { return get(); } });
