/** 기록과 모든 차이를 먼저 판정한다. 바꿀 수 있는 파일은 판정한 목록 안에만 있다. */
import { lstatSync, unlinkSync, type BigIntStats } from 'node:fs';
import { join } from 'node:path';
import { gitBytes, withTemporaryIndex } from '../../platform/git.server.ts';
import { together } from '../../platform/together.server.ts';
import { readHead, type Checkout } from './checkout.server.ts';
import { keepTree, recallTree } from './committed-memory.server.ts';
import { checkDeletedDecks, pruneEmptied } from './deleted-decks.server.ts';
import { keepsIgnored } from './ignore-rules.server.ts';
import {
	advances, blob, difference, intact, knownTree, readIndex, treeOf, treesOf, type ReadonlyTree, type ReadTree, type Tree
} from './objects.server.ts';
import { confirmWriter, recheckWriter } from './writer-guard.server.ts';
import { decideRecovery } from './recovery.decide.ts';
import type { RecoveryResult } from './recovery-schedule.server.ts';
import { indexSnapshot, installIndex, reclaimIndexLock, sameIndex, withIndexLock } from './index-lock.server.ts';
import { locationRecord, rememberLocation, sameLocation } from './record-location.server.ts';
import { grounded, pendingRestore, replaceBatch, resumeRestore, type Sides } from './restore-batch.server.ts';
import { compareLive, publishFile, regularFile, sameChanges } from './worktree.server.ts';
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

/** 재시작 뒤에는 쓸 수 없는, 이 요청이 게시한 파일의 소유 확인이다. */
export function recordWrite(site: Checkout, record: WriteRecord): (() => boolean) | null {
	// 브랜치를 옮기기 전에 새 작업의 위치를 정하고 이동 직전까지 그 원문을 지킨다.
	rememberLocation(site);
	const position = locationRecord(site);
	const file = journalFile(site);
	let created: BigIntStats | undefined;
	const published = publishFile(site, file, Buffer.from(encodeRecord(record)), 0o600,
		() => !pendingRestore(site) && journalAt(site) instanceof NoRecord, (stat) => { created = stat; });
	if (!published) return null;
	return () => {
		const current = lstatSync(file, { bigint: true, throwIfNoEntry: false });
		return locationRecord(site) === position && (position === undefined || sameLocation(site, site.identity)) &&
			!!created && !!current && current.isFile() && current.nlink === 1n &&
			current.dev === created.dev && current.ino === created.ino && current.ctimeNs === created.ctimeNs &&
			current.birthtimeNs === created.birthtimeNs && !pendingRestore(site) && sameRecord(site, record);
	};
}

/** 이동하지 않은 요청만 자기 기록을 거둔다. 외부 편집은 다시 검토하고 판정할 수 없는 파일은 보존한다. */
export async function cancelUnmoved(
	site: Checkout, record: WriteRecord, owns: () => boolean, index: Buffer | null, before: Tree, after: Tree
): Promise<WriteReport> {
	const head = await readHead(site);
	if (head.text !== record.from.text || !owns() || !sameIndex(site, index)) return report(head, 'conflict');
	await recheckWriter(site);
	return withIndexLock(site, async (held) => {
		// 잠금을 기다리는 동안에도 파일이 바뀔 수 있어 잠금 안에서 읽는다.
		const disk = await compareLive(site, before, after);
		const current = await readHead(site);
		confirmWriter(site);
		if (disk && disk.changes.length === disk.different.length &&
			current.text === record.from.text && held() && sameIndex(site, index) && owns()) {
			unlinkSync(journalFile(site));
		}
		return report(current, 'conflict');
	});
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
	if (pendingRestore(site) || !(record instanceof NoRecord)) return { ...report(head, 'journal'), changes: [] };
	const tree = await knownTree(site, head);
	const disk = await compareLive(site, tree);
	if (!disk) return { ...report(head, 'external'), changes: [] };
	const index = await readIndex(site);
	if (!await stillCurrent(site, head, record) || pendingRestore(site)) return { ...report(head, 'conflict'), changes: [] };
	const paths = disk.different.map((path) => path.text);
	if (!index) return { ...report(head, 'external', paths), changes: [], issue: 'unmerged' };
	const staged = difference(tree, index);
	// 디스크가 깨끗해도 인덱스에만 있는 원문은 사용자의 것이다. 인덱스가 아예 없을 때만 복구에서 다시 만든다.
	if (staged.length && (paths.length || lstatSync(join(site.gitDir, 'index'), { throwIfNoEntry: false }))) {
		return { ...report(head, 'external', paths.length ? paths : staged), changes: [], issue: 'staged' };
	}
	return { ...report(head, paths.length ? 'external' : null, paths), changes: disk.changes };
}

