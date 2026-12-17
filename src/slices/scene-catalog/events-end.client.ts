// 빌드 알림 구독(EventSource)이 끝났는지 본다. 서버는 감시가 멈춘 작업 공간의 알림 주소에 204 로 답하고, 브라우저는 204 를 받으면
// 다시 붙지 않고 구독을 닫는다(readyState CLOSED). 204 가 아닌 실패 응답에서도 닫힌다. 다시 붙는 중(CONNECTING)이면 끝난 것이 아니다.
// 화면은 응답 코드를 볼 수 없으므로 끝난 까닭을 가르지 않는다. 다시 읽으면 서버가 작업 공간을 다시 열어 감시가 이어진다.

/** 구독이 끝났다는 알림의 문장. 보는 사람에게 생기는 일을 적고, 감시 한도 때문이라고 단정하지 않는다(라이브 화면에서 떠도 참이다) */
export const EVENTS_ENDED = '파일을 고쳐도 이 화면이 따라오지 않습니다. 다시 읽으면 다시 따라옵니다.';
/** 그 알림의 단추. 문서를 다시 읽는다 */
export const RELOAD = '다시 읽기';

/** EventSource.CLOSED */
const CLOSED = 2;

/** 띄울 알림: 문장, 단추의 글, 단추를 누르면 할 일 */
export type EventsEndNotice = { message: string; action: string; run: () => void };

/**
 * 구독의 error 사건을 듣다가, 그때 구독이 닫혔으면 끝났다는 알림을 show 로 띄운다. 단추를 누르면 reload 를 부른다.
 * reload 는 화면이 문서를 다시 읽는 함수를 넘긴다(시험은 대역을 준다)
 */
export function watchEventsEnd(
	source: EventTarget & { readonly readyState: number },
	o: { show: (notice: EventsEndNotice) => void; reload: () => void }
): void {
	source.addEventListener('error', () => {
		if (source.readyState !== CLOSED) return;
		o.show({ message: EVENTS_ENDED, action: RELOAD, run: () => o.reload() });
	});
}
