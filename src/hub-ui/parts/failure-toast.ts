// 실패 알림(허브 화면 계획 6.1절의 '알림'). 허브 화면이 실패를 알리는 길은 이 하나다. 성공은 알리지 않는다.
// 알림은 HubProviders 의 Toaster 에 뜬다(오른쪽 아래). 무엇이 실패했는지와 다시 하기를 담고, 사용자가 닫을 때까지 남는다.
import { toast } from 'svelte-sonner';

/**
 * 실패를 알린다. message 는 무엇이 실패했는지 '-습니다'로 맺은 문장이고, retry 는 다시 하기를 누르면 부를 함수다.
 * 같은 문장의 알림이 떠 있으면 새로 쌓지 않고 그 알림을 바꾼다
 */
export function showFailure(message: string, retry: () => void): void {
	toast.error(message, {
		id: message,
		duration: Number.POSITIVE_INFINITY,
		closeButton: true,
		action: { label: '다시 하기', onClick: retry }
	});
}

/** message 의 실패 알림을 걷는다. 실패했던 일이 나중에 이루어지면 부른다. 떠 있지 않으면 아무 일도 하지 않는다 */
export function clearFailure(message: string): void {
	toast.dismiss(message);
}
