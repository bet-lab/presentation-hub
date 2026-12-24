/** 중단된 따라잡기를 다시 읽는다. 모르는 차이가 하나라도 있으면 파일 교체를 시작하지 않는다. */
import { gitText, moveBranch } from '../../platform/git.server.ts';
import { overlay } from './catchup-merge.server.ts';
import {
	editedOutside, knownIndex, plan, readRecord, replaceRecord, report, same, snapshot, unchanged, type Plan, type Snapshot
} from './catchup-state.server.ts';
import type { CatchupRecord, CatchupReport, StoppedFile } from './catchup.wire.ts';
import { readHead, type Checkout } from './checkout.server.ts';
import { confirmExperiment } from './experiment-owner.server.ts';
import { exposedFiles } from './ignore-rules.server.ts';
import { rebuildIndex, stagedNotice } from './index-lock.server.ts';
import { advances, blob, difference, readIndex, treeOf, type Tree } from './objects.server.ts';
import type { WriteProgress } from './recovery.server.ts';
import { pendingRestore, replaceBatch, resumeRestore, type Replacement } from './restore-batch.server.ts';
import { compareDisk } from './worktree.server.ts';
import { ObjectName, type WritePath } from './write.values.ts';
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

/**
 * 한 단계가 파일을 옮기는 두 끝이다. only 밖의 파일은 사용자의 것이라 읽지도 바꾸지도 않고, leave는 읽기만 한다.
 * undo는 사용자가 파일을 원래 내용으로 되돌려야 이어지는 단계다.
 */
export type Ends = {
	from: Tree; to: Tree; only?: (path: string) => boolean; leave?: (path: string) => boolean; undo?: boolean;
};

/** 충돌을 푸는 중에는 충돌 항목만 살핀다. 그 밖의 편집은 해결 저장에 담거나 제자리에 둔다. */
export const editing = (view: Plan): Ends => ({ from: view.result, to: view.result, only: (path) => view.conflicts.has(path) });

/** 원래 차이와 관련된 경로만 바꾼다. 한 항목을 푸는 동안에는 다른 충돌도 편집할 수 있다. */
function transition(record: CatchupRecord, view: Plan): Ends {
	const { step } = record;
	if (typeof step === 'object' && 'abort' in step) {
		const touched = new Set([...step.abort, ...record.changes].map((file) => file.path));
		return { from: overlay(view.result, step.abort), to: view.before, only: (path) => touched.has(path) };
	}
	if (typeof step === 'object' && 'resolve' in step) {
		const chosen = new Set(step.before.map((file) => file.path));
		return { ...editing(view), from: overlay(view.result, step.before), leave: (path) => !chosen.has(path) };
	}
	// 해결 저장은 파일을 쓰지 않는다. 커밋의 원문이 이미 작업 사본에 있다.
	if (record.items.length && step !== 'begin') return editing(view);
	const ends = { from: view.before, to: view.result, undo: true };
	return step === 'begin' ? { ...ends, only: (path) => view.touched.has(path) } : ends;
}

/** 멈춘 까닭을 사용자가 풀 수 있게 스테이징, 읽지 못한 파일, 달라진 파일, 드러날 무시 파일로 나눈다. 아무것도 바꾸지 않는다. */
export async function stopped(
	site: Checkout, head: ObjectName, record: CatchupRecord | null, view: Plan, { from, to, only, leave, undo }: Ends, moved = false
): Promise<CatchupReport> {
	const external = report(head, record, 'external');
	if (!await knownIndex(site, view, moved)) return { ...external, staged: true };
	// 양 끝에 없는 이름도 병합에 쓰인 것이면 무시 규칙과 관계없이 살핀다.
	const rest = [...view.scope].filter(([path]) => !from.has(path) && !to.has(path));
	const disk = await compareDisk(site, to, new Map([...rest, ...from]), only);
	const names = (paths: WritePath[] = []) => paths.map((path) => path.text).filter((path) => !leave?.(path));
	const unsafe = names(disk?.unsafe);
	if (unsafe.length) return moveAway(external, unsafe);
	const unknown = undo ? names(disk?.unknown) : [];
	if (unknown.length) return { ...external, paths: unknown.map((path) => ({ path, oid: to.get(path)?.oid ?? null })) };
	const exposed = await exposedFiles(site, from, to, difference(from, to));
	return exposed?.length ? { ...external, problem: 'ignored', paths: exposed.map((path) => ({ path, oid: null })) } : external;
}

/** 허브가 읽거나 덮을 수 없는 파일이다. 작업 사본 밖으로 옮기면 같은 명령이 이어진다. */
export function moveAway(external: CatchupReport, paths: string[]): CatchupReport {
	return { ...external, problem: 'external', move: true, paths: paths.map((path) => ({ path, oid: null })) };
}

