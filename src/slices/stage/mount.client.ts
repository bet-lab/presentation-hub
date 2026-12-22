import type { MountedScene, SceneInput } from '@presentation-hub/scene-kit/core';
import { InvalidPixelRatio, InvalidViewSize, PixelRatio, Scale, ViewSize, type LogicalCanvas } from './canvas.values.ts';
import { Fraction, ThemeName } from './deck.values.ts';
import type { NoTheme } from './deck.model.ts';
import { fitCanvas } from './fit.decide.ts';
import type { SceneModule } from './message.wire.ts';
import { createPageFrameLayer } from './page-frame.client.ts';
import { EnteringLayer, Hidden, LeavingLayer, type NoPageFrame, type PageFrame, type Shown } from './segment.model.ts';

declare const __PH_PUSH__: boolean;
declare const __PH_ZOOM__: boolean;

// 장면 모듈 하나를 mount 하고, 논리 캔버스 크기의 무대를 창에 맞춘다.

export type MountedSceneModule = MountedScene<Record<string, unknown>>;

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

/** 무대와 편집기 덮개가 공유하는 실제 변환이다. 잘린 가장자리의 음수 원점도 그대로 둔다. 창을 옮기거나 확대하면 비율도 바뀐다. */
export function stagePlacement(view: ViewSource, canvas: LogicalCanvas) {
	const size = ViewSize.parse(view.innerWidth, view.innerHeight);
	if (size instanceof InvalidViewSize) return null;
	const raw = PixelRatio.parse(view.devicePixelRatio);
	const ratio = raw instanceof InvalidPixelRatio ? PixelRatio.one() : raw;
	const placed = fitCanvas(canvas, size, ratio);
	return {
		width: size.width, height: size.height, dpr: ratio.value,
		s: placed.scale.value, ox: placed.offset.x, oy: placed.offset.y
	};
}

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
	 * 이 무대에 그릴 쪽 틀(쪽 번호와 출처 줄)을 맞춘다. 쪽 틀은 테마 뿌리 안에서 장면 위에 겹친 층이고, 테마 뿌리의 자식이 아니라
	 * 그림자 트리에 든다(page-frame.client.ts). 그래서 테마 뿌리의 자식은 늘 장면이 그린 것뿐이고, 장면이 제 자리를 통째로 비우며
	 * 다시 그려도 층은 그대로다. 쪽 틀이 없으면 층도 그림자 트리도 두지 않는다
	 */
	setPageFrame(frame: PageFrame | NoPageFrame): void;
	remove(): void;
};

/**
 * 논리 캔버스 크기의 무대를 root 에 붙이고, 잘리지 않게 줄이거나 늘려 창 가운데에 놓는다.
 * 무대 뿌리(.ph-stage) 바로 아래 하나뿐인 자식이 테마 뿌리(.ph-theme)다. 테마 뿌리는 무대를 꽉 채우는 같은 상자이고
 * (절대 위치라 장면의 배치 기준과 여백 접힘이 무대 뿌리 바로 아래와 같다), 물려주는 속성은 걸지 않는다.
 * 테마 뿌리의 자식은 장면이 그린 것뿐이다. 쪽 틀을 건 무대라면 테마 뿌리의 그림자 트리에 장면 위로 겹친 쪽 틀 층(.ph-page-frame)이 든다.
 * 테마는 테마 뿌리의 data-theme 에만 단다. NoTheme 이면 달지 않는다(테마를 싣지 않은 load, 테마를 걸지 못한 load·덱).
 */
export function createStageFrame(
	root: HTMLElement,
	view: ViewSource,
	canvas: LogicalCanvas,
	theme: ThemeName | NoTheme
): StageFrame {
	const doc = root.ownerDocument;
	// 플레이어 문서 자체가 무대의 고정된 창이다. 절대 위치의 무대를 이 안에서만 자른다.
	// overflow: hidden은 창 밖 단추가 초점을 받을 때 안쪽을 스크롤하므로 clip을 쓴다.
	if (root === doc.body && (typeof __PH_PUSH__ === 'undefined' || __PH_PUSH__)) {
		root.style.position = 'relative';
		root.style.overflow = 'clip';
	}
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
	// 창을 다시 맞추면 같은 진행도에서 새 기기 픽셀 격자에 맞춰 다시 그린다.
	let placed: ReturnType<typeof stagePlacement> = null;
	let layer: EnteringLayer | LeavingLayer | null = null;
	let transform = '';
	const position = (): void => {
		if (!placed) return;
		const { s, ox, oy, dpr } = placed;
		let next = `translate(${ox}px, ${oy}px) scale(${s})`;
		let clip = '';
		if ((typeof __PH_PUSH__ === 'undefined' || __PH_PUSH__) && layer?.motion instanceof Fraction) {
			// 두 이동량을 따로 반올림하면 폭이 소수 기기 픽셀일 때 틈이 난다. 양쪽 모두 같은 이음선의 화면 좌표를 쓴다.
			const leaving = layer instanceof LeavingLayer;
			const edge = canvas.width * (leaving ? 1 - layer.motion.value : layer.motion.value);
			const pixel = Math.round((ox + edge * s) * dpr);
			const aligned = (pixel / dpr - ox) / s;
			const seam = edge === 0 || edge === canvas.width ? edge : Math.max(0, Math.min(canvas.width, aligned));
			const distance = leaving ? canvas.width - seam : seam;
			next += ` translateX(${leaving ? -distance : distance}px)`;
			clip = leaving ? `inset(0 0 0 ${distance}px)` : `inset(0 ${distance}px 0 0)`;
		}
		if ((typeof __PH_ZOOM__ === 'undefined' || __PH_ZOOM__) && layer?.motion instanceof Scale) {
			const zoom = layer.motion.value;
			const gap = (1 - zoom) / 2;
			next += ` translate(${canvas.width * gap}px, ${canvas.height * gap}px) scale(${zoom})`;
		}
		if (transform !== next) {
			transform = next;
			stage.style.transform = transform;
			stage.style.clipPath = clip;
		}
	};
	const fit = (): void => {
		const next = stagePlacement(view, canvas);
		if (!next) return;
		placed = next;
		position();
	};
	let hidden = false;
	// inert는 초점과 입력만 막는다. 숨기는 순간의 재생과 뒤늦은 autoplay도 멈춘다.
	const pauseHidden = (event: Event): void => {
		if (hidden && event.target instanceof HTMLVideoElement) event.target.pause();
	};
	stage.addEventListener('play', pauseHidden, true);
	const setVisibility = (shown: Shown): void => {
		const idle = shown instanceof Hidden;
		if (!hidden && idle) {
			for (const video of target.querySelectorAll('video')) if (!video.paused) video.pause();
		}
		hidden = idle;
		layer = shown instanceof EnteringLayer || shown instanceof LeavingLayer ? shown : null;
		position();
		// 불투명도는 소수 셋째 자리까지 건다. 다 보이면(1) 걸지 않는다
		const opacity = shown instanceof Hidden ? 0 : layer === null ? 1 : Math.round(layer.opacity.value * 1000) / 1000;
		stage.style.opacity = opacity === 1 ? '' : String(opacity);
		stage.style.zIndex = layer === null ? '' : String(layer.order.value);
		stage.toggleAttribute('inert', shown instanceof Hidden || shown instanceof LeavingLayer);
	};
	const pageFrame = createPageFrameLayer(target);
	fit();
	root.append(stage);
	return {
		target, fit, setVisibility, setPageFrame: (frame) => pageFrame.set(frame),
		remove: () => {
			stage.removeEventListener('play', pauseHidden, true);
			stage.remove();
		}
	};
}
