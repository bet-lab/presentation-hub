/** 동기화나 네트워크 설정과 독립적인 기기 정리 일정. 실제 삭제와 쓰기 큐는 run 한 곳이 소유한다. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout } from 'node:timers';
import { unfinishedWrites } from '../../platform/write-queue.server.ts';
import { readCleanupTime, validCleanupTime, writeCleanupTime } from './cleanup-schedule-state.server.ts';
import type { CleanupHistory } from './cleanup-history.server.ts';
import type { CleanupEntry } from './sync-status.server.ts';

const DAY = 86_400_000;
const retries = [15, 60, 360];
// 한 프로세스의 쓰기 큐는 하나다. 서버를 교체하는 동안에도 정리 두 건을 줄 세우지 않는다.
let collecting = false;

/** 일부를 건너뛰었어도 지운 항목은 남긴다. 권한·복구 확인으로 시작하지 못했으면 null이다. */
export type CleanupRunResult = readonly CleanupEntry[] | { entries: readonly CleanupEntry[]; skipped: boolean } | null;

/** 진단에 사용할 회차 결과. 원문 예외를 넘기지 않는다. */
export type CleanupOutcome = 'completed' | 'skipped' | 'failed' | 'history-failed' | 'closed';

/** 각 단계가 지운 항목을 먼저 record로 확정하고 마지막 단계의 결과를 반환한다. */
export type CleanupSchedulePorts = {
	enabled: boolean;
	history: CleanupHistory;
	directory?: () => string;
	firstBuild?: () => Promise<void>;
	run: (now: number, retentionMs: number, record: CleanupHistory['record']) => Promise<CleanupRunResult>;
	intervalMs?: number;
	retentionMs?: number;
	now?: () => number;
	random?: () => number;
	clock?: (ms: number, tick: () => void) => () => void;
	onStatus?: (outcome: CleanupOutcome | 'current', memory: boolean) => void;
	onFailure?: (problem: 'failed' | 'history-failed') => void;
};

/** 단발 타이머만으로 서버 종료를 막지 않는다. */
function later(ms: number, tick: () => void) {
	const timer = setTimeout(tick, ms);
	timer.unref();
	return () => clearTimeout(timer);
}

