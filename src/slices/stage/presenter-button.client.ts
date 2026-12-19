// 발표자 보기 열기 단추. 발표 문서에서 P 키로 발표자 보기를 열려는데 브라우저가 창을 막았을 때만 보인다.
// 브라우저는 사용자 동작 안에서 연 창만 받으므로, 이 단추를 누르는 동작으로 다시 연다. 열리면 발표 문서가 단추를 거둔다.
// 단추는 무대 밖, 문서 뿌리 아래 오른쪽 위에 둔다. 모양은 플레이어 문서(src/apps/player/player.html)의 스타일이 허브 토큰으로 정한다.

export type PresenterButton = { close(): void };

/** 단추를 보이고 초점을 준다. 누르면 open 을 부른다. 돌려준 close 가 단추를 거둔다 */
export function showPresenterButton(root: HTMLElement, open: () => void): PresenterButton {
	const doc = root.ownerDocument;
	const button = doc.createElement('button');
	button.type = 'button';
	button.className = 'ph-presenter-open';
	button.textContent = '발표자 보기 열기';
	const press = (event: Event): void => {
		event.preventDefault();
		open();
	};
	button.addEventListener('click', press);
	root.append(button);
	button.focus({ preventScroll: true });
	return {
		close: () => {
			button.removeEventListener('click', press);
			button.remove();
		}
	};
}
