// 결과 알림. 허브는 성공을 알리지 않지만 두 경우는 예외다: 되돌리기가 딸린 일과 지금 화면에 보이지 않는 결과
// (클립보드에 담은 것, 다른 구간이나 다른 덱에 한 일). 화면에 바로 보이는 저장과 편집에는 쓰지 않는다.
// 실패는 failure-toast.ts 가 알린다. 둘 다 HubProviders 의 Toaster 에 뜬다(오른쪽 아래).
import { toast } from 'svelte-sonner';

/** 알림의 단추 하나. label 은 「되돌리기」처럼 누르면 할 일이다 */
export type ResultAction = { label: string; run(): void };

/** 단추를 누른 일이 도는 동안 적은 알림의 id */
let told: Set<string> | null = null;
/** 단추를 누르면 알림이 걷힌다. 누른 일이 같은 알림에 결과를 다시 적었으면 그 글이 함께 걷히지 않게 둔다 */
const press = (id: string, run: () => void) => (event: MouseEvent) => {
	const mine = told = new Set<string>();
	try { run(); } finally { told = null; }
	if (mine.has(id)) event.preventDefault();
};

const READ_MS = 5_000;
/** 되돌릴지 정할 시간. 알림에 포인터를 올리거나 창을 떠난 동안에는 흐르지 않는다 */
const DECIDE_MS = 30_000;

/**
 * 결과를 알린다. second는 action 왼쪽에 흐리게 놓는 단추다. 단추가 하나라도 있으면 30초, 없으면 5초 뒤에 걷힌다. id 가 같은 알림이 떠 있으면 그것을 바꾸고, 주지 않으면 같은 문장의
 * 알림을 바꾼다. 단추를 누르면 알림이 걷히고, 누른 일이 같은 id 로 다시 알리면 그 글이 남는다.
 * closed는 단추로 일을 시작하지 않고 알림을 닫거나 시간이 다 됐을 때 부른다.
 */
export function showResult(
	message: string, { id = message, action, second, closed }: { id?: string; action?: ResultAction; second?: ResultAction; closed?(): void } = {}
): void {
	told?.add(id);
	toast.message(message, {
		id, closeButton: true, duration: action || second ? DECIDE_MS : READ_MS,
		onDismiss: closed, onAutoClose: closed,
		// 같은 알림을 바꿀 때 앞의 단추가 남지 않게 없는 것도 적는다
		action: action && { label: action.label, onClick: press(id, action.run) },
		cancel: second && { label: second.label, onClick: press(id, second.run) }
	});
}

/** 끝날 때까지 남는 진행 알림. 같은 id 로 showResult 를 부르면 결과로 바뀌고 hideResult 를 부르면 걷힌다 */
export function showWorking(id: string, message: string): void {
	toast.loading(message, { id, closeButton: false, duration: Number.POSITIVE_INFINITY, action: undefined, cancel: undefined });
}

/** id 의 알림을 걷는다. 떠 있지 않으면 아무 일도 하지 않는다 */
export function hideResult(id: string): void {
	toast.dismiss(id);
}
