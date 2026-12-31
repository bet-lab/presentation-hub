import { createControlButton } from './control-button.client.ts';
import type { ZoomLook } from './screen-zoom.client.ts';

// 확대 단추 둘. 돋보기는 늘 있고 Z 키와 같은 일을 한다. 확대한 동안에는 그 왼쪽에 배율과 「원래 크기」를 글로 적은 단추가 함께 선다.

/** 돋보기에 더하기와 빼기(lucide 의 zoom-in, zoom-out) */
const LENS = 'M19 11a8 8 0 1 1-16 0a8 8 0 0 1 16 0M21 21l-4.35-4.35M8 11h6';
const LARGER = `${LENS}M11 8v6`;

export type ZoomButtons = {
	/** 묶음에 넣는 차례 */
	readonly elements: readonly HTMLElement[];
	draw(look: ZoomLook & { readonly covered: boolean }): void;
	close(): void;
};

export function createZoomButtons(doc: Document, press: () => void): ZoomButtons {
	const lens = createControlButton(doc, { className: 'ph-zoom-open', key: 'Z', press });
	const back = doc.createElement('button');
	back.type = 'button';
	back.className = 'ph-control ph-zoom-back';
	const scale = doc.createElement('span');
	scale.className = 'ph-zoom-scale';
	back.append(scale, '원래 크기');
	const clicked = (): void => {
		back.blur();
		press();
	};
	back.addEventListener('click', clicked);
	return {
		elements: [back, lens.element],
		draw: ({ picking, zoom, covered }) => {
			// 가린 화면 위에는 확대에 딸린 것을 남기지 않는다
			back.hidden = zoom === null || covered;
			lens.element.hidden = covered;
			scale.textContent = zoom === null ? '' : `${Math.round(zoom * 100)}%`;
			lens.element.setAttribute('aria-pressed', String(picking));
			if (picking) lens.show('확대 취소', LENS);
			else if (zoom === null) lens.show('확대', LARGER);
			else lens.show('원래 크기', LENS);
		},
		close: () => {
			lens.close();
			back.removeEventListener('click', clicked);
		}
	};
}
