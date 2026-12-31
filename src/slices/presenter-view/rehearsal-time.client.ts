import { rehearsalHistory, type RehearsalWindow } from './rehearsal-time-history.client.ts';
import { repeatRange, validRehearsalDeck, type RehearsalPoint, type RehearsalRun, type RehearsalScope } from './rehearsal-time.wire.ts';

export { rehearsalSegments, rehearsalTotals } from './rehearsal-time-history.client.ts';
export type { RehearsalPoint, RehearsalRun, RehearsalScope } from './rehearsal-time.wire.ts';

type Range = ReturnType<typeof repeatRange>;
type Attempt = RehearsalRun['repeats'][number];

/** 발표 화면에서 확인한 위치만 받는다. 발표 시계, 장면 이동, 주기적인 호출에 기대지 않는다. */
export function openRehearsalTime(
	win: RehearsalWindow, scope: RehearsalScope, stops: readonly RehearsalPoint[], now: () => number
) {
	// 호출자가 표시나 노트가 든 객체를 건네도 정지 자리와 덱 식별자만 복사한다.
	const { deck, workspace, baked, revision } = scope;
	const source = { deck, workspace, baked, revision };
	const points = stops.map(({ at, segment, segmentId, beat, progress, page }) => ({ at, segment, segmentId, beat, progress, ...(page && { page }) }));
	if (!validRehearsalDeck(source, points)) return null;
	const { append, ...history } = rehearsalHistory(win, source);
	const locate = (p: RehearsalPoint | null): number | null => {
		if (!p) return null;
		const s = points[p.at];
		return s && p.at === s.at && p.segmentId === s.segmentId && p.segment === s.segment
			&& p.beat === s.beat && p.progress === s.progress ? s.at : null;
	};

	let at: number | null = null;
	let editing = false;
	let run: RehearsalRun | null = null;
	let paused = false;
	let pending: Range | null = null;
	let active: Attempt | null = null;
	let last = 0;
	let started = 0;
	let furthest = -1;
	let ordinary = -1;
	let retry = false;

	// 직전 상태가 차지한 구간을 한 곳에만 더한다. 끝 시각을 내림해야 잦은 박동에도 소수점 아래가 쌓인다.
	function settle(): void {
		if (!run) return;
		const next = Math.floor(now());
		if (!Number.isSafeInteger(next) || next <= last) return;
		const ms = next - last;
		last = next;
		if (at === null) run.disconnectedMs += ms;
		else if (paused) run.pausedMs += ms;
		else if (editing) run.editingMs += ms;
		else if (active) {
			run.stops[at].repeatMs += ms;
			active.ms += ms;
		} else {
			// 직접 시작한 반복은 본 발표에서 어디까지 왔는지도 바꾸지 않는다.
			if (ordinary !== at) {
				ordinary = at;
				retry = at <= furthest;
				furthest = Math.max(furthest, at);
			}
			if (retry) run.stops[at].retryMs += ms;
			else run.stops[at].firstMs += ms;
		}
	}

	return {
		...history,
		start(goals?: ReadonlyMap<string, number>): string | null {
			if (run) return null;
			last = Math.floor(now());
			if (!Number.isSafeInteger(last) || last < 0) return null;
			started = last;
			const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
			run = {
				...source, id, startedAt: Date.now(), editingMs: 0, pausedMs: 0, disconnectedMs: 0, repeats: [],
				stops: points.map((p) => ({ ...p, firstMs: 0, retryMs: 0, repeatMs: 0 })),
				goals: points.flatMap(({ beat, segmentId }) => {
					const ms = goals?.get(segmentId);
					return beat === 0 && ms && Number.isSafeInteger(ms) && ms > 0 ? [{ segmentId, ms }] : [];
				})
			};
			paused = false;
			pending = active = null;
			ordinary = furthest = -1;
			return id;
		},
		receive(point: RehearsalPoint | null): void {
			settle();
			const before = at;
			at = locate(point);
			if (!run) return;
			if (pending && at === pending.first) {
				active = { ...pending, ms: 0 };
				run.repeats.push(active);
				ordinary = -1;
				pending = null;
			} else if (at === null || at !== before) pending = null;
			if (active && at !== null && (at < active.first || at > active.last)) active = null;
		},
		edit(open: boolean): void {
			settle();
			editing = open;
		},
		pause(value: boolean): void {
			settle();
			if (run) paused = value;
		},
		/** 반환한 first로의 이동은 호출자가 요청한다. 그 위치를 회신받아야 반복 한 번이 시작된다. */
		repeat(target: RehearsalPoint): Range | null {
			const index = locate(target);
			if (!run || at === null || index === null) return null;
			settle();
			pending = repeatRange(index, points.length);
			return { ...pending };
		},
		endRepeat(): void {
			settle();
			pending = active = null;
		},
		/** 머리 띠를 그릴 때마다 모든 정지 자리를 복제하지 않는다. 말한 시간에는 두 종류의 되풀이가 모두 든다. */
		status() {
			if (!run) return null;
			settle();
			const spokenMs = last - started - run.pausedMs - run.editingMs - run.disconnectedMs;
			return {
				id: run.id, spokenMs, paused, editing, connected: at !== null,
				pending: pending && { ...pending }, active: active && { ...active }
			};
		},
		current(): RehearsalRun | null {
			settle();
			return run && structuredClone(run);
		},
		finish(): RehearsalRun | null {
			if (!run) return null;
			settle();
			const done = run;
			run = null;
			pending = active = null;
			append(done);
			return done;
		}
	};
}
