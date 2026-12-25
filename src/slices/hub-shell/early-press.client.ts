// 화면은 떴지만 코드가 아직 실리지 않았을 때 누른 단추를 잇는다. 느린 연결의 휴대폰에서는 첫 그림부터 반 초쯤 단추가 듣지 않는다.
// src/app.html 의 짧은 스크립트가 마지막으로 누른 단추에 누른 때를 적고, 그 단추를 맡은 부품이 실린 뒤 여기서 한 번 가져가 제 일을 한다.
// 그 뒤에 다른 곳을 누르거나 키를 쳤으면 스크립트가 적은 것을 지운다. 링크는 코드 없이도 듣는다.

/** 이보다 오래된 누름은 버린다. 한참 뒤에 창이 스스로 열리면 놀란다 */
const LIMIT_MS = 10_000;

export type EarlyButton = 'find' | 'mode' | 'sidebar' | 'workspace';

/** 이 단추가 그렇게 눌렸으면 한 번만 참이다. 부품이 실릴 때(onMount) 부른다 */
export function takeEarlyPress(name: EarlyButton): boolean {
	const button = document.querySelector(`[data-early="${name}"][data-early-at]`);
	const at = button?.getAttribute('data-early-at') ?? null;
	button?.removeAttribute('data-early-at');
	return at !== null && performance.now() - Number(at) < LIMIT_MS;
}

/** 틀의 단추가 모두 듣는다. 이제부터는 적지 않는다 */
export function stopEarlyPresses(): void {
	dispatchEvent(new Event('hub-ready'));
}
