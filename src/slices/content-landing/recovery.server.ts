/** 기록과 모든 차이를 먼저 판정한다. 바꿀 수 있는 파일은 판정한 목록 안에만 있다. */
import { lstatSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { gitBytes } from '../../platform/git.server.ts';
import { checkAnchor, readHead, type Checkout } from './checkout.server.ts';
import { checkDeletedDecks } from './deleted-decks.server.ts';
import { keepsIgnored } from './ignore-rules.server.ts';
import { advances, blob, difference, readIndex, treeOf, type Tree } from './objects.server.ts';
import { decideRecovery } from './recovery.decide.ts';
import { compareDisk, publishFile, regularFile, restoreFile, sameChanges } from './worktree.server.ts';
import {
	BrokenRecord, CancelWrite, CheckIndex, FinishWrite, NoRecord, PreserveRecord, ReviewChanges, WriteRecord,
	type Journal
} from './write.model.ts';
import type { ObjectName } from './write.values.ts';
import { decodeRecord, encodeRecord, type FileChange, type WriteInspection, type WriteReport } from './write.wire.ts';

/** 관찰자가 있으면 각 단계가 끝났을 때 기다린다. 진행 정보에는 원문을 싣지 않는다. */
export type WriteProgress = (step: 'candidate' | 'recorded' | 'moved' | 'file' | 'index' | 'cleared', path?: string) => Promise<void>;

/** 현재 워크트리의 Git 디렉터리만 사용한다. */
const journalFile = (site: Checkout): string => join(site.gitDir, 'hub-write.json');

/** 손상·링크·읽기 실패는 모두 보존한다. */
function journalAt(site: Checkout): Journal {
	try {
		const file = regularFile(journalFile(site));
		if (!file) return new NoRecord();
		const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes);
		return decodeRecord(raw, site.format);
	} catch {
		return new BrokenRecord();
	}
}

/** 다른 작업의 기록이 보이거나 처음 읽은 기록이 사라지면 진행하지 않는다. */
function sameRecord(site: Checkout, expected: WriteRecord | NoRecord): boolean {
	const current = journalAt(site);
	if (expected instanceof NoRecord) return current instanceof NoRecord;
	return current instanceof WriteRecord && encodeRecord(expected) === encodeRecord(current);
}

/** 파일 본문 없이 두 끝과 정렬한 차이 경로만 한 번에 게시한다. */
export function recordWrite(site: Checkout, record: WriteRecord): boolean {
	return publishFile(site, journalFile(site), Buffer.from(encodeRecord(record)), 0o600,
		() => journalAt(site) instanceof NoRecord);
}

/** 큰 작업 앞뒤에서 대상 브랜치와 기록을 다시 대조한다. */
export async function stillCurrent(site: Checkout, head: ObjectName, record: WriteRecord | NoRecord): Promise<boolean> {
	return (await readHead(site)).text === head.text && sameRecord(site, record);
}

/** 서버 경계에서는 충돌과 사용자 확인이 필요한 차이를 구분한다. */
export function report(head: ObjectName, problem: WriteReport['problem'], paths: string[] = []): WriteReport {
	return { head: head.text, problem, paths };
}

/** 화면에서 읽는 진단은 인덱스나 기록조차 바꾸지 않는다. */
export async function inspect(site: Checkout): Promise<WriteInspection> {
	const head = await readHead(site);
	const record = journalAt(site);
	if (!(record instanceof NoRecord)) return { ...report(head, 'journal'), changes: [] };
	const tree = await treeOf(site, head);
	const disk = await compareDisk(site, tree);
	if (!disk) return { ...report(head, 'external'), changes: [] };
	const index = await readIndex(site);
	if (!await stillCurrent(site, head, record)) return { ...report(head, 'conflict'), changes: [] };
	const paths = disk.different.map((path) => path.text);
	const changes = index && !difference(tree, index).length ? disk.changes : [];
	return { ...report(head, paths.length ? 'external' : null, paths), changes };
}

/** 기록에 든 두 커밋의 실제 차이를 다시 계산한다. 한 경로의 누락이나 중복도 허용하지 않는다. */
async function endpoints(site: Checkout, head: ObjectName, record: WriteRecord): Promise<{ tree: Tree; other: Tree } | null> {
	if (head.text !== record.from.text && head.text !== record.to.text) return null;
	try {
		if (!await advances(site, record.from, record.to)) return null;
		const from = await treeOf(site, record.from);
		const to = await treeOf(site, record.to);
		const paths = difference(from, to);
		if (paths.length !== record.paths.length || paths.some((path, i) => path !== record.paths[i].text)) return null;
		return head.text === record.from.text ? { tree: from, other: to } : { tree: to, other: from };
	} catch {
		return null;
	}
}

/** 확인한 목록만 HEAD에 맞춘다. 버리기와 중단 복구가 동일한 마지막 비교를 거친다. */
async function restore(
	site: Checkout, head: ObjectName, tree: Tree, record: WriteRecord | NoRecord,
	changes: readonly FileChange[], progress?: WriteProgress
): Promise<boolean> {
	const pending = [];
	for (const change of changes) {
		const entry = tree.get(change.path);
		const target = entry ? { bytes: await blob(site, entry), mode: entry.mode } : null;
		pending.push({ change, target });
	}
	for (const { change, target } of pending) {
		if (!await stillCurrent(site, head, record) || !restoreFile(site, change, target)) return false;
		await progress?.('file', change.path);
	}
	return true;
}

