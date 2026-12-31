/** 라이브 쓰기의 유일한 진입점. 브라우저가 저장소, 워크트리, 변경 목록을 고르지 못하게 한다. */
import { error } from '@sveltejs/kit';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { VolumeUnavailable } from '../../platform/volume.server.ts';
import { addLap, lap, withLaps } from '../../platform/laps.server.ts';
import { readWhileActive } from '../../platform/read-while-active.server.ts';
import { inWriteQueue, preparingWrite, queueTurn } from '../../platform/write-queue.server.ts';
import { THEME_CATALOG_HEADER } from './command-experiment.wire.ts';
import { createCleanupService, separateStorage, type CleanupOptions } from './cleanup-service.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import { recoverDrops } from './drop.server.ts';
import { dropBlocked, dropDisabled, dropInTurn, dropRequest, dropUnknown, storageBlocked } from './drop-service.server.ts';
import { experimentDisabled, experimentRequest, experimentUnknown } from './experiment-request.server.ts';
import { createAuthoringTurns, type AuthoringJob } from './experiment-authoring.server.ts';
import { createExperimentService, type ExperimentPorts } from './experiment-service.server.ts';
import { commandVersion, createLanding, landDisabled, landRequest, landUnknown, type LandingPorts } from './land-service.server.ts';
import { withPreparedLand, type PreparedLand } from './land.server.ts';
import { goAhead } from './sync-ahead.server.ts';
import { askRemote, changedTips } from './sync-remote.server.ts';
import { syncMain, unchangedSync, type SyncPorts, type SyncReport, type SyncTarget } from './sync-flow.server.ts';
import { openSyncHistory, unsafeHistory, type SyncHistory } from './sync-history.server.ts';
import { createSyncSchedule, type SyncSchedule } from './sync-schedule.server.ts';
import { createSyncStatus } from './sync-status.server.ts';
import { transferBlocked, transferDisabled, transferInTurn, transferRequest, transferUnknown, type SyncOptions } from './transfer-service.server.ts';
import { collectInTurn, collectRequest, type VerifyReferenceMedia } from './collect-service.server.ts';
import { createBrowserExperiments } from './browser-experiment.server.ts';
import { createExperimentReturn } from './experiment-return.server.ts';
import { bothProblem, createExperimentChanges } from './experiment-changes.server.ts';
import { createResourceAccess } from './resource-access.server.ts';
import { createAssetService, type AssetPorts } from './asset-service.server.ts';
import { createDeckService } from './deck-service.server.ts';
import { createFinalFiles } from './final-serve.server.ts';
import { createFinalService } from './final-service.server.ts';
import { notifyLive, requestPublication } from './request-notices.server.ts';
import { createNoteRequests, type NoteSettings } from './note-request.server.ts';
import { createRequestService } from './request-service.server.ts';
import { createSceneRemoval } from './scene-removal.server.ts';
import { createAccessService } from './access-service.server.ts';
import { createRemovedDecks } from './removed-decks.server.ts';
import { createLibraryService } from './library-service.server.ts';
import { rejectedThemeReview } from './theme-service.server.ts';
import type { DeckSavePorts, FinalPorts, LibraryPorts, RequestPorts, ReviewPorts, ScenePorts, ValidateWrite, WritePorts as BaseWritePorts } from './ports.ts';
import { bindWriter, prepareWriter, recheckWriter, writerRefusal, type WriterCheckout } from './writer-guard.server.ts';
import { openWriteTransaction, type WriteTransaction } from './transaction.server.ts';
import type { WriteReport } from './write.wire.ts';
import { locationBlocked, locationNotice } from './record-location.server.ts';
import { createRecoverySchedule, type RecoveryResult, type RecoverySchedulePorts } from './recovery-schedule.server.ts';
import { allLeftovers, leftoverRecords, lockMessage, pendingRecord, standingLock } from './write-blocks.server.ts';
import { createFirstBuildReads } from './first-build-read.server.ts';
import { createLiveState } from './live-state.server.ts';
import { blocked, createReviewReader, diagnose, notice, reviewTag } from './write-review.server.ts';
import { logFailure, logSlowTurn, withFailureLog } from './failure-log.server.ts';
import { CHECK_UNFINISHED, conditionalJson, fileTag, invalid, refused, responseHeaders, stale, uncertain, unfinished } from './write-request.server.ts';
import { reviewAction, singleStringField } from './write-request.wire.ts';
import { testFile, testPath, TEST_FILE_LIMIT } from './test-resource.server.ts';

