import { untrack } from 'svelte';
import { resolve } from '$app/paths';
import type { ExperimentStatus } from './experiment.wire.ts';
import { readScope, type ExperimentScope } from './experiment-scope.wire.ts';
import { reviewInShell } from './review-path.svelte.ts';

const changed = '실험 상태가 바뀌었습니다. 상태를 다시 확인하세요.';
const unread = '합칠 범위를 읽지 못했습니다. 상태를 다시 확인하세요.';
const AGAIN = 2500;
const LIMIT = 120_000;

type Managed = Extract<ExperimentStatus['data'], { state: 'managed' }>;
const read = (name: string, signal: AbortSignal) => fetch(resolve('/api/w/[name]/changes', { name }), {
	cache: 'no-store', redirect: 'error', mode: 'same-origin', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)])
}).then(async (response) => response.ok ? readScope(await response.json()) : null).catch(() => null);
const matches = (scope: ExperimentScope, { tag }: ExperimentStatus, { live, commit, owner }: Managed) =>
	scope.tag === tag && scope.live === live && scope.head === commit && scope.owner === owner;
/** 사람이 고칠 것이 없고 빌드가 끝나기만 기다린다. */
const onlyWaiting = (scope: ExperimentScope | null) => !!scope?.blocks.length && scope.blocks.every(({ waiting }) => waiting);

/**
 * 비교에서 바로 연 창은 같은 판이면 보던 목록을 쓴다. 다른 곳에서도 상태와 비교가 같은 판이어야 합칠 수 있다.
 * 빌드만 기다리는 동안에는 idle일 때 목록을 둔 채 다시 읽고, 2분이 지나면 멈춰 사람이 확인하게 한다.
 */
export function experimentScope(current: () => ExperimentStatus | null, idle: () => boolean) {
	const review = reviewInShell();
	let result = $state.raw<{ status: ExperimentStatus; scope: ExperimentScope | null; problem: string; since: number; over?: boolean }>();
	const comparing = $derived(review?.active);
	const scope = $derived(result?.status === current() ? result?.scope ?? null : null);
	const waiting = $derived(onlyWaiting(scope) && !result?.over);

	$effect(() => {
		const status = current();
		if (status?.data.state !== 'managed') return;
		const { data } = status;
		const since = Date.now();
		const known = untrack(() => comparing?.name === data.name ? comparing.scope() : null);
		if (known && matches(known, status, data)) {
			result = { status, scope: known, problem: '', since };
			return;
		}

		const request = new AbortController();
		void read(data.name, request.signal).then((found) => {
			if (request.signal.aborted) return;
			result = found && matches(found, status, data) ? { status, scope: found, problem: '', since }
				: { status, scope: null, problem: found ? changed : unread, since };
		});
		return () => request.abort();
	});

	$effect(() => {
		const last = result;
		if (!waiting || !idle() || last?.status.data.state !== 'managed') return;
		const { status, since } = last;
		const { data } = last.status;
		const request = new AbortController();
		const timer = setTimeout(() => void read(data.name, request.signal).then((found) => {
			if (request.signal.aborted) return;
			if (found && !matches(found, status, data)) result = { status, scope: null, problem: changed, since };
			else {
				const behind = !!found && !onlyWaiting(found) && comparing?.name === data.name && onlyWaiting(comparing.scope());
				if (behind) comparing?.recheck();
				// 비교 화면이 아직 기다리는 목록이면 승인할 수 없어, 따라 읽을 때까지 기다림을 풀지 않는다. 고쳐야 할 까닭은 바로 보인다.
				const held = !found || (behind && !found.blocks.length);
				// 어느 쪽이든 한 번 읽지 못한 것은 보던 까닭을 둔 채 다음 차례에 다시 읽는다.
				result = { ...last, scope: held ? last.scope : found, over: Date.now() - since >= LIMIT };
			}
		}), AGAIN);
		return () => {
			clearTimeout(timer);
			request.abort();
		};
	});

	return {
		get scope() { return scope; },
		get waiting() { return waiting; },
		get problem() { return result?.status === current() ? result?.problem : ''; },
		get comparing() { return comparing; },
		get landable() {
			return !!scope && !scope.blocks.length && scope.files.some((file) => !scope.setup.some((path) => file === path)) &&
				(!comparing || comparing.canApprove(scope.tag));
		}
	};
}
