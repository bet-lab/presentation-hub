/** CLI와 쓰기 큐의 경계. 경로나 커밋을 요청에서 뽑아 서버의 작업 폴더로 사용하지 않는다. */
import { preparingWrite } from '../../platform/write-queue.server.ts';
import { commandRepositoryId } from './command-checkout.server.ts';
import {
	HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER, readLandCommand,
	type LandCommandJson, type LandCommandResponseJson
} from './command.wire.ts';
import { branchInput, resumeLand, withPreparedLand, type LandInput, type PreparedLand, type LandPorts, type LandReport } from './land.server.ts';
import type { RecoveryResult } from './recovery-schedule.server.ts';
import type { WriteTransaction } from './transaction.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { decode, jsonHeaders, limitedBody, responseHeaders } from './write-request.server.ts';
import { fieldCount } from './write-request.wire.ts';

/** 관리 작업 사본이면 저장 전 tip을 확인하고 남은 변경을 저장한다. 직접 만든 실험은 null을 돌려준다. */
export type PrepareLand = (command: LandCommandJson) => Promise<null | { commit: string } | { message: string }>;
export type LandingPorts<C extends { commit: string }> = Omit<LandPorts<C>, 'tx'> & {
	prepareLand?: PrepareLand;
};

export const commandVersion = () => Response.json({ version: HUB_COMMAND_VERSION }, { headers: responseHeaders() });

const reply = (status: number, body: LandCommandResponseJson) => Response.json(body, { status, headers: responseHeaders() });
const reject = (status: number, code: string, message: string) => reply(status, { state: 'rejected', code, message });
export const landDisabled = (message = '이 허브에서는 라이브에 쓸 수 없습니다.') => reject(403, 'read-only', message);
export const landUnknown = () => reply(503, {
	state: 'unknown', code: 'recovery-needed', message: '라이브 HEAD와 복구 상태를 확인하세요.'
});

/** 판과 출처를 본 뒤에만 한도가 있는 본문을 읽는다. 본문을 기다리는 동안 쓰기 큐를 차지하지 않는다. */
export async function landRequest(request: Request, localOrigin?: string): Promise<LandCommandJson | Response> {
	if (request.method !== 'POST') return reject(405, 'method', 'POST 요청이 필요합니다.');
	if (request.headers.get(HUB_COMMAND_VERSION_HEADER) !== HUB_COMMAND_VERSION) {
		return reject(409, 'version-mismatch', 'CLI와 서버를 같은 판으로 갱신하세요.');
	}
	const problem = jsonHeaders(request, localOrigin);
	if (problem?.status === 403) return reject(403, 'origin', '허브와 같은 출처에서만 반영할 수 있습니다.');
	if (problem) return reject(415, 'content-type', 'UTF-8 JSON이 필요합니다.');
	const bytes = await limitedBody(request, 8192);
	if (bytes instanceof Response) return reject(bytes.status, 'body', '요청 본문의 크기와 형식을 확인하세요.');
	const text = decode(bytes);
	if (text !== null) {
		try {
			const command = readLandCommand(JSON.parse(text));
			if (command && fieldCount(text) === (command.checkout ? 4 : 1) + (command.confirmMissing ? 1 : 0)) return command;
		} catch {
			// 읽을 수 없는 요청도 아래에서 같은 형식으로 거절한다.
		}
	}
	return reject(400, 'invalid-command', '실험 브랜치와 작업 사본 정보를 확인하세요.');
}

/** 응답 한 번에 이름을 적는 파일 수의 한도. */
const NAMED_FILES = 20;

/** 합칠 수 없는 파일과 까닭이다. 어긋나게 합쳐진 덱은 Git에서 충돌로 보이지 않으므로 먼저 적고, 직접 합치는 사람에게 그것까지 알린다. */
function conflictLines({ paths, strays }: NonNullable<LandReport['conflicts']>, managed: boolean): string[] {
	const silent = strays.map(({ path, segments }) => path + ' · ' + (segments.length
		? '구간 ' + segments.join(', ') + ' · 줄로 합치면 고친 것이 다른 버전이나 다른 구간에 들어갑니다.'
		: '줄로 합치면 고친 것이 제자리에 있는지 확인할 수 없습니다.'));
	const all = [...silent, ...paths.filter((path) => strays.every((row) => row.path !== path))];
	return [
		...all.slice(0, NAMED_FILES), ...(all.length > NAMED_FILES ? [`외 ${all.length - NAMED_FILES}개`] : []),
		...(strays.length && !managed
			? ['까닭을 적은 덱에서는 git merge가 그 자리를 충돌로 표시하지 않습니다. 합친 뒤 고친 것이 제 버전과 제 구간에 있는지 보고 옮기세요.'] : [])
	];
}

