import type { SceneInput } from '@presentation-hub/scene-kit/core';
import { InvalidPixelRatio, InvalidViewSize, PixelRatio, ViewSize, type LogicalCanvas } from './canvas.values.ts';
import { ThemeName } from './deck.values.ts';
import type { NoTheme } from './deck.model.ts';
import { fitCanvas } from './fit.decide.ts';
import type { SceneModule } from './message.wire.ts';
import { createPageFrameLayer } from './page-frame.client.ts';
import { EnteringLayer, Hidden, LeavingLayer, type NoPageFrame, type PageFrame, type Shown } from './segment.model.ts';

// 장면 모듈 하나를 mount 하고, 논리 캔버스 크기의 무대를 창에 맞춘다.

export type MountedSceneModule = {
	ready?: Promise<void>;
	update(input: SceneInput): void | Promise<void>;
	destroy(): void;
};

/**
 * 장면 모듈을 root 에 mount 한다. 그 모듈이 묶인 scene-kit 에 매체 해석기를 먼저 건다.
 * 세대마다 scene-kit 사본이 다를 수 있어 문서에 한 번 거는 것으로는 부족하다. 장면이 돌려준 약속은 그대로 넘긴다.
 */
export function mountSceneModule(
	root: HTMLElement,
	module: SceneModule,
	input: SceneInput,
	resolver: (ref: string) => string,
	/** mount 를 부르기 바로 앞에서 모듈을 본다. 던지면 mount 하지 않는다 */
	beforeMount: (module: SceneModule) => void = () => {}
): MountedSceneModule {
	module.configureMedia(resolver);
	beforeMount(module);
	return module.mount(root, input);
}

/** 무대를 놓는 창의 크기와 기기 픽셀 비율. 실제 Window 가 그대로 들어간다 */
export type ViewSource = { readonly innerWidth: number; readonly innerHeight: number; readonly devicePixelRatio: number };

export type StageFrame = {
	/** 장면을 mount 하는 자리. 무대 뿌리의 하나뿐인 자식인 테마 뿌리(.ph-theme)이고 논리 캔버스 px 크기다 */
	target: HTMLElement;
	/** 창 크기가 바뀌면 다시 맞춘다 */
	fit(): void;
	/**
	 * 무대를 보이거나 숨기거나, 전환 중인 다른 무대와 겹쳐 놓는다. 숨긴 무대는 투명하고(opacity 0) 포커스와 입력을 받지 않는다(inert).
	 * 겹쳐 놓은 무대에는 그 불투명도와 쌓는 차례(z-index)를 걸고, 입력은 들어오는 구간의 무대만 받는다(나가는 구간은 inert). 다 보이는
	 * 무대에는 불투명도도 쌓는 차례도 걸지 않는다. display·visibility 는 쓰지 않는다: display: none 은 그 안의 CSS 움직임을 멈추고,
	 * visibility 는 장면 안의 요소가 되돌려 보일 수 있다
	 */
	setVisibility(shown: Shown): void;
	/**
	 * 이 무대에 그릴 쪽 틀(쪽 번호와 출처 줄)을 맞춘다. 쪽 틀은 테마 뿌리 안에서 장면 위에 겹친 층이다(page-frame.client.ts).
	 * 장면을 mount 한 뒤에 부른다. 쪽 틀이 없으면 층을 두지 않아 테마 뿌리 안은 장면이 그린 것뿐이다. 건 뒤에 장면이 제 자리를
	 * 통째로 비우며 다시 그려도 층은 다시 붙는다
	 */
	setPageFrame(frame: PageFrame | NoPageFrame): void;
	remove(): void;
};

/**
 * 논리 캔버스 크기의 무대를 root 에 붙이고, 잘리지 않게 줄이거나 늘려 창 가운데에 놓는다.
 * 무대 뿌리(.ph-stage) 바로 아래 하나뿐인 자식이 테마 뿌리(.ph-theme)다. 테마 뿌리는 무대를 꽉 채우는 같은 상자이고
 * (절대 위치라 장면의 배치 기준과 여백 접힘이 무대 뿌리 바로 아래와 같다), 물려주는 속성은 걸지 않는다.
 * 테마 뿌리 안에는 장면이 그린 것과, 쪽 틀을 건 무대라면 그 위에 겹친 쪽 틀 층(.ph-page-frame)이 든다.
 * 테마는 테마 뿌리의 data-theme 에만 단다. NoTheme 이면 달지 않는다(테마를 싣지 않은 load, 테마를 걸지 못한 load·덱).
 */
export function createStageFrame(
	root: HTMLElement,
	view: ViewSource,
	canvas: LogicalCanvas,
	theme: ThemeName | NoTheme
): StageFrame {
	const doc = root.ownerDocument;
	const stage = doc.createElement('div');
	stage.className = 'ph-stage';
	stage.style.position = 'absolute';
	stage.style.left = '0';
	stage.style.top = '0';
	stage.style.width = `${canvas.width}px`;
	stage.style.height = `${canvas.height}px`;
	stage.style.overflow = 'hidden';
	stage.style.transformOrigin = '0 0';
	const target = doc.createElement('div');
	target.className = 'ph-theme';
	target.style.position = 'absolute';
	target.style.left = '0';
	target.style.top = '0';
	target.style.width = '100%';
	target.style.height = '100%';
	if (theme instanceof ThemeName) target.dataset.theme = theme.text;
	stage.append(target);
	const fit = (): void => {
		const size = ViewSize.parse(view.innerWidth, view.innerHeight);
		if (size instanceof InvalidViewSize) return;
		// 비율은 맞출 때마다 읽는다. 창을 다른 화면으로 옮기거나 확대하면 resize 와 함께 바뀐다
		const ratio = PixelRatio.parse(view.devicePixelRatio);
		const placed = fitCanvas(canvas, size, ratio instanceof InvalidPixelRatio ? PixelRatio.one() : ratio);
		stage.style.transform = `translate(${placed.offset.x}px, ${placed.offset.y}px) scale(${placed.scale.value})`;
	};
	const setVisibility = (shown: Shown): void => {
		const layer = shown instanceof EnteringLayer || shown instanceof LeavingLayer ? shown : null;
		// 불투명도는 소수 셋째 자리까지 건다. 다 보이면(1) 걸지 않는다
		const opacity = shown instanceof Hidden ? 0 : layer === null ? 1 : Math.round(layer.opacity.value * 1000) / 1000;
		stage.style.opacity = opacity === 1 ? '' : String(opacity);
		stage.style.zIndex = layer === null ? '' : String(layer.order.value);
		stage.toggleAttribute('inert', shown instanceof Hidden || shown instanceof LeavingLayer);
	};
	const pageFrame = createPageFrameLayer(target);
	fit();
	root.append(stage);
	const remove = (): void => {
		pageFrame.remove();
		stage.remove();
	};
	return { target, fit, setVisibility, setPageFrame: (frame) => pageFrame.set(frame), remove };
}
