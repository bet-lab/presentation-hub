/** 틀과 자식 화면이 같은 세대를 읽는다. 앞서 연 작업 공간의 늦은 답은 쓰지 않는다. */
import { createContext } from 'svelte';
import type { GenerationSummary, LayoutGeneration } from './shell-generation.wire.ts';

const [currentGeneration, setGeneration] = createContext<{
	readonly current: GenerationSummary | null;
	readonly pending: boolean;
}>();

export { currentGeneration };

/** 요청이 끝나기 전, 처음부터 세대가 없는 경우, 조회가 거절된 경우를 구별한다. */
export function shareGeneration(get: () => LayoutGeneration) {
	let result = $state.raw<{ source: LayoutGeneration; summary: GenerationSummary | null }>();
	$effect(() => {
		const source = get();
		if (!('pending' in source)) return;
		let active = true;
		void source.pending.then((summary) => {
			if (active) result = { source, summary };
		});
		return () => { active = false; };
	});
	return setGeneration({
		get current() {
			const source = get();
			if (!('pending' in source)) return source;
			return result?.source === source ? result.summary : null;
		},
		get pending() {
			const source = get();
			return 'pending' in source && result?.source !== source;
		}
	});
}