/** 쓰기 큐 밖에서 한 번 만든다. 보존 기한은 30일로 타이머 상한보다 길며 실행 주기는 하루다. */
export function createCleanupSchedule(ports: CleanupSchedulePorts) {
	const interval = ports.intervalMs ?? DAY;
	const retention = ports.retentionMs ?? 30 * DAY;
	if (!Number.isSafeInteger(interval) || interval < 1 || interval > 2_147_483_647 ||
		!Number.isSafeInteger(retention) || retention < 1) throw new RangeError('정리 주기와 보관 기한을 확인하세요.');
	const quiet = Math.min(interval, 30_000);
	let missed = 0;
	let memory = false;
	const scope = AsyncLocalStorage.snapshot();
	const clock = ports.clock ?? later;
	const now = ports.now ?? Date.now;
	const random = ports.random ?? Math.random;
	let cancel: (() => void) | undefined;
	let running: Promise<CleanupOutcome> | undefined;
	let closing: Promise<void> | undefined;

	/** 진단 수신에 실패해도 이력 재시도와 다음 회차를 막지 않는다. */
	function failure(problem: 'failed' | 'history-failed') {
		try {
			ports.onFailure?.(problem);
		} catch {
			// 진단 경로와 정리 결과는 독립적이다.
		}
		return problem;
	}

	/** 지난 회차에서 디스크에 남기지 못한 성공분을 새 삭제보다 먼저 기록한다. */
	const flush = () => ports.history.flush().catch(() => false);

	/** 같은 회차의 모든 범주에 한 시각을 적용한다. 일부 성공 뒤의 실패로 앞선 항목을 거두지 않는다. */
	async function collect(time: number): Promise<CleanupOutcome> {
		let saved = true;
		/** 정리 실행이 실패해도 기록 실패를 별도로 알릴 수 있도록 남긴다. */
		async function record(entries: readonly CleanupEntry[]) {
			try {
				if (await ports.history.record(entries)) return true;
			} catch {
				// 호출자가 일부 성공 뒤 예외로 끝나도 아래에서 기록 실패를 보고한다.
			}
			saved = false;
			return false;
		}
		let outcome: CleanupOutcome;
		try {
			const result = await ports.run(time, retention, record);
			if (result) await record('skipped' in result ? result.entries : result);
			outcome = !result || ('skipped' in result && result.skipped) ? 'skipped' : 'completed';
		} catch {
			outcome = failure('failed');
		}
		return saved ? outcome : failure('history-failed');
	}

	/** 완료 시각부터 새 주기를 센다. 접수 중에 지난 주기를 따로 쌓지 않는다. */
	function schedule(delay: number) {
		if (!ports.enabled || closing) return;
		const stop = clock(delay, () => {
			if (cancel === current) void start(true);
		});
		const current = () => stop();
		cancel = current;
	}

	/** 일정 기록이 막혀도 이번 서버의 타이머는 계속 돈다. 삭제 이력의 저장 조건은 별도로 지킨다. */
	function remaining(first: boolean) {
		const time = now();
		if (ports.directory) {
			try {
				const dir = ports.directory();
				const since = readCleanupTime(dir, time);
				if (since !== undefined) return interval - (time - since);
				if (first) writeCleanupTime(dir, 'startedAt', time);
			} catch {
				memory = true;
			}
		}
		return first ? interval : 0;
	}

	/** 점검 요청은 기한과 무관하게 실행하되 이미 시작한 회차에는 합류한다. */
	function start(automatic: boolean): Promise<CleanupOutcome> {
		if (closing) return Promise.resolve('closed');
		if (!ports.enabled) return Promise.resolve('skipped');
		if (running) return running;
		cancel?.();
		cancel = undefined;
		let delay = 0;
		async function attempt(): Promise<CleanupOutcome | 'current'> {
			if (automatic) await ports.firstBuild?.();
			if (!await flush()) return failure('history-failed');
			if (closing) return 'closed';
			if (collecting || automatic && unfinishedWrites()) {
				delay = quiet;
				return 'skipped';
			}
			// 타이머를 기다리는 사이 다른 서버가 먼저 마쳤을 수 있다.
			if (automatic) delay = remaining(false);
			if (delay > 0) return 'current';
			const time = now();
			if (!validCleanupTime(time)) return failure('failed');
			collecting = true;
			try {
				return await collect(time);
			} finally {
				collecting = false;
			}
		}
		running = Promise.resolve().then(() => scope(attempt)).catch(() => failure('failed')).then((outcome) => {
			if (outcome === 'completed') {
				missed = 0;
				delay = interval;
				try {
					if (ports.directory) writeCleanupTime(ports.directory(), 'completedAt', now());
					memory = false;
				} catch {
					memory = true;
				}
			} else if (outcome === 'current') {
				missed = 0;
				memory = false;
			} else if (delay <= 0) {
				const minutes = retries[Math.min(missed++, retries.length - 1)];
				delay = Math.min(interval, minutes * 60_000 + Math.floor(random() * 30_000));
			}
			running = undefined;
			schedule(delay);
			if (outcome !== 'closed') ports.onStatus?.(outcome, memory);
			return outcome === 'current' ? 'skipped' : outcome;
		});
		return running;
	}

	/** 먼저 새 요청을 닫고 큐 밖에서 실행과 마지막 이력 기록만 기다린다. */
	function close() {
		closing ??= Promise.resolve(running).then(async () => {
			if (ports.enabled && !await flush()) failure('history-failed');
		});
		cancel?.();
		cancel = undefined;
		return closing;
	}

	if (ports.enabled) {
		const delay = remaining(true);
		schedule(delay > 0 ? delay : quiet);
		if (memory) ports.onStatus?.('skipped', true);
	}
	return { runOnce: () => start(false), close };
}
