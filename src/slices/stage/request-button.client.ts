import { createControlButton, type ControlButton } from './control-button.client.ts';

/** 허브의 요청 화면과 같은 그림(lucide 의 message-square-text) */
const REQUEST = 'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2zM7 11h10M7 15h6M7 7h8';

/** 발표 화면의 요청 남기기 단추를 만든다. 누르면 toggle 을 부른다 */
export function createRequestButton(doc: Document, toggle: () => void): ControlButton {
	const button = createControlButton(doc, { className: 'ph-slide-request', key: 'R', press: toggle });
	button.show('요청 남기기', REQUEST);
	return button;
}
