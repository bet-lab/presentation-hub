/** 틀과 자식 화면이 같은 세대를 읽는다. 앞서 연 작업 공간의 늦은 답은 쓰지 않는다. */
import { createContext, untrack } from 'svelte';
import { preloadData } from '$app/navigation';
import { resolve } from '$app/paths';
import { page } from '$app/state';
import { DECKS } from './pages.values.ts';
import { readGeneration, type GenerationSummary, type LayoutGeneration } from './shell-generation.wire.ts';

const [currentGeneration, setGeneration] = createContext<{
	readonly current: GenerationSummary | null;
	readonly pending: boolean;
	retry(): void;
}>();

export { currentGeneration };

/** 같은 주소를 미리 읽으면 Kit가 첫 문서를 그대로 돌려준다. 기본 보기의 다른 표기를 읽어 주소와 초점을 유지한다. */
async function deckGeneration() {
	const path = page.url.search ? resolve(DECKS.route.live.id) : resolve(`${DECKS.route.live.id}?view=grid`);
	const result = await preloadData(path);
	return result.type === 'loaded' && result.status === 200 ? readGeneration(result.data) : null;
}

/** 요청이 끝나기 전, 처음부터 세대가 없는 경우, 조회가 거절된 경우를 구별한다. */
export function shareGeneration(get: () => LayoutGeneration) {
	let result = $state.raw<{ source: LayoutGeneration; summary: GenerationSummary | null }>();
	let attempt = $state(0);
	$effect(() => {
		const source = get();
		if ('scenes' in source) return;
		void attempt;
		const request = 'pending' in source ? source.pending : untrack(deckGeneration).catch(() => null);
		let active = true;
		void request.then((summary) => {
			if (active) result = { source, summary };
		});
		return () => { active = false; };
	});
	return setGeneration({
		get current() {
			const source = get();
			if ('scenes' in source) return source;
			return result?.source === source ? result.summary : null;
		},
		get pending() {
			const source = get();
			return !('scenes' in source) && result?.source !== source;
		},
		retry() {
			result = undefined;
			attempt++;
		}
	});
}
