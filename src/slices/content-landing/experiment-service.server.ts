/** 쓰기 큐 안에서 확인한 라이브와 관리 실험만 쓴다. 자동 저장 예약만 큐 밖에서 새 차례를 받는다. */
import { gitText } from '../../platform/git.server.ts';
import { dropPending, protectedDropRefs } from './drop.server.ts';
import {
	abortCatchup, catchupActive, inspectCatchup, recoverCatchup, resolveCatchup, saveCatchup, startCatchup, stopNotice, type CatchupReport
} from './catchup.server.ts';
import { readRecord } from './catchup-state.server.ts';
import type { CheckMerged } from './catchup.wire.ts';
import { bindCheckout, readHead } from './checkout.server.ts';
import { commandRepositoryId } from './command-checkout.server.ts';
import type { ExperimentCommandJson } from './command-experiment.wire.ts';
import { notifyRequests } from './request-notices.server.ts';
import type { DeckSavePorts, LibraryFile, LibraryPorts, RequestPorts, ThemePorts } from './ports.ts';
import type { LandCommandJson } from './command.wire.ts';
import { unfinished } from './experiment-media-files.server.ts';
import { mediaPending, runExperimentMedia, type MediaCommand, type ExperimentMediaPorts } from './experiment-media.server.ts';
import { listShared, openShared, type SharedRef, type SyncMedia } from './sync-flow.server.ts';
import { authoringJob, type Author, type AuthoringJob } from './experiment-authoring.server.ts';
import { createExperimentOwner, experimentRefusal, type ManagedExperiment } from './experiment-owner.server.ts';
import { reject, reply } from './experiment-request.server.ts';
import {
	indexBusy, putFiles, recoverSave, saveBlock, saveExperiment, saveFailed, type SaveBlock, type SaveReport
} from './experiment-save.server.ts';
import { createExperimentRecovery } from './experiment-recovery.server.ts';
import { createExperimentWatch } from './experiment-watch.server.ts';
import { explainedFailure } from './failure-log.server.ts';
import { indexLocked } from './index-lock.server.ts';
import { openWriteTransaction } from './transaction.server.ts';
import type { WriterCheckout, WriterPorts } from './writer-guard.server.ts';

export type ExperimentPorts = {
	prepare(root: string): Promise<boolean>;
	authoring: Author;
	builds: {
		pause(name: string, pin?: PinnedExperiment): Promise<void>;
		resume(name: string): Promise<void>;
		forget?(name: string): Promise<void>;
		errors(name: string): Promise<string[]>;
	};
	delayMs?: number;
	verifyMediaAdd?: ExperimentMediaPorts['verifyMediaAdd'];
};

type SharedSource = { remote: string; media: SyncMedia; ready(): Promise<boolean> };
type PinnedExperiment = { root: string; commit: string; valid(): Promise<boolean> };
type Schedule = (signal: AbortSignal, save: (live: WriterCheckout) => Promise<void>) => Promise<void>;
const headOf = async (tree: WriterCheckout) => (await readHead(await bindCheckout(tree))).text;
const filesOnly = '파일 편집 권한이 없습니다. hub try로 실험을 먼저 이어받으세요.';
const moved = '작업 사본의 커밋이 달라졌습니다. hub status로 다시 확인하세요.';
const resolving = '따라잡기 중입니다. 충돌을 모두 확정하고 저장하거나 hub catchup --abort로 중단하세요.';
const dropping = '실험을 버리던 중에 중단됐습니다. 이동 기록과 보관 상태를 먼저 확인하세요.';

/** 쓰기 허가와 무관하게 등록된 작업 공간의 중단 표시만 읽는다. 훅 설치·인수·복구는 하지 않는다. */
export async function inspectWorkspaceHold(name: string, root: string) {
	const [top, gitDir, commonDir, branch, ...extra] = (await gitText(root, [
		'rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir', '--abbrev-ref', 'HEAD'
	])).split('\n');
	if (top !== root || !gitDir || !commonDir || !branch || extra.length ||
		dropPending({ root, gitDir, commonDir, branch }, name)) throw new Error(dropping);
	return { gitDir, paused: mediaPending({ gitDir }) || catchupActive({ gitDir }) };
}

/** 소유 기록이나 훅을 확인하지 못해 시작 복구에서 빠진 경우도 빌드는 막는다. */
export async function guardWorkspaceBuild(name: string, root: string, pause: ExperimentPorts['builds']['pause']) {
	if ((await inspectWorkspaceHold(name, root)).paused) await pause(name);
}

