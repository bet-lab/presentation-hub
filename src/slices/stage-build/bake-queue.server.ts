/** 자동 굽기 한 번. 새 저장·삭제·종료가 오면 바로 취소하되, 실행이 실제로 끝난 뒤에만 다음 덱을 시작한다. */
export type BakeJob = {
	id: string;
	signal: AbortSignal;
	/** 재저장과 삭제 때는 그룹이 빌 때까지 기다린다. 큐를 닫을 때만 그 대기를 끊는다. */
	shutdown: AbortSignal;
	/** 이 실행의 결과를 아직 반영할 수 있는가. 게시 직전 호출부가 입력 서명도 대조한다. */
	isCurrent(): boolean;
};

/** 한 허브의 라이브 덱이 공유한다. */
export type BakeQueue = {
	/** 이 덱의 앞선 실행과 예약을 버리고 마지막 변경 뒤 한 번만 굽는다. */
	invalidate(id: string): void;
	/** 삭제한 덱의 예약을 지우고 도는 작업도 무효로 한다. */
	cancel(id: string): void;
	/** 다른 작업의 잠금을 오래 기다리는 덱에만 안내를 표시한다. */
	lockWarning(id: string): string | undefined;
	/** 대기·재시도·취소 중인 작업까지 다 끝나면 풀린다. */
	idle(): Promise<void>;
	/** 새 일을 받지 않고 예약을 걷은 뒤 실행 중인 작업을 취소하고 종료를 기다린다. */
	close(): Promise<void>;
};

const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
const LONG_WAIT_MS = 5 * 60_000;
const LOCK_WARNING = '굽기 또는 게시 잠금을 5분 이상 기다려 자동 재시도 중입니다. 같은 캐시를 쓰는 굽기 작업과 같은 데이터 폴더를 쓰는 허브를 확인하세요.';

/** run 은 정리까지 마치고 반환한다. 잠금 경합만 'busy'로 돌려주면 이 덱만 간격을 늘려 다시 시도한다. */
export function createBakeQueue(o: {
	settleMs?: number;
	run(job: BakeJob): Promise<void | 'busy'>;
	onError?(id: string, error: unknown): void;
}): BakeQueue {
	const shutdown = new AbortController();
	let active: { id: string; stop: AbortController } | null = null;
	const timers = new Map<string, ReturnType<typeof setTimeout>>();
	// 기다린 차례대로 실행한다. 값은 이 시도도 잠금을 못 얻었을 때 기다릴 시간이다.
	const ready = new Map<string, number>();
	const waiting = new Map<string, number | 'reported'>();
	const idlers: (() => void)[] = [];

	/** 대기열을 비웠어도 취소 중인 실행이 있으면 기다린다. */
	const empty = (): boolean => active === null && timers.size === 0 && ready.size === 0;
	/** 대기열에 있던 마지막 일도 끝났다. */
	const settle = (): void => {
		if (empty()) for (const resolve of idlers.splice(0)) resolve();
	};
	/** 지금 비어 있으면 다음 변경은 기다리지 않는다. */
	const idle = (): Promise<void> => (empty() ? Promise.resolve() : new Promise((resolve) => idlers.push(resolve)));

	/** 대기 중이든 실행할 차례든 옛 예약을 없앤다. */
	const forget = (id: string): void => {
		clearTimeout(timers.get(id));
		timers.delete(id);
		ready.delete(id);
		waiting.delete(id);
	};

	/** 대기가 끝난 덱만 줄 끝에 세운다. 다른 덱을 굽는 동안에도 대기 시간은 흐른다. */
	const schedule = (id: string, delay: number, retry: number): void => {
		const timer = setTimeout(() => {
			timers.delete(id);
			ready.set(id, retry);
			void drain();
		}, delay);
		timers.set(id, timer);
	};

	/** 알림이 실패해도 뒤에 선 덱은 진행한다. */
	const report = (id: string, error: unknown): void => {
		try {
			if (o.onError) o.onError(id, error);
			else console.error('덱을 굽지 못했다', id, error);
		} catch (failure) {
			console.error('굽기 실패를 알리지 못했다', failure);
		}
	};

	/** 첫 거절부터 시간을 잰다. 오래 걸려도 잠금은 건드리지 않고 같은 간격으로 재시도한다. */
	const retryBusy = (id: string, retry: number): void => {
		schedule(id, retry, Math.min(retry * 2, MAX_RETRY_MS));
		const since = waiting.get(id);
		if (since === undefined) waiting.set(id, performance.now());
		else if (since !== 'reported' && performance.now() - since >= LONG_WAIT_MS) {
			waiting.set(id, 'reported');
			report(id, new Error(LOCK_WARNING));
		}
	};

	/** Map 순회는 실행 중에 뒤에 붙은 덱도 이어서 굽는다. 취소 뒤 늦게 온 경합·실패는 버린다. */
	const drain = async (): Promise<void> => {
		if (active !== null) return;
		for (const [id, retry] of ready) {
			ready.delete(id);
			const stop = new AbortController();
			active = { id, stop };
			/** 같은 덱의 다음 실행과도 구분한다. */
			const isCurrent = (): boolean => active?.stop === stop && !stop.signal.aborted;
			try {
				const result = await o.run({ id, signal: stop.signal, shutdown: shutdown.signal, isCurrent });
				if (!isCurrent()) continue;
				if (result === 'busy') retryBusy(id, retry);
				else waiting.delete(id);
			} catch (error) {
				if (isCurrent()) {
					waiting.delete(id);
					report(id, error);
				}
			} finally {
				active = null;
			}
		}
		settle();
	};

	return {
		invalidate(id) {
			if (shutdown.signal.aborted) return;
			forget(id);
			schedule(id, o.settleMs ?? 1000, FIRST_RETRY_MS);
			if (active?.id === id) active.stop.abort();
		},
		cancel(id) {
			forget(id);
			if (active?.id === id) active.stop.abort();
			settle();
		},
		lockWarning: (id) => waiting.get(id) === 'reported' ? LOCK_WARNING : undefined,
		idle,
		close() {
			shutdown.abort();
			for (const timer of timers.values()) clearTimeout(timer);
			timers.clear();
			ready.clear();
			waiting.clear();
			active?.stop.abort();
			settle();
			return idle();
		}
	};
}
