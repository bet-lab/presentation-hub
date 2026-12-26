/** 장면 화면이 덱 목록을 한 번 받아 찾기와 덱 고르기에 함께 쓴다. 덱이 바뀌었다는 알림이 오면 다시 받고, 실패하면 앞 목록을 둔다. */
import { readDeckChoices, type DeckChoice } from './deck-choices.wire.ts';

export type DeckChoices = {
	/** 아직 받지 못했으면 undefined */
	readonly list: DeckChoice[] | undefined;
	readonly failed: boolean;
	retry(): void;
};

/** 화면이 뜬 동안만 산다. o 의 두 함수는 반응형으로 읽는다 */
export function createDeckChoices(o: { url: () => string; revision: () => number }): DeckChoices {
	let list = $state.raw<DeckChoice[]>();
	let failed = $state(false);
	let attempt = $state(0);

	$effect(() => {
		o.revision();
		void attempt;
		const controller = new AbortController();
		fetch(o.url(), { signal: controller.signal }).then(async (response) => {
			if (!response.ok) throw new Error('덱 목록을 받지 못했다');
			list = readDeckChoices(await response.json());
			failed = false;
		}).catch(() => {
			if (!controller.signal.aborted) failed = true;
		});
		return () => controller.abort();
	});

	return {
		get list() { return list; },
		get failed() { return failed; },
		retry: () => { attempt += 1; }
	};
}
