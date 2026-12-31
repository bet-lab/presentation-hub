import type { MountedScene, SceneInput } from '@presentation-hub/scene-kit/core';
import { InvalidPixelRatio, InvalidViewSize, PixelRatio, Scale, ViewSize, type Fit, type LogicalCanvas, type ZoomRegion } from './canvas.values.ts';
import { Fraction, ThemeName } from './deck.values.ts';
import type { NoTheme } from './deck.model.ts';
import { fitCanvas, fitScene } from './fit.decide.ts';
import type { MissingValueJson, SceneModule } from './message.wire.ts';
import { createOverlayLayer, type OverlayProbe } from './overlay.client.ts';
import type { SegmentOverlay } from './overlay.model.ts';
import { createPageFrameLayer } from './page-frame.client.ts';
import { EnteringLayer, Hidden, LeavingLayer, type NoPageFrame, type PageFrame, type Shown } from './segment.model.ts';
import { fitRegion } from './zoom.decide.ts';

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

/** 앱의 주석 도구가 켜진 동안 html 에 붙는 이름. 도구 자신의 속성은 허브에서만 읽고, 구운 파일에도 드는 코드와 CSS 는 이 이름만 본다 */
export const ANNOTATING = 'data-ph-annotating';

/** 무대를 놓는 창의 크기와 기기 픽셀 비율. 실제 Window 가 그대로 들어간다. zoom 은 발표 화면이 확대한 영역이고, 없으면 캔버스 전체를 맞춘다 */
export type ViewSource = {
	readonly innerWidth: number; readonly innerHeight: number; readonly devicePixelRatio: number;
	readonly zoom?: ZoomRegion | null;
};

/** 무대와 편집기 덮개가 공유하는 실제 변환이다. 잘린 가장자리의 음수 원점도 그대로 둔다. 창을 옮기거나 확대하면 비율도 바뀐다. */
export function stagePlacement(view: ViewSource, canvas: LogicalCanvas) {
	const size = ViewSize.parse(view.innerWidth, view.innerHeight);
	if (size instanceof InvalidViewSize) return null;
	const raw = PixelRatio.parse(view.devicePixelRatio);
	const ratio = raw instanceof InvalidPixelRatio ? PixelRatio.one() : raw;
	const placed = view.zoom ? fitRegion(canvas, size, ratio, view.zoom) : fitCanvas(canvas, size, ratio);
	return {
		width: size.width, height: size.height, dpr: ratio.value,
		s: placed.scale.value, ox: placed.offset.x, oy: placed.offset.y
	};
}

export type StageFrameOptions = {
	root: HTMLElement;
	view: ViewSource;
	/** 덱의 비율. 무대와 쪽 틀의 크기다 */
	canvas: LogicalCanvas;
	/** 장면이 받는 크기(segment.decide.ts 의 inputOf 가 정한 것) */
	scene: LogicalCanvas;
	theme: ThemeName | NoTheme;
	overlay: SegmentOverlay;
	/** 장면이 스스로 화면을 바꿔 걸지 못한 값(missing)이 달라지면 부른다 */
	changed?(): void;
};