/**
 * 기록에 든 두 커밋의 실제 차이를 다시 계산한다. 한 경로의 누락이나 중복도 허용하지 않는다. 기록이 없으면 양쪽 모두 HEAD다. 읽은 트리는
 * 기억해 두어, 다음 요청이 새로 읽는 동안 대조를 먼저 시작하게 한다. Git은 폴더나 태그의 이름으로도 목록을 주므로 커밋인지 확인한 뒤에
 * 기억한다.
 */
async function endpoints(
	site: Checkout, head: ObjectName, record: WriteRecord | NoRecord, read: ReadTree
): Promise<Sides | null> {
	if (record instanceof NoRecord) {
		const tree = await read(head);
		keepTree(site, head, tree);
		return { tree, other: tree, stored: true };
	}
	if (head.text !== record.from.text && head.text !== record.to.text) return null;
	try {
		const [ahead, from, to] = await together([advances(site, record.from, record.to), read(record.from), read(record.to)]);
		if (!ahead) return null;
		keepTree(site, record.from, from);
		keepTree(site, record.to, to);
		const paths = difference(from, to);
		if (paths.length !== record.paths.length || paths.some((path, i) => path !== record.paths[i].text)) return null;
		return { ...head.text === record.from.text ? { tree: from, other: to } : { tree: to, other: from }, stored: true };
	} catch {
		return null;
	}
}

/**
 * 같은 커밋을 앞서 읽어 기억한 트리다. 커밋의 내용은 이름이 정하므로 이것으로 대조를 먼저 시작할 수 있다. 객체가 그대로 있는지는 함께 도는
 * endpoints가 Git에서 새로 읽어 확인한다.
 */
function recalled(site: Checkout, head: ObjectName, record: WriteRecord | NoRecord): { tree: ReadonlyTree; other: ReadonlyTree } | null {
	const tree = recallTree(site, head);
	const other = record instanceof NoRecord ? tree : recallTree(site, head.text === record.from.text ? record.to : record.from);
	return tree && other ? { tree, other } : null;
}

/**
 * 파일과 인덱스를 함께 읽는다. 둘 다 끝난 뒤에 돌려주고 실패는 그 값을 꺼낼 때 난다. 그래서 하나씩 읽을 때와 같은 차례로 판단한다. during은
 * 함께 도는 다른 확인이다. 대조는 인덱스와 그 확인들이 성공하든 실패하든 끝나기를 기다린 뒤에 파일을 마지막으로 본다.
 */
async function look(
	site: Checkout, { tree, other }: { tree: ReadonlyTree; other: ReadonlyTree }, during: readonly Promise<unknown>[] = []
) {
	const index = readIndex(site);
	const reads = { disk: compareLive(site, tree, other, { alongside: Promise.allSettled([index, ...during]) }), index };
	await Promise.allSettled([reads.disk, reads.index]);
	return reads;
}

/**
 * 복구를 정하는 데 필요한 것을 읽기만 한다. 여기서 읽은 값만으로 파일이나 인덱스, 기록을 바꾸지 않는다. 바꾸는 쪽은 저마다 바꾸기 직전에
 * 다시 확인한다. 파일을 바꾸다 끊긴 흔적이 있으면 되돌린 뒤에 대조해야 하므로 미리 대조하지 않는다. writer는 함께 도는 쓰기 자격 확인이다.
 */
