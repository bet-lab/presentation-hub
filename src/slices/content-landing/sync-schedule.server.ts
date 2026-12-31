/** 라이브 동기화의 주기·변경·수동 요청을 한 회차로 모은다. 쓰기 큐는 run만 연다. */
import { AsyncLocalStorage } from 'node:async_hooks';
import * as v from 'valibot';
import { syncChecks } from './sync-checks.server.ts';
import { FinalTheme } from './command-transfer.wire.ts';
import { afterLiveChange } from './sync.decide.ts';
import { AutomaticSync, LandBeforeSync, ManualSync, RecoverSync, WaitForOthers, type SyncPolicy } from './sync.model.ts';
import { ConflictExperiment, SyncDelay } from './sync.values.ts';

const commit = v.fallback(v.nullable(v.pipe(v.string(), v.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/))), null);

/** 큐 밖에 보관하거나 CLI로 내보내기 전에 정의한 코드·객체 이름만 남긴다. */
const reportSchema = v.object({
	checks: v.fallback(v.optional(syncChecks), undefined),
	finalTheme: v.optional(FinalTheme),
	state: v.picklist(['disabled', 'synced', 'stopped', 'unpublished']),
	stage: v.picklist(['disabled', 'fetch', 'download', 'land', 'conflict', 'upload', 'push', 'share', 'open', 'delete', 'done']),
	problem: v.fallback(v.nullable(v.picklist([
		'external', 'journal', 'conflict', 'invalid', 'branch', 'unrelated', 'merge', 'validation', 'prepare',
		'apply', 'recovery', 'fetch', 'metadata', 'requests', 'offline', 'absent', 'oversize', 'transfer', 'experiment', 'changed', 'push', 'unknown', 'ahead'
	])), 'unknown'),
	retry: v.picklist(['none', 'next', 'manual', 'land', 'recover']),
	head: commit,
	remote: commit,
	experiment: v.pipe(v.unknown(), v.transform((name) => ConflictExperiment.parse(name)?.name ?? null))
});

/** 원격 연산의 보고서다. 두 커밋은 같은 기기의 명령에만 돌려준다. */
export type ScheduledReport = v.InferOutput<typeof reportSchema>;

/**
 * 원격에 묻기만 한 답이다. silent면 연결이 돌아오기를 기다리고, refused면 사람이 고칠 것이 있어 다시 묻지 않는다. held면 이 기기의
 * 사정으로 이번에는 묻지 않았다.
 */
export type RemoteAnswer = 'answers' | 'silent' | 'refused' | 'held';

/** run은 서버의 기존 허가·복구를 거쳐 라이브만 동기화한다. 쓰기 거부면 null이다. */
export type SyncSchedulePorts = {
	enabled: boolean;
	notify?: () => void;
	/** 허가와 시작 복구를 마친 같은 라이브의 기기 기록이다. */
	initial?: { report: ScheduledReport | null; lastSyncedAt: string | null; recheck?: true; periods?: number; backoff?: CheckBackoff };
	/** 빌드나 가져오기 없이 원격과 라이브의 끝 커밋만 비교한다. */
	changedTips?: (last: ScheduledReport, signal: AbortSignal) => Promise<boolean>;
	run: () => Promise<ScheduledReport | null>;
	/** 원격이 답하는지만 묻는다. 쓰기 차례를 잡지 않고 아무것도 남기지 않는다. 없으면 주기만 기다린다. */
	reach?: (signal: AbortSignal) => Promise<RemoteAnswer>;
	quietMs?: number;
	intervalMs?: number;
	now?: () => number;
	clock?: (ms: number, tick: () => void) => () => void;
};