export type StageFrame = {
	/** 무대 뿌리(.ph-stage). 덱의 논리 캔버스 px 크기다 */
	readonly stage: HTMLElement;
	/** 장면이 받는 크기 */
	readonly scene: LogicalCanvas;
	/** 장면의 px 이 무대에서 갖는 배율과 자리. 무대와 비율이 같은 장면은 배율 1 에 제자리다 */
	readonly within: Fit;
	/**
	 * 장면을 mount 하는 자리이고 장면이 받는 px 크기다. 무대 뿌리의 하나뿐인 자식인 테마 뿌리(.ph-theme)이고, 만든 비율이 무대와 다른
	 * 장면이면 그 안에 비율을 지켜 줄여 가운데에 둔 상자(.ph-fit)다
	 */
	target: HTMLElement;
	/** 장면을 처음 그리거나 update 한 바로 뒤에 부른다. 덧씌운 값을 걸 요소를 다시 찾고, 줄여 놓은 장면의 여백을 장면의 바탕색으로 맞춘다 */
	sync(): void;
	/** 덧씌운 값이 부른 글꼴을 다 읽으면 끝난다 */
	settled(): Promise<void>;
	/** 지금 화면에서 걸지 못한 덧씌운 값 */
	missing(): readonly MissingValueJson[];
	/** 요소 도구가 덧씌운 값을 바꿔 걸고 재는 길과, 그때 견줄 테마와 내용 */
	readonly values: OverlayProbe;
	readonly theme: ThemeName | NoTheme;
	readonly overlay: SegmentOverlay;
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
 * 만든 비율이 무대와 다른 장면이면 테마 뿌리의 자식은 상자(.ph-fit) 하나이고 장면은 그 안에 그린다. 쪽 틀은 그때도 테마 뿌리에 남는다.
 * 테마는 테마 뿌리의 data-theme 에만 단다. NoTheme 이면 달지 않는다(테마를 싣지 않은 load, 테마를 걸지 못한 load·덱).
 */
export function createStageFrame({ root, view, canvas, scene, theme, overlay, changed }: StageFrameOptions): StageFrame {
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
	const themeRoot = doc.createElement('div');
	themeRoot.className = 'ph-theme';
	themeRoot.style.position = 'absolute';
	themeRoot.style.left = '0';
	themeRoot.style.top = '0';
	themeRoot.style.width = '100%';
	themeRoot.style.height = '100%';
	if (theme instanceof ThemeName) themeRoot.dataset.theme = theme.text;
	stage.append(themeRoot);
	const within = fitScene(scene, canvas);
	const target = scene.is(canvas) ? themeRoot : createFitBox(themeRoot, scene, within);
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
	const pageFrame = createPageFrameLayer(themeRoot);
	fit();
	root.append(stage);
	// 테마의 값을 읽어야 하므로 문서에 붙인 뒤에 건다
	const values = createOverlayLayer({ root: themeRoot, target, theme, overlay, changed: () => changed?.() });
	const paintMargin = (): void => {
		if (target !== themeRoot) themeRoot.style.background = backgroundOf(target);
	};
	return {
		stage, scene, within, target, values, theme, overlay, fit, setVisibility, setPageFrame: (frame) => pageFrame.set(frame),
		sync: () => {
			values.sync();
			paintMargin();
		},
		settled: () => {
			// 준비를 마치며 바탕을 칠하는 장면이 있다
			paintMargin();
			return values.settled();
		},
		missing: () => values.missing(),
		remove: () => {
			values.remove();
			stage.removeEventListener('play', pauseHidden, true);
			stage.remove();
		}
	};
}

/** 만든 크기의 상자를 비율을 지켜 줄여 테마 뿌리의 가운데에 둔다 */
function createFitBox(themeRoot: HTMLElement, scene: LogicalCanvas, { scale, offset }: Fit): HTMLElement {
	const box = themeRoot.ownerDocument.createElement('div');
	box.className = 'ph-fit';
	box.style.position = 'absolute';
	box.style.left = '0';
	box.style.top = '0';
	box.style.width = `${scene.width}px`;
	box.style.height = `${scene.height}px`;
	box.style.overflow = 'hidden';
	box.style.transformOrigin = '0 0';
	box.style.transform = `translate(${offset.x}px, ${offset.y}px) scale(${scale.value})`;
	themeRoot.append(box);
	return box;
}

/** 줄여 놓은 장면의 여백에 칠할 색. 장면을 덮는 첫 요소나 그 첫 자식이 칠한 불투명한 바탕색이고, 없으면 테마의 슬라이드 바탕색이다 */
function backgroundOf(target: HTMLElement): string {
	const first = target.firstElementChild;
	for (const element of [first, first?.firstElementChild]) {
		const color = element && covers(element, target) ? getComputedStyle(element).backgroundColor : '';
		// 불투명하지 않은 색은 rgba(…) 나 「/ 투명도」로 적힌다
		if (color !== '' && color !== 'transparent' && !/^rgba\(|\//.test(color)) return color;
	}
	return 'var(--color-slide-bg)';
}

/** 작은 꼬리표나 카드의 색을 장면의 바탕으로 읽지 않는다 */
function covers(element: Element, box: Element): boolean {
	const [a, b] = [element.getBoundingClientRect(), box.getBoundingClientRect()];
	return a.left <= b.left + 1 && a.top <= b.top + 1 && a.right >= b.right - 1 && a.bottom >= b.bottom - 1;
}
