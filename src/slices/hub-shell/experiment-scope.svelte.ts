import { untrack } from 'svelte';
import { resolve } from '$app/paths';
import type { ExperimentStatus } from './experiment.wire.ts';
import { readScope, type ExperimentScope } from './experiment-scope.wire.ts';
import { reviewInShell } from './review-path.svelte.ts';

const changed = '실험 상태가 바뀌었습니다. 상태를 다시 확인하세요.';
const unread = '합칠 범위를 읽지 못했습니다. 상태를 다시 확인하세요.';

/** 비교에서 바로 연 창은 같은 판이면 보던 목록을 쓴다. 다른 곳에서도 상태와 비교가 같은 판이어야 합칠 수 있다. */
export function experimentScope(current: () => ExperimentStatus | null) {
	const review = reviewInShell();
	let result = $state.raw<{ status: ExperimentStatus; scope: ExperimentScope | null; problem: string }>();
	const comparing = $derived(review?.active);
	const scope = $derived(result?.status === current() ? result?.scope : null);

	$effect(() => {
		const status = current();
		if (status?.data.state !== 'managed') return;
		const { name, live, commit, owner } = status.data;
		const matches = (scope: ExperimentScope) =>
			scope.tag === status.tag && scope.live === live && scope.head === commit && scope.owner === owner;
		const known = untrack(() => comparing?.name === name ? comparing.scope() : null);
		if (known && matches(known)) {
			result = { status, scope: known, problem: '' };
			return;
		}

		const request = new AbortController();
		void fetch(resolve('/api/w/[name]/changes', { name }), {
			cache: 'no-store', redirect: 'error', mode: 'same-origin',
			signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)])
		}).then(async (response) => response.ok ? readScope(await response.json()) : null).catch(() => null).then((read) => {
			if (request.signal.aborted) return;
			result = read && matches(read) ? { status, scope: read, problem: '' } : { status, scope: null, problem: read ? changed : unread };
		});
		return () => request.abort();
	});

	return {
		get scope() { return scope; },
		get problem() { return result?.status === current() ? result?.problem : ''; },
		get comparing() { return comparing; },
		get landable() {
			return !!scope && !scope.blocks.length && scope.files.some((file) => !scope.setup.some((path) => file === path)) &&
				(!comparing || comparing.canApprove(scope.tag));
		}
	};
}
