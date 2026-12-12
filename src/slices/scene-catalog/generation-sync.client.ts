// 서버가 마지막으로 알린 세대와 화면이 그리는 세대를 맞춘다.
// 알림이 올 때마다 알림 차례(revision)가 하나 는다. 다시 읽기는 한 번에 하나만 돌고, 시작할 때의 알림 차례를 적어 둔다.
// 다 읽은 뒤 그리는 세대가 마지막으로 알린 세대와 다르고 그 사이 새 알림이 왔으면 다시 읽는다.
// 그 사이 새 알림이 없었으면 멈추고 다음 알림을 기다린다. 그래서 끝없이 돌지 않는다.
// 알린 세대의 글만 비교하면, 읽는 동안 A 와 B 가 다시 와서 마지막으로 알린 세대가 처음과 같은 B 일 때 새 알림을 놓친다.

export type GenerationSync = {
	/** 서버가 이 세대를 빌드했다고 알렸다 */
	built(generation: string): void;
};

export function createGenerationSync(o: { rendered(): string | null; refresh(): Promise<void> }): GenerationSync {
	let wanted: string | null = null;
	let revision = 0;
	let refreshing = false;

	const reconcile = async (): Promise<void> => {
		if (refreshing) return;
		refreshing = true;
		try {
			while (wanted !== null && wanted !== o.rendered()) {
				const started = revision;
				await o.refresh();
				if (revision === started) break;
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
			revision += 1;
			void reconcile();
		}
	};
}
