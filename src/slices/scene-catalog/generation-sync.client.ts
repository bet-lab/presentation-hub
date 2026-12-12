// 서버가 마지막으로 알린 세대와 화면이 그리는 세대를 맞춘다.
// 다시 읽기는 한 번에 하나만 돈다. 끝난 뒤 그리는 세대가 마지막으로 알린 세대와 다르면 다시 읽는다.
// 다시 읽어도 그리는 세대가 그대로이고 그 사이 새 알림도 없으면 멈추고 다음 알림을 기다린다.

export type GenerationSync = {
	/** 서버가 이 세대를 빌드했다고 알렸다 */
	built(generation: string): void;
};

export function createGenerationSync(o: { rendered(): string | null; refresh(): Promise<void> }): GenerationSync {
	let wanted: string | null = null;
	let refreshing = false;

	const reconcile = async (): Promise<void> => {
		if (refreshing) return;
		refreshing = true;
		try {
			while (wanted !== null && wanted !== o.rendered()) {
				const before = o.rendered();
				const asked = wanted;
				await o.refresh();
				if (o.rendered() === before && wanted === asked) break;
			}
		} catch (error) {
			console.error('목록을 다시 읽지 못했다', error);
		} finally {
			refreshing = false;
		}
	};

	return {
		built: (generation) => {
			wanted = generation;
			void reconcile();
		}
	};
}
