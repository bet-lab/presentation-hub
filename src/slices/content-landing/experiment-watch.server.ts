/** 열람·빌드 감시와 별도로 파일 편집권을 맡긴 실험마다 저장 요청을 하나씩 모은다. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { watchExperimentFiles } from './experiment-watch-files.server.ts';

/** 호출자가 큐에 들어간 뒤 signal과 현재의 쓰기 권한·충돌 기록을 다시 확인한다. */
export type ExperimentWatchPorts = {
	save: (name: string, signal: AbortSignal) => Promise<void>;
	delayMs?: number;
	onError?: (name: string, error: unknown) => void;
	clock?: (ms: number, tick: () => void) => () => void;
	watch?: (root: string, changed: () => void, failed: (error: unknown) => void) => () => void;
};

/** 서버 시작과 인계 때 관리 목록에서 등록한다. 종료는 쓰기 큐 밖에서 기다린다. */
export type ExperimentWatch = {
	/** 같은 대상을 다시 알려도 마지막 편집 시각은 그대로다. 충돌 중인 대상은 멈춘다. */
	track(tree: { name: string; root: string; owner: 'files' | 'hub' }, resolving?: boolean): void;
	/** 타이머와 큐에서 기다리는 요청을 취소한다. */
	stop(name: string): void;
	/** 이미 시작한 저장과 파일 목록 읽기까지 끝내고 반환한다. */
	close(): Promise<void>;
};

/** 서버를 붙들지 않는 단발 타이머다. */
function later(ms: number, tick: () => void) {
	const timer = setTimeout(tick, ms);
	timer.unref();
	return () => clearTimeout(timer);
}

/** 서버 조립 시 쓰기 큐 밖에서 만든다. 한 실험이 기다리는 동안에도 다른 실험의 시계는 진행한다. */
export function createExperimentWatch(ports: ExperimentWatchPorts): ExperimentWatch {
	const delay = ports.delayMs ?? 5000;
	if (!Number.isSafeInteger(delay) || delay <= 0 || delay > 2_147_483_647) throw new RangeError('자동 저장 간격이 잘못됐습니다.');
	const clock = ports.clock ?? later;
	// track을 호출한 쓰기가 아직 진행 중이어도 타이머는 새 요청으로 그 뒤에 줄을 선다.
	const requestScope = AsyncLocalStorage.snapshot();
	const active = new Map<string, { root: string; stop(): void }>();
	const pending = new Set<Promise<void>>();
	let closed = false;

	/** 인계로 대상이 목록에서 사라진 뒤에도 종료 시점까지 진행 중인 작업을 추적한다. */
	function retain(task: Promise<void>) {
		pending.add(task);
		void task.then(() => pending.delete(task), () => pending.delete(task));
	}

	/** 폴더를 새로 맡으면 서버가 꺼져 있던 동안의 편집과 중단된 인덱스 갱신도 확인한다. */
	function start(name: string, root: string) {
		let cancel: (() => void) | undefined;
		let unsubscribe: (() => void) | undefined;
		let request: AbortController | undefined;
		let due = false;
		let stopped = false;

		/** 조용한 시간이 이미 지났으면 앞 요청이 끝나자마자 보류한 한 건을 보낸다. */
		async function send() {
			const controller = new AbortController();
			request = controller;
			due = false;
			try {
				await requestScope(() => ports.save(name, controller.signal));
			} catch (error) {
				if (!controller.signal.aborted) {
					ports.onError?.(name, error);
					schedule();
				}
			} finally {
				request = undefined;
				if (due && !stopped) retain(send());
			}
		}

		/** 아직 큐에서 시작하지 않은 요청은 무효화한다. 이미 읽은 변경의 저장은 호출자가 마친다. */
		function schedule() {
			if (stopped) return;
			cancel?.();
			due = false;
			request?.abort();
			cancel = clock(delay, () => {
				cancel = undefined;
				if (stopped) return;
				if (!unsubscribe) return subscribe();
				if (request) due = true;
				else retain(send());
			});
		}

		/** 감시가 끊어진 뒤에도 재등록과 중단 사이의 편집을 한 번 더 저장한다. */
		function subscribe() {
			const failed = (error: unknown) => {
				if (stopped) return;
				unsubscribe?.();
				unsubscribe = undefined;
				schedule();
				ports.onError?.(name, error);
			};
			try {
				if (ports.watch) {
					unsubscribe = ports.watch(root, schedule, failed);
					schedule();
				} else {
					// 실제 감시는 첫 목록을 읽고 나서 알린다. 목록이 늦어도 예약을 두 번 만들지 않는다.
					unsubscribe = watchExperimentFiles(root, schedule, failed, retain);
				}
			} catch (error) {
				failed(error);
			}
		}

		subscribe();
		return {
			root,
			/** 늦게 도착하는 감시 알림과 타이머도 더는 요청을 만들지 않는다. */
			stop() {
				stopped = true;
				cancel?.();
				request?.abort();
				unsubscribe?.();
			}
		};
	}

	/** 진행 중인 요청의 완료를 여기서 기다리면 같은 큐에 선 인계가 막힐 수 있다. */
	function stop(name: string) {
		active.get(name)?.stop();
		active.delete(name);
	}

	return {
		track({ name, root, owner }, resolving = false) {
			if (closed) return;
			if (name === 'main' || owner !== 'files' || resolving) return stop(name);
			if (active.get(name)?.root === root) return;
			stop(name);
			active.set(name, start(name, root));
		},
		stop,
		async close() {
			closed = true;
			for (const name of active.keys()) stop(name);
			await Promise.allSettled(pending);
		}
	};
}
