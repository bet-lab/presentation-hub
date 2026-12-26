import type { SceneAnchor } from '@presentation-hub/scene-kit/core';
import { errorMessage } from './message.wire.ts';
import { freezeDom, hideDom, titleOf } from './morph-dom.client.ts';
import { MorphRect, type MorphTitle } from './morph.values.ts';
import type { Placed } from './place.client.ts';
import { InvalidValue } from './scene-input.values.ts';

export type Picture = {
	readonly rect: MorphRect;
	readonly node: HTMLElement;
	readonly title: MorphTitle | null;
	hide(): () => void;
};

export function release(picture: Picture): void {
	if (picture.node instanceof HTMLCanvasElement) picture.node.width = 0;
	for (const buffer of picture.node.querySelectorAll('canvas')) buffer.width = 0;
}

type Screen = {
	readonly stage: HTMLElement;
	readonly width: number;
	readonly height: number;
	readonly bounds: DOMRect;
	readonly scaleX: number;
	readonly scaleY: number;
	readonly nodes: ReadonlyMap<string, readonly Element[]>;
};

/** 한 장면의 원점과 배율, 실제로 달린 이름을 한 번만 읽는다. 이름에는 CSS 선택자에 쓸 수 없는 글자도 들어간다. */
export function readScreen({ frame }: Placed): Screen | null {
	const { stage } = frame;
	const bounds = stage.getBoundingClientRect();
	const width = stage.clientWidth || Number.parseFloat(stage.style.width);
	const height = stage.clientHeight || Number.parseFloat(stage.style.height);
	if (!(width > 0 && height > 0 && bounds.width > 0 && bounds.height > 0)) return null;
	const nodes = new Map<string, Element[]>();
	for (const node of frame.target.querySelectorAll('[data-anchor]')) {
		const key = node.getAttribute('data-anchor');
		if (!key) continue;
		const list = nodes.get(key);
		if (list) list.push(node);
		else nodes.set(key, [node]);
	}
	return { stage, width, height, bounds, scaleX: bounds.width / width, scaleY: bounds.height / height, nodes };
}

/** rect 는 무대 좌표의 자리이고, 장면은 제 좌표로 잰 size 만큼을 그린다 */
function captureCanvas(screen: Screen, anchor: SceneAnchor, rect: MorphRect, size: { width: number; height: number }, target: HTMLElement): Picture | string {
	const css = getComputedStyle(target);
	if (css.display === 'none' || css.visibility !== 'visible' || css.opacity === '0' || css.contentVisibility === 'hidden') {
		return '장면 자체가 보이지 않는다';
	}
	const doc = screen.stage.ownerDocument;
	const ratio = doc.defaultView?.devicePixelRatio || 1;
	const canvas = doc.createElement('canvas');
	const width = Math.ceil(rect.width * screen.scaleX * ratio);
	const height = Math.ceil(rect.height * screen.scaleY * ratio);
	if (!(width > 0 && height > 0 && Number.isSafeInteger(width * height))) return '그림이 버퍼 크기를 벗어났다';
	canvas.width = width;
	canvas.height = height;
	if (canvas.width !== width || canvas.height !== height) return '그림이 버퍼 크기를 벗어났다';
	const context = canvas.getContext('2d');
	if (!context) return '그림을 담을 버퍼가 없다';
	context.scale(width / size.width, height / size.height);
	try {
		const result: unknown = anchor.draw(context);
		if (result !== undefined) {
			// 잘못된 비동기 구현의 뒤늦은 거절도 이동 밖으로 흘리지 않는다.
			void Promise.resolve(result).catch(() => {});
			canvas.width = 0;
			return '그림을 동기로 그리지 않았다';
		}
	} catch (error) {
		canvas.width = 0;
		throw error;
	}
	if (context.isContextLost?.()) {
		canvas.width = 0;
		return '그림을 담을 버퍼를 잃었다';
	}
	Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%', opacity: css.opacity });
	return { rect, node: canvas, title: null, hide: () => anchor.hide() };
}

function visibleRect(screen: Screen, rect: MorphRect | InvalidValue): MorphRect | string {
	if (rect instanceof InvalidValue) return '요소의 크기가 0이거나 올바른 수가 아니다';
	if (rect.x >= screen.width || rect.y >= screen.height || rect.x + rect.width <= 0 || rect.y + rect.height <= 0) {
		return '화면 밖에 있다';
	}
	return rect;
}

/** 아직 어느 원본도 가리지 않은 동안 양쪽의 모든 그림을 얻는다. 명령형 장면의 사각형도 참조를 남기지 않는다. */
export function capture(placed: Placed, screen: Screen, name: string): Picture | string {
	try {
		const elements = screen.nodes.get(name) ?? [];
		const anchor = placed.mounted.collectAnchor?.(name);
		if (elements.length + (anchor ? 1 : 0) > 1) return '같은 이름의 요소가 여럿이다';
		if (anchor) {
			const { x, y, width, height } = anchor.rect;
			// 장면은 제 좌표로 답한다. 무대에 줄여 놓은 장면이면 무대 좌표로 옮긴다
			const { scale: { value: s }, offset } = placed.frame.within;
			const rect = visibleRect(screen, MorphRect.parse(offset.x + x * s, offset.y + y * s, width * s, height * s));
			return typeof rect === 'string' ? rect : captureCanvas(screen, anchor, rect, { width, height }, placed.frame.target);
		}
		const source = elements[0];
		if (!source) return '이어질 요소가 없다';
		if (!(source instanceof HTMLElement)) return 'HTML 요소가 아니다';
		const box = source.getBoundingClientRect();
		const rect = visibleRect(screen, MorphRect.parse(
			(box.left - screen.bounds.left) / screen.scaleX, (box.top - screen.bounds.top) / screen.scaleY,
			box.width / screen.scaleX, box.height / screen.scaleY
		));
		if (typeof rect === 'string') return rect;
		const node = freezeDom(source, placed.frame.target, box, rect, screen.bounds);
		if (typeof node === 'string') return node;
		return { rect, node, title: titleOf(source), hide: () => hideDom(source) };
	} catch (error) {
		return `그림을 얻지 못했다(${errorMessage(error)})`;
	}
}
