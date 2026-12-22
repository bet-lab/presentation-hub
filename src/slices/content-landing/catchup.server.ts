/** 같은 기기의 관리 실험을 라이브의 고정 커밋과 합친다. 쓰기는 호출자가 잡은 서버 큐 안에서만 한다. */
import { writeInTurn } from '../../platform/write-queue.server.ts';
import { hasMarkers, images, mergeResolution, planConflicts, storeBlob } from './catchup-merge.server.ts';
import { beginStep, inspect, resume, stopped, stoppedEdit } from './catchup-recovery.server.ts';
import { externalEdits, plan, readRecord, report, snapshot, unchanged, type Plan, type Snapshot } from './catchup-state.server.ts';
import type { CatchupChoice, CatchupImage, CatchupRecord, CatchupReport } from './catchup.wire.ts';
import { bindCheckout, readHead, type Checkout } from './checkout.server.ts';
import { bindExperiment } from './experiment-owner.server.ts';
import { reclaimIndexLock } from './index-lock.server.ts';
import { mergeCommits } from './land-merge.server.ts';
import { blob, difference, treeOf } from './objects.server.ts';
import type { WriteProgress } from './recovery.server.ts';
import { ObjectName, WritePath } from './write.values.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

export { stopNotice } from './catchup-recovery.server.ts';
export { catchupActive } from './catchup-state.server.ts';
export type { CatchupChoice, CatchupItem, CatchupReport } from './catchup.wire.ts';

/** 권한을 확인한 실험만 받는다. 라이브와 잘못 연결된 워크트리에서 쓰기 절차를 시작하지 않는다. */
async function session(target: WriterCheckout, writing = true) {
	const site = writing ? await bindExperiment(target) : await bindCheckout(target);
	if (writing) reclaimIndexLock(site);
	const head = await readHead(site);
	const record = readRecord(site);
	return { site, head, record, allowed: site.ref !== 'refs/heads/main' && site.gitDir !== site.commonDir };
}

/** 상태 조회와 재시작 복구 모두 기록의 브랜치와 두 부모에 한정한다. */
async function status(target: WriterCheckout, recover: boolean, progress?: WriteProgress): Promise<CatchupReport> {
	const { site, head, record, allowed } = await session(target, recover);
	if (!allowed) return report(head, record, 'invalid');
	if (!record) return report(head, record);
	const view = await plan(site, record);
	if (!view) return report(head, record, 'journal');
	return recover ? resume(site, head, record, view, progress) : inspect(site, head, record, view);
}

/** 조회는 작업 중인 파일과 기록을 변경하지 않는다. */
export function inspectCatchup(target: WriterCheckout): Promise<CatchupReport> {
	return status(target, false);
}

/** 시작 때와 명령 전에 호출한다. 편집 중인 작업 사본은 덮어쓰지 않는다. */
export function recoverCatchup(target: WriterCheckout, progress?: WriteProgress): Promise<CatchupReport> {
	return writeInTurn(() => status(target, true, progress));
}

/** 호출자가 남은 변경을 저장한 실험과 라이브를 전체 OID로 확정한 뒤 호출한다. */
export function startCatchup(
	target: WriterCheckout, ours: string, theirs: string, progress?: WriteProgress
): Promise<CatchupReport> {
	return writeInTurn(async () => {
		const { site, head, record, allowed } = await session(target);
		const first = ObjectName.parse(ours, site.format);
		const second = ObjectName.parse(theirs, site.format);
		if (!allowed || !first || !second) return report(head, record, 'invalid');
		if (record !== null || head.text !== ours) return report(head, record, 'conflict');
		const merged = await mergeCommits({ root: site.root, ours, theirs });
		if (merged.problem && merged.problem !== 'merge') return report(head, null, 'invalid');
		const before = await treeOf(site, first);
		const other = await treeOf(site, second);
		const base = { version: 1, ref: site.ref, ours, theirs } as const;
		if (merged.commit === null) {
			const result = await planConflicts(site, first, second, before, other);
			return beginStep(site, head, null, { ...base, ...result, step: 'begin' }, progress);
		}
		if (merged.commit === ours) {
			const view = { before, result: before, scope: before, conflicts: new Set<string>() };
			const disk = await snapshot(site, view, before);
			if (!disk || disk.changes.length) return stopped(site, head, null, view, { from: before, to: before, leave: new Set() });
			return report(head, null, await unchanged(site, head, null) ? null : 'conflict');
		}
		const commit = ObjectName.parse(merged.commit, site.format);
		if (!commit) return report(head, null, 'invalid');
		const after = await treeOf(site, commit);
		const changes = images(after, difference(before, after));
		return beginStep(site, head, null, { ...base, changes, items: [], step: { commit: commit.text } }, progress);
	});
}

