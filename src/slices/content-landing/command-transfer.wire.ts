/** 같은 기기의 동기화·공유·매체 명령. 원격 이름, 주소와 작업 폴더는 서버가 고른다. */
import * as v from 'valibot';

export const HUB_TRANSFER_PATH = '/api/hub/transfer';

const Text = v.pipe(v.string(), v.nonEmpty());
const Oid = v.pipe(Text, v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/), v.check((id) => !/^0+$/.test(id)));
const Name = v.pipe(Text, v.maxLength(64), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), v.check((name) => name !== 'main'));
const Here = {
	branch: Name,
	checkout: v.strictObject({ repository: v.pipe(Text, v.regex(/^[0-9a-f]{64}$/)), commit: Oid })
};
const Media = { ...Here, token: v.pipe(Text, v.regex(/^[0-9a-f]{32}$/)) };
// 안쪽의 파일 목록과 해시는 매체 작업 기록을 쓰기 전에 검증한다.
const Plan = v.pipe(Text, v.maxBytes(1024 * 1024));
const Command = v.variant('action', [
	v.strictObject({ action: v.literal('sync') }),
	v.strictObject({ action: v.literal('shared') }),
	v.strictObject({ action: v.literal('share'), ...Here }),
	v.strictObject({ action: v.literal('media-begin'), ...Media }),
	v.strictObject({ action: v.literal('media-plan'), ...Media, plan: Plan }),
	v.strictObject({ action: v.literal('media-finish'), ...Media }),
	v.strictObject({ action: v.literal('media-cancel'), ...Media })
]);

// 동기화의 검사 진단은 최종본과 테마의 식별자만 받는다. Git의 원문 오류와 경로를 전하지 않는다.
export const FinalTheme = v.strictObject({
	id: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/)),
	theme: v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/))
});
const Report = v.strictObject({
	finalTheme: v.optional(FinalTheme),
	state: v.picklist(['disabled', 'synced', 'stopped', 'unpublished']),
	stage: v.picklist(['disabled', 'fetch', 'download', 'land', 'conflict', 'upload', 'push', 'share', 'open', 'delete', 'done']),
	problem: v.nullable(v.picklist([
		'external', 'journal', 'conflict', 'invalid', 'branch', 'unrelated', 'merge', 'validation', 'prepare', 'apply', 'recovery',
		'fetch', 'metadata', 'requests', 'offline', 'absent', 'oversize', 'transfer', 'experiment', 'changed', 'push', 'unknown', 'ahead'
	])),
	retry: v.picklist(['none', 'next', 'manual', 'land', 'recover']),
	head: v.nullable(Oid), remote: v.nullable(Oid), experiment: v.nullable(Name)
});
const Shared = v.pipe(
	v.array(v.strictObject({ name: Name, commit: Oid })),
	v.check((items) => new Set(items.map((item) => item.name)).size === items.length)
);
const Response = v.variant('state', [
	v.strictObject({ state: v.literal('sync'), report: Report }),
	v.strictObject({ state: v.literal('share'), report: Report }),
	v.strictObject({ state: v.literal('shared'), experiments: Shared }),
	v.strictObject({ state: v.literal('media-ready') }),
	v.strictObject({ state: v.literal('media-saved'), commit: Oid }),
	v.strictObject({ state: v.literal('rejected'), code: Text, message: Text }),
	v.strictObject({ state: v.literal('unknown'), code: Text, message: Text })
]);
export type TransferCommandJson = v.InferOutput<typeof Command>;
export type TransferCommandResponseJson = v.InferOutput<typeof Response>;
export type TransferReportJson = v.InferOutput<typeof Report>;

export function readTransferCommand(value: unknown): TransferCommandJson | null {
	const parsed = v.safeParse(Command, value);
	return parsed.success ? parsed.output : null;
}

function consistent(action: 'sync' | 'share', report: TransferReportJson): boolean {
	const { state, stage, problem, retry, head, remote, experiment } = report;
	if (head && remote && head.length !== remote.length) return false;
	if (report.finalTheme && (action !== 'sync' || stage !== 'land' || problem !== 'validation')) return false;
	if (state === 'disabled') {
		return stage === 'disabled' && problem === null && retry === 'none' && !head && !remote && !experiment;
	}
	if (state === 'synced') {
		return stage === 'done' && problem === null && retry === 'none' && head !== null && head === remote &&
			(action === 'share' ? experiment !== null : experiment === null);
	}
	if (!problem || retry === 'none' || stage === 'disabled' || stage === 'done') return false;
	if ((state === 'unpublished') !== (stage === 'upload' || stage === 'push')) return false;
	if (action === 'share') return (stage === 'share' || state === 'unpublished') && retry === 'manual';
	if (stage === 'share' || stage === 'open' || stage === 'delete') return false;
	if (retry === 'land') return stage === 'conflict' && problem === 'merge' && experiment !== null;
	return experiment === null;
}

export function readTransferCommandResponse(value: unknown): TransferCommandResponseJson | null {
	const parsed = v.safeParse(Response, value);
	if (!parsed.success) return null;
	const result = parsed.output;
	return 'report' in result && !consistent(result.state, result.report) ? null : result;
}
