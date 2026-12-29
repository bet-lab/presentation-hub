// 실패 알림(허브 화면 계획 6.1절의 '알림'). 허브 화면이 실패를 알리는 길은 이 하나다. 성공은 result-toast.ts 가 적은 두 경우에만 알린다.
// 알림은 HubProviders 의 Toaster 에 뜬다(오른쪽 아래). 무엇이 실패했는지와 다시 할 단추를 담고, 사용자가 닫을 때까지 남는다.
import { toast } from 'svelte-sonner';

/**
 * 실패를 알린다. message 는 무엇이 실패했는지 '-습니다'로 맺은 문장이고, retry 는 단추를 누르면 부를 함수다.
 * 단추의 글은 action 이고, 주지 않으면 '다시 시도'다. 불러오기가 실패했으면 '다시 불러오기'를 준다.
 * 같은 문장의 알림이 떠 있으면 새로 쌓지 않고 그 알림을 바꾼다. 문장이 같아도 다른 일이면 id 를 따로 준다
 */
export function showFailure(message: string, retry: () => void, action = '다시 시도', id = message, closed?: () => void): void {
	toast.error(message, {
		id,
		duration: Number.POSITIVE_INFINITY,
		closeButton: true,
		onDismiss: closed,
		action: { label: action, onClick: retry },
		// 같은 id 로 뜬 결과 알림의 둘째 단추를 남기지 않는다
		cancel: undefined
	});
}

/** message 의 실패 알림을 걷는다. 실패했던 일이 나중에 이루어지면 부른다. 떠 있지 않으면 아무 일도 하지 않는다 */
export function clearFailure(message: string): void {
	toast.dismiss(message);
}