/** 편집 상태에서 불러 온 두 부모와 그때의 작업 파일이다. */
type Editing = { site: Checkout; head: ObjectName; record: CatchupRecord; view: Plan; disk: Snapshot };

/** 다른 파일, 인덱스, 브랜치, 기록이 달라졌으면 선택한 파일도 쓰지 않는다. */
async function edit(
	target: WriterCheckout, action: (editing: Editing) => Promise<CatchupReport>, repeatSave = false
): Promise<CatchupReport> {
	const { site, head, record, allowed } = await session(target);
	if (!allowed) return report(head, record, 'invalid');
	if (!record) return report(head, record, repeatSave ? null : 'inactive');
	if (record.ours !== head.text || record.step !== 'edit') return report(head, record, 'journal');
	const view = await plan(site, record);
	if (!view) return report(head, record, 'journal');
	const disk = await snapshot(site, view, view.before);
	const outside = disk && await externalEdits(site, view, disk);
	if (!outside || outside.length) return stoppedEdit(site, head, record, view, outside);
	if (!await unchanged(site, head, record)) return report(head, record, 'conflict');
	return action({ site, head, record, view, disk });
}

/** 실제 선택할 본문을 검사한다. current이면 Git에 아직 없는 편집도 검사한다. */
async function marked(site: Checkout, choice: CatchupImage[], disk?: Snapshot): Promise<boolean> {
	for (const { path, entry } of choice) {
		if (!entry) continue;
		const raw = disk?.changes.find((change) => change.path === path)?.bytes;
		if (hasMarkers(raw ?? await blob(site, entry))) return true;
	}
	return false;
}

/** 항목 이름만 받아 서버의 양쪽 목록에서 경로를 고른다. 다른 항목을 함께 확정하지 않는다. */
export function resolveCatchup(
	target: WriterCheckout, { path, choice = 'current', force = false }: CatchupChoice, progress?: WriteProgress
): Promise<CatchupReport> {
	return writeInTurn(() => edit(target, async ({ site, head, record, disk }) => {
		const item = record.items.find((item) => item.path === path);
		if (!item || !WritePath.parse(path) || typeof force !== 'boolean' ||
			(choice !== 'ours' && choice !== 'theirs' && choice !== 'current')) return report(head, record, 'invalid', disk.tree);
		const before = images(disk.tree, item.files.map((file) => file.path));
		const resolved = choice === 'current' ? before : item.files.map((file) => ({ path: file.path, entry: file[choice] }));
		if (!force && await marked(site, resolved, choice === 'current' ? disk : undefined)) {
			return report(head, record, 'markers', disk.tree);
		}
		const items = record.items.map((other) => item === other ? { ...item, resolved } : other);
		return beginStep(site, head, record, { ...record, items, step: { resolve: path, before } }, progress);
	}));
}

/** 명시적으로 그만둘 때만 편집한 충돌 경로와 자동 병합분을 처음의 실험으로 되돌린다. */
export function abortCatchup(target: WriterCheckout, progress?: WriteProgress): Promise<CatchupReport> {
	return writeInTurn(() => edit(target, async ({ site, head, record, view, disk }) => {
		const abort = images(disk.tree, [...view.conflicts]);
		return beginStep(site, head, record, { ...record, step: { abort } }, progress);
	}));
}

/** 확정한 원문과 실행 권한이 여전히 같을 때만 병합한다. 응답 분실 뒤 재호출도 커밋을 더 만들지 않는다. */
export function saveCatchup(target: WriterCheckout, progress?: WriteProgress): Promise<CatchupReport> {
	return writeInTurn(() => edit(target, async ({ site, head, record, view, disk }) => {
		const pending = report(head, record, 'unresolved', disk.tree);
		if (pending.unresolved.length) return pending;
		for (const { bytes } of disk.changes) if (bytes !== null) await storeBlob(site, bytes);
		const commit = await mergeResolution(site, view.result, record.ours, record.theirs);
		return beginStep(site, head, record, { ...record, step: { commit } }, progress);
	}, true));
}
