/** 따라잡기 기록을 이 워크트리와 브랜치에 묶고 파일·인덱스 차이를 확인한다. */
import { createHash } from 'node:crypto';
import { lstatSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { GIT_BUFFER_LIMIT, gitText } from '../../platform/git.server.ts';
import { overlay } from './catchup-merge.server.ts';
import { decodeCatchup, type CatchupRecord, type CatchupReport } from './catchup.wire.ts';
import { checkAnchor, readHead, type Checkout } from './checkout.server.ts';
import { confirmExperiment } from './experiment-owner.server.ts';
import { blobName, difference, readIndex, treeOf, visibleFiles, type Entry, type Tree } from './objects.server.ts';
import { pendingRestore } from './restore-batch.server.ts';
import { compareDisk, distinctPaths, publishFile, regularFile } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';
import type { FileChange } from './write.wire.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

/** 관리 디렉터리는 호출자가 검증한 그 실험의 실제 경로다. */
const pathOf = (site: Pick<WriterCheckout, 'gitDir'>) => join(site.gitDir, 'hub-catchup.json');

/** 원문 묶음은 저장도 남긴다. 그 묶음을 따라잡기가 이어 갈지 일반 복구가 이어 갈지는 이 기록의 유무로 가린다. */
export const catchupRecorded = (site: Pick<WriterCheckout, 'gitDir'>): boolean => !!lstatSync(pathOf(site), { throwIfNoEntry: false });

/** 감시·빌드 쪽의 빠른 차단 판단이다. 읽기 실패와 링크도 진행 중으로 본다. */
export function catchupActive(site: Pick<WriterCheckout, 'gitDir'>): boolean {
	try {
		return catchupRecorded(site) || pendingRestore(site);
	} catch {
		return true;
	}
}

/** 본문이 손상됐거나 다른 워크트리에서 복사된 기록을 구분한다. */
function encode(site: Checkout, record: CatchupRecord): string {
	const text = JSON.stringify(record);
	const check = createHash('sha256').update(site.gitDir).update('\0').update(text).digest('hex');
	return JSON.stringify({ check, record });
}

/** null은 기록 없음, undefined는 해석할 수 없어 보존해야 할 기록이다. */
export function readRecord(site: Checkout): CatchupRecord | null | undefined {
	try {
		checkAnchor(site);
		const file = regularFile(pathOf(site));
		if (!file) return pendingRestore(site) ? undefined : null;
		const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes);
		const parsed: unknown = JSON.parse(text);
		if (!parsed || typeof parsed !== 'object' || !('record' in parsed)) return;
		const record = decodeCatchup(JSON.stringify(parsed.record), site.format, site.ref);
		if (record && encode(site, record) === text) return record;
	} catch {
		// 깨진 기록이 없어졌다고 판단하면 감시가 충돌 표시를 저장할 수 있다.
	}
}

/** 기록과 브랜치를 다시 확인한다. 다른 쓰기에서 남긴 중단 기록도 건드리지 않는다. */
function current(site: Checkout, record: CatchupRecord | null): boolean {
	checkAnchor(site);
	return !lstatSync(join(site.gitDir, 'hub-write.json'), { throwIfNoEntry: false }) &&
		JSON.stringify(readRecord(site)) === JSON.stringify(record);
}

/** 실제 HEAD, 체크아웃, 기록이 모두 같을 때만 다음 쓰기를 허용한다. */
export async function unchanged(site: Checkout, head: ObjectName, record: CatchupRecord | null): Promise<boolean> {
	return (await readHead(site)).text === head.text && current(site, record);
}

/** 완전한 새 기록을 원자적으로 교체한다. 이전 기록이 바뀌었으면 지우지도 않는다. */
export function replaceRecord(site: Checkout, prior: CatchupRecord | null, next: CatchupRecord | null): boolean {
	const permitted = () => {
		confirmExperiment(site);
		return !pendingRestore(site) && current(site, prior);
	};
	if (!next) {
		if (!prior || !permitted()) return false;
		unlinkSync(pathOf(site));
		return true;
	}
	const bytes = Buffer.from(encode(site, next));
	if (bytes.length > GIT_BUFFER_LIMIT || !decodeCatchup(JSON.stringify(next), site.format, site.ref)) return false;
	return publishFile(site, pathOf(site), bytes, 0o600, permitted);
}

/** 모드 변경·한쪽 부재도 다른 선택이다. */
export function same(left: Entry | null | undefined, right: Entry | null | undefined): boolean {
	return left?.oid === right?.oid && left?.mode === right?.mode;
}

