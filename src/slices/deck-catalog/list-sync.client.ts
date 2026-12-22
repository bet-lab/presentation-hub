// 서버가 마지막으로 알린 세대와 덱 목록 화면이 아는 세대를 맞춘다.
// 알림이 올 때마다 알림 차례(revision)가 하나 는다. 다시 받기는 한 번에 하나만 돌고, 시작할 때의 알림 차례와 아는 세대를 적어 둔다.
// 1. 알린 세대가 아는 세대와 같고 다시 받기가 돌고 있지 않으면 다시 받지 않는다.
// 2. 다시 받는 동안 새 알림이 왔으면, 끝났을 때 아는 세대가 마지막으로 알린 세대와 같아도 한 번 더 받는다. 함께 받은 덱 목록이 앞
//    세대로 지어졌을 수 있다. 그동안 온 알림이 여럿이어도 한 번이다.
// 3. 새 알림 없이 끝났는데 아는 세대가 받기 전과 같고 알린 세대와 다르면, 받은 것이 쓰이지 않은 것이다(받는 동안 시작된 이동이 레이아웃
//    다시 읽기를 버린다. 갔다가 되돌아온 이동도, 같은 주소로 가는 이동도 버린다). 다시 받는다. 받는 동안 이동이 시작됐거나 진행 중인
//    이동이 바뀐(끝났거나 다른 이동이 밀어낸) 받기는 횟수에 세지 않고 다시 받는다. 이동은 사람이 거르개를 칠 때처럼 화면을 다룰 때만
//    시작되고 끝나므로 그만큼만 더 받는다. 끝나지 않는 이동 하나가 멈춰 있기만 한 받기는 횟수에 센다. 이동도 새 알림도 없이 받는
//    것은 IDLE_REFRESHES 번까지다. 그래서 끝없이 돌지 않는다.
// 4. 새 알림도 이동도 없이 끝났는데 아는 세대가 받기 전과도 알린 세대와도 다른 값으로 바뀌었으면 멈추고 다음 알림을 기다린다.
// 5. 받기가 던지면 멈추고 다음 알림을 기다린다. 던진 받기가 도는 동안 새 알림이 와 있었으면, 아는 세대가 마지막으로 알린 세대와
//    같아도 한 번 받는다(2번과 같은 까닭이다. 던진 받기가 목록만 앞 세대의 것으로 바꿔 놓았을 수 있다).
// 알린 세대의 글만 견주면, 받는 동안 A 와 B 가 다시 와서 마지막으로 알린 세대가 처음과 같은 B 일 때 새 알림을 놓친다.
// 화면이 사라지면 멈춘다. 그 뒤로는 알림이 와도, 받는 중에 새 알림이 와 있었어도 다시 받기를 새로 시작하지 않는다.

/** 이동도 새 알림도 없이 다시 받는 횟수의 위 끝 */
const IDLE_REFRESHES = 4;

export type ListSync = {
	/** 서버가 이 세대를 빌드했다고 알렸다 */
	built(generation: string): void;
	/** 화면이 사라졌다. 다시 받기를 더 시작하지 않는다 */
	stop(): void;
};

/**
 * known 은 화면이 지금 아는 세대(레이아웃이 실은 세대 id), moves 는 화면이 떠 있는 동안 시작을 들은 이동의 수(같은 주소로 가는 이동도
 * 센다), pending 은 지금 진행 중인 이동을 가리키는 값(이동마다 다른 값이고 진행 중인 이동이 없으면 null), refresh 는 목록을 조용히
 * 다시 받고 레이아웃을 다시 읽는 일이다
 */
export function createListSync(o: {
	known(): string | null;
	moves(): number;
	pending(): object | null;
	refresh(generation: string): Promise<void>;
}): ListSync {
	let wanted: string | null = null;
	let revision = 0;
	let refreshing = false;
	let stopped = false;

	/** force 면 아는 세대가 알린 세대와 같아도 한 번은 받는다 */
	const reconcile = async (force: boolean): Promise<void> => {
		if (refreshing) return;
		refreshing = true;
		// 지금 도는 받기가 시작할 때의 알림 차례
		let started = revision;
		let failed = false;
		try {
			// 받는 동안 새 알림이 와서 한 번 더 받아야 한다
			let again = force;
			// 이동도 새 알림도 없이 받은 횟수
			let idle = 0;
			while (!stopped && wanted !== null && (again || wanted !== o.known())) {
				started = revision;
				const before = o.known();
				const moved = o.moves();
				const underway = o.pending();
				await o.refresh(wanted);
				if (revision !== started) {
					again = true;
					idle = 0;
					continue;
				}
				again = false;
				// 받는 동안 이동이 시작됐거나 진행 중인 이동이 바뀌었다. 그 이동이 이 받기를 버렸을 수 있어 횟수에 세지 않는다
				if (o.moves() !== moved || o.pending() !== underway) continue;
				idle += 1;
				const after = o.known();
				if (after !== before || idle >= IDLE_REFRESHES) break;
			}
		} catch (error) {
			console.error('덱 목록을 다시 받지 못했다', error);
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

/**
 * 라이브는 첫 읽기나 빌드로 판을 모른 채 목록을 청하면, 그 사이 처음 온 decks 인사를 응답의 판과 대조한다.
 * 작업 공간은 인사와 목록에 덱 판이 없다. 첫 decks부터 새로 청하고 성공한 요청의 판을 기억한다.
 * 다른 판이 또 오면 앞 응답을 기다리지 않고 바로 받는다. 빌드 없이 판정만 바뀔 때도 마찬가지다.
 * finished 는 마지막에 시작한 요청만 부른다. 판은 순서가 없는 문자열이라 대소를 견주지 않는다.
 */
export function createRevisionSync(source: 'live' | 'workspace' = 'live') {
	let shown: string | undefined;
	let pending: string | undefined;
	let loading = false;
	let deferred: { revision: string; greeting: boolean } | undefined;
	let greeted = false;

	return {
		/** 새 요청이 앞 요청과 그 사이 보류한 인사를 대신한다. */
		started(revision?: string): void {
			loading = true;
			pending = revision;
			deferred = undefined;
		},
		/** 지금 보거나 받고 있는 판과 달라 즉시 읽어야 하는지 답한다. */
		changed(revision: string): boolean {
			if (source === 'workspace') return revision !== (pending ?? shown);
			// 첫 요청이 인사보다 먼저 실패해도 인사가 실패한 요청을 한 번 더 시작하지 않는다.
			// 이미 인사를 받았다면 재접속이나 다음 저장 알림으로 다시 받을 수 있다.
			const first = !greeted;
			greeted = true;
			if (first && !loading && shown === undefined) return false;
			if (loading && pending === undefined && deferred === undefined) {
				deferred = { revision, greeting: first && shown === undefined };
				return false;
			}
			return revision !== (pending ?? deferred?.revision ?? shown);
		},
		/** 마지막 요청만 마친다. 응답으로 확인하지 못한 라이브 알림이 있으면 그 판을 돌려준다. */
		finished(list: { revision?: string } | null): string | undefined {
			const check = deferred;
			const requested = pending;
			deferred = undefined;
			pending = undefined;
			loading = false;
			// 첫 인사만으로 실패한 첫 읽기를 반복하지 않는다. 나머지 알림은 판을 지정해 한 번 더 받는다.
			if (list === null) return check?.greeting ? undefined : check?.revision;
			if (check !== undefined && list.revision !== check.revision) return check.revision;
			shown = source === 'workspace' ? requested ?? shown : list.revision;
			return undefined;
		}
	};
}
