import type { SceneTime } from './scene-input.values.ts';

// 무대의 CSS 움직임을 엔진의 시계에 맞춘다. 브라우저 시계로 도는 @keyframes 애니메이션과 전환은 요소가 생긴 때나 속성이 바뀐 때부터
// 흐르므로, 그대로 두면 같은 정지 자리도 어느 길로 왔는지에 따라 다른 화면이 된다. 그래서 기준 화면으로 갈 때는 애니메이션을 멈춰
// 그 자리의 기준 시각에 두고, 도는 전환은 끝 상태로 넘긴다. 앞으로 재생을 시작하면 엔진이 멈춘 애니메이션만 다시 흐르게 한다. 장면이
// 스스로 멈춰 둔 애니메이션(animation-play-state: paused)은 멈춘 채 둔다. 엔진이 멈춘 것은 부른 쪽이 넘긴 WeakSet 에 적어 둔다.
// 끝나서 움직임 목록에서 빠진 유한 애니메이션도 맞출 수 있게, 구간이 본 @keyframes 애니메이션은 부른 쪽이 넘긴 Set(seen)에 기억한다.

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
 * 구간이 본 @keyframes 애니메이션을 기억한다(seen). 끝난 뒤 효과를 남기지 않는 유한 애니메이션은 끝나면(또는 끝을 넘는 시각에 멈춰
 * 세우면) 움직임 목록에서 빠지지만, 쥐고 있던 것을 멈추고 시각을 넣으면 그 시각의 모양으로 돌아온다. 그래서 구간을 그릴 때마다 목록의
 * 것을 기억에 더해 두고, 기준 화면으로 갈 때와 다시 흐르게 할 때 목록의 것과 함께 다룬다. 취소된 것(playState 가 idle: 스타일이 더는
 * 그 애니메이션을 걸지 않거나 요소가 떼어졌다)은 기억에서 지운다. 움직임은 건드리지 않는다
 */
export function noteMotions(motions: Motions, seen: Set<Motion>): void {
	for (const motion of motions.list()) if (motions.isKeyframes(motion)) seen.add(motion);
	for (const motion of seen) if (motion.playState === 'idle') seen.delete(motion);
}

/**
 * 기준 화면의 움직임. @keyframes 애니메이션은 멈춘 뒤 시각을 기준 시각(ms)에 맞추고, 전환은 끝 상태로 넘긴다.
 * 엔진이 멈춘 애니메이션은 paused 에 적는다. 이미 멈춰 있고 적혀 있지 않은 애니메이션은 장면이 멈춰 둔 것이라 시각만 맞춘다. 엔진이
 * 한 번 멈춘 것은 다음 기준 화면에서도 멈춘 채로 보이지만 적혀 있어 엔진이 멈춘 것으로 남는다.
 * 목록은 한 번만 읽는다. 끝낸 전환은 목록에서 빠지기 때문이다.
 * 목록의 @keyframes 애니메이션은 seen 에 더하고, 목록에서 빠졌지만 seen 에 있는 것(끝난 유한 애니메이션)도 같은 규칙으로 맞춘다.
 * 그 가운데 취소된 것(idle)은 건드리지 않고 seen 에서 지운다(되살리면 CSS 가 걷은 효과가 다시 걸린다)
 */
export function holdMotions(motions: Motions, time: SceneTime, paused: WeakSet<Motion>, seen: Set<Motion>): void {
	const at = time.seconds * 1000;
	const hold = (motion: Motion): void => {
		if (paused.has(motion) || motion.playState !== 'paused') {
			motion.pause();
			paused.add(motion);
		}
		motion.currentTime = at;
	};
	const listed = new Set<Motion>();
	for (const motion of motions.list()) {
		if (motions.isKeyframes(motion)) {
			listed.add(motion);
			seen.add(motion);
			hold(motion);
		} else if (motions.isTransition(motion)) {
			motion.finish();
		}
	}
	for (const motion of [...seen]) {
		if (listed.has(motion)) continue;
		if (motion.playState === 'idle') seen.delete(motion);
		else hold(motion);
	}
}

/**
 * 앞으로 재생을 시작할 때 엔진이 멈춰 둔(paused 에 적힌) @keyframes 애니메이션을 그 시각에서 다시 흐르게 하고 적은 데서 지운다.
 * 장면이 멈춰 둔 것은 멈춘 채 둔다. play 는 시각이 효과의 끝 이상인 애니메이션을 처음(0)으로 되감으므로, 시각이 바뀌었으면 멈춰 둔
 * 시각을 다시 넣는다. 끝을 지난 한 번짜리 애니메이션은 그래서 끝난 채로 남는다(playState 가 finished 가 된다).
 * 목록의 것과 seen 에 있는 것을 함께 다룬다(끝을 넘는 시각에 멈춰 세운 것은 목록에 없다). 취소된 것(idle)은 흐르게 하지 않고 seen 과
 * 적은 데서 지운다
 */
export function resumeMotions(motions: Motions, paused: WeakSet<Motion>, seen: Set<Motion>): void {
	const found = new Set<Motion>();
	for (const motion of motions.list()) if (motions.isKeyframes(motion)) found.add(motion);
	for (const motion of seen) found.add(motion);
	for (const motion of found) {
		if (motion.playState === 'idle') {
			seen.delete(motion);
			paused.delete(motion);
			continue;
		}
		seen.add(motion);
		if (!paused.has(motion)) continue;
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
