// 감시 빌드의 차례. 빌드는 한 번에 하나만 돈다.
// 기다리는 빌드는 많아야 하나다. 그 빌드는 마지막 변화에서 settleMs 가 지난 뒤, 도는 빌드가 끝난 뒤에 시작한다.
// 막힘을 걸 수 있다(앞 빌드의 프로세스가 아직 남아 있을 때, 훑어 견주는 감시가 아직 변화가 멎은 것을 보지 못했을 때).
// 막힌 동안은 새 빌드를 시작하지 않고, 그 사이의 변화는
// 기다리는 빌드로 남는다. 걸린 막힘이 모두 풀리면 기다리는 빌드가 위와 같은 때에 시작한다.
// 기다리는 빌드도 도는 빌드도 없는 때는 idle 로 안다. 알림이 한동안 없다는 것으로는 알 수 없다(느린 빌드는 그동안에도 돈다).

export type BuildQueue = {
	/** 첫 빌드가 끝나면 풀린다. 뒤따르는 빌드와 막힘은 기다리지 않는다 */
	readonly ready: Promise<void>;
	/** 세대에 드는 파일이 바뀌었다 */
	changed(): void;
	/** until 이 풀릴 때까지(거절돼도 풀린 것으로 본다) 새 빌드를 시작하지 않는다 */
	block(until: Promise<void>): void;
	/**
	 * 기다리는 빌드도 도는 빌드도 없을 때 풀린다. 지금 그러면 바로 풀린다. 변화를 받고 아직 시작하지 않은 빌드(변화가 멈추기를
	 * 기다리거나 막혀 있다)도 기다리는 빌드다. 닫은 뒤에는 기다리는 빌드를 시작하지 않으므로 도는 빌드만 기다린다
	 */
	idle(): Promise<void>;
	/** 지금의 빌드. 도는 동안 또 바뀌어 기다리는 빌드가 있으면 waiting 이다. 둘 다 없으면(idle 이 바로 풀리는 때) null 이다 */
	work(): 'waiting' | 'running' | null;
	/** 차례를 멈추고, 도는 빌드가 끝날 때까지 기다린다. 막힘은 기다리지 않는다 */
	close(): Promise<void>;
};

export function createBuildQueue(o: { settleMs: number; run(): Promise<void> }): BuildQueue {
	let closed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let running: Promise<void> | null = null;
	/** 풀리지 않은 막힘의 수 */
	let blocks = 0;
	/** 마지막 빌드가 시작한 뒤로 변화가 있었다 */
	let pending = false;
	let lastChange = 0;
	/** idle 을 기다리는 쪽 */
	const idlers: (() => void)[] = [];

	/** 새 빌드를 시작할 수 있다. 도는 빌드도 막힘도 없다 */
	const free = (): boolean => running === null && blocks === 0;

	/** 도는 빌드나 앞으로 시작할 빌드가 있다 */
	const busy = (): boolean => running !== null || (pending && !closed);
	/** 빌드가 끝나거나 닫을 때 부른다. 남은 빌드가 없으면 기다리는 쪽을 푼다 */
	const settle = (): void => {
		if (busy()) return;
		for (const resolve of idlers.splice(0)) resolve();
	};

	const run = (): Promise<void> => {
		pending = false;
		const done = o
			.run()
			.catch((error: unknown) => console.error('빌드가 예기치 않게 멈췄다', error))
			.finally(() => {
				running = null;
				if (pending && free()) arm();
				settle();
			});
		running = done;
		return done;
	};

	// 마지막 변화에서 settleMs 가 지난 때에 맞춘다. 그 사이에 변화가 또 오면 다시 맞춘다
	const arm = (): void => {
		if (closed) return;
		clearTimeout(timer);
		timer = setTimeout(fire, Math.max(0, lastChange + o.settleMs - Date.now()));
	};
	const fire = (): void => {
		timer = undefined;
		if (closed || !free() || !pending) return;
		if (Date.now() < lastChange + o.settleMs) {
			arm();
			return;
		}
		void run();
	};

	const ready = run();

	return {
		ready,
		changed: () => {
			if (closed) return;
			pending = true;
			lastChange = Date.now();
			// 도는 빌드나 막힘이 있으면 그것이 끝날 때 맞춘다
			if (free()) arm();
		},
		block: (until) => {
			blocks += 1;
			void until
				.catch((error: unknown) => console.error('빌드의 막힘을 기다리다 실패했다', error))
				.finally(() => {
					blocks -= 1;
					if (pending && free()) arm();
				});
		},
		idle: () =>
			new Promise<void>((resolve) => {
				if (busy()) idlers.push(resolve);
				else resolve();
			}),
		work: () => (!busy() ? null : pending && !closed ? 'waiting' : 'running'),
		close: async () => {
			closed = true;
			clearTimeout(timer);
			settle();
			await running;
		}
	};
}