/** 한 쓰기 서비스의 생명주기 동안 공유한다. 호출자는 큐 안에서 manual과 close를 기다리지 않는다. */
export type SyncSchedule = {
	/** 라이브 커밋이 바뀌면 알린다. 같은 커밋의 중복 신호는 조용한 시간을 늦추지 않는다. */
	changed(head?: string): void;
	/** 실험이 실제로 라이브에 반영된 경우에만 알린다. */
	landed(name: string, head?: string): void;
	/** 큐를 기다리는 중에도 같은 회차를 돌려준다. 미설정이면 disabled, 종료나 거부면 null이다. */
	manual(): Promise<ScheduledReport | null>;
	/** 큐를 거치지 않는 서버 내부용 조회다. 진행 중에는 직전 결과를 보존한다. */
	read(): null | { report: ScheduledReport | null; running: boolean; lastSyncedAt: string | null };
	/** 새 접수를 닫고 이미 접수한 회차의 끝까지 기다린다. 여러 번 호출해도 된다. */
	close(): Promise<void>;
};

/** 아직 조용해지지 않았으면 타이머 취소 함수가 남는다. 만료 뒤에는 앞 회차의 종료만 기다린다. */
type Change = { head?: string; cancel?: () => void };

const disabled: ScheduledReport = Object.freeze({
	state: 'disabled', stage: 'disabled', problem: null, retry: 'none', head: null, remote: null, experiment: null
});

/** 시계는 프로세스의 종료를 막지 않는 단발 타이머다. */
function later(ms: number, tick: () => void) {
	const timer = setTimeout(tick, ms);
	timer.unref();
	return () => clearTimeout(timer);
}

/** 공유·열기·삭제도 성공 단계 이름은 done이다. 실험이 붙는 라이브 보고서는 충돌뿐이다. */
function liveReport(result: ScheduledReport | null): ScheduledReport | null {
	if (!result || result.stage === 'share' || result.stage === 'open' || result.stage === 'delete') return null;
	if (result.experiment !== null && result.stage !== 'conflict') return null;
	const parsed = v.safeParse(reportSchema, result);
	if (!parsed.success) return null;
	const report = parsed.output;
	if (report.retry === 'land' && !report.experiment) report.retry = 'manual';
	return Object.freeze(report);
}

export const checkInterrupted = (report: ScheduledReport | null) =>
	report?.retry === 'next' && report.stage === 'land' && report.problem === 'prepare';

export const checkRejected = (report: ScheduledReport | null) =>
	report?.retry === 'manual' && report.stage === 'land' && report.problem === 'validation' && !!report.remote && !!report.head;

export type CheckBackoff = { periods: number; matches: (result: ScheduledReport) => boolean };

export const retryingFetch = (result: ScheduledReport) =>
	result.stage === 'fetch' && result.problem === 'fetch' && result.retry === 'next';

/** 연결 실패로 검사를 건너뛴 회차에는 직전 검사 대기를 보존한다. 다시 검사한 두 커밋이 같을 때만 늘린다. */
export function afterCheck(result: ScheduledReport, previous?: CheckBackoff): CheckBackoff | undefined {
	if (retryingFetch(result)) return previous;
	if (!checkInterrupted(result)) return;
	return {
		periods: previous?.matches(result) ? Math.min(8, previous.periods * 2) : 1,
		matches: (next) => result.head === next.head && result.remote === next.remote
	};
}

/** 중단 이유를 모르거나 충돌 실험이 유효하지 않으면 자동 재시도하지 않는다. */
function nextPolicy(report: ScheduledReport): SyncPolicy {
	switch (report.retry) {
		case 'none': return new AutomaticSync();
		case 'next':
			return checkInterrupted(report) || report.problem === 'fetch' || report.problem === 'offline' || report.problem === 'absent'
				? new WaitForOthers() : new AutomaticSync();
		case 'recover': return new RecoverSync();
		case 'land': {
			const experiment = ConflictExperiment.parse(report.experiment);
			if (experiment) return new LandBeforeSync(experiment);
		}
	}
	return new ManualSync();
}

/**
 * 원격의 내용을 이 판이 읽지 못해 멈췄다. 다른 허브가 새 형식으로 쓴 파일이면 새 판으로 다시 켰을 때 읽을 수 있다. 켤 때 한 번은 다시
 * 받아 보고, 또 읽지 못하면 앞서처럼 사람을 기다린다.
 */
