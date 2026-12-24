/** 끊긴 실험 쓰기를 시작할 때는 모두, 그 뒤에는 기록이 남은 것만 다시 마무리한다. */
import { catchupRecorded } from './catchup-state.server.ts';
import type { CatchupReport } from './catchup.wire.ts';
import { dropPending } from './drop-journal.server.ts';
import { mediaPending } from './experiment-media-files.server.ts';
import type { ManagedExperiment } from './experiment-owner.server.ts';
import { indexLocked } from './index-lock.server.ts';
import type { RecoveryResult } from './recovery-schedule.server.ts';
import { openWriteTransaction } from './transaction.server.ts';
import { leftoverRecords } from './write-blocks.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

type Ports = {
	list(live: WriterCheckout): Promise<ManagedExperiment[]>;
	pause(tree: ManagedExperiment): Promise<void>;
	track(tree: ManagedExperiment): Promise<void>;
	recover(tree: ManagedExperiment): Promise<CatchupReport | null>;
};

export function createExperimentRecovery(ports: Ports) {
	/**
	 * 파일 사본은 작업자의 변경을 그대로 둔다. 허브가 파일을 쓰다가 끊긴 실험만 일반 복구한다. 외부 편집만 남았으면 기록은 다 거둔 것이다.
	 * 처음부터 기록 없이 외부 편집이 있던 실험과 똑같이 연다.
	 */
	async function recoverWrite(tree: ManagedExperiment) {
		if (tree.owner !== 'hub' || mediaPending(tree) || catchupRecorded(tree)) return null;
		const tx = await openWriteTransaction(tree);
		if ((await tx.inspect()).problem !== 'journal') return null;
		const { problem } = await tx.recover();
		return problem === 'external' ? null : problem;
	}

	async function start(live: WriterCheckout) {
		for (const tree of await ports.list(live)) {
			try {
				if (dropPending(live, tree.name) || await recoverWrite(tree)) {
					await ports.pause(tree);
					continue;
				}
				if (mediaPending(tree) || !await ports.recover(tree)) await ports.track(tree);
			} catch {
				// 한 실험의 기록을 읽지 못해도 다른 실험의 자동 저장은 복원한다.
				await ports.pause(tree);
				console.error('실험 복구를 마치지 못해 해당 작업 사본의 감시를 중지했습니다.');
			}
		}
	}

	/** 도는 중에는 마치지 못해도 감시와 빌드를 새로 멈추지 않는다. 마쳤으면 시작 때 멈춘 감시도 다시 연다. */
	async function retryOne(tree: ManagedExperiment): Promise<RecoveryResult | null> {
		try {
			const problem = await recoverWrite(tree) ?? (await ports.recover(tree))?.problem;
			if (!leftoverRecords(tree.gitDir).length) {
				await ports.track(tree);
				return null;
			}
			return problem === 'conflict' || indexLocked(tree) ? 'retry' : 'person';
		} catch {
			return 'retry';
		}
	}

	async function retry(live: WriterCheckout): Promise<RecoveryResult | null> {
		let result: RecoveryResult | null = null;
		for (const tree of await ports.list(live)) {
			if (dropPending(live, tree.name) || !leftoverRecords(tree.gitDir).length) continue;
			const next = await retryOne(tree);
			if (next && result !== 'retry') result = next;
		}
		return result;
	}

	return { start, retry };
}
