// 발표자 보기 단추. 발표 화면의 단추 묶음(screen-controls.client.ts)에서 전체화면 단추 옆에 선다. 누르면 P 키와 같이 발표자 보기를 연다.

export type PresenterButton = { readonly element: HTMLButtonElement; close(): void };

/** 단추를 만든다. 누르면 open 을 부른다 */
export function createPresenterButton(doc: Document, open: () => void): PresenterButton {
	const button = doc.createElement('button');
	button.type = 'button';
	button.className = 'ph-control ph-presenter-open';
	button.setAttribute('aria-keyshortcuts', 'P');
	const key = doc.createElement('kbd');
	key.textContent = 'P';
	button.append('발표자 보기 ', key);
	const press = (event: Event): void => {
		event.preventDefault();
		// 초점이 단추에 남으면 이 창으로 돌아와 누른 스페이스가 덱을 넘기지 않고 단추를 다시 누른다
		button.blur();
		open();
	};
	button.addEventListener('click', press);
	return {
		element: button,
		close: () => {
			button.removeEventListener('click', press);
		}
	};
}
