/** 권한 확인을 마친 서버가 큐 안에서 사용하는 저장·반영·외부 수정 처리. */
import { GIT_BUFFER_LIMIT, moveBranch } from '../../platform/git.server.ts';
import { lap } from '../../platform/laps.server.ts';
import { together } from '../../platform/together.server.ts';
import { writeInTurn } from '../../platform/write-queue.server.ts';
import { readHead, type Checkout, type WriteTarget } from './checkout.server.ts';
import { bindWriter, confirmWriter, recheckWriter } from './writer-guard.server.ts';
import { checkDeletedDecks, onlyCommitted } from './deleted-decks.server.ts';
import { keepsIgnored } from './ignore-rules.server.ts';
import {
	advances, blobName, candidate, difference, intact, readCommitted, readIndex, treesOf, type ReadTree, type Tree
} from './objects.server.ts';
import {
	cancelUnmoved, discard, inspect, prepareRecovery, recordWrite, recover, report, stillCurrent, type WriteProgress
} from './recovery.server.ts';
import type { RecoveryResult } from './recovery-schedule.server.ts';
import { indexSnapshot, sameIndex } from './index-lock.server.ts';
import { compareLive, distinctPaths, sameChanges } from './worktree.server.ts';
import { NoRecord, WriteRecord } from './write.model.ts';
import { ObjectName, WritePath } from './write.values.ts';
import type { CommittedFile, FileChange, WriteInspection, WriteReport } from './write.wire.ts';

export type { WriteTarget } from './checkout.server.ts';
export type { CommittedFile, FileChange, FileMode, WriteInspection, WriteReport } from './write.wire.ts';

/** 요청 경로 대신 서버가 선택한 파일 목록이다. validate가 거절하면 후보만 남고 ref는 그대로다. */
export type SaveFiles = {
	expected: string;
	changes: readonly FileChange[];
	message: string;
	validate?: (commit: string) => Promise<boolean>;
	/** 통째로 지울 폴더다. 커밋에 없는 파일이 그 안에 있으면 브랜치를 옮기지 않는다. */
	folders?: readonly string[];
};

/** 결정을 확인받은 시점의 HEAD와 모든 변경을 함께 받는다. */
export type ResolveExternal = SaveFiles & { action: 'accept' | 'discard' };

/** 읽기와 진단은 부작용이 없다. 나머지는 서버의 쓰기 큐 안에서 한 번에 하나씩 실행한다. */
export type WriteTransaction = {
	read(path: string, commit?: string): Promise<CommittedFile>;
	inspect(): Promise<WriteInspection>;
	/** 지금 커밋의 이름만 읽는다. 큐 밖에서도 부를 수 있다. */
	head(): Promise<string>;
	prepareRecovery(): Promise<RecoveryResult | null>;
	recover(): Promise<WriteReport>;
	save(input: SaveFiles): Promise<WriteReport>;
	apply(input: { expected: string; commit: string }): Promise<WriteReport>;
	resolveExternal(input: ResolveExternal): Promise<WriteReport>;
};

/** 호출자가 대기 중에 목록이나 바이트 배열을 바꿔도 다른 내용을 쓰지 않는다. */
function snapshot(changes: readonly FileChange[]): FileChange[] | null {
	if (!changes.length || !distinctPaths(changes.map((file) => file.path))) return null;
	const files: FileChange[] = [];
	for (const { path, bytes, mode } of changes) {
		if (bytes === null) {
			if (mode !== undefined) return null;
			files.push({ path, bytes: null });
		} else {
			if (!(bytes instanceof Uint8Array) || bytes.length > GIT_BUFFER_LIMIT ||
				(mode !== undefined && mode !== '100644' && mode !== '100755')) return null;
			files.push({ path, bytes: Buffer.from(bytes), mode });
		}
	}
	return files;
}

