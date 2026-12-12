// 감시 빌드의 차례. 빌드는 한 번에 하나만 돈다.
// 기다리는 빌드는 많아야 하나다. 그 빌드는 마지막 변화에서 settleMs 가 지난 뒤, 도는 빌드가 끝난 뒤에 시작한다.

export type BuildQueue = {
	/** 첫 빌드가 끝나면 풀린다. 뒤따르는 빌드는 기다리지 않는다 */
	readonly ready: Promise<void>;
	/** 세대에 드는 파일이 바뀌었다 */
	changed(): void;
	/** 차례를 멈추고, 도는 빌드가 끝날 때까지 기다린다 */
	close(): Promise<void>;
};

export function createBuildQueue(o: { settleMs: number; run(): Promise<void> }): BuildQueue {
	let closed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let running: Promise<void> | null = null;
	/** 마지막 빌드가 시작한 뒤로 변화가 있었다 */
	let pending = false;
	let lastChange = 0;

	const run = (): Promise<void> => {
		pending = false;
		const done = o
			.run()
			.catch((error: unknown) => console.error('빌드가 예기치 않게 멈췄다', error))
			.finally(() => {
				running = null;
				if (pending) arm();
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
		if (closed || running !== null || !pending) return;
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
			// 도는 빌드가 있으면 그 빌드가 끝날 때 맞춘다
			if (running === null) arm();
		},
		close: async () => {
			closed = true;
			clearTimeout(timer);
			await running;
		}
	};
}
