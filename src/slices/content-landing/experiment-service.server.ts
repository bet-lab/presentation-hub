/** 쓰기 큐 안에서 확인한 라이브와 관리 실험만 쓴다. 자동 저장 예약만 큐 밖에서 새 차례를 받는다. */
import { gitText } from '../../platform/git.server.ts';
import {
	abortCatchup, catchupActive, inspectCatchup, recoverCatchup, resolveCatchup, saveCatchup, startCatchup, type CatchupReport
} from './catchup.server.ts';
import { readRecord } from './catchup-state.server.ts';
import { bindCheckout, readHead } from './checkout.server.ts';
import { commandRepositoryId } from './command-checkout.server.ts';
import type { ExperimentCommandJson, ExperimentCommandResponseJson } from './command-experiment.wire.ts';
import type { LandCommandJson } from './command.wire.ts';
import { createExperimentOwner, type ManagedExperiment } from './experiment-owner.server.ts';
import { reject, reply } from './experiment-request.server.ts';
import { saveExperiment } from './experiment-save.server.ts';
import { createExperimentWatch } from './experiment-watch.server.ts';
import { openWriteTransaction } from './transaction.server.ts';
import type { WriterCheckout, WriterPorts } from './writer-guard.server.ts';

type AuthoringCommand = { action: 'check' | 'scenes' | 'themes' } | { action: 'shot'; deck: string; stop: number };
type AuthoringResult = Exclude<ExperimentCommandResponseJson, { state: 'ready' | 'updated' }>;
export type ExperimentPorts = {
	prepare(root: string): Promise<boolean>;
	authoring(commit: string, command: AuthoringCommand): Promise<AuthoringResult>;
	builds: {
		pause(name: string, pin?: PinnedExperiment): Promise<void>;
		resume(name: string): Promise<void>;
		errors(name: string): Promise<string[]>;
	};
	delayMs?: number;
};

type PinnedExperiment = { root: string; commit: string; valid(): Promise<boolean> };
type Schedule = (signal: AbortSignal, save: (live: WriterCheckout) => Promise<void>) => Promise<void>;
const headOf = async (tree: WriterCheckout) => (await readHead(await bindCheckout(tree))).text;
const filesOnly = '파일 편집 권한이 없습니다. hub try로 실험을 먼저 이어받으세요.';
const moved = '작업 사본의 커밋이 달라졌습니다. hub status로 다시 확인하세요.';
const resolving = '따라잡기 중입니다. 충돌을 모두 확정하고 저장하거나 hub catchup --abort로 중단하세요.';
const saveFailed = '작업 사본을 저장하지 못했습니다. 변경과 인덱스를 확인하세요.';

/** 소유 기록이나 훅을 확인하지 못해 시작 복구에서 빠진 경우도 빌드는 막는다. 여기서 인수·복구하지 않는다. */
export async function guardWorkspaceBuild(name: string, root: string, pause: ExperimentPorts['builds']['pause']) {
	const gitDir = await gitText(root, ['rev-parse', '--absolute-git-dir']);
	if (catchupActive({ gitDir })) await pause(name);
}

function catchupResult({ problem, head, active, unresolved }: CatchupReport) {
	if (!problem) return reply({ state: 'updated', commit: head, active, unresolved });
	const messages = {
		invalid: '충돌 항목과 해결 방법을 확인하세요.',
		conflict: '따라잡기 상태가 달라졌습니다. hub status로 다시 확인하세요.',
		journal: '따라잡기 기록을 확인할 수 없습니다.',
		external: '작업 사본이나 인덱스가 달라졌습니다. 변경을 확인하세요.',
		markers: '충돌 표시가 남았습니다. 표시를 지우거나 --force로 확정하세요.',
		unresolved: '모든 충돌 항목을 hub resolve로 확정한 뒤 저장하세요.',
		inactive: '진행 중인 따라잡기가 없습니다.'
	};
	return reject(problem, messages[problem]);
}

