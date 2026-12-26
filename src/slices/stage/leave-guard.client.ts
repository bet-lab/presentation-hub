// 발표 도중에 발표 화면의 탭을 닫거나 다시 불러오려 하면 브라우저의 확인을 받는다. 한 번도 넘기지 않은 문서는 묻지 않는다: 잘못 연
// 덱을 닫거나 고친 덱을 다시 불러오는 일이 대부분이다. 묻는 창은 브라우저의 것이고, 그 문서를 누르거나 키를 친 적이 있어야 뜬다.

/** 실제 Window 에서 쓰는 면 */
type LeavingWindow = Pick<Window, 'addEventListener' | 'removeEventListener'>;

export type LeaveGuard = {
	/** 그 자리로 가는 이동을 시작했다 */
	moved(at: number): void;
	close(): void;
};

export function guardLeaving(win: LeavingWindow): LeaveGuard {
	let first: number | null = null;
	let guarding = false;
	const ask = (event: BeforeUnloadEvent): void => event.preventDefault();
	return {
		// 듣는 쪽은 처음 넘길 때 건다. 걸어 두기만 해도 뒤로 가기로 돌아올 문서를 남기지 않는 브라우저가 있다
		moved: (at) => {
			first ??= at;
			if (guarding || at === first) return;
			guarding = true;
			win.addEventListener('beforeunload', ask);
		},
		close: () => win.removeEventListener('beforeunload', ask)
	};
}
