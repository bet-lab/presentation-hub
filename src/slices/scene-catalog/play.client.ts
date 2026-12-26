/** 장면 미리보기의 재생. 멈춤점마다 장면이 정한 시간(ms)이 걸리고, 앞뒤에서 느려지며, 멈춤점에서 쉬지 않고 이어 간다. */
type PlayPlan = {
	/** 끝날 때까지 걸리는 시간(ms) */
	duration: number;
	/** 시작하고 elapsed(ms) 뒤의 진행도 */
	at: (elapsed: number) => number;
};

/** from 부터 마지막 멈춤점까지 가는 길. 이미 끝이면 처음부터 다시 간다. still 이면 사이를 그리지 않고 다음 멈춤점의 모습으로 바로 바뀐다 */
export function playPlan({ from, beats, beatDur, still }: {
	from: number; beats: readonly number[]; beatDur: number; still: boolean;
}): PlayPlan {
	const start = from < (beats.at(-1) ?? 0) ? from : 0;
	let time = 0;
	const legs = beats.flatMap((to, index) => {
		if (to <= start) return [];
		const before = beats[index - 1] ?? 0;
		const begin = Math.max(before, start);
		const span = beatDur * (to - begin) / (to - before);
		time += span;
		return [{ begin, to, span, end: time }];
	});
	return {
		duration: time,
		at(elapsed) {
			const leg = legs.find(({ end }) => elapsed < end);
			if (!leg) return legs.at(-1)?.to ?? start;
			if (still) return leg.to;
			const t = Math.max(0, 1 - (leg.end - elapsed) / leg.span);
			return leg.begin + (leg.to - leg.begin) * t * t * (3 - 2 * t);
		}
	};
}

type Playing = { stop(): void };

/** 한 프레임이 이보다 오래 걸리면 그만큼 뛰지 않고 이어 간다. 가려졌던 탭으로 돌아와도 보던 자리에서 잇는다 */
const LONGEST_FRAME = 100;

/** plan 을 프레임마다 그린다. ready 가 거짓인 동안(장면을 올리는 중)에는 시계를 세우고, 끝나거나 멈추면 다시 부르지 않는다 */
export function startPlay(plan: PlayPlan, o: { ready: () => boolean; draw: (progress: number) => void; done: () => void }): Playing {
	let elapsed = 0;
	let last: number | null = null;
	let frame = requestAnimationFrame(function tick(now) {
		if (o.ready()) {
			elapsed += last === null ? 0 : Math.min(now - last, LONGEST_FRAME);
			last = now;
			o.draw(plan.at(elapsed));
			if (elapsed >= plan.duration) return o.done();
		} else last = null;
		frame = requestAnimationFrame(tick);
	});
	return { stop: () => cancelAnimationFrame(frame) };
}
