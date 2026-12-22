/** 중단된 따라잡기를 다시 읽는다. 모르는 차이가 하나라도 있으면 파일 교체를 시작하지 않는다. */
import { gitText, moveBranch } from '../../platform/git.server.ts';
import { overlay } from './catchup-merge.server.ts';
import {
	externalEdit, knownIndex, plan, readRecord, replaceRecord, report, same, snapshot, unchanged, type Plan, type Snapshot
} from './catchup-state.server.ts';
import type { CatchupRecord, CatchupReport } from './catchup.wire.ts';
import { readHead, type Checkout } from './checkout.server.ts';
import { confirmExperiment } from './experiment-owner.server.ts';
import { rebuildIndex } from './index-lock.server.ts';
import { advances, blob, difference, readIndex, treeOf, type Tree } from './objects.server.ts';
import type { WriteProgress } from './recovery.server.ts';
import { pendingRestore, replaceBatch, resumeRestore, type Replacement } from './restore-batch.server.ts';
import { compareDisk } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';
import { recheckWriter } from './writer-guard.server.ts';

/** 저장할 커밋은 앞당기기이거나 처음 두 부모로 만든 커밋이고, 결과 트리까지 같아야 한다. */
async function destination(site: Checkout, record: CatchupRecord, result: Tree): Promise<ObjectName | null> {
	if (typeof record.step !== 'object' || !('commit' in record.step)) return null;
	const to = ObjectName.parse(record.step.commit, site.format);
	const from = ObjectName.parse(record.ours, site.format);
	if (!from || !to || !await advances(site, from, to)) return null;
	if (record.items.length || to.text !== record.theirs) {
		const parents = await gitText(site.root, ['show', '--no-patch', '--format=%P', to.text]);
		if (parents !== record.ours + ' ' + record.theirs) return null;
	}
	return difference(result, await treeOf(site, to)).length ? null : to;
}

/** 원래 차이와 관련된 경로만 허용한다. 한 항목을 푸는 동안에는 다른 충돌도 편집할 수 있다. */
function transition(record: CatchupRecord, view: Plan) {
	const { step } = record;
	if (typeof step === 'object' && 'abort' in step) {
		return { from: overlay(view.result, step.abort), to: view.before, leave: new Set<string>() };
	}
	if (typeof step === 'object' && 'resolve' in step) {
		const leave = new Set(view.conflicts);
		for (const file of step.before) leave.delete(file.path);
		return { from: overlay(view.result, step.before), to: view.result, leave };
	}
	// 확정 저장은 파일을 쓰지 않는다. 커밋의 원문이 이미 작업 사본에 있다.
	const saved = typeof step === 'object' && 'commit' in step && record.items.length;
	return { from: saved ? view.result : view.before, to: view.result, leave: new Set<string>() };
}

/** 작업 사본 전체를 두 끝과 비교한 후 아직 끝 상태가 아닌 파일만 바꾼다. */
async function align(
	site: Checkout, head: ObjectName, record: CatchupRecord, view: Plan, moved: boolean, progress?: WriteProgress
): Promise<Snapshot | null> {
	const { from, to, leave } = transition(record, view);
	const raw = JSON.stringify(record);
	if (pendingRestore(site)) {
		// 교체 도중 비어 있거나 두 이름으로 남은 파일은 이 단계의 원문 묶음으로만 복구한다.
		const scope = new Set(difference(from, to).filter((path) => !leave.has(path)));
		await recheckWriter(site);
		if (!await knownIndex(site, view, moved)) return null;
		const disk = await compareDisk(site, to, from);
		if (!disk || !await unchanged(site, head, record)) return null;
		confirmExperiment(site);
		const unknown = disk.unknown.filter((path) => !leave.has(path.text));
		if (!resumeRestore(site, head.text, raw, to, unknown, scope)) return null;
	}
	const disk = await snapshot(site, view, to, moved);
	if (!disk) return null;
	const pending: Replacement[] = [];
	for (const change of disk.changes) {
		if (leave.has(change.path)) continue;
		if (!same(from.get(change.path), disk.tree.get(change.path))) return null;
		const file = to.get(change.path);
		const target = file ? { bytes: await blob(site, file), mode: file.mode } : null;
		pending.push({ change, target });
	}
	let end: Snapshot | null = null;
	const verify = async (completed: boolean) => {
		await recheckWriter(site);
		const current = await snapshot(site, view, to, moved);
		if (!current || !await unchanged(site, head, record)) return false;
		confirmExperiment(site);
		if (!completed) return !difference(disk.tree, current.tree).length;
		if (current.changes.some((file) => !leave.has(file.path))) return false;
		end = current;
		return true;
	};
	if (!pending.length) return await verify(true) ? end : null;
	const afterFile = async (path: string) => {
		await progress?.('file', path);
		if (!await unchanged(site, head, record)) throw new Error('따라잡기 기록이 달라졌습니다.');
		confirmExperiment(site);
	};
	if (!await replaceBatch(site, head.text, raw, to, pending, verify, afterFile)) return null;
	return end;
}