/** 경고는 쓰기 전의 409다. 명시적으로 다시 요청해야 반영할 수 있다. */
function result(report: LandReport, managed: boolean): Response {
	const { problem, expected, head, kept, unkept } = report;
	switch (problem) {
		case null: return reply(200, expected === head ? { state: 'unchanged', head } : {
			state: 'landed', head, ...(kept?.length && { kept }), ...(unkept?.length && { unkept })
		});
		case 'warning': return report.warning ? reply(409, { state: 'warning', ...report.warning }) : landUnknown();
		case 'recovery': return landUnknown();
		case 'branch': return reject(404, problem, '허브에서 실험 브랜치를 찾을 수 없습니다.');
		case 'merge': return reject(409, 'conflict', [
			managed ? '실험에서 hub catchup으로 충돌을 푼 뒤 다시 반영하세요.' : '직접 만든 작업 사본에서 main과의 충돌을 푼 뒤 다시 반영하세요.',
			...(report.conflicts ? conflictLines(report.conflicts, managed) : [])
		].join('\n'));
		case 'unrelated': return reject(409, problem, '실험과 라이브의 공통 커밋이 없습니다.');
		case 'validation': return reject(422, problem, [
			'실험을 합친 내용이 검사를 통과하지 못했습니다.', ...(report.issues ?? [])
		].join('\n'));
		case 'prepare': return reject(409, problem, report.interruption ?? '검사한 세대를 게시할 준비를 마치지 못했습니다.');
		case 'apply': return reject(409, problem, '라이브에 적용하지 못했습니다. 현재 커밋을 확인하세요.');
		case 'external': return reject(409, problem, head === report.commit
			? '라이브 커밋은 이동했지만 게시 전에 파일이 다시 바뀌었습니다. 변경을 검토하세요.'
			: '라이브의 외부 변경을 먼저 검토하세요.');
		case 'journal': return reject(409, problem, '라이브의 중단 기록을 먼저 확인하세요.');
		case 'conflict': return reject(409, problem, '실험이나 라이브의 커밋이 바뀌었습니다. 최신 내용을 확인하세요.');
		case 'invalid':
			console.warn('[content-landing] validation failed: commit');
			return reject(422, problem, '반영할 커밋을 확인할 수 없습니다.');
	}
}

/** 같은 프로세스 안에서는 보관한 보고서로만 재개한다. 큐 안에서 허가와 기존 핸들을 다시 확인한 뒤 호출한다. */
export function createLanding<C extends { commit: string }>(
	ports?: LandingPorts<C>, landed?: (branch: string, head: string) => void
) {
	let pending: { report: LandReport; branch?: string } | undefined;

	/** 원격에서 받은 커밋의 미완 게시도 다음 쓰기 전에 같은 복구 절차를 거친다. */
	const interruptedLand = (report: LandReport, branch?: string) => { pending = { report, branch }; };

	/** 마쳤으면 null이다. 옮긴 브랜치에서 아직 적용할 수 없으면 후보를 다시 빌드하지 않는다. */
	const resume = async (tx: WriteTransaction): Promise<RecoveryResult | null> => {
		const interrupted = pending;
		if (!interrupted) return null;
		if (!ports) return 'person';
		const left = (await tx.inspect()).head === interrupted.report.expected ? null : await tx.prepareRecovery();
		if (left) return left;
		const report = await resumeLand(interrupted.report, { ...ports, tx });
		if (report.problem === 'recovery') return 'retry';
		if (interrupted.branch && report.problem === null) landed?.(interrupted.branch, report.head);
		pending = undefined;
		return null;
	};

	/** 관리 사본의 남은 편집은 첫 차례에서만 저장한다. 직접 만든 브랜치가 움직여도 처음 고른 커밋만 반영한다. */
	const apply = async (
		command: LandCommandJson, writer: WriterCheckout, tx: WriteTransaction, turn?: LandTurn,
		prepareLand = ports?.prepareLand, expected?: string
	): Promise<Response | BranchPlan> => {
		if (!ports) return landDisabled();
		const { branch, checkout } = command;
		if (checkout && commandRepositoryId(writer.commonDir) !== checkout.repository) {
			return reject(409, 'repository', '작업 사본과 허브의 내용 저장소가 다릅니다.');
		}
		if (!turn) {
			const saved = await prepareLand?.(command);
			if (saved && 'message' in saved) return reject(409, 'experiment', saved.message);
			const input = await branchInput({ root: writer.root, branch, checkout: saved ?? checkout, expected, confirmMissing: command.confirmMissing }, tx);
			return 'problem' in input ? result(input, !!saved) : { ...input, managed: !!saved };
		}
		const { managed } = turn.input;
		const live = await tx.recover();
		const input = { ...turn.input, expected: live.head };
		if (live.problem || expected !== undefined && expected !== live.head) {
			return result({ ...live, expected: live.head, source: input.source, commit: null, problem: live.problem ?? 'conflict' }, managed);
		}
		if (turn.plan && turn.plan.expected !== live.head) return input;
		const report = turn.plan ? await turn.plan.apply(tx) : await withPreparedLand(input, ports, (plan) => plan.apply(tx));
		if (report.problem === 'recovery') interruptedLand(report, branch);
		if (report.problem === null && report.head !== report.expected) landed?.(branch, report.head);
		return result(report, managed);
	};

	/** 매번 새 쓰기 차례에서 허가와 입력을 다시 본다. 화면에서 보낸 태그가 낡았으면 그 차례가 거절한다. */
	async function run(start: (turn?: LandTurn) => Promise<Response | BranchPlan>): Promise<Response> {
		let next = await start();
		for (let attempt = 0; !(next instanceof Response); attempt++) {
			if (!ports) return landDisabled();
			const input: BranchPlan = next;
			const blocked = attempt < 2 && await input.beforeCheck?.();
			if (blocked) return blocked;
			next = attempt < 2
				? await withPreparedLand(input, ports, (plan) => start({ input, plan }))
				: await start({ input });
		}
		return next;
	}

	return { apply, run: (start: Parameters<typeof run>[0]) => preparingWrite(() => run(start)), resume, interruptedLand, interrupted: () => !!pending };
}

export type BranchPlan = LandInput & { managed: boolean; reviewedLive?: string; beforeCheck?: () => Promise<Response | null> };
export type LandTurn = { input: BranchPlan; plan?: PreparedLand };
