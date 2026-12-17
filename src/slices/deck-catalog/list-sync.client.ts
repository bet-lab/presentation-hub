// 서버가 마지막으로 알린 세대와 덱 목록 화면이 아는 세대를 맞춘다.
// 알림이 올 때마다 알림 차례(revision)가 하나 는다. 다시 받기는 한 번에 하나만 돌고, 시작할 때의 알림 차례와 아는 세대를 적어 둔다.
// 1. 알린 세대가 아는 세대와 같고 다시 받기가 돌고 있지 않으면 다시 받지 않는다.
// 2. 다시 받는 동안 새 알림이 왔으면, 끝났을 때 아는 세대가 마지막으로 알린 세대와 같아도 한 번 더 받는다. 함께 받은 덱 목록이 앞
//    세대로 지어졌을 수 있다. 그동안 온 알림이 여럿이어도 한 번이다.
// 3. 새 알림 없이 끝났는데 아는 세대가 받기 전과 같고 알린 세대와 다르면, 받은 것이 쓰이지 않은 것이다(받는 동안의 얕은 이동이 레이아웃
//    다시 읽기를 버린다). 다시 받는다. 새 알림 없이 잇달아 받는 것은 IDLE_REFRESHES 번까지다. 그래서 끝없이 돌지 않는다.
// 4. 새 알림 없이 끝났는데 아는 세대가 받기 전과도 알린 세대와도 다른 값으로 바뀌었으면 멈추고 다음 알림을 기다린다.
// 알린 세대의 글만 견주면, 받는 동안 A 와 B 가 다시 와서 마지막으로 알린 세대가 처음과 같은 B 일 때 새 알림을 놓친다.
// 화면이 사라지면 멈춘다. 그 뒤로는 알림이 와도, 받는 중에 새 알림이 와 있었어도 다시 받기를 새로 시작하지 않는다.

/** 새 알림 없이 잇달아 다시 받는 횟수의 위 끝 */
const IDLE_REFRESHES = 4;

export type ListSync = {
	/** 서버가 이 세대를 빌드했다고 알렸다 */
	built(generation: string): void;
	/** 화면이 사라졌다. 다시 받기를 더 시작하지 않는다 */
	stop(): void;
};

/** known 은 화면이 지금 아는 세대(레이아웃이 실은 세대 id), refresh 는 목록을 조용히 다시 받고 레이아웃을 다시 읽는 일이다 */
export function createListSync(o: { known(): string | null; refresh(): Promise<void> }): ListSync {
	let wanted: string | null = null;
	let revision = 0;
	let refreshing = false;
	let stopped = false;

	const reconcile = async (): Promise<void> => {
		if (refreshing) return;
		refreshing = true;
		try {
			// 받는 동안 새 알림이 와서 한 번 더 받아야 한다
			let again = false;
			// 새 알림 없이 잇달아 받은 횟수
			let idle = 0;
			while (!stopped && wanted !== null && (again || wanted !== o.known())) {
				const started = revision;
				const before = o.known();
				await o.refresh();
				if (revision !== started) {
					again = true;
					idle = 0;
					continue;
				}
				again = false;
				idle += 1;
				const after = o.known();
				if (after !== before || idle >= IDLE_REFRESHES) break;
			}
		} catch (error) {
			console.error('덱 목록을 다시 받지 못했다', error);
		} finally {
			refreshing = false;
		}
	};

	return {
		built: (generation) => {
			wanted = generation;
			revision += 1;
			void reconcile();
		},
		stop: () => {
			stopped = true;
		}
	};
}