/** 거절과 상태 조회가 같은 말로 까닭을 알린다. */
function catchupMessage(report: CatchupReport, problem: NonNullable<CatchupReport['problem']>) {
	if (problem === 'external' || problem === 'ignored') return stopNotice(report);
	const messages = {
		invalid: '충돌 항목과 해결 방법을 확인하세요.',
		conflict: '따라잡기 상태가 달라졌습니다. hub status로 다시 확인하세요.',
		journal: '따라잡기 기록을 확인할 수 없습니다.',
		markers: '충돌 표시가 남았습니다. 표시를 지우거나 --force로 확정하세요.',
		unresolved: '모든 충돌 항목을 hub resolve로 확정한 뒤 저장하세요.',
		inactive: '진행 중인 따라잡기가 없습니다.',
		library: '한쪽에서 삭제한 참고를 다른 쪽에서 쓰고 있습니다. 쓰는 곳에서 뺀 뒤 다시 가져오세요.'
	};
	return messages[problem];
}

function catchupResult(report: CatchupReport) {
	const { problem, head, active, unresolved, kept } = report;
	if (problem) return reject(problem, catchupMessage(report, problem));
	return reply({ state: 'updated', commit: head, active, unresolved, ...(kept ? { kept } : {}) });
}

export function createExperimentService(
	hubRoot: string, writer: WriterPorts, ports: ExperimentPorts, schedule: Schedule, cleanupHeld: () => readonly string[],
	library?: Pick<LibraryPorts, 'workspaceChanged'>, decks?: Pick<DeckSavePorts, 'workspaceChanged' | 'workspaceSaved'>, requests?: RequestPorts
) {
	const owner = createExperimentOwner(hubRoot, {
		readCheckout: writer.readCheckout,
		prepare: ports.prepare,
		resolving: async (tree) => {
			if (mediaPending(tree)) throw new Error(unfinished(tree));
			if (!catchupActive(tree)) return false;
			const report = await inspectCatchup(tree);
			if (report.problem) throw new Error('따라잡기 기록을 확인할 수 없습니다.');
			return report.active;
		}
	});

	// 명령이 커밋을 읽고 보내는 사이에 끼어든 자동 저장만 구별한다. 이어진 커밋이 끊기면 처음부터 다시 센다.
	const trails = new Map<string, string[]>();
	function followSave(name: string, from: string, to: string) {
		if (from === to) return;
		const trail = trails.get(name) ?? [];
		trails.set(name, [...(trail.at(-1) === from ? trail.slice(-9) : [from]), to]);
	}
	function onlyAutosaved(name: string, seen: string, head: string) {
		const trail = trails.get(name);
		return seen === head || (trail?.at(-1) === head && trail.includes(seen));
	}

	const failures = new Map<string, SaveBlock>();
	const logged = new Map<string, string>();
	const blockOf = (tree: WriterCheckout) => saveBlock(tree).catch(() => null);
	/** 저장이 멈춘 까닭을 찾아 상태 조회에도 남긴다. 지금 읽어서 보이지 않으면 저장하는 동안에 보인 까닭을 쓴다. */
	async function stopped(tree: ManagedExperiment, saved?: SaveReport): Promise<SaveBlock> {
		const block = await blockOf(tree) ?? saved?.block ?? { message: saveFailed, paths: [] };
		failures.set(tree.name, block);
		return block;
	}

	/** 파일 편집자의 저장은 미완성 자료도 보존한다. 목록이 읽을 파일이 바뀌면 해당 실험에만 알리고, 새 커밋은 무엇이 바뀌었든 알린다. */
	async function save(tree: ManagedExperiment, before: string) {
		const saved = await saveExperiment(tree, before);
		if (!saved.problem) {
			failures.delete(tree.name);
			logged.delete(tree.name);
			if (saved.head !== before) {
				notifyRequests(requests, saved.paths, tree.name);
				if (saved.paths.some((path) => /^library\/(?!(?:requests|inbox)\/)/.test(path) ||
					/^themes\/[^/]+\/theme\.json$/.test(path))) library?.workspaceChanged(tree.name);
				decks?.workspaceSaved(tree.name);
			}
		}
		return saved;
	}

	/** 인계와 따라잡기는 파일과 커밋을 한꺼번에 바꾼다. 그 실험을 연 화면이 모두 다시 읽게 한다. */
	function listsChanged(name: string) {
		library?.workspaceChanged(name);
		decks?.workspaceChanged(name);
		requests?.workspaceListChanged(name);
	}

	const watch = createExperimentWatch({
		delayMs: ports.delayMs,
		save: (name, signal) => schedule(signal, async (live) => {
			if (dropPending(live, name)) return watch.stop(name);
			const tree = await owner.byName(live, name);
			if (!tree || 'message' in tree) throw new Error(filesOnly);
			if (tree.owner !== 'files') return watch.stop(name);
			if (mediaPending(tree)) return pause(tree);
			const report = await recover(tree);
			if (signal.aborted || report?.active || report?.problem) return;
			const before = await headOf(tree);
			let saved: SaveReport | undefined;
			try {
				saved = await save(tree, before);
				// 실패한 저장의 head는 다른 쓰기가 만든 커밋일 수 있어 이력에 넣지 않는다.
				if (saved.problem) throw explainedFailure(saved.problem);
				followSave(name, before, saved.head);
			} catch (error) {
				await stopped(tree, saved);
				throw error;
			}
		}),
		onError: (name) => {
			const message = failures.get(name)?.message ?? '권한과 작업 사본을 확인하세요.';
			// 풀릴 때까지 몇 초마다 다시 시도하므로 까닭이 바뀔 때만 적는다.
			if (logged.get(name) === message) return;
			logged.set(name, message);
			console.error(`실험 ${name}의 자동 저장에 실패했습니다. ${message}`);
		}
	});

	async function pause(tree: ManagedExperiment, pin?: PinnedExperiment) {
		watch.stop(tree.name);
		await ports.builds.pause(tree.name, pin);
	}

	async function track(tree: ManagedExperiment) {
		if (dropPending(tree, tree.name) || mediaPending(tree) || catchupActive(tree)) return pause(tree);
		await ports.builds.resume(tree.name);
		watch.track(tree);
	}

	async function forget(name: string) {
		watch.stop(name);
		for (const known of [trails, failures, logged]) known.delete(name);
		await ports.builds.forget?.(name);
		await ports.builds.resume(name);
	}

	/** 기록을 지우기 전에 끊겨도 실제 기록을 기준으로 감시를 다시 결정한다. */
	async function whilePaused(tree: ManagedExperiment, work: () => Promise<CatchupReport>, pin?: PinnedExperiment) {
		try {
			await pause(tree, pin);
			return await work();
		} finally {
			await track(tree);
		}
	}

	/** 시작할 때와 모든 명령 앞에서 실행한다. 저장을 마무리하지 못해도 막지 않는다. 뒤따르는 저장·상태·버리기가 까닭을 알린다. */
	async function recover(tree: ManagedExperiment) {
		if (catchupActive(tree)) return whilePaused(tree, () => recoverCatchup(tree));
		if (tree.owner === 'files') await recoverSave(tree).catch(() => undefined);
		return null;
	}

	const recovery = createExperimentRecovery({ list: owner.list, pause, track, recover });

	/** 일반 저장으로 따라잡기를 끝내지 않는다. 명시적인 save만 두 부모를 확정할 수 있다. */
	async function prepareLand(live: WriterCheckout, command: LandCommandJson) {
		if (dropPending(live, command.branch)) return { message: dropping };
		const tree = await owner.byBranch(live, command.branch);
		if (!tree || 'message' in tree) return tree;
		if (tree.owner !== 'files') return { message: filesOnly };
		if (mediaPending(tree)) return { message: unfinished(tree) };
		const { checkout } = command;
		if (checkout && checkout.repository !== commandRepositoryId(tree.commonDir)) return { message: filesOnly };
		const report = await recover(tree);
		if (report?.active || report?.problem) return { message: resolving };
		const before = await headOf(tree);
		if (checkout && !onlyAutosaved(tree.name, checkout.commit, before)) return { message: moved };
		const saved = await save(tree, before);
		return saved.problem ? { message: (await stopped(tree, saved)).message } : { commit: saved.head };
	}

	/** 화면에서 요청을 더하기 앞에서 자동 저장과 같은 저장을 한 번 한다. 브랜치가 그대로일 때만 막힌 까닭으로 답한다. */
	async function settle(tree: ManagedExperiment): Promise<{ commit: string } | { message: string }> {
		const before = await headOf(tree);
		let saved: SaveReport | undefined;
		try {
			saved = await save(tree, before);
		} catch (error) {
			if (await headOf(tree) !== before) throw error;
		}
		if (saved && !saved.problem) {
			followSave(tree.name, before, saved.head);
			return { commit: saved.head };
		}
		if (await headOf(tree) !== before) throw new Error('저장을 마쳤는지 확인하지 못했습니다.');
		return { message: (await stopped(tree, saved)).message };
	}

	/** 허브가 만든 파일을 놓은 커밋도 자동 저장처럼 이력에 이어, 그 앞의 커밋을 읽은 명령이 거절되지 않게 한다. */
	async function put(tree: ManagedExperiment, commit: string, files: readonly LibraryFile[], message: string) {
		const saved = await putFiles(tree, commit, files, message);
		if (!saved.problem) followSave(tree.name, commit, saved.head);
		return saved;
	}

	async function status(tree: ManagedExperiment, report: CatchupReport | null, build: boolean) {
		const { name, root, branch, owner } = tree;
		const errors = build ? await ports.builds.errors(name).catch(() => ['작업 공간을 열지 못했습니다.']) : [];
		// 파일 편집자의 미저장 변경은 진단만 한다. 일반 복구로 인덱스나 파일을 덮지 않는다.
		const current = await (await openWriteTransaction(tree)).inspect();
		const dirty = current.problem !== null;
		let blocked: SaveBlock | null = null;
		if (report?.problem) {
			blocked = { message: catchupMessage(report, report.problem), paths: report.paths?.map(({ path }) => path) ?? [] };
		} else if ((dirty || indexLocked(tree)) && !report?.active && !mediaPending(tree)) {
			// 이미 풀린 까닭은 알리지 않는다. 다시 읽어서 찾을 수 없는 까닭만 마지막 저장이 남긴 것을 싣는다.
			const last = failures.get(name);
			blocked = await blockOf(tree) ?? (last && [saveFailed, indexBusy].includes(last.message) ? last : null);
		}
		return reply({
			state: 'ready', branch, root, owner, commit: current.head, dirty,
			active: report?.active ?? false, unresolved: report?.unresolved ?? [], mediaPending: mediaPending(tree), errors,
			cleanupHeld: build ? [...cleanupHeld()] : [],
			...(report?.edited ? { edited: report.edited } : {}),
			...(blocked ? { blocked } : {})
		});
	}

	/** 기존 사본을 덮지 않는다. 처음 고른 추적 커밋의 매체를 받지 못하면 라이브에서 새로 분기하지 않는다. */
	async function take(live: WriterCheckout, name: string, source?: SharedSource) {
		const previous = await owner.byName(live, name);
		if ((!previous || 'message' in previous) && source) {
			if (!await source.ready()) return reject('blocked', '라이브 쓰기와 복구 상태를 먼저 확인하세요.');
			const target = { live, remote: source.remote };
			const tip = (await listShared(target)).find((item) => item.name === name);
			if (tip) {
				let refusal: string | null = null;
				const install = async ({ commit }: SharedRef) => track(await owner.createShared(live, name, commit).catch((error) => {
					refusal = experimentRefusal(error);
					throw error;
				}));
				const opened = await openShared(target, tip, source.media, install, previous ? install : undefined);
				if (opened.state !== 'synced') return reject('shared', refusal ?? '공유 실험의 커밋과 그림·영상을 확인한 뒤 다시 여세요.');
			}
		}
		if (previous && !('message' in previous)) {
			if (mediaPending(previous)) return reject('media', unfinished(previous));
			const report = await recover(previous);
			if (report?.problem) return catchupResult(report);
		}
		const tree = await owner.take(live, name, 'files');
		if ('message' in tree) return reject('experiment', tree.message);
		await track(tree);
		if (previous && !('message' in previous) && previous.owner === 'hub') listsChanged(name);
		const report = catchupActive(tree) ? await inspectCatchup(tree) : null;
		if (report?.problem) return catchupResult(report);
		return status(tree, report, false);
	}

	/** 브라우저와 명령 모두 같은 두 부모를 빌드 중지와 복구에 사용한다. */
	async function catchup(tree: ManagedExperiment, commit: string, theirs: string, check?: CheckMerged) {
		const site = await bindCheckout(tree);
		return whilePaused(tree, () => startCatchup(tree, commit, theirs, undefined, check), {
			root: tree.root, commit,
			valid: async () => {
				if ((await readHead(site)).text !== commit) return false;
				const record = readRecord(site);
				return record?.step === 'edit' && record.ours === commit && record.theirs === theirs;
			}
		});
	}

	/** 화면에서 시작한 따라잡기는 부른 쪽이 알린다. 명령으로 한 따라잡기만 여기서 알린다. */
	function caughtUp(name: string, report: CatchupReport) {
		if (!report.problem) listsChanged(name);
		return catchupResult(report);
	}

	/** 검사·촬영·목록은 저장까지만 하고 할 일을 돌려준다. 부른 쪽이 쓰기 차례를 내준 뒤에 실행한다. */
	async function apply(
		live: WriterCheckout, command: ExperimentCommandJson, source?: SharedSource, themes?: ThemePorts
	): Promise<Response | AuthoringJob> {
		if (dropPending(live, command.action === 'try' ? command.name : command.branch)) return reject('pending', dropping);
		if (command.action === 'try') return take(live, command.name, source);
		const { checkout, branch } = command;
		if (checkout.repository !== commandRepositoryId(live.commonDir)) {
			return reject('repository', '작업 사본과 허브의 내용 저장소가 다릅니다.');
		}
		const tree = await owner.byName(live, branch);
		if (!tree || 'message' in tree || tree.branch !== branch || tree.owner !== 'files') return reject('owner', filesOnly);
		if (mediaPending(tree)) {
			if (command.action !== 'status') return reject('media', unfinished(tree));
			if (await headOf(tree) !== checkout.commit) return reject('conflict', moved);
			return status(tree, null, false);
		}
		const report = await recover(tree);
		// 막혀 있을수록 상태를 읽고 그만둘 수 있어야 한다. 그만두기는 자기가 바꿀 파일만 다시 확인한다.
		const open = command.action === 'status' || (command.action === 'abort' && report?.active);
		if (report?.problem && !open) return catchupResult(report);
		const before = await headOf(tree);
		const saves = ['save', 'check', 'shot', 'catchup'].includes(command.action);
		if (before !== checkout.commit && !(saves && onlyAutosaved(tree.name, checkout.commit, before))) {
			return reject('conflict', moved);
		}
		if (command.action === 'status') return status(tree, report, true);
		if (report?.active) {
			if (command.action === 'abort') return caughtUp(tree.name, await whilePaused(tree, () => abortCatchup(tree)));
			if (command.action === 'resolve') return caughtUp(tree.name, await whilePaused(tree, () => resolveCatchup(tree, command)));
			if (command.action === 'save') return caughtUp(tree.name, await whilePaused(tree, () => saveCatchup(tree)));
			return reject('active', resolving);
		}
		if (command.action === 'abort' || command.action === 'resolve') return reject('inactive', '진행 중인 따라잡기가 없습니다.');

		let commit = before;
		if (command.action !== 'scenes' && command.action !== 'themes') {
			const saved = await save(tree, before);
			if (saved.problem) return reject(saved.problem, (await stopped(tree, saved)).message);
			commit = saved.head;
		}
		if (command.action === 'save') return reply({ state: 'updated', commit, active: false, unresolved: [] });
		if (command.action === 'catchup') {
			const theirs = await headOf(live);
			return caughtUp(tree.name, await catchup(tree, commit, theirs));
		}
		return authoringJob(ports.authoring, command, { live, commit, base: await headOf(live) }, themes);
	}

	/** 매체 명령만 미완 기록을 다시 연다. 충돌 기록과 겹치면 어느 쪽도 자동으로 복구하지 않는다. */
	async function media(live: WriterCheckout, command: MediaCommand) {
		if (dropPending(live, command.branch)) throw new Error(dropping);
		if (!ports.verifyMediaAdd) throw new Error('매체 검증을 사용할 수 없습니다.');
		const done = await runExperimentMedia(live, command, {
			byName: owner.byName, pause, track, verifyMediaAdd: ports.verifyMediaAdd,
			recover: async (tree) => {
				if (mediaPending(tree) && catchupActive(tree)) throw new Error(unfinished(tree));
				return recover(tree);
			}
		});
		if (done.state === 'media-saved') decks?.workspaceSaved(command.branch);
		return done;
	}

	/** 같은 충돌을 다시 만나도 기존 실험의 편집 주체와 감시 상태를 보존한다. */
	async function conflict(live: WriterCheckout, commit: string) {
		// 충돌 실험은 소유 포트에서 이름을 고른다. 이동 중인 이름을 새로 받지 않는다.
		if (protectedDropRefs(live).size) throw new Error(dropping);
		const tree = await owner.createConflict(live, commit).catch((error) => {
			// 동기화 보고서는 까닭을 싣지 않으므로 옮길 폴더와 명령은 서버 로그로만 알린다.
			console.error(experimentRefusal(error) ?? '충돌을 풀 실험을 준비하지 못했습니다.');
			throw error;
		});
		await track(tree);
		return tree.name;
	}

	return {
		start: recovery.start, retry: recovery.retry, apply, prepareLand, media, conflict, byName: owner.byName, createShared: owner.createShared,
		take: owner.take, catchup, whilePaused, recover, settle, put, pause, track, forget, close: watch.close
	};
}
