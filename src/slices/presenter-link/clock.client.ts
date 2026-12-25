// 발표 시계가 0이던 때를 이 창에 기억한다. 발표 화면을 다시 불러와도 발표자 보기의 지난 시간이 이어지게 하려는 것이다.
// 창마다 따로인 sessionStorage 에 토큰별로 적으므로 다른 창이나 다른 발표와 섞이지 않는다. 문서가 바뀌면 performance.now 는 0에서
// 다시 시작하므로 Date.now 로 잰다. 저장소를 쓸 수 없으면 문서를 연 때부터 잰다.
import type { SessionToken } from './session.values.ts';

/** 실제 Storage 에서 쓰는 면 */
export type ClockStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export type SessionClock = {
	/** 0이던 때부터 흐른 시간(ms) */
	elapsed(): number;
	/** 0이던 때를 적는다 */
	keep(): void;
	/** 지금을 0으로 하고 적는다 */
	restart(): void;
};

/** 적힌 글이 지난 때(ms)면 그 수다 */
const startOf = (raw: string | null, now: number): number | null => {
	if (raw === null || !/^\d+$/.test(raw)) return null;
	const start = Number(raw);
	return start <= now ? start : null;
};

/** 이 토큰의 발표 시계를 잇는다. 적힌 때가 없으면 지금이 0이다. */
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
	let start = startOf(read(), now) ?? now;
	const keep = (): void => {
		try {
			win.sessionStorage?.setItem(key, String(start));
		} catch {
			// 적지 못해도 발표는 이어진다
		}
	};
	return {
		elapsed: () => Math.max(0, Date.now() - start),
		keep,
		restart: () => {
			start = Date.now();
			keep();
		}
	};
}
