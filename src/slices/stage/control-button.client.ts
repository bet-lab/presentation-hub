// 발표 화면의 아이콘 단추 하나. 청중도 보는 화면이라 글을 적지 않는다. 이름은 화면 낭독기에 주고, 마우스를 올리거나 키보드 초점이
// 갔을 때만 단추 위에 옅게 띄운다(data-tip, player.css). 브라우저의 툴팁(title)은 늦게 뜨고 모양을 정할 수 없어 쓰지 않는다.

const SVG = 'http://www.w3.org/2000/svg';

export type ControlButton = {
	readonly element: HTMLButtonElement;
	/** 단추의 이름과 그림을 바꾼다. icon 은 24칸 그림판에 그을 선(path 의 d)이다 */
	show(name: string, icon?: string): void;
	close(): void;
};

/** 단추를 만든다. key 는 같은 일을 하는 글자 키이고, 없으면 적지 않는다. 누르면 초점을 놓고 press 를 부른다 */
export function createControlButton(doc: Document, o: { className: string; key?: string; press: () => void }): ControlButton {
	const button = doc.createElement('button');
	button.type = 'button';
	button.className = `ph-control ${o.className}`;
	if (o.key !== undefined) button.setAttribute('aria-keyshortcuts', o.key);
	const icon = doc.createElementNS(SVG, 'svg');
	icon.setAttribute('viewBox', '0 0 24 24');
	icon.setAttribute('aria-hidden', 'true');
	const lines = doc.createElementNS(SVG, 'path');
	icon.append(lines);

	const clicked = (): void => {
		// 초점이 단추에 남으면 다음에 누른 스페이스가 덱을 넘기지 않고 단추를 다시 누른다
		button.blur();
		o.press();
	};
	button.addEventListener('click', clicked);
	return {
		element: button,
		show: (name, path) => {
			button.setAttribute('aria-label', name);
			button.dataset.tip = o.key === undefined ? name : `${name} (${o.key})`;
			if (path !== undefined) {
				if (!icon.parentElement) button.append(icon);
				lines.setAttribute('d', path);
			}
		},
		close: () => button.removeEventListener('click', clicked)
	};
}
