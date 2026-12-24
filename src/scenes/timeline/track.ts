import { ease } from '@presentation-hub/scene-kit';

// 타임라인의 자리와 때. 길이는 이웃한 두 항목의 간격을 1로 센다.

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

/** 선이 지금에 닿는 진행도. 남은 동안 지금 표시의 글과 고리가 나타난다 */
const ARRIVAL = 0.9;
/** 선의 끝이 점을 지난 뒤 그 항목이 다 선명해질 때까지 더 가는 거리 */
const REACH = 0.45;
/** 고리 하나가 퍼져 사라지는 시간(초) */
const PULSE = 2.8;

export type Track = {
	/** 항목의 점마다 왼쪽 끝에서의 거리 */
	at: number[];
	/** 지금 표시까지의 거리 */
	now: number;
	/** 끝 항목의 글까지 담은 전체 거리. 글은 이웃 두 칸을 쓰므로 끝 점의 두 칸 뒤까지다 */
	span: number;
};

/**
 * 항목 count 개를 고르게 놓는다. passed 는 지난 일의 수다. 지금은 마지막 지난 일과 그다음 항목의 한가운데에 선다.
 * 지난 일이 없으면 지금이 왼쪽 끝에 서므로 첫 항목을 반 칸 물린다
 */
export function trackOf(count: number, passed: number): Track {
	const lead = passed === 0 ? 0.5 : 0;
	return {
		at: Array.from({ length: count }, (_, i) => lead + i),
		now: Math.max(0, lead + passed - 0.5),
		span: lead + Math.max(1, count) + 1
	};
}

/** 진행도에서 선의 끝이 간 비율(0~1) */
export const grownAt = (progress: number): number => clamp(progress / ARRIVAL);

/** 진행도에서 지금 표시가 나타난 정도(0~1) */
export const arrivedAt = (progress: number): number => ease('ease-out', (progress - ARRIVAL) / (1 - ARRIVAL));

/** 선의 끝이 head 까지 왔을 때 at 에 놓인 항목이 선명한 정도(0~1) */
export const reachedAt = (head: number, at: number): number => ease('ease-out', (head - at) / REACH);

/** 장면 시각에서 고리 둘의 퍼진 정도(0~1). 반 바퀴 엇갈려 늘 하나는 보인다 */
export const ringsAt = (time: number): number[] => [0, 0.5].map((offset) => (time / PULSE + offset) % 1);