/** 지정한 변경 외에 인덱스가 밀어낸 다른 파일이 있으면 후보를 버린다. */
function exactBatch(site: Checkout, before: Tree, after: Tree, changes: readonly FileChange[]): boolean {
	const allowed = new Set(changes.map((file) => file.path));
	if (difference(before, after).some((name) => !allowed.has(name))) return false;
	return changes.every(({ path, bytes, mode }) => {
		const next = after.get(path);
		if (bytes === null) return before.has(path) && !next;
		return next?.oid === blobName(site, bytes) && next.mode === (mode ?? before.get(path)?.mode ?? '100644');
	});
}

/** reviewed는 확인받은 외부 수정이고, folders는 통째로 지울 폴더다. */
type Allowed = { reviewed: readonly FileChange[]; folders: readonly string[] };

/**
 * 커밋만으로 재현할 수 있는 전체 차이인지 확인한다. 새 대상 경로의 무시된 파일도 보호한다. during은 함께 도는 다른 확인이다. 마지막 대조와
 * 자격, HEAD는 그 확인이 끝난 뒤에 본다. 그래서 그동안 바뀐 것을 남긴 채 기록을 쓰지 않는다.
 */
async function unchanged(
	site: Checkout, record: WriteRecord, before: Tree, after: Tree, { reviewed, folders }: Allowed, recorded: boolean,
	during?: Promise<unknown>
): Promise<boolean> {
	// 외부 수락은 확인받은 규칙이 이미 디스크에 있다. 나머지는 기록 전과 ref 이동 직전에 확인한다.
	const reads = together([
		reviewed.length > 0 || keepsIgnored(site, before, after, record.paths.map(path => path.text)), readIndex(site), during
	]);
	// 브랜치를 옮기기 직전에는 앞에서 확인한 파일도 모두 다시 읽는다.
	const [[kept, index], disk] = await together([reads, compareLive(site, before, after, { all: recorded, alongside: reads })]);
	if (!kept || !index || difference(before, index).length) return false;
	if (!disk || disk.different.length !== reviewed.length || !sameChanges(disk.changes, reviewed)) return false;
	// 전체 파일을 읽는 동안 등록이나 Git의 훅 경로가 바뀔 수 있다. 마지막에 자격과 HEAD·기록을 함께 본다.
	await recheckWriter(site);
	return await stillCurrent(site, record.from, recorded ? record : new NoRecord()) && checkDeletedDecks(site, record, after) &&
		onlyCommitted(site, folders, before);
}

/** 이동 전 재검사나 Git의 기대값 갱신에 실패하면 이 호출의 미이동 기록만 회수할 수 있다. */
async function publish(
	site: Checkout, from: ObjectName, to: ObjectName, read: ReadTree, allowed: Allowed, progress?: WriteProgress
): Promise<WriteReport> {
	const [before, after] = [await read(from), await read(to)];
	if (!distinctPaths(new Set([...before.keys(), ...after.keys()]))) return report(from, 'invalid');
	const paths: WritePath[] = [];
	for (const name of difference(before, after)) {
		const path = WritePath.parse(name);
		if (!path) return report(from, 'invalid');
		paths.push(path);
	}
	const record = new WriteRecord(from, to, paths);
	await progress?.('candidate');
	const index = indexSnapshot(site);
	// 브랜치를 옮기면 작업 폴더의 앞 원문을 덮거나 지운다. 요청의 처음에 읽은 트리에는 그 뒤에 상한 객체가 드러나지 않는다.
	const whole = intact(site, before, paths.map((path) => path.text));
	const [stored, ready] = await together([whole, unchanged(site, record, before, after, allowed, false, whole)]);
	if (!stored) throw new Error('앞 커밋의 원문을 Git에서 읽지 못했습니다.');
	if (!ready || !sameIndex(site, index)) return report(from, 'conflict');
	confirmWriter(site);
	const owns = recordWrite(site, record);
	if (!owns) return report(from, 'conflict');
	await progress?.('recorded');
	if (!await unchanged(site, record, before, after, allowed, true) || !sameIndex(site, index) || !owns()) {
		return cancelUnmoved(site, record, owns, index, before, after);
	}
	confirmWriter(site);
	try {
		await moveBranch(site.root, site.ref, from.text, to.text);
	} catch {
		return cancelUnmoved(site, record, owns, index, before, after);
	}
	await progress?.('moved');
	// 파일을 바꾸기 전에 두 커밋의 객체가 그대로 있는지 새로 본다. 사라진 원문은 작업 폴더에 남은 것이 마지막일 수 있다.
	return recover(site, progress, record);
}