const unreadable = ({ stage, problem, retry }: ScheduledReport) =>
	retry === 'manual' && stage === 'download' && (problem === 'requests' || problem === 'metadata');

/** 쓰기 큐 밖에서 조립한다. 큐 안에서 받은 변경 신호도 새 회차에서는 앞 요청의 권한을 물려받지 않는다. */
export function createSyncSchedule(ports: SyncSchedulePorts): SyncSchedule {
	const scope = AsyncLocalStorage.snapshot();
	const quiet = SyncDelay.quiet(ports.quietMs);
	const interval = SyncDelay.interval(ports.intervalMs);
	const reconnect = SyncDelay.reconnect();
	const clock = ports.clock ?? later;
	const now = ports.now ?? Date.now;
	let enabled = ports.enabled;
	let closed = false;
	let report = liveReport(ports.initial?.report ?? null);
	let backoff = ports.initial?.backoff ?? (report ? afterCheck(report) : undefined);
	if (backoff && ports.initial?.periods) backoff = { ...backoff, periods: ports.initial.periods };
	let recheck = ports.initial?.recheck === true;
	let policy: SyncPolicy = report && !unreadable(report) ? nextPolicy(report) : new AutomaticSync();
	let lastSyncedAt = ports.initial?.lastSyncedAt ?? null;
	let running: Promise<ScheduledReport | null> | undefined;
	let cancelPoll: (() => void) | undefined;
	let change: Change | undefined;
	let lastHead: string | undefined;
	/** 연결이 돌아오기를 기다리는 동안만 있다. 끊으면 묻던 일도 멈춘다. */
	let waiting: AbortController | undefined;
	let asking: Promise<void> | undefined;
	/** 돌아온 연결로 회차를 바로 시작해도 된다. 시작하면 쓰고, 물음이 끊긴 것을 다시 보거나 원격을 가져오면 되찾는다. */
	let mayResume = true;

	/** 취소 뒤 늦게 전달되는 신호도 이미 소비한 것으로 본다. */
	function clearTimers() {
		cancelPoll?.();
		cancelPoll = undefined;
		change?.cancel?.();
		change = undefined;
		waiting?.abort();
		waiting = undefined;
	}

	/** 가져오기도 올리기도 같은 회차다. 회차가 오래 걸려도 주기 요청은 쌓지 않는다. */
	function poll(delay: SyncDelay, left = 1) {
		const cancel = clock(delay.ms, () => {
			if (cancelPoll !== cancel) return;
			cancelPoll = undefined;
			const { changedTips } = ports;
			if (left <= 1 || !changedTips || !report) {
				void start();
				return;
			}
			const stop = new AbortController();
			waiting = stop;
			asking = scope(changedTips, report, stop.signal).catch(() => false).then((different) => {
				if (waiting !== stop) return;
				waiting = undefined;
				if (different) {
					backoff = undefined;
					void start();
				} else poll(interval, left - 1);
			});
		});
		cancelPoll = cancel;
	}

	/** 내용 오류는 원격이 달라지거나 새 허브가 확인할 때까지만 기다린다. 다른 수동 정지는 조회도 하지 않는다. */
	function nextPoll(recovering = false) {
		if (policy instanceof ManualSync) {
			if (checkRejected(report)) {
				if (recheck) poll(interval);
				else if (ports.changedTips) poll(interval, Infinity);
			}
			return;
		}
		const periods = checkInterrupted(report) ? backoff?.periods ?? 1 : 1;
		if (checkInterrupted(report) && ports.changedTips) poll(interval, periods);
		else poll(policy instanceof RecoverSync && !recovering ? quiet :
			SyncDelay.interval(Math.min(2_147_483_647, interval.ms * periods)));
		awaitRemote();
	}

	/**
	 * 원격을 가져오지 못한 동안 주기와 따로 원격이 답하는지만 묻는다. 끊겼던 원격이 답하면 회차를 바로 시작한다. 답하는데도 그 회차가
	 * 실패하면 묻기만 이어 가고, 끊겼다가 다시 답할 때 또 시작한다. 답마다 시작하면 연결 문제가 아닌 실패를 짧게 되풀이한다.
	 */
	function awaitRemote() {
		const { reach } = ports;
		if (!reach || !(policy instanceof WaitForOthers) || report?.problem !== 'fetch') return;
		const stop = new AbortController();
		waiting = stop;
		const ask = async () => {
			const answer = await scope(reach, stop.signal).catch(() => 'held' as const);
			if (waiting !== stop) return;
			waiting = undefined;
			if (answer === 'refused') return;
			if (answer === 'answers' && mayResume) {
				mayResume = false;
				void start();
				return;
			}
			if (answer === 'silent') mayResume = true;
			awaitRemote();
		};
		const cancel = clock(reconnect.ms, () => {
			if (waiting === stop) asking = ask();
		});
		stop.signal.addEventListener('abort', cancel, { once: true });
	}

	/** 큐에서 기다리는 동안 같은 커밋이 이미 올라갔다면 보류한 신호를 한 번 더 실행하지 않는다. */
	function finish(raw: ScheduledReport | null) {
		const result = liveReport(raw);
		const recovering = policy instanceof RecoverSync;
		if (result?.state === 'disabled') enabled = false;
		else if (result) {
			backoff = afterCheck(result, backoff);
			recheck = false;
			report = result;
			policy = nextPolicy(report);
			if (report.problem !== 'fetch') mayResume = true;
			if (report.state === 'synced') {
				lastSyncedAt = new Date(now()).toISOString();
				if (!change || change.head === report.head) {
					clearTimers();
					lastHead = report.head ?? undefined;
				}
			}
		}
		running = undefined;
		if (!closed) ports.notify?.();
		const stopped = closed || !enabled || policy instanceof LandBeforeSync;
		// 연결이나 다른 허브의 매체를 기다리는 동안의 변경은 다음에 도는 회차가 함께 올린다.
		if (stopped || policy instanceof ManualSync || policy instanceof WaitForOthers) clearTimers();
		if (stopped) return result;
		if (change && !change.cancel) void start();
		else nextPoll(recovering);
		return result;
	}

	/** run의 동기 예외도 접수 뒤 처리한다. 허가 거부나 큐 실패로 직전 원격 보고서를 덮지 않는다. */
	function start(): Promise<ScheduledReport | null> {
		if (closed) return Promise.resolve(null);
		if (!enabled) return Promise.resolve(disabled);
		if (running) return running;
		if (policy instanceof LandBeforeSync) return Promise.resolve(report);
		clearTimers();
		running = Promise.resolve().then(() => scope(ports.run)).then(finish, () => finish(null));
		ports.notify?.();
		return running;
	}

	/** 앞 회차 도중에도 변경마다 마지막 시각을 다시 센다. 만료해도 실행 중인 회차에 삼켜지지 않는다. */
	function changed(head?: string, landed: ConflictExperiment | null = null) {
		if (closed || !enabled) return;
		ports.notify?.();
		const next = afterLiveChange(policy, landed);
		if (next instanceof LandBeforeSync || ((next instanceof ManualSync || next instanceof WaitForOthers) && !running)) return;
		if (next === policy && head && head === lastHead) return;
		policy = next;
		lastHead = head;
		change?.cancel?.();
		const pending: Change = { head };
		change = pending;
		pending.cancel = clock(quiet.ms, () => {
			if (change !== pending) return;
			pending.cancel = undefined;
			if (!running) void start();
		});
	}

	if (enabled && !(policy instanceof LandBeforeSync)) nextPoll();
	return {
		changed,
		landed: (name, head) => changed(head, ConflictExperiment.parse(name)),
		manual: start,
		read: () => enabled ? { report, running: !!running, lastSyncedAt } : null,
		async close() {
			closed = true;
			clearTimers();
			await Promise.all([running, asking]);
		}
	};
}
