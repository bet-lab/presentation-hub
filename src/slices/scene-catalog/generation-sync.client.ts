// 서버가 마지막으로 알린 세대와 화면이 그리는 세대를 맞춘다.
// 알림이 올 때마다 알림 차례(revision)가 하나 는다. 다시 읽기는 한 번에 하나만 돌고, 시작할 때의 알림 차례와 그리는 세대를 적어 둔다.
// 1. 알린 세대가 그리는 세대와 같고 다시 읽기가 돌고 있지 않으면 다시 읽지 않는다.
// 2. 다시 읽는 동안 새 알림이 왔으면, 끝났을 때 그리는 세대가 마지막으로 알린 세대와 같아도 한 번 더 읽는다. 함께 읽은 것이 앞
//    세대로 지어졌을 수 있다. 그동안 온 알림이 여럿이어도 한 번이다.
// 3. 새 알림 없이 끝났는데 그리는 세대가 읽기 전과 같고 알린 세대와 다르면, 읽은 것이 쓰이지 않은 것이다(읽는 동안 시작된 이동이 다시
//    읽기를 버린다. 갔다가 되돌아온 이동도, 같은 주소로 가는 이동도 버린다). 다시 읽는다. 읽는 동안 이동이 시작됐거나 진행 중인 이동이
//    바뀐(끝났거나 다른 이동이 밀어낸) 읽기는 횟수에 세지 않고 다시 읽는다. 이동은 사람이 장면을 고를 때처럼 화면을 다룰 때만
//    시작되고 끝나므로 그만큼만 더 읽는다. 끝나지 않는 이동 하나가 멈춰 있기만 한 읽기는 횟수에 센다. 이동도 새 알림도 없이 읽는
//    것은 IDLE_REFRESHES 번까지다. 그래서 끝없이 돌지 않는다.
// 4. 새 알림도 이동도 없이 끝났는데 그리는 세대가 읽기 전과도 알린 세대와도 다른 값으로 바뀌었으면 멈추고 다음 알림을 기다린다.
// 5. 읽기가 던지면 멈추고 다음 알림을 기다린다. 던진 읽기가 도는 동안 새 알림이 와 있었으면, 그리는 세대가 마지막으로 알린 세대와
//    같아도 한 번 읽는다(2번과 같은 까닭이다. 던진 읽기가 일부만 앞 세대의 것으로 바꿔 놓았을 수 있다).
// 알린 세대의 글만 비교하면, 읽는 동안 A 와 B 가 다시 와서 마지막으로 알린 세대가 처음과 같은 B 일 때 새 알림을 놓친다.
// 화면이 사라지면 멈춘다. 그 뒤로는 알림이 와도, 읽는 중에 새 알림이 와 있었어도 다시 읽기를 새로 시작하지 않는다.

/** 이동도 새 알림도 없이 다시 읽는 횟수의 위 끝 */
const IDLE_REFRESHES = 4;

export type GenerationSync = {
	/** 서버가 이 세대를 빌드했다고 알렸다 */
	built(generation: string): void;
	/** 화면이 사라졌다. 다시 읽기를 더 시작하지 않는다 */
	stop(): void;
};

/**
 * rendered 는 화면이 지금 그리는 세대, moves 는 화면이 떠 있는 동안 시작을 들은 이동의 수(같은 주소로 가는 이동도 센다), pending 은
 * 지금 진행 중인 이동을 가리키는 값(이동마다 다른 값이고 진행 중인 이동이 없으면 null), refresh 는 모든 load 를 다시 돌리는 일이다
 */
export function createGenerationSync(o: {
	rendered(): string | null;
	moves(): number;
	pending(): object | null;
	refresh(): Promise<void>;
}): GenerationSync {
	let wanted: string | null = null;
	let revision = 0;
	let refreshing = false;
	let stopped = false;

	/** force 면 그리는 세대가 알린 세대와 같아도 한 번은 읽는다 */
	const reconcile = async (force: boolean): Promise<void> => {
		if (refreshing) return;
		refreshing = true;
		// 지금 도는 읽기가 시작할 때의 알림 차례
		let started = revision;
		let failed = false;
		try {
			// 읽는 동안 새 알림이 와서 한 번 더 읽어야 한다
			let again = force;
			// 이동도 새 알림도 없이 읽은 횟수
			let idle = 0;
			while (!stopped && wanted !== null && (again || wanted !== o.rendered())) {
				started = revision;
				const before = o.rendered();
				const moved = o.moves();
				const underway = o.pending();
				await o.refresh();
				if (revision !== started) {
					again = true;
					idle = 0;
					continue;
				}
				again = false;
				// 읽는 동안 이동이 시작됐거나 진행 중인 이동이 바뀌었다. 그 이동이 이 읽기를 버렸을 수 있어 횟수에 세지 않는다
				if (o.moves() !== moved || o.pending() !== underway) continue;
				idle += 1;
				const after = o.rendered();
				if (after !== before || idle >= IDLE_REFRESHES) break;
			}
		} catch (error) {
			console.error('목록을 다시 읽지 못했다', error);
			failed = true;
		} finally {
			refreshing = false;
		}
		if (failed && !stopped && revision !== started) void reconcile(true);
	};

	return {
		built: (generation) => {
			wanted = generation;
			revision += 1;
			void reconcile(false);
		},
		stop: () => {
			stopped = true;
		}
	};
}
