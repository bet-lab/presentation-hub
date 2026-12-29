/** 쓰기 상태 검토가 알아낸 라이브의 쓰기 중지를 본문 화면에 내려 준다. 본문이 같은 상태를 따로 조회하지 않게 한다. */
import { createContext } from 'svelte';

const [currentWriteState, setWriteState] = createContext<{
	/** 지금의 라이브 검토 상태에서 쓰기가 가능한지 가린다. 아직 모르거나 작업 공간 화면이면 null이다. */
	readonly stopped: boolean | null;
	/** 라이브 목록이 서버와 다시 이어지면 지금의 쓰기 중지를 다시 읽는다. */
	reconnect(): Promise<void>;
}>();

export { currentWriteState };

export const shareWriteState = (get: () => boolean | null, reconnect: () => Promise<void>) =>
	setWriteState({ get stopped() { return get(); }, reconnect });