/** 파일은 끝 커밋과 일치한다. 제삼의 인덱스를 보존하고, 전체 일치를 확인한 뒤에만 기록을 지운다. */
async function finishCommit(
	site: Checkout, head: ObjectName, record: CatchupRecord, view: Plan, progress?: WriteProgress
): Promise<CatchupReport> {
	if (!await align(site, head, record, view, true, progress)) return report(head, record, 'external');
	const rebuilt = await rebuildIndex(site, head, async () => {
		if (!await knownIndex(site, view, true) || !await unchanged(site, head, record)) return false;
		confirmExperiment(site);
		return true;
	});
	if (!rebuilt) return report(head, record, await unchanged(site, head, record) ? 'external' : 'conflict');
	await progress?.('index');
	await recheckWriter(site);
	const index = await readIndex(site);
	const disk = await snapshot(site, view, view.result, true);
	if (!index || difference(index, view.result).length || !disk || disk.changes.length) return report(head, record, 'external');
	if (!await unchanged(site, head, record) || !replaceRecord(site, record, null)) return report(head, record, 'conflict');
	await progress?.('cleared');
	return report(head, null);
}

/** 전진 직전에 한 번 더 파일과 기록을 비교한다. 응답이 사라져도 확인한 끝 커밋만 마무리한다. */
async function advance(
	site: Checkout, head: ObjectName, record: CatchupRecord, view: Plan, to: ObjectName, progress?: WriteProgress
): Promise<CatchupReport> {
	await recheckWriter(site);
	const disk = await snapshot(site, view, record.items.length ? view.result : view.before);
	if (!disk || disk.changes.length) return report(head, record, 'external');
	if (!await unchanged(site, head, record)) return report(await readHead(site), record, 'conflict');
	confirmExperiment(site);
	try {
		await moveBranch(site.root, site.ref, head.text, to.text);
	} catch (error) {
		const now = await readHead(site);
		if (now.text === head.text) throw error;
		if (now.text !== to.text) return report(now, record, 'conflict');
	}
	await progress?.('moved');
	return finishCommit(site, to, record, view, progress);
}

/**
 * 새 요청에서 방금 쓴 기록일 때만 브랜치를 옮긴다. 재시작 때 브랜치가 출발점이면 편집 상태로 돌린다.
 * 브랜치가 이미 끝에 있으면 중간에 끊긴 파일·인덱스를 마저 맞춘다.
 */
export async function resume(
	site: Checkout, head: ObjectName, record: CatchupRecord, view: Plan, progress?: WriteProgress, fresh = false
): Promise<CatchupReport> {
	const { step } = record;
	if (pendingRestore(site) && (step === 'edit' || (typeof step === 'object' && 'commit' in step && head.text === record.ours))) {
		return report(head, record, 'journal');
	}
	if (typeof step === 'object' && 'commit' in step) {
		const to = await destination(site, record, view.result);
		if (!to) return report(head, record, 'journal');
		if (head.text === to.text) return finishCommit(site, head, record, view, progress);
		if (head.text !== record.ours) return report(head, record, 'journal');
		if (fresh) return advance(site, head, record, view, to, progress);
		const prior: CatchupRecord | null = record.items.length ? { ...record, step: 'edit' } : null;
		await recheckWriter(site);
		const disk = await snapshot(site, view, prior ? view.result : view.before);
		if (!disk || (prior ? await externalEdit(site, view, disk) : disk.changes.length)) return report(head, record, 'external');
		if (!await unchanged(site, head, record) || !replaceRecord(site, record, prior)) return report(head, record, 'conflict');
		return report(head, prior, null, disk.tree);
	}
	if (head.text !== record.ours) return report(head, record, 'journal');
	if (step === 'edit') return inspect(site, head, record, view);
	const end = await align(site, head, record, view, false, progress);
	if (!end) return report(head, record, 'external');
	const next: CatchupRecord | null = typeof step === 'object' && 'abort' in step ? null : { ...record, step: 'edit' };
	if (!replaceRecord(site, record, next)) return report(head, record, 'conflict');
	if (!next) await progress?.('cleared');
	return report(head, next, null, end.tree);
}

/** 현재 파일의 수정은 그 항목을 다시 미확정으로 보이게 한다. 조회 중에는 기록이나 인덱스도 바꾸지 않는다. */
export async function inspect(
	site: Checkout, head: ObjectName, record: CatchupRecord, view: Plan
): Promise<CatchupReport> {
	if (pendingRestore(site) || head.text !== record.ours || record.step !== 'edit') return report(head, record, 'journal');
	const disk = await snapshot(site, view, view.result);
	if (!disk || await externalEdit(site, view, disk)) return report(head, record, 'external');
	if (!await unchanged(site, head, record)) return report(head, record, 'conflict');
	return report(head, record, null, disk.tree);
}

/** 시작 직전의 명시적인 쓰기와 충돌 중 결정을 같은 기록 교체 절차로 처리한다. */
export async function beginStep(
	site: Checkout, head: ObjectName, prior: CatchupRecord | null, next: CatchupRecord, progress?: WriteProgress
): Promise<CatchupReport> {
	const view = await plan(site, next);
	if (!view) return report(head, prior, 'invalid');
	await progress?.('candidate');
	await recheckWriter(site);
	const { from, leave } = transition(next, view);
	const disk = await snapshot(site, view, from);
	if (!disk || disk.changes.some(({ path }) => !leave.has(path))) return report(head, prior, 'external');
	if (!await unchanged(site, head, prior) || !replaceRecord(site, prior, next)) {
		return report(await readHead(site), readRecord(site), 'conflict');
	}
	await progress?.('recorded');
	return resume(site, head, next, view, progress, true);
}
