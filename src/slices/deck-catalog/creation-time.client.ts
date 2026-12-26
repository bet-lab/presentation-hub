// 덱 하나를 만드는 데 지난번에 걸린 시간. 내용이 늘면 검사할 장면도 늘어, 이 브라우저에서 잰 값이 가장 가까운 짐작이다.
const KEY = 'ph-deck-creation-ms';

export function lastCreation(): number | null {
	try {
		const ms = Number(localStorage.getItem(KEY));
		return ms > 0 ? ms : null;
	} catch {
		return null;
	}
}

export function rememberCreation(ms: number): void {
	try {
		localStorage.setItem(KEY, String(Math.round(ms)));
	} catch {
		// 저장소를 막은 브라우저에서는 지난 시간만 보인다
	}
}