async function survey(site: Checkout, expected: WriteRecord | undefined, read: ReadTree, writer: Promise<unknown>) {
	const head = await readHead(site);
	const record = journalAt(site);
	if (expected && (head.text !== expected.to.text || !sameRecord(site, expected))) return report(head, 'conflict');
	if (record instanceof BrokenRecord) return report(head, 'journal');
	const snapshot = indexSnapshot(site);
	const known = pendingRestore(site) ? null : recalled(site, head, record);
	const sides = endpoints(site, head, record, read);
	const [pair, early] = await together([sides, known && look(site, known, [writer, sides])]);
	return pair ? { head, record, pair, snapshot, early } : report(head, 'journal');
}

/** 복구할 blob 전체를 준비한 다음 판정한 목록과 인덱스, 기록을 모두 다시 검사한다. */
async function restore(
	site: Checkout, head: ObjectName, tree: Tree, other: Tree, record: WriteRecord | NoRecord,
	changes: readonly FileChange[], index: Buffer | null, progress?: WriteProgress
): Promise<boolean> {
	if (!changes.length) return true;
	const pending = [];
	for (const change of changes) {
		const entry = tree.get(change.path);
		const target = entry ? { bytes: await blob(site, entry), mode: entry.mode } : null;
		pending.push({ change, target });
	}
	const verify = async (completed: boolean) => {
		// 자격을 확인하는 동안 옮겨진 브랜치도 찾는다. 확인이 끝나면 꺼내 둔 사본을 지우므로 HEAD는 자격 다음에 본다.
		const first = recheckWriter(site).then(() => stillCurrent(site, head, record));
		const [current, disk] = await together([first, compareLive(site, tree, other, { alongside: first })]);
		if (!current || !disk || !sameIndex(site, index) || !sameRecord(site, record)) return false;
		confirmWriter(site);
		if (completed) return disk.different.length === 0;
		return disk.different.length === changes.length && sameChanges(changes, disk.changes);
	};
	const raw = record instanceof WriteRecord ? encodeRecord(record) : null;
	const afterFile = progress && (async (path: string) => {
		await progress('file', path);
		confirmWriter(site);
	});
	return replaceBatch(site, head.text, raw, { tree, other, stored: true }, pending, verify, afterFile);
}

/**
 * 파일을 바꾸다 끊겼으면 바꾸기 전으로 되돌린다. 다 되돌렸거나 되돌릴 것이 없으면 null이다. person은 스테이징이나 낯선 파일이 막고 있어
 * 사람이 정리해야 한다는 뜻이다.
 */
async function undoReplacement(
	site: Checkout, head: ObjectName, sides: Sides, record: WriteRecord | NoRecord, index: Buffer | null
): Promise<RecoveryResult | null> {
	if (!pendingRestore(site)) return null;
	await recheckWriter(site);
	const raw = record instanceof WriteRecord ? encodeRecord(record) : null;
	const scope = record instanceof WriteRecord ? new Set(record.paths.map((path) => path.text)) : undefined;
	if (scope && foreignIndex(site, await readIndex(site), sides.tree, sides.other)) return 'person';
	const disk = await compareLive(site, sides.tree, sides.other);
	if (!disk || (scope && disk.different.some((path) => !scope.has(path.text)))) return 'person';
	const found = await grounded(site, sides, [...scope ?? []]);
	if (!await stillCurrent(site, head, record) || !sameIndex(site, index)) return 'retry';
	confirmWriter(site);
	return resumeRestore(site, head.text, raw, found, disk.unknown, scope) ? null : 'person';
}

/** 사라진 인덱스는 재생성할 수 있다. 두 커밋에 없는 인덱스가 실제로 남았을 때만 막는다. */
function foreignIndex(site: Checkout, index: Tree | null, tree: Tree, other: Tree): boolean {
	if (!lstatSync(join(site.gitDir, 'index'), { throwIfNoEntry: false })) return false;
	return index === null || (difference(tree, index).length > 0 && difference(other, index).length > 0);
}

