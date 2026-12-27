import { createControlButton, type ControlButton } from './control-button.client.ts';

// 발표자 보기 단추. 발표 화면의 단추 묶음(screen-controls.client.ts)에서 전체화면 단추 옆에 선다. 누르면 P 키와 같이 발표자 보기를 연다.

/** 연단(lucide 의 lectern) */
const LECTERN = 'M15 13h4a2 2 0 0 0 1.901-1.38l1.057-4.333A1 1 0 0 0 21 6H3a1 1 0 0 0-.958 1.287L3.1 11.621A2 2 0 0 0 5.001 13h4M15 22V11a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v11M18 22H6M18 6V3a1 1 0 0 0-1-1h-3';

/** 단추를 만든다. 누르면 open 을 부른다 */
export function createPresenterButton(doc: Document, open: () => void): ControlButton {
	const button = createControlButton(doc, { className: 'ph-presenter-open', key: 'P', press: open });
	button.show('발표자 보기', LECTERN);
	return button;
}
