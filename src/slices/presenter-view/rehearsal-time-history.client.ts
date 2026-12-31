import { readRehearsal, type RehearsalRun, type RehearsalScope } from './rehearsal-time.wire.ts';

export type RehearsalWindow = { readonly localStorage: Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'> };

function sameDeck(a: RehearsalScope, b: RehearsalScope): boolean {
	return a.deck === b.deck && a.workspace === b.workspace && a.baked === b.baked;
}

/** 다른 창에서 지운 회차를 되살리지 않도록 회차마다 따로 적고, 이 창에만 남은 것만 따로 기억한다. */
export function rehearsalHistory(win: RehearsalWindow, scope: RehearsalScope) {
	const prefix = 'ph-presenter:rehearsal:1:' + JSON.stringify([scope.baked, scope.workspace, scope.deck]) + ':';
	const local = new Map<string, RehearsalRun>();
	let unreadable = false;
	return {
		unreadable: () => unreadable,
		append(run: RehearsalRun): void {
			const key = prefix + run.id;
			try {
				const storage = win.localStorage;
				if (storage.getItem(key) !== null) return;
				const text = JSON.stringify(run);
				storage.setItem(key, text);
				if (storage.getItem(key) === text) return;
			} catch {
				// 저장이 차단됐거나 공간이 모자라도 연습 결과는 남긴다.
			}
			local.set(run.id, structuredClone(run));
		},
		temporary: (id: string) => local.has(id),
		history(): RehearsalRun[] {
			const rows = structuredClone(local);
			try {
				const storage = win.localStorage;
				for (let i = 0; i < storage.length; i++) {
					const key = storage.key(i);
					if (!key?.startsWith(prefix)) continue;
					const run = readRehearsal(storage.getItem(key));
					if (run && key === prefix + run.id && sameDeck(run, scope)) rows.set(run.id, run);
				}
				unreadable = false;
			} catch {
				unreadable = true;
			}
			return [...rows.values()].sort((a, b) => b.startedAt - a.startedAt);
		},
		remove(id: string): boolean {
			if (local.delete(id)) return true;
			try {
				const storage = win.localStorage;
				const key = prefix + id;
				const run = readRehearsal(storage.getItem(key));
				if (!run || run.id !== id || !sameDeck(run, scope)) return false;
				storage.removeItem(key);
				return storage.getItem(key) === null;
			} catch {
				return false;
			}
		}
	};
}

type TimedStop = RehearsalRun['stops'][number];

function durations(stops: TimedStop[]) {
	let firstMs = 0, retryMs = 0, repeatMs = 0;
	for (const stop of stops) {
		firstMs += stop.firstMs;
		retryMs += stop.retryMs;
		repeatMs += stop.repeatMs;
	}
	return { firstMs, retryMs, repeatMs };
}

export function rehearsalTotals(run: RehearsalRun) {
	const { firstMs, retryMs, repeatMs } = durations(run.stops);
	const { pausedMs, editingMs, disconnectedMs } = run;
	const elapsedMs = firstMs + retryMs + repeatMs + pausedMs + editingMs + disconnectedMs;
	return { elapsedMs, firstMs, retryMs, repeatMs, pausedMs, editingMs, disconnectedMs };
}

/** 순서가 바뀌어도 구간 ID로 찾는다. 멈춤점이 달라졌거나 반복만 한 회차는 본 발표와 견주지 않는다. */
export function rehearsalSegments(run: RehearsalRun, previous?: RehearsalRun) {
	const goals = new Map(run.goals.map((g) => [g.segmentId, g.ms]));
	const prior = previous && previous.id !== run.id && sameDeck(previous, run)
		? Map.groupBy(previous.stops, (s) => s.segmentId) : new Map<string, TimedStop[]>();
	return [...Map.groupBy(run.stops, (s) => s.segmentId)].map(([segmentId, stops]) => {
		const times = durations(stops);
		const goalMs = goals.get(segmentId) ?? null;
		const before = prior.get(segmentId);
		const same = before && stops.length === before.length && stops.every((s, i) =>
			s.beat === before[i].beat && s.progress === before[i].progress && (s.firstMs > 0) === (before[i].firstMs > 0));
		const previousMs = before && same && times.firstMs ? durations(before).firstMs : null;
		return {
			segmentId, segment: stops[0].segment, ...(stops[0].page && { page: stops[0].page }), ...times, goalMs, previousMs,
			goalDeltaMs: goalMs !== null && times.firstMs ? times.firstMs - goalMs : null,
			previousDeltaMs: previousMs !== null ? times.firstMs - previousMs : null
		};
	}).sort((a, b) => Number(b.goalMs !== null) - Number(a.goalMs !== null)
		|| Math.abs(b.goalDeltaMs ?? 0) - Math.abs(a.goalDeltaMs ?? 0)
		|| Math.abs(b.previousDeltaMs ?? 0) - Math.abs(a.previousDeltaMs ?? 0)
		|| a.segment - b.segment);
}