/** 사라진 인덱스는 재생성할 수 있다. 두 커밋에 없는 인덱스가 실제로 남았을 때만 막는다. */
function foreignIndex(site: Checkout, index: Tree | null, tree: Tree, other: Tree): boolean {
	if (!lstatSync(join(site.gitDir, 'index'), { throwIfNoEntry: false })) return false;
	return index === null || (difference(tree, index).length > 0 && difference(other, index).length > 0);
}

/** HEAD와 파일이 일치한 뒤에만 실제 인덱스를 교체한다. 실패하면 기록을 지우지 않는다. */
async function alignIndex(
	site: Checkout, head: ObjectName, tree: Tree, other: Tree, record: NoRecord | WriteRecord, progress?: WriteProgress
): Promise<boolean> {
	if (!await stillCurrent(site, head, record)) return false;
	await gitBytes(site.root, ['read-tree', head.text]);
	await progress?.('index');
	const index = await readIndex(site);
	return index !== null && !difference(tree, index).length && (await compareDisk(site, tree, other))?.different.length === 0 &&
		await stillCurrent(site, head, record);
}

/** 명시적으로 확인받은 차이가 지금도 전부 그대로일 때만 버린다. */
export async function discard(
	site: Checkout, head: ObjectName, changes: readonly FileChange[], progress?: WriteProgress
): Promise<WriteReport> {
	const tree = await treeOf(site, head);
	const before = await inspect(site);
	if (before.head !== head.text || !sameChanges(changes, before.changes)) return report(head, 'conflict');
	if (!await restore(site, head, tree, new NoRecord(), changes, progress)) return report(head, 'conflict');
	const after = await inspect(site);
	return report(head, after.head === head.text && !after.problem ? null : 'conflict', before.paths);
}

/**
 * 시작 때와 매 쓰기 전에 실행한다. expected가 있으면 방금 옮긴 그 커밋과 기록만 마무리한다.
 * 후보를 만드는 중 바뀐 다른 기록은 이 요청에서 건드리지 않는다.
 */
export async function recover(site: Checkout, progress?: WriteProgress, expected?: WriteRecord): Promise<WriteReport> {
	const head = await readHead(site);
	const record = journalAt(site);
	if (expected && (head.text !== expected.to.text || !sameRecord(site, expected))) return report(head, 'conflict');
	if (record instanceof BrokenRecord) return report(head, 'journal');
	const pair = record instanceof WriteRecord ? await endpoints(site, head, record) : null;
	if (record instanceof WriteRecord && !pair) return report(head, 'journal');
	const tree = pair?.tree ?? await treeOf(site, head);
	const other = pair?.other ?? tree;
	const disk = await compareDisk(site, tree, other);
	if (!disk) return report(head, record instanceof WriteRecord ? 'journal' : 'external');
	const paths = disk.different.map((path) => path.text);
	const action = decideRecovery(head, record, disk.different, disk.unknown);
	if (action instanceof ReviewChanges) return report(head, 'external', paths);
	if (action instanceof PreserveRecord) return report(head, 'journal', paths);
	const index = await readIndex(site);
	const cleanIndex = index !== null && !difference(tree, index).length;
	if (!await stillCurrent(site, head, record)) return report(head, 'conflict');
	if (action instanceof CheckIndex) {
		if (!cleanIndex && !await alignIndex(site, head, tree, other, record, progress)) return report(head, 'conflict');
		return report(head, null);
	}
	if (!(record instanceof WriteRecord)) throw new Error('복구할 기록이 없습니다.');
	// 기록이 있을 때 제삼의 인덱스를 만나도 앞뒤 어느 쪽인지 추측하지 않는다.
	if (foreignIndex(site, index, tree, other)) return report(head, 'journal', paths);
	if (action instanceof FinishWrite) {
		if (!await keepsIgnored(site, other, tree, paths) || !checkDeletedDecks(site, record, tree)) return report(head, 'journal', paths);
		if (!await restore(site, head, tree, record, disk.changes, progress)) return report(head, 'conflict');
		const now = await readIndex(site);
		// 파일을 지운 뒤 들어온 무시 파일은 compareDisk에 잡히지 않는다. 인덱스를 옮기기 전에 다시 본다.
		if (foreignIndex(site, now, tree, other) ||
			(await compareDisk(site, tree, other))?.different.length !== 0 ||
			!checkDeletedDecks(site, record, tree) ||
			!await alignIndex(site, head, tree, other, record, progress)) return report(head, 'conflict');
		if (!checkDeletedDecks(site, record, tree, true)) return report(head, 'conflict');
	} else if (!(action instanceof CancelWrite)) {
		const impossible: never = action;
		return impossible;
	}
	checkAnchor(site);
	if (!sameRecord(site, record)) return report(head, 'conflict');
	unlinkSync(journalFile(site));
	await progress?.('cleared');
	// 외부 수락이 ref 이동 전에 끊기면 기록만 지우고 원래의 외부 차이를 다시 보인다.
	if (action instanceof CancelWrite && paths.length) return report(head, 'external', paths);
	return report(head, null, record.paths.map((path) => path.text));
}