/** 일반 저장과 검토한 외부 수정 수락은 바꿔도 되는 최초 상태만 다르다. */
async function save(
	site: Checkout, { expected, changes, message, validate, folders = [] }: SaveFiles,
	progress?: WriteProgress, review?: ResolveExternal['action']
): Promise<WriteReport> {
	const files = snapshot(changes);
	const read = treesOf(site);
	if (review) await lap('writer', () => recheckWriter(site));
	const inspection = review ? await lap('compare', () => inspect(site)) : null;
	const start = inspection ?? await lap('compare', () => recover(site, progress, undefined, read));
	const head = ObjectName.parse(start.head, site.format);
	if (!head) throw new Error('쓰기 시작 커밋을 확인할 수 없습니다.');
	if (start.problem === 'journal' || (!inspection && start.problem)) return start;
	if (head.text !== expected) return report(head, 'conflict');
	if (!files) return report(head, 'invalid');
	if (inspection) {
		if (inspection.problem !== 'external' || !sameChanges(files, inspection.changes)) {
			return report(head, 'conflict');
		}
		if (review === 'discard') return discard(site, head, files, progress);
	}
	const before = await read(head);
	if (!distinctPaths(new Set([...before.keys(), ...files.map((file) => file.path)])) ||
		files.some((file) => file.bytes === null && !before.has(file.path))) return report(head, 'invalid');
	const commit = await lap('commit', () => candidate(site, head, before, files, message));
	const after = await read(commit);
	if (!exactBatch(site, before, after, files) || (validate && !await lap('check', () => validate(commit.text)))) return report(head, 'invalid');
	return lap('publish', () => publish(site, head, commit, read, { reviewed: review ? files : [], folders }, progress));
}

/** 서버에서 검사해 고정한 병합 커밋 또는 여러 커밋 앞선 동기화 결과를 그대로 쓴다. */
async function apply(
	site: Checkout, expected: string, commit: string, progress?: WriteProgress
): Promise<WriteReport> {
	const read = treesOf(site);
	const start = await lap('compare', () => recover(site, progress, undefined, read));
	if (start.problem) return start;
	const head = ObjectName.parse(start.head, site.format);
	if (!head) throw new Error('반영 시작 커밋을 확인할 수 없습니다.');
	if (head.text !== expected) return report(head, 'conflict');
	const to = ObjectName.parse(commit, site.format);
	if (!to || !await advances(site, head, to)) return report(head, 'invalid');
	return lap('publish', () => publish(site, head, to, read, { reviewed: [], folders: [] }, progress));
}

/** 허가받은 체크아웃을 고정한다. 저장·반영·동기화를 한 요청으로 묶는 쪽이 큐를 소유한다. */
export async function openWriteTransaction(target: WriteTarget, progress?: WriteProgress): Promise<WriteTransaction> {
	const site = await bindWriter(target);
	return {
		read: async (path, commit) => {
			const current = await readHead(site);
			const head = commit === undefined ? current : ObjectName.parse(commit, site.format);
			if (!head) throw new Error('커밋 이름이 올바르지 않습니다.');
			return readCommitted(site, head, path);
		},
		inspect: () => inspect(site),
		head: async () => (await readHead(site)).text,
		prepareRecovery: () => writeInTurn(async () => {
			await recheckWriter(site);
			return prepareRecovery(site);
		}),
		recover: () => writeInTurn(() => recover(site, progress)),
		save: (input) => writeInTurn(() => save(site, input, progress)),
		apply: ({ expected, commit }) => writeInTurn(() => apply(site, expected, commit, progress)),
		resolveExternal: (input) => writeInTurn(async () => {
			if (input.action !== 'accept' && input.action !== 'discard') return report(await readHead(site), 'invalid');
			return save(site, input, progress, input.action);
		})
	};
}