/** 조립 시점의 실제 경로만 받는다. 요청에서 실험이나 다른 작업 공간으로 바꿀 수 없다. */
type Roots = { hubRoot: string; contentRoot: string };
export type WritePorts<C extends { commit: string } = { commit: string }> = BaseWritePorts & {
	/** 시작 복구 뒤 실행된 라이브의 첫 빌드가 의존성 설치를 마칠 때까지 기다린다. */
	firstBuild?: () => Promise<void>;
	/** 라이브의 패키지 선언과 잠금 파일에 맞는 설치 표식이 있는지 확인한다. */
	installed?: () => Promise<boolean>;
	/** 쓰기를 받는 허브만 시작 복구 뒤 라이브와 별도로 커밋한 판을 미리 빌드한다. */
	prepare?: (signal: AbortSignal) => Promise<void>;
	readyForDeck?: () => Promise<boolean>;
	prepareMedia?: (files: Awaited<ReturnType<typeof readTransferFiles>>, signal: AbortSignal) => Promise<void>;
	landing?: LandingPorts<C>;
	experiments?: ExperimentPorts;
	sync?: SyncOptions;
	library?: LibraryPorts;
	decks?: DeckSavePorts;
	finals?: FinalPorts;
	scenes?: ScenePorts;
	assets?: AssetPorts;
	requests?: RequestPorts;
	review?: ReviewPorts;
	verifyReferenceMedia?: VerifyReferenceMedia;
	cleanup?: CleanupOptions;
	recoveryClock?: RecoverySchedulePorts['clock'];
};
type Options = { noteRequests?: NoteSettings; testResources: boolean; skipPrepare?: boolean; localOrigin?: string; building?: boolean };

/** 정상과 읽기 전용은 기존대로 시작한다. 복구가 끝나지 않았을 때만 최초 게시를 막는다. */
export type WriteStartup = { startBlocked?: true };

/** 나르는 사이에 새 매체가 생기면 다시 나른다. 저장이나 다른 허브의 커밋이 이어져도 회차가 끝나도록 정한 한도다. */
const CARRY_ROUNDS = 3;

const paused = () => refused(409, '허브 밖에서 바뀐 파일이나 중단 기록을 먼저 확인해 주세요.');

/** 검증 거절과 판 경합을 구분한다. 성공 후 파일과 검토 상태는 새 GET으로 읽는다. */
function completed(report: WriteReport): Response {
	if (report.problem === null) return new Response(null, { status: 204, headers: responseHeaders() });
	if (report.problem === 'invalid') return invalid();
	if (report.problem === 'conflict') return stale();
	return paused();
}

/** 오류 코드에도 사용자 경로나 다른 값이 들어올 수 있다. 운영 로그에는 고정한 분류만 남긴다. */
function readOnlyReason(message: string): string {
	if (message.startsWith('허브의 Git') || message.startsWith('설정한 허브')) return 'hub-checkout';
	if (message.startsWith('허브와 같은 Git')) return 'same-repository';
	if (message.startsWith('라이브가 main')) return 'not-main';
	if (message.includes('core.hooksPath')) return 'core.hooksPath';
	if (message.includes('pre-commit')) return 'pre-commit';
	if (message.includes('쓰기 표시')) return 'writer-marker';
	if (message.includes('훅')) return 'hook-check';
	return 'content-checkout';
}

/** 예외 뒤에 붙인 괄호 안의 오류 코드는 외부 입력일 수 있다. */
function explainReadOnly(detail: string): string {
	const [message] = detail.split(' (', 1);
	console.warn('[content-landing] read-only: ' + readOnlyReason(message));
	return message === detail ? message : message + '.';
}

