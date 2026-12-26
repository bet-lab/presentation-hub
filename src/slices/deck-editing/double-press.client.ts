// 무대에서 두 번 누른 것을 가린다. 요소를 고르는 층(ElementLayer)과 자유 배치의 상자 도구가 같은 기준을 쓴다.

/** 누른 때와 화면의 자리, 그때의 구간 */
export type PressSpot = { time: number; x: number; y: number; segment: string | undefined };

const DOUBLE_MS = 500;
const SAME_PX = 4;

/** 같은 구간에서 앞의 누르기에 바로 이어 눌렀다 */
export const isSoon = (last: PressSpot | null, now: PressSpot): boolean =>
	!!last && last.segment === now.segment && now.time - last.time < DOUBLE_MS;
/** 손이 떨린 만큼만 다른 자리다 */
export const isNear = (a: Pick<PressSpot, 'x' | 'y'>, b: Pick<PressSpot, 'x' | 'y'>): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= SAME_PX;
/** 바로 이어 거의 같은 자리를 다시 눌렀다. 다른 자리면 새로 고르는 것이다 */
export const isDouble = (last: PressSpot | null, now: PressSpot): boolean => !!last && isSoon(last, now) && isNear(last, now);
