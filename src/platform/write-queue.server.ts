/** 서버가 맡은 저장·반영·동기화 요청을 들어온 순서로 하나씩 실행한다. */
import { AsyncLocalStorage } from 'node:async_hooks';

/** 요청을 거절한 뒤에도 그 요청에서 시작한 쓰기가 끝나야 다음 요청을 받을 수 있다. */
type Turn = { active: boolean; pending?: Promise<void> };

const running = new AsyncLocalStorage<Turn>();
let tail = Promise.resolve();
let started = 0;
let unfinished = 0;

/** 지금까지 시작한 차례의 수다. 두 차례 사이에 다른 일이 끼었는지 가린다. */
export const queueTurn = () => started;

/** 줄 서 있거나 도는 쓰기의 수. 요청 없이 도는 자동 저장과 동기화도 든다 */
export const unfinishedWrites = (): number => unfinished;

/** 큐 밖에서 반영을 준비하는 동안에도 자동 갱신과 정리는 기다려야 한다. */
export async function preparingWrite<T>(job: () => Promise<T>): Promise<T> {
	unfinished++;
	try {
		return await job();
	} finally {
		unfinished--;
	}
}

/**
 * 한 요청에서 필요한 작업은 job 안에서 순서대로 기다린다. 자신을 뒤에 줄 세워 기다리면 끝나지 않는다.
 * unwanted는 조회에만 준다. 차례가 왔을 때 이미 끊긴 조회는 실행하지 않고 거절한다. 시작한 job은 끊겨도 끝까지 한다.
 */
export async function inWriteQueue<T>(job: () => Promise<T>, unwanted?: AbortSignal): Promise<T> {
	const current = running.getStore();
	if (current?.active || current?.pending) throw new Error('쓰기 큐에 다시 들어갈 수 없습니다.');
	const entry: Turn = { active: true };
	unfinished += 1;
	const result = tail.then(() => {
		unwanted?.throwIfAborted();
		started++;
		return running.run(entry, job);
	});
	tail = result.then(finish, finish);
	return result;

	/** 요청에서 시작한 타이머가 끝난 요청의 권한을 물려받지 않게 한다. */
	async function finish(): Promise<void> {
		entry.active = false;
		await entry.pending;
		unfinished -= 1;
	}
}

/** 큐 안에서만 부르는 한 작업이다. 같은 요청 안에서도 두 작업을 겹쳐 실행할 수 없다. */
export async function writeInTurn<T>(work: () => Promise<T>): Promise<T> {
	const entry = running.getStore();
	if (!entry?.active || entry.pending) throw new Error('쓰기 큐 안에서 한 작업씩 실행해야 합니다.');
	const done = Promise.withResolvers<void>();
	entry.pending = done.promise;
	try {
		return await work();
	} finally {
		entry.pending = undefined;
		done.resolve();
	}
}
