/** 끊긴 쓰기의 기록이 남았으면 요청이 없어도 서버가 복구를 다시 시도한다. 조회는 기록을 고치지 않기 때문이다. */
import { AsyncLocalStorage } from 'node:async_hooks';

/** 요청이 끝나자마자 시작해 두 배씩 늘린다. 풀리지 않는 잠금이어도 치운 뒤 10초 안에는 이어진다. */
const FIRST_MS = 250;
const LONGEST_MS = 10_000;
/** 스테이징이나 외부 편집은 사람이 풀어야 한다. 풀렸다는 알림은 없으므로 드물게만 다시 본다. */
const PERSON_MS = 60_000;

/** person이면 사람이 풀 때까지 서둘러 다시 시도하지 않는다. */
export type RecoveryResult = 'retry' | 'person';

export type RecoverySchedulePorts = {
	/** 남은 기록의 이름이다. 없으면 빈 문자열이다. 파일의 유무만 보며 Git을 실행하지 않는다. */
	left(): string;
	/** 쓰기 큐와 허가를 거쳐 한 번 복구한다. 끝났는지는 left로 다시 본다. */
	recover(): Promise<RecoveryResult>;
	clock?: (ms: number, tick: () => void) => () => void;
};

export type RecoverySchedule = {
	/** 쓰기 요청이 끝날 때마다 부른다. 이미 예약했으면 같은 기록으로 시도를 앞당기지 않는다. */
	check(): void;
	close(): Promise<void>;
};

/** 시계는 프로세스의 종료를 막지 않는 단발 타이머다. */
function later(ms: number, tick: () => void) {
	const timer = setTimeout(tick, ms);
	timer.unref();
	return () => clearTimeout(timer);
}

/** 쓰기 큐 밖에서 만든다. 큐 안에서 예약해도 복구는 앞 요청의 권한을 물려받지 않고 새 차례를 받는다. */
export function createRecoverySchedule(ports: RecoverySchedulePorts): RecoverySchedule {
	const scope = AsyncLocalStorage.snapshot();
	const clock = ports.clock ?? later;
	let closed = false;
	let known = '';
	let delay = FIRST_MS;
	let cancel: (() => void) | undefined;
	let running: Promise<void> | undefined;

	/** 기록을 볼 수 없으면 남은 것으로 치지 않는다. 다음 쓰기 요청이 까닭을 알린다. */
	function left() {
		try {
			return ports.left();
		} catch {
			return '';
		}
	}

	async function attempt() {
		const result = await scope(ports.recover).catch((): RecoveryResult => 'retry');
		running = undefined;
		plan(result);
	}

	/** 요청이 남긴 새 기록이면 처음 간격부터 센다. 복구가 스스로 고쳐 쓴 기록까지 새것으로 치면 쉬지 않고 되풀이한다. */
	function plan(result?: RecoveryResult) {
		if (closed || running) return;
		const now = left();
		if (now === known && cancel) return;
		cancel?.();
		cancel = undefined;
		if (now !== known && !result) delay = FIRST_MS;
		known = now;
		if (!now) return;
		const wait = result === 'person' ? PERSON_MS : delay;
		if (result !== 'person') delay = Math.min(delay * 2, LONGEST_MS);
		cancel = clock(wait, () => {
			cancel = undefined;
			if (!closed && !running) running = attempt();
		});
	}

	return {
		check: () => plan(),
		async close() {
			closed = true;
			cancel?.();
			cancel = undefined;
			await running;
		}
	};
}
