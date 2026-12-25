// 발표 시계가 0이던 때를 이 창에 기억한다. 발표 화면을 다시 불러와도 발표자 보기의 지난 시간이 이어지게 하려는 것이다.
// 시계는 발표 화면이 재고, 여기서는 그 화면이 알린 시간을 받아 적기만 한다. 아직 재지 않은 발표는 적지 않는다.
// 창마다 따로인 sessionStorage 에 토큰별로 적으므로 다른 창이나 다른 발표와 섞이지 않는다. 문서가 바뀌면 performance.now 는 0에서
// 다시 시작하므로 Date.now 로 잰다. 저장소를 쓸 수 없으면 다시 불러온 발표는 처음 넘길 때부터 다시 잰다.
import type { SessionToken } from './session.values.ts';

/** 실제 Storage 에서 쓰는 면 */
export type ClockStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export type SessionClock = {
	/** 0이던 때부터 문서를 열 때까지 흐른 시간(ms). 재지 않은 발표면 null 이다 */
	readonly elapsedMs: number | null;
	/** 발표 화면이 잰 시간을 적는다. null 이면 아직 재지 않는다 */
	follow(elapsedMs: number | null): void;
};

/** 두 시계(performance.now 와 Date.now)가 조금씩 어긋나므로 이만큼 달라졌을 때만 다시 적는다 */
const SLACK_MS = 1000;

/** 적힌 글이 지난 때(ms)면 그 수다 */
const startOf = (raw: string | null, now: number): number | null => {
	if (raw === null || !/^\d+$/.test(raw)) return null;
	const start = Number(raw);
	return start <= now ? start : null;
};

/** 이 토큰의 발표 시계를 잇는다 */
export function sessionClock(win: { readonly sessionStorage?: ClockStorage }, token: SessionToken): SessionClock {
	const key = `ph-clock-${token.value}`;
	const read = (): string | null => {
		try {
			return win.sessionStorage?.getItem(key) ?? null;
		} catch {
			// 저장소를 막은 브라우저는 창의 칸을 읽는 것부터 던진다
			return null;
		}
	};
	const now = Date.now();
	/** 적어 둔 0이던 때 */
	let kept = startOf(read(), now);
	return {
		elapsedMs: kept === null ? null : now - kept,
		follow: (elapsedMs) => {
			const start = elapsedMs === null ? null : Math.round(Date.now() - elapsedMs);
			if (start === kept || (start !== null && kept !== null && Math.abs(start - kept) < SLACK_MS)) return;
			kept = start;
			try {
				win.sessionStorage?.setItem(key, start === null ? '' : String(start));
			} catch {
				// 적지 못해도 발표는 이어진다
			}
		}
	};
}