/** 서버 시작 시 허가와 복구를 끝낸다. GET은 이때 받은 핸들만 쓰고, 변경은 같은 큐 안에서 허가부터 다시 본다. */
export function createWriteService<C extends { commit: string }>(roots: Roots, ports: WritePorts<C>, options: Options) {
	const publication = requestPublication(roots.contentRoot, ports.landing, ports);
	const landing = createLanding(publication, (branch, head) => schedule.landed(branch, head));
	let target: WriterCheckout | undefined;
	let startupPause: 'volume' | 'location' | undefined;
	let disabledMessage = '읽기 전용입니다.';
	let example = false;
	const readOnly = (message = disabledMessage) => refused(403, message);
	const experiments = ports.experiments && createExperimentService(roots.hubRoot, ports, ports.experiments, (signal, save) => {
		const failed = () => {
			if (!signal.aborted) throw new Error('자동 저장을 마치지 못했습니다.');
		};
		return authorized('autosave', (_, writer) => save(writer), failed, failed, signal);
	}, () => cleanup?.held() ?? [], ports.library, ports.decks, ports.requests);
	const authoring = createAuthoringTurns();
	const liveState = createLiveState();
	let history: SyncHistory | undefined;
	let waitingForVolume = false;

	async function loadHistory(writer: WriterCheckout) {
		if (!ports.sync?.remote) return;
		try {
			history = await openSyncHistory(writer, ports.sync.remote, ports.sync.now, ports.sync.revision);
			waitingForVolume = false;
		} catch (error) {
			waitingForVolume = error instanceof VolumeUnavailable;
		}
	}

	let installing = !!ports.firstBuild;
	let schedule: SyncSchedule;
	let status: ReturnType<typeof createSyncStatus>;
	let cleanup: ReturnType<typeof createCleanupService> | undefined;
	const openWriter = () => inWriteQueue(() => withFailureLog('start', async () => {
		// 끊긴 쓰기의 권한이 사라졌다면 새로 설치해 복구를 허가하지 않는다.
		const mode = await pendingRecord(roots.contentRoot) ? 'inspect' : 'install';
		const writer = await prepareWriter({ hubRoot: roots.hubRoot, contentRoot: roots.contentRoot }, ports, mode);
		if ('message' in writer) {
			if (writer.volumePending) throw new VolumeUnavailable(writer.message);
			example = writer.example === true;
			disabledMessage = example ? writer.message : explainReadOnly(writer.message);
			if (mode === 'inspect' || await pendingRecord(roots.contentRoot)) return undefined;
			return null;
		}
		target = writer;
		try {
			const opened = await openWriteTransaction(writer);
			const tx: WriteTransaction = {
				...opened,
				inspect: () => liveState.inspect(opened.inspect),
				recover: () => liveState.step(opened.recover),
				save: (input) => liveState.step(() => opened.save(input)),
				apply: (input) => liveState.step(() => opened.apply(input)),
				resolveExternal: (input) => liveState.step(() => opened.resolveExternal(input))
			};
			const site = await bindWriter(writer);
			if (locationBlocked(site)) {
				startupPause = 'location';
				disabledMessage = locationNotice;
				return mode === 'inspect' ? undefined : null;
			}
			const recovery = await tx.recover();
			if (recovery.problem !== null && recovery.problem !== 'external') return undefined;
			await loadHistory(writer);
			// 이동 전 중단이면 원래 사본을, 이동 뒤 중단이면 보관을 먼저 복구한다.
			if (experiments && !recovery.problem && separateStorage(writer, roots, ports.cleanup)) {
				const { pending } = await recoverDrops(writer, experiments);
				for (const name of pending) console.error('실험의 보관을 마치지 못해 감시와 쓰기를 중지했습니다.', name);
			}
			await experiments?.start(writer);
			return { tx, writer, site };
		} catch (cause) {
			// 복구할 기록을 배제할 수 있을 때만 기존 읽기 경로를 연다. 확인하지 못한 파일에는 쓰지 않는다. 모두 닫히므로 이유를 로그에 남긴다.
			if (cause instanceof VolumeUnavailable || mode === 'inspect' || await pendingRecord(roots.contentRoot) || await standingLock(writer)) throw cause;
			console.warn('[content-landing] read-only: unsupported-checkout');
			disabledMessage = 'Git 파일을 확인할 수 없어 읽기만 허용합니다. 링크·서브모듈과 폴더 읽기 권한을 확인하세요.';
			return null;
		}
	}));

	// 조회가 끊겨도 쓰다 만 트리가 아니면 먼저 읽기 전용으로 연다. 재확인 중에는 직전 권한을 그대로 쓴다.
	const preparing = new AbortController();
	async function attempt() {
		if (options.building) return null;
		try {
			const opened = await openWriter();
			if (startupPause === 'volume') startupPause = undefined;
			return opened;
		} catch (error) {
			if (!(error instanceof VolumeUnavailable)) {
				startupPause = undefined;
				return undefined;
			}
			startupPause = 'volume';
			disabledMessage = '디스크를 확인하는 동안에는 읽기만 할 수 있습니다. 허브가 자동으로 다시 확인합니다.';
			return await pendingRecord(roots.contentRoot).catch(() => true) ? undefined : null;
		}
	}
	let openingWriter = attempt();

	/** 쓰기 허가, 남은 복구, 회차 기록을 확인한 차례에서만 원격을 연다. 통과하지 못하면 그 답으로 회차를 끝낸다. */
	const inTurn = <T>(use: (target: SyncTarget, ports: SyncPorts<C>, history: SyncHistory) => Promise<T>) =>
		authorized<T | SyncReport | null>('sync', async (tx, live) => {
			if (!ports.sync?.remote || !publication || (await tx.recover()).problem !== null) return null;
			if (waitingForVolume) {
				await loadHistory(live);
				if (waitingForVolume) return null;
				// 조회가 회복돼도 앞서 중단한 회차의 재개 조건을 먼저 복원한다.
				const restored = history?.initial.report;
				if (restored?.retry === 'land' || (restored?.retry === 'manual' && !history?.initial.recheck)) return restored;
			}
			if (!history?.current()) return unsafeHistory;
			return use({ live, remote: ports.sync.remote }, {
				media: ports.sync.media,
				landing: { ...publication, tx },
				interrupted: landing.interruptedLand,
				conflict: async (commit) => {
					if (!experiments) throw new Error('충돌을 풀 실험을 만들 수 없습니다.');
					return experiments.conflict(live, commit);
				}
			}, history);
		}, () => null, () => null);

	/**
	 * 서버를 끄면 검사·게시·매체 전송이 회차보다 먼저 닫혀 멀쩡한 변경도 반영하지 못한다. 이때 끊긴 결과는 요청한 쪽에만 답하고
	 * 마지막 회차를 보존한다. 정말 문제가 있으면 다음 회차가 다시 찾는다.
	 */
	let closing = false;

	/** 검사 도중 쓰기가 끼면 그 결과로 시작하지 않는다. 중단 기록을 잇는 일은 반드시 큐에서 한다. */
	async function cleanSync() {
		const opened = await openingWriter;
		const remote = ports.sync?.remote;
		if (!opened || !remote || !publication || installing || waitingForVolume || landing.interrupted() || liveState.busy()) return;
		const turn = queueTurn();
		const { tx, writer: live, site } = opened;
		await recheckWriter(site);
		const current = await tx.inspect();
		if (current.problem || turn !== queueTurn() || liveState.busy() || !history?.current()) return;
		return { target: { live, remote }, head: current.head, history };
	}

	function record(history: SyncHistory, result: SyncReport) {
		if (closing && (result.retry === 'manual' || result.problem === 'offline' ||
			(result.problem === 'prepare' && result.retry === 'next'))) return result;
		try {
			history.record(result);
		} catch {
			return unsafeHistory;
		}
		return result;
	}

	/** 원격과 매체를 먼저 읽고 두 커밋을 격리해 검사한다. 세 번째에는 새 저장이 회차를 계속 밀지 못하게 한다. */
	const run = () => preparingWrite(async () => {
		const opened = await openingWriter;
		if (!opened || !ports.sync || !publication) return null;
		if (installing) await waitForInstall();
		const clean = await cleanSync().catch(() => undefined);
		const checked = clean?.target ?? await inTurn(async (target) => target);
		if (!checked || !('live' in checked)) return checked;
		for (let round = 1; ; round++) {
			const last = round === CARRY_ROUNDS;
			const { missed, tip, unchanged, ...ahead } = await goAhead(checked, ports.sync.media, last);
			if (unchanged && clean) {
				const result = await unchangedSync(checked, ahead.media, unchanged);
				const current = await cleanSync().catch(() => undefined);
				if (current?.head === unchanged && !missed()) return record(current.history, result);
			}
			const commit = (plan?: PreparedLand) => inTurn(async (target, ports, history) => {
				let stale = false;
				const result = await syncMain(target, {
					...ports, ...ahead,
					prepared: last ? undefined : async (head, remote) => {
						if (plan && plan.expected === head && plan.source === remote) return plan.apply(ports.landing.tx);
						stale = true;
						return { expected: head, head, source: remote, commit: null, paths: [], problem: 'conflict' };
					}
				});
				if (stale || missed()) return 'again' as const;
				return record(history, result);
			});
			if (last || !tip) {
				const result = await commit();
				if (result === 'again') continue;
				return result;
			}
			let expected: string;
			try {
				expected = await opened.tx.head();
			} catch (cause) {
				// 매체 전송 전의 커밋을 지금 판으로 기록하면 그사이의 저장이 빠진다.
				logFailure('sync', cause);
				return history ? record(history, {
					state: 'stopped', stage: 'land', problem: 'invalid', retry: 'manual', head: null, remote: tip, experiment: null
				}) : unsafeHistory;
			}
			const result = await withPreparedLand({ root: checked.live.root, expected, source: tip }, publication, commit);
			if (result !== 'again') return result;
		}
	});

	/** 충돌·수동 정지를 복원한 뒤에만 최초 타이머를 연다. 타이머와 상태 조회는 쓰기 차례 밖에 둔다. */
	function activate(opened: Awaited<ReturnType<typeof attempt>>) {
		const tx = opened && opened.tx;
		const remote = ports.sync?.remote;
		const blocked = async (starting: boolean) => !tx || landing.interrupted() ||
			(starting || !liveState.recentlyClean()) && (await tx.inspect()).problem !== null;
		/** 회차의 첫 차례가 막을 까닭을 차례 밖에서 새로 본다. 허브가 쓰는 동안에는 쓰다 만 파일과 바깥 수정을 가릴 수 없어 미룬다. */
		const mayAsk = async () => !liveState.busy() && !!history?.current() && !await blocked(true);
		schedule = createSyncSchedule({
			enabled: !options.building && !!ports.sync?.remote,
			notify: ports.sync?.notify,
			initial: history?.initial ?? (tx && !waitingForVolume ? { report: unsafeHistory, lastSyncedAt: null } : undefined),
			intervalMs: ports.sync?.intervalMs, quietMs: ports.sync?.quietMs, clock: ports.sync?.clock, now: () => history?.now() ?? Date.now(),
			changedTips: opened && remote
				? async (last, signal) => await mayAsk() && !signal.aborted && changedTips({ live: opened.writer, remote }, opened.site, last, signal)
				: undefined,
			reach: opened && remote
				? async (signal) => await mayAsk() && !signal.aborted ? askRemote({ live: opened.writer, remote }, opened.site, signal) : 'held'
				: undefined,
			run
		});
		if (tx && ports.cleanup) {
			cleanup = createCleanupService(roots, ports.cleanup, async () => {
				await readWhileActive(preparing.signal, firstReads.wait);
			}, (clean) =>
				authorized('cleanup', async (tx, live) => (await tx.recover()).problem === null ? clean(live) : null,
					() => null, () => { throw new Error('정리를 마치지 못했습니다.'); })
			);
		}
		status = createSyncStatus(schedule, {
			pending: async () => history?.pending(),
			cleanup: cleanup?.read,
			localOrigin: options.localOrigin,
			writeBlocked: (starting) => withFailureLog('sync-status', () => blocked(starting))
		});
		// 읽기 전용이거나 시작 복구를 마치지 못했으면 다시 시도하지 않는다.
		if (tx) retries.check();
		return tx;
	}
	const startup = openingWriter.then(activate);
	const ready = startup.then((tx): WriteStartup => tx === undefined ? { startBlocked: true } : {});
	const firstReads = createFirstBuildReads(() => ports.firstBuild, preparing.signal);
	let installation: Promise<void> | undefined;
	let firstScenes: Promise<void> | undefined;

	/** 첫 설치의 임시 파일이 사라질 때까지만 큐 밖에서 기다린다. 표식이 없으면 빌드 종료까지 다시 확인한다. */
	function waitForInstall() {
		async function ready() {
			if (!ports.firstBuild) return;
			const marked = ports.installed;
			if (!marked) return ports.firstBuild();
			if (await marked().catch(() => false)) return;
			const built = ports.firstBuild().then(() => true);
			while (!await Promise.race([built, wait(100, false)])) {
				preparing.signal.throwIfAborted();
				if (await marked().catch(() => false)) return;
			}
		}
		return installation ??= ready().then(() => { installing = false; }).finally(() => { installation = undefined; });
	}

	const prepared = startup.then(async (tx) => {
		while (startupPause === 'volume' && !preparing.signal.aborted) {
			await wait(5000, undefined, { signal: preparing.signal }).catch(() => {});
			if (preparing.signal.aborted) return;
			const opened = await attempt();
			if (startupPause === 'volume' || preparing.signal.aborted) continue;
			await schedule.close();
			if (preparing.signal.aborted) return;
			openingWriter = Promise.resolve(opened);
			tx = activate(opened);
		}
		// 켜는 중에 껐으면 신호가 이미 지나갔다.
		if (!tx || !ports.prepare || options.skipPrepare || preparing.signal.aborted) return;
		const current = firstReads.wait();
		const checking = ports.prepare(preparing.signal);
		// 둘 중 한쪽에서 장면 목록을 얻기 전에는 덱을 해석할 수 없다. 다른 쓰기는 설치만 기다린다.
		firstScenes = Promise.race([current, checking.catch(() => current)]).catch(() => {}).finally(() => { firstScenes = undefined; });
		// 매체 읽기는 장면 목록을 기다리는 저장을 붙들지 않는다. 실패한 파일은 저장이 직접 읽는다.
		const media = async () => {
			const opened = await openingWriter;
			if (opened && ports.prepareMedia) {
				const files = await readTransferFiles(opened.site, await opened.tx.head());
				await ports.prepareMedia(files, preparing.signal);
			}
		};
		await Promise.allSettled([checking, media()]);
	}).catch(() => undefined);
	const sync = async (request: Request) => {
		await ready;
		return status(request);
	};

	/** 복구되지 않은 트리에는 감시와 자동 굽기를 시작하지 않는다. 상태를 보여 줄 허브 틀만 빈 세대를 받는다. */
	const startPublication = <T extends { close(): Promise<void> }>(open: () => T) => {
		// 중단 기록을 확인하느라 최초 게시를 보류했으면 복구를 마친 뒤 첫 조회가 연다.
		let published: T | undefined;
		const opening = ready.then(({ startBlocked }) => {
			if (!startBlocked && !options.building) published = open();
		});
		return {
			read: async <U>(use: (active: T) => Promise<U>, unavailable?: () => U) => {
				await opening;
				if (!published && !options.building && await openingWriter) published ??= open();
				if (published) return use(published);
				if (unavailable) return unavailable();
				error(503, '라이브 복구가 끝나지 않았습니다.');
			},
			close: async () => { await opening; await published?.close(); }
		};
	};

	/** 검사 중의 예외는 내용의 잘못이 아니라 끝내지 못한 검사다. 실패 원문에 포함될 수 있는 파일 내용이나 경로를 내보내지 않는다. */
	const interrupted = Symbol('check interrupted');
	const validate: ValidateWrite = async (commit, referenceBase, sceneFailures) => {
		const result = await ports.validate(commit, referenceBase, sceneFailures).catch(() => ({ interrupted: CHECK_UNFINISHED }));
		if (typeof result === 'boolean') return result;
		throw new Error(result.interrupted, { cause: interrupted });
	};
	function checkFailure(error: unknown) {
		if (error instanceof Error && error.cause === interrupted) return unfinished(error.message);
		throw error;
	}

	/** 모든 변경은 같은 큐에 한 번만 들어온다. 미완 반영에는 일반 복구보다 먼저 검사와 게시까지 묶은 복구가 필요하다. */
	async function authorized<T>(
		kind: string, apply: (tx: WriteTransaction, writer: WriterCheckout) => Promise<T>,
		disabled: (message: string) => T, unknown: (left?: RecoveryResult) => T, signal?: AbortSignal, liveDeck = false
	): Promise<T> {
		const opened = await openingWriter;
		if (opened === undefined) return unknown();
		if (opened === null) return disabled(disabledMessage);
		const { tx, writer, site } = opened;
		const before = performance.now();
		const waiting = installing;
		if (waiting) {
			try {
				await preparingWrite(waitForInstall);
			} catch {
				return unknown();
			}
		}
		const installed = performance.now();
		const installationMs = waiting ? installed - before : 0;
		const scenes = liveDeck && firstScenes;
		if (scenes && await preparingWrite(() => readWhileActive(preparing.signal, () => scenes)) === null) return unknown();
		const asked = performance.now();
		const scenesMs = scenes ? asked - installed : 0;
		const timed = <R>(job: () => Promise<R>) => {
			const waited = performance.now() - asked;
			return withLaps(job, (ran, steps) => logSlowTurn(kind, waited, ran + installationMs + scenesMs, steps));
		};
		const defer = Symbol('first build');
		const result = await liveState.queued(inWriteQueue(() => liveState.write(() => timed(() => withFailureLog(kind, async () => {
			if (waiting) addLap('first-build', installationMs);
			if (scenes) addLap('first-scenes', scenesMs);
			if (signal?.aborted) return disabled(disabledMessage);
			let before: string[] | undefined;
			try {
				// 설치는 처음 한 번으로 끝낸다. 실험 저장과 미완 반영 재개에도 시작 때 고정한 자격이 필요하다.
				await lap('writer', () => recheckWriter(site));
				if (landing.interrupted()) {
					// 잠금이 남아 있으면 후보를 다시 빌드해도 적용할 수 없다.
					const left = await standingLock(writer) ? 'retry' : await landing.resume(tx);
					if (left) return unknown(left);
					await recheckWriter(site);
				}
				if (liveDeck && ports.readyForDeck && !await ports.readyForDeck()) return defer;
				before = allLeftovers(writer);
				return await apply(tx, writer);
			} catch (cause) {
				const reason = writerRefusal(cause);
				if (!reason) throw cause;
				const message = explainReadOnly(reason);
				// 미완료 기록이나 게시 대기가 남으면 단순 거절로 답하지 않는다. 실험의 기록은 이번에 새로 생긴 것만 센다.
				const left = before && allLeftovers(writer).some((record) => !before?.includes(record));
				return left || landing.interrupted() || await pendingRecord(roots.contentRoot) ? unknown() : disabled(message);
			}
		}))))).catch(() => unknown()).finally(() => retries.check());
		if (result !== defer) return result;
		// 장면 입력까지 바뀌었으면 쓰기 전에 차례를 내놓고, 첫 빌드 뒤 새 차례에서 자격부터 다시 본다.
		if (await preparingWrite(() => readWhileActive(preparing.signal, firstReads.wait)).catch(() => null) === null) return unknown();
		return authorized(kind, apply, disabled, unknown, signal);
	}

	/** 라이브부터 마친다. 게시가 끊긴 반영은 authorized가 먼저 이어 가며, 다시 빌드하므로 사람을 기다리지 않는 기록이 남았을 때만 서두른다. */
	const retries = createRecoverySchedule({
		clock: ports.recoveryClock,
		left: () => target ? [...allLeftovers(target), ...(landing.interrupted() ? ['landing'] : [])].join('\n') : '',
		recover: () => authorized<RecoveryResult>('recovery', async (tx, live) => {
			if (await pendingRecord(roots.contentRoot)) {
				const { problem } = await tx.recover();
				if (problem) return problem === 'journal' ? 'person' : 'retry';
			}
			// 버리는 중이거나 목록에서 빠진 작업 사본의 기록은 여기서 이어 갈 수 없다.
			return await experiments?.retry(live) ?? 'person';
		}, () => 'person', (left) => left !== 'person' && target && leftoverRecords(target.gitDir).length ? 'retry' : 'person')
	});

	const write = (apply: (tx: WriteTransaction, recovery: WriteReport, writer: WriterCheckout) => Promise<Response>) =>
		authorized('write', async (tx, writer) => {
			const lock = await standingLock(writer);
			if (lock) return refused(await pendingRecord(roots.contentRoot) ? 503 : 409, lock);
			const recovery = await tx.recover();
			if (recovery.problem !== null && recovery.problem !== 'external') return paused();
			return apply(tx, recovery, writer).catch(checkFailure);
		}, readOnly, () => {
			const lock = lockMessage(target);
			return lock ? refused(503, lock) : uncertain();
		});

	/** landBranch가 복구로 얻은 HEAD를 반영의 기준으로 잡는다. */
	const land = async (request: Request) => {
		const command = await landRequest(request, options.localOrigin);
		if (command instanceof Response) return command;
		return withFailureLog('land', () => landing.run((turn) => authorized('land', (tx, writer) => landing.apply(command, writer, tx, turn,
			experiments && ((input) => experiments.prepareLand(writer, input))
		), landDisabled, landUnknown))).catch(landUnknown);
	};

	const experiment = async (request: Request) => {
		const command = await experimentRequest(request, options.localOrigin);
		if (command instanceof Response) return command;
		if (!experiments) return experimentDisabled();
		const sync = ports.sync;
		const themes = request.headers.get(THEME_CATALOG_HEADER) === '1' ? ports.library?.themes : undefined;
		const answer = await authorized<Response | AuthoringJob>('experiment', (tx, writer) => experiments.apply(writer, command, sync?.remote ? {
			remote: sync.remote, media: sync.media, ready: async () => (await tx.recover()).problem === null
		} : undefined, themes), experimentDisabled, experimentUnknown);
		return answer instanceof Response ? answer : authoring.run(answer, request);
	};

	/** 수동 sync는 일정이 내부에서 큐를 열므로 여기서 다시 줄 세우지 않는다. */
	const transfer = async (request: Request) => {
		await ready;
		const command = await transferRequest(request, options.localOrigin, schedule);
		if (command instanceof Response) return command;
		return authorized('transfer', async (tx, writer) => {
			if ((await tx.recover()).problem !== null) return transferBlocked();
			return transferInTurn(writer, command, ports.sync, experiments);
		}, transferDisabled, transferUnknown);
	};

	const collect = async (request: Request) => {
		const command = await collectRequest(request, options.localOrigin);
		if (command instanceof Response) return command;
		const { library, verifyReferenceMedia } = ports;
		if (!experiments || !library || !verifyReferenceMedia) return experimentDisabled();
		return authorized('collect', (_, live) => collectInTurn(live, command, experiments, library, verifyReferenceMedia),
			experimentDisabled, experimentUnknown);
	};

	const drop = async (request: Request) => {
		const command = await dropRequest(request, options.localOrigin);
		if (command instanceof Response) return command;
		if (!experiments) return dropDisabled();
		return authorized('drop', async (tx, live) => {
			if ((await tx.recover()).problem !== null) return dropBlocked();
			if (!separateStorage(live, roots, ports.cleanup)) return storageBlocked();
			return dropInTurn({ live, remote: ports.sync?.remote ?? null }, command, experiments, ports.library);
		}, dropDisabled, dropUnknown);
	};

	/** 새 라이브 커밋만 자동 전송을 예약한다. 실험만 저장하거나 외부 변경을 버린 경우는 제외한다. */
	function saved(before: string, report: WriteReport) {
		if (!report.problem && report.head !== before) schedule.changed(report.head);
		return completed(report);
	}

	/** 쓰기 도중의 기록과 잠금을 중단으로 오인하지 않게 진단 전체를 한 차례에 읽는다. 복구나 반영 재개는 하지 않는다. */
	const readReview = createReviewReader(firstReads.read, async (tx: WriteTransaction, turn) => {
		const lock = await standingLock(target);
		if (lock || landing.interrupted()) return blocked(lock);
		if ('message' in await inspectWriter()) return blocked();
		const current = await tx.inspect();
		if (turn?.defer(current)) return null;
		return diagnose(tx, options.testResources, current);
	});

	/** 외부 수정은 같은 HEAD와 모든 경로·모드·바이트가 확인한 판에 맞을 때만 처리한다. */
	const review = async (request: Request) => {
		if (request.method === 'GET' || request.method === 'HEAD') {
			const opened = await openingWriter;
			const tx = opened && opened.tx;
			if (tx) return readReview(tx);
			// 설정 때문에 꺼진 쓰기에만 관리자 확인과 서버 재시작을 안내한다.
			const info = startupPause ? blocked(disabledMessage) : tx === null ? notice('disabled', disabledMessage) : blocked(lockMessage(target));
			return Response.json(tx === null && example ? { ...info.body, example: true } : info.body, { headers: responseHeaders() });
		}
		if (request.method !== 'POST') return refused(405, '허용하지 않는 요청입니다.');
		const input = await conditionalJson(request, 1024, options.localOrigin);
		if (input instanceof Response) return input;
		const action = reviewAction(input.text);
		if (action === null) return refused(400, '변경 처리 방법을 확인해 주세요.');
		return write(async (tx, _, writer) => {
			const current = await tx.inspect();
			if (reviewTag(current, options.testResources) !== input.tag) return stale();
			const themes = current.paths.some((path) => path.startsWith('themes/') || path === 'library/hub-tokens.json');
			let rejected: string | undefined;
			const result = await tx.resolveExternal({
				expected: current.head, changes: current.changes, action, message: '허브 밖에서 변경한 내용 반영',
				validate: async (commit) => {
					if (await validate(commit)) return true;
					rejected = commit;
					return false;
				}
			});
			if (!result.problem && result.head !== current.head) notifyLive(ports, current.paths);
			if (themes && ports.library) {
				if (rejected) return await rejectedThemeReview(writer, rejected, ports.library.themes) ?? invalid();
				if (!result.problem) ports.library.changed();
			}
			return saved(current.head, result);
		});
	};

	/** 현재 커밋에서만 읽는다. 다른 파일만 갱신된 경우에는 그 최신 커밋 위에 저장한다. */
	const testResource = async (request: Request, id: string) => {
		const path = options.testResources && testPath(id);
		if (!path) return refused(404, '파일을 찾지 못했습니다.');
		if (request.method === 'GET' || request.method === 'HEAD') {
			const opened = await openingWriter;
			const tx = opened && opened.tx;
			if (tx === undefined) return uncertain();
			if (tx === null) return readOnly();
			return tx.read(path).then(({ bytes }) => testFile(bytes)).catch(uncertain);
		}
		if (request.method !== 'PUT') return refused(405, '허용하지 않는 요청입니다.');
		const input = await conditionalJson(request, TEST_FILE_LIMIT, options.localOrigin);
		if (input instanceof Response) return input;
		const title = singleStringField(input.text, 'title');
		if (title === null) return refused(400, '제목 하나를 입력해 주세요.');
		return write(async (tx, recovery) => {
			if (recovery.problem !== null) return paused();
			const current = await tx.read(path);
			if (current.bytes === null || fileTag(current.bytes) !== input.tag) return stale();
			if (!title.trim()) return invalid();
			return saved(current.head, await tx.save({
				expected: current.head, changes: [{ path, bytes: input.bytes }], message: '시험 자료 저장', validate
			}));
		});
	};

	/** 조회는 시작 때 받은 권한만 다시 확인한다. 훅과 표시를 설치하거나 복구하지 않는다. */
	const inspectWriter = async () => {
		const opened = await openingWriter;
		if (!opened) return { message: disabledMessage };
		try {
			await recheckWriter(opened.site);
			return opened.writer;
		} catch {
			return { message: disabledMessage };
		}
	};

	const browserExperiments = createBrowserExperiments({
		read: firstReads.read,
		get openingWriter() { return openingWriter; }, experiments, localOrigin: options.localOrigin, library: ports.library, remote: ports.sync?.remote ?? null,
		inspectWriter, interrupted: landing.interrupted,
		authorize: (apply) => withFailureLog('experiment', () => landing.run((turn) =>
			authorized('experiment', (tx, live) => apply(tx, live, turn), () => readOnly('읽기 전용입니다.'), uncertain)
		)).catch(uncertain),
		storage: (live) => separateStorage(live, roots, ports.cleanup),
		land: (tx, live, branch, commit, expected, confirmMissing, turn) => landing.apply({ branch, ...(confirmMissing && { confirmMissing }) }, live, tx, turn, async () => ({ commit }), expected),
		crossed: async ({ root, name, owner }, live, head) => ports.review ? bothProblem({ root, name, live, head }, owner, ports.review) : null,
		changed: (name) => {
			ports.library?.workspaceChanged(name);
			ports.decks?.workspaceChanged(name);
			ports.requests?.workspaceListChanged(name);
		}
	});

	const access = createResourceAccess({
		get openingWriter() { return openingWriter; }, contentRoot: roots.contentRoot, localOrigin: options.localOrigin,
		listWorkspaces: ports.listWorkspaces,
		inspectWriter, interrupted: landing.interrupted, busy: liveState.busy, clean: liveState.recentlyClean,
		byName: experiments?.byName,
		authorize: (apply, liveDeck) => authorized('save', (tx, writer) => apply(tx, writer).catch(checkFailure), readOnly, uncertain, undefined, liveDeck),
		validate, complete: (before, report, name) => name === undefined ? saved(before, report) : completed(report)
	});
	const { library, examples, assetRemovals, themes } = createLibraryService(access, ports.library, ports.assets, ports.requests);
	const assets = createAssetService(access, ports.library, ports.assets);
	const decks = createDeckService(access, ports.decks, ports.requests, ports.finals);
	const finals = { ...createFinalService(access, ports.finals, ports.decks), ...createFinalFiles(roots.contentRoot, ports.finals?.withoutNotes) };
	const scenes = createSceneRemoval(access, ports.scenes, ports.requests);
	const { noteRequests, noteCommand } = createNoteRequests(access, {
		settings: options.noteRequests, idIssue: ports.decks?.idIssue, deck: ports.review?.presentation ?? ports.review?.deck, scenes: ports.decks?.noteScenes,
		separate: () => !!target && separateStorage(target, roots, ports.cleanup)
	});
	const { requests, requestReply } = createRequestService(access, {
		live: roots.contentRoot, difference: ports.decks?.difference,
		/** 쓰기 허가가 없을 때는 허브와 별개인 실제 주 워크트리만 조회한다. 훅이나 쓰기 표시를 설치하지 않는다. */
		async commonDir() {
			if (options.building || example) return;
			if (target) return target.commonDir;
			const dir = join(roots.contentRoot, '.git');
			const info = lstatSync(dir, { throwIfNoEntry: false });
			if (!info?.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o002) || realpathSync.native(dir) !== dir) return;
			const [live, hub] = await Promise.all([ports.readCheckout(roots.contentRoot), ports.readCheckout(roots.hubRoot)]);
			if (live?.commonDir === dir && hub && hub.commonDir !== dir) return dir;
		}
	}, ports.requests, experiments);
	const changes = createExperimentChanges({
		get openingWriter() { return openingWriter; }, inspectWriter, interrupted: landing.interrupted, contentRoot: roots.contentRoot,
		byName: experiments?.byName, access, review: ports.review
	});
	const returnChanges = createExperimentReturn({
		localOrigin: options.localOrigin, experiments, review: ports.review, requests: ports.requests,
		authorize: (apply) => authorized('return', apply, () => readOnly('읽기 전용입니다.'), uncertain)
	});

	const close = async () => {
		closing = true;
		ports.sync?.media.stop?.();
		authoring.close();
		preparing.abort();
		await ready;
		await Promise.all([schedule.close(), retries.close(), experiments?.close(), cleanup?.close(), prepared]);
	};
	const cleanupOnce = async () => {
		await ready;
		return cleanup ? cleanup.runOnce() : 'skipped' as const;
	};
	return { ready, review, access: createAccessService(access), removedDecks: createRemovedDecks(access), library, examples, assetRemovals, themes, decks, scenes, finals, assets, requests, requestReply, noteRequests, noteCommand, testResource, commandVersion, land, experiment, browserExperiments, changes, returnChanges, transfer, collect, drop, sync, cleanupOnce, startPublication, close };
}