/** 목록이 길어도 앞의 몇 개로 어느 폴더인지 알 수 있다. */
const listed = (files: StoppedFile[]) => files.slice(0, 5).map(({ path, oid }) =>
	oid ? path + ' (원래 내용: git cat-file blob ' + oid + ')' : path).join(', ') +
	(files.length > 5 ? ' 외 ' + (files.length - 5) + '개' : '');

/** 멈춘 까닭과 그대로 따라 하면 풀리는 방법을 알린다. */
export function stopNotice({ problem, staged, move, unresolved, paths = [] }: CatchupReport): string {
	if (staged) return stagedNotice;
	if (problem === 'ignored') {
		return '이 명령을 마치면 무시 규칙(.gitignore)이 바뀌어, 지금 무시하는 파일이 저장 대상이 됩니다. 그래서 멈췄고 파일은 그대로 있습니다. ' +
			(paths.length ? '다음 파일을 작업 사본 밖으로 옮기고 다시 실행하세요: ' + listed(paths) :
				'무시하는 파일을 확인하지 못했습니다. .gitignore와 파일 권한을 확인하고 다시 실행하세요.');
	}
	if (move) {
		return '일반 파일이 아니거나(링크·폴더) Git이 무시하는 파일이라 저장하거나 바꿀 수 없어 멈췄습니다. 파일은 그대로 있습니다. ' +
			'다음 경로를 작업 사본 밖으로 옮기고 다시 실행하세요: ' + listed(paths);
	}
	if (!paths.length) return '작업 사본이 따라잡기 도중에 달라져 멈췄습니다. 파일은 그대로 있습니다. git status로 확인하고 다시 실행하세요.';
	return '작업 사본에 따라잡기와 관계없는 변경이 있어 멈췄습니다. 파일은 그대로 있습니다. 필요한 내용을 작업 사본 밖에 따로 저장한 뒤, ' +
		'새 파일은 치우고 원래 있던 파일은 원래 내용으로 되돌리고 다시 실행하세요: ' + listed(paths) +
		(unresolved.length ? '. 그만두려면 hub catchup --abort를 실행하세요. 고친 내용은 보관합니다.' : '');
}

/** 작업 사본 전체를 두 끝과 비교한 후 아직 끝 상태가 아닌 파일만 바꾼다. */
async function align(
	site: Checkout, head: ObjectName, record: CatchupRecord, view: Plan, moved: boolean, progress?: WriteProgress
): Promise<Snapshot | null> {
	const { from, to, only, leave = () => false } = transition(record, view);
	const raw = JSON.stringify(record);
	if (pendingRestore(site)) {
		// 교체 도중 비어 있거나 두 이름으로 남은 파일은 이 단계의 원문 묶음으로만 복구한다.
		const scope = new Set(difference(from, to).filter((path) => !leave(path)));
		await recheckWriter(site);
		if (!await knownIndex(site, view, moved)) return null;
		const disk = await compareDisk(site, to, from, only);
		if (!disk || !await unchanged(site, head, record)) return null;
		confirmExperiment(site);
		const unknown = disk.unknown.filter((path) => !leave(path.text));
		if (!resumeRestore(site, head.text, raw, { tree: to, other: from }, unknown, scope)) return null;
	}
	const disk = await snapshot(site, view, to, moved, only);
	if (!disk) return null;
	const pending: Replacement[] = [];
	for (const change of disk.changes) {
		if (leave(change.path)) continue;
		if (!same(from.get(change.path), disk.tree.get(change.path))) return null;
		const file = to.get(change.path);
		const target = file ? { bytes: await blob(site, file), mode: file.mode } : null;
		pending.push({ change, target });
	}
	// 규칙을 바꾸면 드러날 파일은 바꾸기 전에 찾는다. 바꾼 뒤에는 사용자가 새로 만든 파일과 구별할 수 없다.
	if ((await exposedFiles(site, from, to, pending.map(({ change }) => change.path)))?.length !== 0) return null;
	let end: Snapshot | null = null;
	const verify = async (completed: boolean) => {
		await recheckWriter(site);
		const current = await snapshot(site, view, to, moved, only);
		if (!current || !await unchanged(site, head, record)) return false;
		confirmExperiment(site);
		if (!completed) return !difference(disk.tree, current.tree).length;
		if (current.changes.some((file) => !leave(file.path))) return false;
		end = current;
		return true;
	};
	if (!pending.length) return await verify(true) ? end : null;
	const afterFile = async (path: string) => {
		await progress?.('file', path);
		if (!await unchanged(site, head, record)) throw new Error('따라잡기 기록이 달라졌습니다.');
		confirmExperiment(site);
	};
	if (!await replaceBatch(site, head.text, raw, { tree: to, other: from }, pending, verify, afterFile)) return null;
	return end;
}

