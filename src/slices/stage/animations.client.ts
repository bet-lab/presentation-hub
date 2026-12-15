import type { SceneTime } from './scene-input.values.ts';

// 무대의 CSS 움직임을 엔진의 시계에 맞춘다. 브라우저 시계로 도는 @keyframes 애니메이션과 전환은 요소가 생긴 때나 속성이 바뀐 때부터
// 흐르므로, 그대로 두면 같은 정지 자리도 어느 길로 왔는지에 따라 다른 화면이 된다. 그래서 기준 화면으로 갈 때는 애니메이션을 멈춰
// 그 자리의 기준 시각에 두고, 도는 전환은 끝 상태로 넘긴다. 앞으로 재생을 시작하면 엔진이 멈춘 애니메이션만 다시 흐르게 한다. 장면이
// 스스로 멈춰 둔 애니메이션(animation-play-state: paused)은 멈춘 채 둔다. 엔진이 멈춘 것은 부른 쪽이 넘긴 WeakSet 에 적어 둔다.

/** 움직임 하나의 면. 문서의 Animation 이 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다 */
export type Motion = {
	currentTime: CSSNumberish | null;
	readonly playState: AnimationPlayState;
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
 * 엔진이 멈춘 애니메이션은 paused 에 적는다. 이미 멈춰 있고 적혀 있지 않은 애니메이션은 장면이 멈춰 둔 것이라 시각만 맞춘다. 엔진이
 * 한 번 멈춘 것은 다음 기준 화면에서도 멈춘 채로 보이지만 적혀 있어 엔진이 멈춘 것으로 남는다.
 * 목록은 한 번만 읽는다. 끝낸 전환은 목록에서 빠지기 때문이다.
 */
export function holdMotions(motions: Motions, time: SceneTime, paused: WeakSet<Motion>): void {
	const at = time.seconds * 1000;
	for (const motion of motions.list()) {
		if (motions.isKeyframes(motion)) {
			if (paused.has(motion) || motion.playState !== 'paused') {
				motion.pause();
				paused.add(motion);
			}
			motion.currentTime = at;
		} else if (motions.isTransition(motion)) {
			motion.finish();
		}
	}
}

/**
 * 앞으로 재생을 시작할 때 엔진이 멈춰 둔(paused 에 적힌) @keyframes 애니메이션을 그 시각에서 다시 흐르게 하고 적은 데서 지운다.
 * 장면이 멈춰 둔 것은 멈춘 채 둔다. play 는 시각이 효과의 끝 이상인 애니메이션을 처음(0)으로 되감으므로, 시각이 바뀌었으면 멈춰 둔
 * 시각을 다시 넣는다. 끝을 지난 한 번짜리 애니메이션은 그래서 끝난 채로 남는다(playState 가 finished 가 된다)
 */
export function resumeMotions(motions: Motions, paused: WeakSet<Motion>): void {
	for (const motion of motions.list()) {
		if (!motions.isKeyframes(motion) || !paused.has(motion)) continue;
		paused.delete(motion);
		const at = motion.currentTime;
		motion.play();
		if (at !== null && motion.currentTime !== at) motion.currentTime = at;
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