/** 확정 직후 다시 고친 파일도 다음 확정을 받아야 한다. */
export function report(
	head: ObjectName, record: CatchupRecord | null | undefined, problem: CatchupReport['problem'] = null, disk?: Tree
): CatchupReport {
	const unresolved = record?.items.filter((item) => !item.resolved ||
		(disk && item.resolved.some(({ path, entry }) => !same(entry, disk.get(path)))))
		.map(({ path, kind }) => ({ path, kind })) ?? [];
	return { head: head.text, active: record !== null, unresolved, problem: record === undefined ? 'journal' : problem };
}

/**
 * before는 실험 커밋, merged는 허브가 처음 쓴 병합 결과, result는 지금까지의 선택을 반영한 결과다.
 * scope는 무시 규칙과 관계없이 살필 전체 이름, touched는 병합이 바꾸거나 충돌한 이름이다.
 */
export type Plan = { before: Tree; merged: Tree; result: Tree; scope: Tree; conflicts: Set<string>; touched: Set<string> };

/** 기록된 양쪽의 실제 파일을 재확인한다. 원래 없던 이름에서도 무시된 파일을 놓치지 않는다. */
export async function plan(site: Checkout, record: CatchupRecord): Promise<Plan | null> {
	const ours = ObjectName.parse(record.ours, site.format);
	const theirs = ObjectName.parse(record.theirs, site.format);
	if (!ours || !theirs || await gitText(site.root, ['cat-file', '-t', theirs.text]) !== 'commit') return null;
	const before = await treeOf(site, ours);
	const other = await treeOf(site, theirs);
	const scope = new Map([...before, ...other]);
	const conflicts = new Set<string>();
	const merged = overlay(before, record.changes);
	const { step } = record;
	const edits = typeof step === 'object' && 'commit' in step ? step.edits ?? [] : [];
	const result = overlay(merged, [...record.items.flatMap((item) => item.resolved ?? []), ...edits]);
	for (const item of record.items) {
		for (const file of item.files) {
			if (!same(file.ours, before.get(file.path)) || !same(file.theirs, other.get(file.path))) return null;
			conflicts.add(file.path);
			if (file.base) scope.set(file.path, file.base);
		}
	}
	for (const { path, entry } of record.changes) if (entry) scope.set(path, entry);
	for (const [path, file] of result) scope.set(path, file);
	if (!distinctPaths(scope.keys()) || [...conflicts].some((name) => !scope.has(name))) return null;
	const touched = new Set([...conflicts, ...difference(before, merged)]);
	return { before, merged, result, scope, conflicts, touched };
}

/** 파일 교체 직전 재대조할 원문과 Git 트리로 표현한 실제 상태를 함께 갖는다. */
export type Snapshot = { tree: Tree; changes: FileChange[] };

/** 충돌 항목 밖에서 사용자가 바꾼 경로다. 작업을 막지 않고 알리는 데만 쓰므로 읽지 못한 이름도 담는다. */
export async function editedOutside(site: Checkout, view: Plan): Promise<string[]> {
	const disk = await compareDisk(site, view.result, view.scope, (path) => !view.conflicts.has(path));
	return disk?.different.map((path) => path.text) ?? [];
}

/** 어느 쪽에도 없던 이름에 생긴, Git이 무시하는 파일이다. 저장에 담거나 덮지 않는다. */
export async function hiddenFiles(site: Checkout, view: Plan, disk: Tree): Promise<string[]> {
	const added = [...disk.keys()].filter((path) => !view.before.has(path) && !view.merged.has(path) && !view.result.has(path));
	if (!added.length) return [];
	const visible = new Set(await visibleFiles(site));
	return added.filter((path) => !visible.has(path));
}

// 브랜치를 옮긴 뒤에만 인덱스가 없거나 끝 커밋을 가리킬 수 있다.
export async function knownIndex(site: Checkout, view: Plan, moved: boolean): Promise<boolean> {
	if (moved && !lstatSync(join(site.gitDir, 'index'), { throwIfNoEntry: false })) return true;
	const index = await readIndex(site);
	return !!index && (!difference(index, view.before).length || (moved && !difference(index, view.result).length));
}

/** 작업 사본의 실제 내용을 읽고, 기대하는 양 끝과도 다른 인덱스나 읽기 실패는 거절한다. only 밖의 파일은 reference와 같다고 둔다. */
export async function snapshot(
	site: Checkout, view: Plan, reference: Tree, moved = false, only?: (path: string) => boolean
): Promise<Snapshot | null> {
	if (!await knownIndex(site, view, moved)) return null;
	const disk = await compareDisk(site, reference, view.scope, only);
	if (!disk || disk.different.length !== disk.changes.length) return null;
	const tree = new Map(reference);
	for (const { path, mode, bytes } of disk.changes) {
		if (bytes === null) tree.delete(path);
		else if (mode) tree.set(path, { mode, oid: blobName(site, bytes) });
		else return null;
	}
	return { tree, changes: disk.changes };
}
