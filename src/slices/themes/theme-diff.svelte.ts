import { onDestroy } from 'svelte';
import { comparisonPlaces, deckRevision, measurePlaces, visibleTime, type Comparison, type Place, type Result } from './theme-diff.client.ts';

type Status = 'running' | 'done' | 'cancelled' | 'stale' | 'failed';
type Snapshot = { tag: string; slides: number };

export function themeDiff(input: () => Comparison | undefined, reload: () => number) {
	let job = $state.raw<{ key: string; controller: AbortController }>();
	let status = $state<Status>('running');
	let snapshot = $state.raw<Snapshot>();
	let progress = $state('');
	let places = $state.raw<Place[]>([]);
	let results = $state.raw<Result[]>([]);
	const key = $derived.by(() => {
		const value = input();
		return value && JSON.stringify([value.base, value.using, value.candidate, value.info.generation, value.info.input, value.info.canvas]);
	});
	const stale = () => { job?.controller.abort(); status = 'stale'; };
	$effect(() => { if (job && job.key !== key) stale(); });
	// 발표에 나가지 않는 장만 고치면 /stops의 입력은 그대로다. 알림 뒤에는 원문의 판도 대조한다.
	$effect(() => {
		void reload();
		const target = input();
		const saved = snapshot;
		if (!job || !target || !saved || status === 'stale') return;
		const abort = new AbortController();
		void deckRevision(target.deckUrl, abort.signal).then(({ tag }) => {
			if (!abort.signal.aborted && tag !== saved.tag) stale();
		}).catch(() => { if (!abort.signal.aborted) stale(); });
		return () => abort.abort();
	});
	onDestroy(() => job?.controller.abort());

	async function start() {
		const target = input();
		if (!key || !target) return;
		job?.controller.abort();
		const controller = new AbortController();
		const { signal } = controller;
		job = { key, controller };
		snapshot = undefined;
		places = [];
		results = [];
		status = 'running';
		progress = '덱을 읽고 있습니다.';
		try {
			const { tag, skipped, theme } = await visibleTime(signal, () => deckRevision(target.deckUrl, signal));
			signal.throwIfAborted();
			if (target.using !== theme) return stale();
			snapshot = { tag, slides: skipped.length };
			const plan = await visibleTime(signal, () => comparisonPlaces(target, skipped, signal));
			signal.throwIfAborted();
			places = plan;
			await measurePlaces(target, plan, signal, (phase, slide, result) => {
				progress = (phase === 'current' ? '현재 테마' : '후보 테마') + ' · ' + slide + ' / ' + skipped.length + '장';
				if (result) results = [...results, result];
			});
			if (!signal.aborted) status = 'done';
		} catch {
			if (!signal.aborted) {
				controller.abort();
				status = 'failed';
			}
		}
	}
	return {
		get status() { return job ? status : undefined; },
		get progress() { return progress; },
		get results() { return results; },
		get remaining() { return places.slice(results.length); },
		get snapshot() { return snapshot; },
		get blocked() { return !!job && (status === 'stale' || job.key !== key); },
		start,
		cancel() { job?.controller.abort(); status = 'cancelled'; },
		clear() { job?.controller.abort(); job = undefined; snapshot = undefined; places = []; results = []; }
	};
}
export type ThemeDiffState = ReturnType<typeof themeDiff>;