/** 후보는 별도로 만든다. 실제 Git 잠금 안에서만 처음 본 인덱스를 교체하고 기록을 지운다. */
async function alignIndex(
	site: Checkout, head: ObjectName, tree: Tree, other: Tree, record: NoRecord | WriteRecord,
	snapshot: Buffer | null, progress?: WriteProgress
): Promise<boolean> {
	return withTemporaryIndex(site.gitDir, async (candidate) => {
		await together([gitBytes(site.root, ['read-tree', head.text], { index: candidate }), recheckWriter(site)]);
		return withIndexLock(site, async (held) => {
			if (!held() || !sameIndex(site, snapshot)) return false;
			const first = stillCurrent(site, head, record);
			const [current, disk] = await together([first, compareLive(site, tree, other, { alongside: first })]);
			if (!current || disk?.different.length !== 0) return false;
			confirmWriter(site);
			// 복구 도중에 생긴 무시 파일은 compareLive에 보이지 않는다. 잠금 안에서 다시 확인한다.
			if (record instanceof WriteRecord && !checkDeletedDecks(site, record, tree)) return false;
			if (!installIndex(site, candidate, snapshot, held)) return false;
			await progress?.('index');
			// 자격을 확인하는 동안 바뀐 인덱스도 찾는다. 확인이 끝나면 기록을 지우므로 인덱스는 자격 다음에 읽는다.
			const reads = recheckWriter(site).then(() => readIndex(site));
			const [index, now] = await together([reads, compareLive(site, tree, other, { alongside: reads })]);
			if (!index || difference(tree, index).length || now?.different.length !== 0 ||
				!await stillCurrent(site, head, record) || !held()) return false;
			confirmWriter(site);
			if (record instanceof WriteRecord) {
				// 빈 덱 폴더까지 정리해야 복구를 마친다. 새 파일이나 폴더가 있으면 기록을 보존한다.
				if (!checkDeletedDecks(site, record, tree, true)) return false;
				pruneEmptied(site, record, tree);
				unlinkSync(journalFile(site));
			}
			return true;
		});
	});
}

/** 명시적으로 확인받은 차이가 지금도 전부 그대로일 때만 버린다. */
export async function discard(
	site: Checkout, head: ObjectName, changes: readonly FileChange[], progress?: WriteProgress
): Promise<WriteReport> {
	const tree = await treeOf(site, head);
	const snapshot = indexSnapshot(site);
	const before = await inspect(site);
	if (before.head !== head.text || !sameChanges(changes, before.changes)) return report(head, 'conflict');
	if (!await restore(site, head, tree, tree, new NoRecord(), changes, snapshot, progress)) {
		return report(head, pendingRestore(site) ? 'journal' : 'conflict');
	}
	return report(head, null, before.paths);
}

/**
 * 끊긴 반영은 후보를 다시 빌드한 뒤에야 recover를 부른다. 빌드해도 적용할 수 없는 동안 되풀이하지 않게, 후보 없이도 할 수 있는 되돌리기를
 * 먼저 마치고 나머지는 recover와 같은 기준으로 읽기만 해서 가린다. null이면 빌드해도 된다. 그렇다고 복구가 끝난다는 뜻은 아니다.
 */
export async function prepareRecovery(site: Checkout): Promise<RecoveryResult | null> {
	const head = await readHead(site);
	const record = journalAt(site);
	const pair = record instanceof BrokenRecord ? null : await endpoints(site, head, record, treesOf(site));
	if (record instanceof BrokenRecord || !pair) return 'person';
	const { tree, other } = pair;
	const stopped = await undoReplacement(site, head, pair, record, indexSnapshot(site));
	if (stopped) return stopped;
	if (record instanceof NoRecord) return (await inspect(site)).problem === 'external' ? 'person' : null;
	if (foreignIndex(site, await readIndex(site), tree, other)) return 'person';
	const disk = await compareLive(site, tree, other);
	if (!disk) return 'person';
	const action = decideRecovery(head, record, disk.different, disk.unknown);
	if (action instanceof PreserveRecord) return 'person';
	if (!(action instanceof FinishWrite)) return null;
	const paths = disk.different.map((path) => path.text);
	return await intact(site, other, paths) && await keepsIgnored(site, other, tree, paths) &&
		checkDeletedDecks(site, record, tree) ? null : 'person';
}

/**
 * 시작 때와 매 쓰기 전에 실행한다. expected가 있으면 방금 옮긴 그 커밋과 기록만 마무리한다.
 * 후보를 만드는 중 바뀐 다른 기록은 이 요청에서 건드리지 않는다. read는 같은 요청이 앞서 읽은 트리를 이어 쓰게 한다. 쓰기 자격은 상태를 읽는
 * 동안 함께 다시 확인하고, 둘 다 끝난 뒤에만 쓰기를 시작한다.
 */