export function createExperimentService(hubRoot: string, writer: WriterPorts, ports: ExperimentPorts, schedule: Schedule) {
	const owner = createExperimentOwner(hubRoot, {
		readCheckout: writer.readCheckout,
		prepare: ports.prepare,
		resolving: async (tree) => {
			if (!catchupActive(tree)) return false;
			const report = await inspectCatchup(tree);
			if (report.problem) throw new Error('따라잡기 기록을 확인할 수 없습니다.');
			return report.active;
		}
	});

	const watch = createExperimentWatch({
		delayMs: ports.delayMs,
		save: (name, signal) => schedule(signal, async (live) => {
			const tree = await owner.byName(live, name);
			if (!tree || 'message' in tree) throw new Error(filesOnly);
			if (tree.owner !== 'files') return watch.stop(name);
			const report = await recover(tree);
			if (signal.aborted || report?.active || report?.problem) return;
			const saved = await saveExperiment(tree, await headOf(tree));
			if (saved.problem) throw new Error(saveFailed);
		}),
		onError: () => console.error('실험 자동 저장에 실패했습니다. 권한과 작업 사본을 확인하세요.')
	});

	async function pause(tree: ManagedExperiment, pin?: PinnedExperiment) {
		watch.stop(tree.name);
		await ports.builds.pause(tree.name, pin);
	}

	async function track(tree: ManagedExperiment) {
		if (catchupActive(tree)) return pause(tree);
		await ports.builds.resume(tree.name);
		watch.track(tree);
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

	async function recover(tree: ManagedExperiment) {
		return catchupActive(tree) ? whilePaused(tree, () => recoverCatchup(tree)) : null;
	}

	async function start(live: WriterCheckout) {
		for (const tree of await owner.list(live)) {
			try {
				if (!await recover(tree)) await track(tree);
			} catch {
				// 한 실험의 기록을 읽지 못해도 다른 실험의 자동 저장은 복원한다.
				await pause(tree);
				console.error('실험 복구를 마치지 못해 해당 작업 사본의 감시를 중지했습니다.');
			}
		}
	}

	/** 일반 저장으로 따라잡기를 끝내지 않는다. 명시적인 save만 두 부모를 확정할 수 있다. */
	async function prepareLand(live: WriterCheckout, command: LandCommandJson) {
		const tree = await owner.byBranch(live, command.branch);
		if (!tree || 'message' in tree) return tree;
		if (tree.owner !== 'files') return { message: filesOnly };
		const { checkout } = command;
		if (checkout && checkout.repository !== commandRepositoryId(tree.commonDir)) return { message: filesOnly };
		const report = await recover(tree);
		if (report?.active || report?.problem) return { message: resolving };
		const before = await headOf(tree);
		if (checkout && before !== checkout.commit) return { message: moved };
		const saved = await saveExperiment(tree, before);
		return saved.problem ? { message: saveFailed } : { commit: saved.head };
	}

	async function status(tree: ManagedExperiment, report: CatchupReport | null, build: boolean) {
		const { name, root, branch, owner } = tree;
		const errors = build ? await ports.builds.errors(name).catch(() => ['작업 공간을 열지 못했습니다.']) : [];
		// 파일 편집자의 미저장 변경은 진단만 한다. 일반 복구로 인덱스나 파일을 덮지 않는다.
		const current = await (await openWriteTransaction(tree)).inspect();
		return reply({
			state: 'ready', branch, root, owner, commit: current.head, dirty: current.problem !== null,
			active: report?.active ?? false, unresolved: report?.unresolved ?? [], errors
		});
	}

	async function take(live: WriterCheckout, name: string) {
		const previous = await owner.byName(live, name);
		if (previous && !('message' in previous)) {
			const report = await recover(previous);
			if (report?.problem) return catchupResult(report);
		}
		const tree = await owner.take(live, name, 'files');
		if ('message' in tree) return reject('experiment', tree.message);
		await track(tree);
		const report = catchupActive(tree) ? await inspectCatchup(tree) : null;
		if (report?.problem) return catchupResult(report);
		return status(tree, report, false);
	}

	async function apply(live: WriterCheckout, command: ExperimentCommandJson): Promise<Response> {
		if (command.action === 'try') return take(live, command.name);
		const { checkout, branch } = command;
		if (checkout.repository !== commandRepositoryId(live.commonDir)) {
			return reject('repository', '작업 사본과 허브의 내용 저장소가 다릅니다.');
		}
		const tree = await owner.byName(live, branch);
		if (!tree || 'message' in tree || tree.branch !== branch || tree.owner !== 'files') return reject('owner', filesOnly);
		const report = await recover(tree);
		if (report?.problem) return catchupResult(report);
		const before = await headOf(tree);
		if (before !== checkout.commit) return reject('conflict', moved);
		if (command.action === 'status') return status(tree, report, true);
		if (report?.active) {
			if (command.action === 'abort') return catchupResult(await whilePaused(tree, () => abortCatchup(tree)));
			if (command.action === 'resolve') return catchupResult(await whilePaused(tree, () => resolveCatchup(tree, command)));
			if (command.action === 'save') return catchupResult(await whilePaused(tree, () => saveCatchup(tree)));
			return reject('active', resolving);
		}
		if (command.action === 'abort' || command.action === 'resolve') return reject('inactive', '진행 중인 따라잡기가 없습니다.');

		let commit = before;
		if (command.action !== 'scenes' && command.action !== 'themes') {
			const saved = await saveExperiment(tree, before);
			if (saved.problem) return reject(saved.problem, saveFailed);
			commit = saved.head;
		}
		if (command.action === 'save') return reply({ state: 'updated', commit, active: false, unresolved: [] });
		if (command.action === 'catchup') {
			const theirs = await headOf(live);
			const site = await bindCheckout(tree);
			return catchupResult(await whilePaused(tree, () => startCatchup(tree, commit, theirs), {
				root: tree.root, commit,
				valid: async () => {
					if ((await readHead(site)).text !== commit) return false;
					const record = readRecord(site);
					return record?.step === 'edit' && record.ours === commit && record.theirs === theirs;
				}
			}));
		}
		const input = command.action === 'shot'
			? { action: command.action, deck: command.deck, stop: command.stop }
			: { action: command.action };
		try {
			const result = await ports.authoring(commit, input);
			return reply(result, result.state === 'rejected' ? 422 : 200);
		} catch {
			return reply({ state: 'rejected', code: 'authoring', commit, message: '저장한 커밋을 열지 못했습니다.' }, 422);
		}
	}

	return { start, apply, prepareLand, byName: owner.byName, recover, pause, track, close: watch.close };
}