/** 제삼의 인덱스를 보존하고, 파일을 쓴 단계는 전체 일치를 확인한 뒤에만 기록을 지운다. 해결 저장 뒤의 편집은 다음 저장의 몫이다. */
async function finishCommit(
	site: Checkout, head: ObjectName, record: CatchupRecord, view: Plan, progress?: WriteProgress
): Promise<CatchupReport> {
	const ends = transition(record, view);
	const saved = record.items.length > 0;
	if (!saved && !await align(site, head, record, view, true, progress)) return stopped(site, head, record, view, ends, true);
	const rebuilt = await rebuildIndex(site, head, async () => {
		if (!await knownIndex(site, view, true) || !await unchanged(site, head, record)) return false;
		confirmExperiment(site);
		return true;
	});
	if (!rebuilt) {
		if (!await unchanged(site, head, record)) return report(head, record, 'conflict');
		return stopped(site, head, record, view, ends, true);
	}
	await progress?.('index');
	await recheckWriter(site);
	const index = await readIndex(site);
	const disk = saved ? null : await snapshot(site, view, view.result, true);
	if (!index || difference(index, view.result).length || (!saved && (!disk || disk.changes.length))) {
		return stopped(site, head, record, view, ends, true);
	}
	if (!await unchanged(site, head, record) || !replaceRecord(site, record, null)) return report(head, record, 'conflict');
	await progress?.('cleared');
	return report(head, null);
}

/** 전진 직전에 한 번 더 파일과 기록을 비교한다. 응답이 사라져도 확인한 끝 커밋만 마무리한다. */
async function advance(
	site: Checkout, head: ObjectName, record: CatchupRecord, view: Plan, to: ObjectName, progress?: WriteProgress
): Promise<CatchupReport> {
	await recheckWriter(site);
	const ends = transition(record, view);
	const { from } = ends;
	const disk = await snapshot(site, view, from, false, ends.only);
	if (!disk || disk.changes.length) return stopped(site, head, record, view, { ...ends, to: from });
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
		await recheckWriter(site);
		if (record.items.length) {
			const prior: CatchupRecord = { ...record, step: 'edit' };
			const edit = await plan(site, prior);
			if (!edit || !await unchanged(site, head, record) || !replaceRecord(site, record, prior)) return report(head, record, 'conflict');
			return inspect(site, head, prior, edit);
		}
		const ends = transition(record, view);
		const disk = await snapshot(site, view, ends.from);
		if (!disk || disk.changes.length) return stopped(site, head, record, view, { ...ends, to: ends.from });
		if (!await unchanged(site, head, record) || !replaceRecord(site, record, null)) return report(head, record, 'conflict');
		return report(head, null);
	}
	if (head.text !== record.ours) return report(head, record, 'journal');
	if (step === 'edit') return inspect(site, head, record, view);
	const end = await align(site, head, record, view, false, progress);
	if (!end) return stopped(site, head, record, view, transition(record, view));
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
	const ends = editing(view);
	const disk = await snapshot(site, view, ends.to, false, ends.only);
	if (!disk) return stopped(site, head, record, view, ends);
	const edited = await editedOutside(site, view);
	if (!await unchanged(site, head, record)) return report(head, record, 'conflict');
	return { ...report(head, record, null, disk.tree), ...(edited.length ? { edited } : {}) };
}

/** 시작 직전의 명시적인 쓰기와 충돌 중 결정을 같은 기록 교체 절차로 처리한다. keep은 멈출 까닭이 없다고 확인한 뒤 한 번만 부른다. */
export async function beginStep(
	site: Checkout, head: ObjectName, prior: CatchupRecord | null, next: CatchupRecord, progress?: WriteProgress,
	keep?: () => Promise<void>
): Promise<CatchupReport> {
	const view = await plan(site, next);
	if (!view) return report(head, prior, 'invalid');
	await progress?.('candidate');
	await recheckWriter(site);
	const ends = transition(next, view);
	const { from, to } = ends;
	const disk = await snapshot(site, view, from, false, ends.only);
	if (!disk || disk.changes.some(({ path }) => !ends.leave?.(path))) return stopped(site, head, prior, view, { ...ends, to: from });
	// 한 번 옮긴 브랜치는 되돌리지 않는다. 규칙이 바뀌며 드러날 파일은 기록을 쓰기 전에 찾는다.
	const exposed = await exposedFiles(site, from, to, difference(from, to));
	if (!exposed || exposed.length) {
		return { ...report(head, prior, 'ignored'), paths: exposed?.map((path) => ({ path, oid: null })) };
	}
	await keep?.();
	if (!await unchanged(site, head, prior) || !replaceRecord(site, prior, next)) {
		return report(await readHead(site), readRecord(site), 'conflict');
	}
	await progress?.('recorded');
	return resume(site, head, next, view, progress, true);
}