export async function recover(
	site: Checkout, progress?: WriteProgress, expected?: WriteRecord, read: ReadTree = treesOf(site)
): Promise<WriteReport> {
	const writer = recheckWriter(site);
	const [, found] = await together([writer, survey(site, expected, read, writer)]);
	if ('problem' in found) return found;
	const { head, record, pair, snapshot } = found;
	if (record instanceof WriteRecord && locationRecord(site) !== undefined && !sameLocation(site, site.identity)) {
		return report(head, 'journal');
	}
	const { tree, other } = pair;
	const early = pendingRestore(site) ? null : found.early;
	if (await undoReplacement(site, head, pair, record, snapshot)) return report(head, 'journal');
	const reads = early ?? await look(site, pair);
	const disk = await reads.disk;
	if (!disk) return report(head, record instanceof WriteRecord ? 'journal' : 'external');
	const paths = disk.different.map((path) => path.text);
	const action = decideRecovery(head, record, disk.different, disk.unknown);
	if (action instanceof ReviewChanges) return report(head, 'external', paths);
	if (action instanceof PreserveRecord) return report(head, 'journal', paths);
	const index = await reads.index;
	const cleanIndex = index !== null && !difference(tree, index).length;
	if (!await stillCurrent(site, head, record) || !sameIndex(site, snapshot)) return report(head, 'conflict');
	if (lstatSync(join(site.gitDir, 'index.lock'), { throwIfNoEntry: false })) {
		await recheckWriter(site);
		confirmWriter(site);
		reclaimIndexLock(site);
	}
	if (action instanceof CheckIndex) {
		// 작업 파일이 HEAD와 같아도 남아 있는 인덱스의 다른 항목은 누가 넣었는지 알 수 없다. 없을 때만 만든다.
		if (!cleanIndex && snapshot) return report(head, 'external', index ? difference(tree, index) : []);
		if (!cleanIndex && !await alignIndex(site, head, tree, other, record, snapshot, progress)) return report(head, 'conflict');
		return report(head, null);
	}
	if (!(record instanceof WriteRecord)) throw new Error('복구할 기록이 없습니다.');
	// 기록이 있을 때 제삼의 인덱스를 만나도 앞뒤 어느 쪽인지 추측하지 않는다.
	if (foreignIndex(site, index, tree, other)) return report(head, 'journal', paths);
	if (action instanceof FinishWrite) {
		// 파일을 바꾸기 전에 앞 커밋의 원문이 Git에 온전히 있는지 본다. 없으면 작업 폴더에 남은 것이 마지막 원문이다.
		if (!await intact(site, other, paths) || !await keepsIgnored(site, other, tree, paths) ||
			!checkDeletedDecks(site, record, tree)) return report(head, 'journal', paths);
		if (!await restore(site, head, tree, other, record, disk.changes, snapshot, progress) ||
			!checkDeletedDecks(site, record, tree) ||
			!await alignIndex(site, head, tree, other, record, snapshot, progress)) {
			return report(head, pendingRestore(site) ? 'journal' : 'conflict');
		}
	} else if (action instanceof CancelWrite) {
		await recheckWriter(site);
		const cleared = await withIndexLock(site, async (held) => {
			const now = await compareLive(site, tree, other);
			if (!now || !sameChanges(now.changes, disk.changes) || now.different.length !== disk.different.length ||
				!await stillCurrent(site, head, record) || !sameIndex(site, snapshot) || !held()) return false;
			confirmWriter(site);
			unlinkSync(journalFile(site));
			return true;
		});
		if (!cleared) return report(head, 'conflict');
	} else {
		const impossible: never = action;
		return impossible;
	}
	await progress?.('cleared');
	// 외부 수락이 ref 이동 전에 끊기면 기록만 지우고 원래의 외부 차이를 다시 보인다.
	if (action instanceof CancelWrite && paths.length) return report(head, 'external', paths);
	return report(head, null, record.paths.map((path) => path.text));
}
