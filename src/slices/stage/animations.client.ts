import type { SceneTime } from './scene-input.values.ts';

// 무대의 CSS 움직임을 엔진의 시계에 맞춘다. 브라우저 시계로 도는 @keyframes 애니메이션과 전환은 요소가 생긴 때나 속성이 바뀐 때부터
// 흐르므로, 그대로 두면 같은 정지 자리도 어느 길로 왔는지에 따라 다른 화면이 된다. 그래서 기준 화면으로 갈 때는 애니메이션을 멈춰
// 그 자리의 기준 시각에 두고, 도는 전환은 끝 상태로 넘긴다. 앞으로 재생을 시작하면 멈춘 애니메이션을 다시 흐르게 한다.

/** 움직임 하나의 면. 문서의 Animation 이 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다 */
export type Motion = {
	currentTime: CSSNumberish | null;
	pause(): void;
	play(): void;
	finish(): void;
};

/** 무대 뿌리 안의 움직임과, 그 가운데 CSS @keyframes 애니메이션과 CSS 전환을 가르는 길. 둘 다 아닌 움직임은 건드리지 않는다 */
export type Motions = {
	list(): readonly Motion[];
	isKeyframes(motion: Motion): boolean;
	isTransition(motion: Motion): boolean;
};

/**
 * 기준 화면의 움직임. @keyframes 애니메이션은 멈춘 뒤 시각을 기준 시각(ms)에 맞추고, 전환은 끝 상태로 넘긴다.
 * 목록은 한 번만 읽는다. 끝낸 전환은 목록에서 빠지기 때문이다.
 */
export function holdMotions(motions: Motions, time: SceneTime): void {
	const at = time.seconds * 1000;
	for (const motion of motions.list()) {
		if (motions.isKeyframes(motion)) {
			motion.pause();
			motion.currentTime = at;
		} else if (motions.isTransition(motion)) {
			motion.finish();
		}
	}
}

/** 앞으로 재생을 시작할 때 멈춰 둔 @keyframes 애니메이션을 그 시각에서 다시 흐르게 한다 */
export function resumeMotions(motions: Motions): void {
	for (const motion of motions.list()) {
		if (motions.isKeyframes(motion)) motion.play();
	}
}

/** 문서의 움직임: root 와 그 안 요소에 걸린 것. 종류는 CSSAnimation·CSSTransition 인지로 가른다(무대는 플레이어 스크립트와 같은 문서다) */
export function stageMotions(root: Element): Motions {
	return {
		list: () => root.getAnimations({ subtree: true }),
		isKeyframes: (motion) => motion instanceof CSSAnimation,
		isTransition: (motion) => motion instanceof CSSTransition
	};
}
