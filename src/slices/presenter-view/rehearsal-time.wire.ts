// 시간 기록에는 구간과 정지 자리를 다시 가릴 값만 싣는다. 창의 주소, 세션, 노트는 받지 않는다.
import * as v from 'valibot';

const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const name = v.pipe(v.string(), v.check((text) => text.trim().length > 0));
const scope = v.strictObject({ deck: name, workspace: v.nullable(name), baked: v.boolean(), revision: name });
const point = v.strictObject({
	page: v.exactOptional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
	at: count, segment: count, segmentId: name, beat: count,
	progress: v.pipe(v.number(), v.minValue(0), v.maxValue(1))
});
const stop = v.strictObject({ ...point.entries, firstMs: count, retryMs: count, repeatMs: count });
const repeat = v.strictObject({ first: count, target: count, last: count, ms: count });
const goal = v.strictObject({ segmentId: name, ms: v.pipe(count, v.minValue(1)) });
const run = v.strictObject({
	...scope.entries,
	id: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	startedAt: v.pipe(count, v.maxValue(8.64e15)),
	stops: v.array(stop), repeats: v.array(repeat), goals: v.array(goal),
	editingMs: count, pausedMs: count, disconnectedMs: count
});

export type RehearsalScope = v.InferOutput<typeof scope>;
export type RehearsalPoint = v.InferOutput<typeof point>;
export type RehearsalRun = v.InferOutput<typeof run>;

// 도착 장면마다 새 구간이 시작되고 한 구간의 멈춤점들은 진행도 순서다.
function ordered(stops: readonly RehearsalPoint[]): boolean {
	const seen = new Set<string>();
	return stops.length > 0 && stops.every((s, at) => {
		if (s.at !== at) return false;
		const before = stops[at - 1];
		if (s.beat === 0) {
			if (s.segment !== seen.size || seen.has(s.segmentId)) return false;
			seen.add(s.segmentId);
			return true;
		}
		return !!before && before.segment === s.segment && before.segmentId === s.segmentId
			&& before.beat + 1 === s.beat && before.progress < s.progress;
	});
}

export function validRehearsalDeck(source: RehearsalScope, stops: readonly RehearsalPoint[]): boolean {
	return v.is(scope, source) && stops.every((s) => v.is(point, s)) && ordered(stops);
}

export function repeatRange(target: number, length: number) {
	return { first: Math.max(0, target - 1), target, last: Math.min(length - 1, target + 1) };
}

export function readRehearsal(text: string | null): RehearsalRun | null {
	if (!text) return null;
	try {
		const raw: unknown = JSON.parse(text);
		if (!v.is(run, raw) || !ordered(raw.stops)) return null;
		const ids = new Set(raw.stops.map((s) => s.segmentId));
		for (const { segmentId } of raw.goals) if (!ids.delete(segmentId)) return null;
		let repeated = 0;
		const covered = new Set<number>();
		for (const r of raw.repeats) {
			const range = repeatRange(r.target, raw.stops.length);
			if (r.target >= raw.stops.length || r.first !== range.first || r.last !== range.last) return null;
			for (let at = r.first; at <= r.last; at++) covered.add(at);
			repeated += r.ms;
		}
		let total = raw.editingMs + raw.pausedMs + raw.disconnectedMs;
		for (const s of raw.stops) {
			if (s.repeatMs && !covered.has(s.at)) return null;
			repeated -= s.repeatMs;
			total += s.firstMs + s.retryMs + s.repeatMs;
		}
		return repeated === 0 && Number.isSafeInteger(total) ? raw : null;
	} catch {
		return null;
	}
}
