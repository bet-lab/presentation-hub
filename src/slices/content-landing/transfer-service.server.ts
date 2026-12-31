/** 기기 전송 명령. 수동 동기화만 큐 밖에서 이미 접수된 회차에 합류하고 나머지는 같은 쓰기 큐에서 실행한다. */
import { readTransferCommand, type TransferCommandJson, type TransferCommandResponseJson } from './command-transfer.wire.ts';
import { localCommand } from './experiment-request.server.ts';
import type { createExperimentService } from './experiment-service.server.ts';
import { listShared, shareExperiment, type SyncMedia } from './sync-flow.server.ts';
import type { SyncSchedule, SyncSchedulePorts } from './sync-schedule.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { responseHeaders } from './write-request.server.ts';

export type SyncOptions = Omit<SyncSchedulePorts, 'enabled' | 'run' | 'reach' | 'initial' | 'changedTips'> & {
	remote: string | null; media: SyncMedia; revision?: string | null;
};

const reply = (body: TransferCommandResponseJson, status = 200) =>
	Response.json(body, { status, headers: responseHeaders() });
const reject = (code: string, message: string, status = 409) => reply({ state: 'rejected', code, message }, status);
export const transferBlocked = () => reject('blocked', '라이브 쓰기와 복구 상태를 먼저 확인하세요.');
export const transferDisabled = () => reject('read-only', '이 허브에서는 전송할 수 없습니다.', 403);
export const transferUnknown = () => reply({
	state: 'unknown', code: 'recovery-needed', message: '전송 결과를 확인하지 못했습니다. 작업 사본과 동기화 상태를 확인하세요.'
}, 503);

/** 판과 본문을 큐에 들어가기 전에 검사한다. 계획 문자열을 JSON 안에서 이스케이프하는 크기까지 허용한다. */
export async function transferRequest(request: Request, localOrigin: string | undefined, schedule: SyncSchedule) {
	const input = await localCommand(request, localOrigin, readTransferCommand, 2 * 1024 * 1024 + 8192);
	if (input instanceof Response || input.action !== 'sync') return input;
	const report = await schedule.manual();
	if (!report) return transferBlocked();
	// 기존 CLI는 정해진 칸 외에는 거절한다. 덱 진단은 브라우저 상태 조회에서만 내보낸다.
	const command = { ...report };
	delete command.checks;
	return reply({ state: 'sync', report: command });
}

/** 공유는 직접 만든 브랜치를 허용하지 않는다. 인수한 작업 사본이 보낸 저장 전 커밋을 대조한 뒤 새 커밋만 보낸다. */
export async function transferInTurn(
	live: WriterCheckout, command: Exclude<TransferCommandJson, { action: 'sync' }>,
	options: SyncOptions | undefined, experiments: ReturnType<typeof createExperimentService> | undefined
) {
	const target = { live, remote: options?.remote ?? null };
	if (command.action === 'shared') return reply({ state: 'shared', experiments: await listShared(target) });
	if (!experiments) return transferDisabled();
	if (command.action === 'share') {
		if (!options?.remote) return reply({ state: 'share', report: {
			state: 'disabled', stage: 'disabled', problem: null, retry: 'none', head: null, remote: null, experiment: null
		} });
		const saved = await experiments.prepareLand(live, command);
		if (!saved || 'message' in saved) return reject('experiment', saved?.message ?? '허브가 관리하는 작업 사본만 공유할 수 있습니다.');
		const tip = { name: command.branch, commit: saved.commit };
		return reply({ state: 'share', report: await shareExperiment(target, tip, options.media) });
	}
	try {
		return reply(await experiments.media(live, command));
	} catch {
		if (command.action === 'media-finish') return transferUnknown();
		return reject('media', '실험의 편집 권한과 매체 목록, 작업 사본의 변경을 확인하세요.');
	}
}
