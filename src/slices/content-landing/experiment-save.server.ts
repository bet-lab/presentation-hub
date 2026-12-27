/** 편집자가 쓰는 작업 사본은 읽기만 한다. 서버는 실험의 Git 객체·브랜치와 인덱스만 갱신한다. */
import { lstatSync, unlinkSync, type BigIntStats } from 'node:fs';
import { join } from 'node:path';
import { byHub } from '../../platform/editor.server.ts';
import { moveBranch } from '../../platform/git.server.ts';
import { writeInTurn } from '../../platform/write-queue.server.ts';
import { catchupActive } from './catchup-state.server.ts';
import { readHead, type Checkout } from './checkout.server.ts';
import { FILES_TITLE } from './deck-history.wire.ts';
import { bindExperiment, confirmExperiment } from './experiment-owner.server.ts';
import {
	indexLocked, indexSnapshot, indexStaysLocked, lockWait, rebuildIndex, reclaimIndexLock, sameIndex, stagedNotice
} from './index-lock.server.ts';
import { unchanged } from './known-files.server.ts';
import { blobName, candidate, difference, onlyParent, readIndex, treeOf, visibleFiles, type Tree } from './objects.server.ts';
import { report, stillCurrent, type WriteProgress } from './recovery.server.ts';
import { compareDisk, distinctPaths, locate, publishFile, regularFile } from './worktree.server.ts';
import { NoRecord } from './write.model.ts';
import { ObjectName, WritePath } from './write.values.ts';
import type { FileChange, FileMode, WriteReport } from './write.wire.ts';
import { recheckWriter, type WriterCheckout } from './writer-guard.server.ts';

/** 명령의 거절과 상태 조회, 자동 저장의 로그가 함께 쓴다. */
export type SaveBlock = { message: string; paths: string[] };

/** 저장하는 동안에만 보인 까닭은 보고에 싣는다. 그 뒤에 파일과 인덱스를 다시 읽어서는 찾을 수 없다. */
export type SaveReport = WriteReport & { block?: SaveBlock };

/** 까닭을 더 좁히지 못했을 때의 안내다. */
export const saveFailed = '작업 사본을 저장하지 못했습니다. 디스크 공간과 폴더 권한을 확인하고 hub save를 다시 실행하세요.';

/** 판정을 되풀이하는 동안 방해가 그치지 않았을 때의 안내다. */
export const indexBusy = '다른 Git 작업이 인덱스를 계속 잠그거나 바꾸고 있어 멈췄습니다. 그 작업을 마친 뒤 hub save를 실행하세요.';
const busy = (head: ObjectName): SaveReport => ({ ...report(head, 'external'), block: { message: indexBusy, paths: [] } });

/** 소유 기록과 허가를 마지막으로 확인한다. 관리 표시가 없는 일반 Git은 저장할 수 없다. */
function confirmSaver(site: Checkout) {
	confirmExperiment(site);
	if (!lstatSync(join(site.gitDir, 'presentation-hub-writer'), { throwIfNoEntry: false })) {
		throw new Error('실험 쓰기 표시가 없습니다.');
	}
}

/** 판정이 끝날 때마다 인덱스가 바뀌는 일은 다른 Git이 쉬지 않고 쓸 때뿐이다. 그때는 쓰기 큐를 놓고 다음 저장에 맡긴다. */
const JUDGE_LIMIT = 10;

/**
 * 다른 Git이 인덱스를 쓰는 동안의 판정으로는 저장하지 않는다. 판정하는 사이에 잠갔거나 이미 바꾸고 풀었으면 처음부터 다시 판정한다.
 * 판정과 다음 단계 사이에는 기다리는 일이 없어야 한다. 끝내 판정하지 못하면 unsettled를 돌려준다.
 */
async function whileUnlocked<T>(site: Checkout, judge: () => Promise<T>, unsettled: T): Promise<T> {
	const wait = lockWait();
	for (let left = JUDGE_LIMIT; left > 0 && !await indexStaysLocked(site, wait); left--) {
		const index = indexSnapshot(site);
		const result = await judge();
		confirmSaver(site);
		// 잠금부터 본다. 그 뒤에 잠근 Git이 인덱스를 바꾸면 다음 비교에서 드러난다.
		if (!indexLocked(site) && sameIndex(site, index)) return result;
	}
	return unsettled;
}

/** 작업 트리를 맞추던 기록은 이 경로에서 처리하지 않는다. 파일 편집과 무관한 HEAD 변경도 거절한다. */
const undisturbed = async (site: Checkout, expected: ObjectName) =>
	await stillCurrent(site, expected, new NoRecord()) && !catchupActive(site);

async function blocked(site: Checkout, expected: ObjectName): Promise<SaveReport | null> {
	if (!await undisturbed(site, expected)) {
		const current = await readHead(site);
		return report(current, current.text === expected.text ? 'journal' : 'conflict');
	}
	confirmSaver(site);
	return null;
}

/** 브랜치를 옮기기 직전에 앞뒤 커밋을 적고 인덱스를 맞추면 지운다. */
const recordOf = (site: Pick<WriterCheckout, 'gitDir'>) => join(site.gitDir, 'hub-save.json');
const recordText = (from: string, to: string) => JSON.stringify({ from, to });

/**
 * 끊긴 저장이 인덱스에 남긴 앞 커밋의 트리다. 앞 커밋과 같은 인덱스라도 저장 기록이 없으면 사용자가 그렇게 스테이징한 것이므로
 * 자동 복구로 지우지 않는다.
 */
async function interruptedTree(site: Checkout, head: ObjectName): Promise<Tree | null> {
	const file = regularFile(recordOf(site));
	if (!file) return null;
	const from = await onlyParent(site, head);
	return from && Buffer.from(file.bytes).toString('utf8') === recordText(from.text, head.text) ? treeOf(site, from) : null;
}

/** 인덱스가 HEAD와 같아졌으면 끊긴 저장도 끝난 것이다. 기록이 남으면 그 뒤의 스테이징을 끊긴 저장으로 잘못 읽는다. */
function clearRecord(site: Checkout) {
	if (regularFile(recordOf(site))) unlinkSync(recordOf(site));
}

/**
 * CAS 뒤 종료되면 인덱스는 없거나 앞 커밋일 수 있다. read-tree에 -u를 주지 않아 편집자가 다시 고친 파일과
 * 시작 커밋으로 되돌린 파일도 보존한다. 저장이 다시 시작하면 그 차이는 새 변경으로 읽힌다.
 */
async function alignIndex(
	site: Checkout, head: ObjectName, tree: Tree, before?: Tree, progress?: WriteProgress
): Promise<SaveReport | null> {
	const { aligned, denied } = await whileUnlocked(site, async () => {
		await recheckWriter(site);
		const index = await readIndex(site);
		const aligned = !!index && !difference(index, tree).length;
		return { aligned, denied: aligned ? await blocked(site, head) : null };
	}, { aligned: false, denied: busy(head) });
	if (denied) return denied;
	if (aligned) {
		clearRecord(site);
		return null;
	}
	const previous = before ?? await interruptedTree(site, head);
	const known = async () => {
		if (!lstatSync(join(site.gitDir, 'index'), { throwIfNoEntry: false })) return true;
		const now = await readIndex(site);
		return !!now && (!difference(now, tree).length || (!!previous && !difference(now, previous).length));
	};
	if (!await known()) return report(head, 'external');
	const stop = await blocked(site, head);
	if (stop) return stop;
	const rebuilt = await rebuildIndex(site, head, async () => {
		if (!await known() || !await undisturbed(site, head)) return false;
		confirmSaver(site);
		return true;
	}, async () => {
		// 잠금을 풀 때 기록이 남아 있으면, 그 사이에 끊긴 뒤의 정상 스테이징을 끊긴 저장으로 잘못 읽는다.
		await progress?.('index');
		const restored = await readIndex(site);
		if (!restored || difference(restored, tree).length || !await undisturbed(site, head)) return false;
		confirmSaver(site);
		clearRecord(site);
		return true;
	});
	return rebuilt ? null : await blocked(site, head) ?? report(head, 'external');
}

/**
 * 끊긴 저장의 잠금과 인덱스만 마무리하고 새 커밋은 만들지 않는다. 그 뒤의 편집은 다음 저장의 몫이다.
 * 사용자가 스테이징한 변경이나 풀리지 않는 다른 Git의 잠금은 그대로 두며, 그 까닭은 saveBlock이 알린다.
 */
export async function recoverSave(target: WriterCheckout): Promise<void> {
	if (!indexLocked(target) && !regularFile(recordOf(target))) return;
	await writeInTurn(async () => {
		const site = await bindExperiment(target);
		reclaimIndexLock(site);
		if (!regularFile(recordOf(site))) return;
		const head = await readHead(site);
		await alignIndex(site, head, await treeOf(site, head));
	});
}

const named = (paths: string[]) => paths.slice(0, 5).join(', ') + (paths.length > 5 ? ' 외 ' + (paths.length - 5) + '개' : '');

/** 저장이 멈출 까닭을 읽기만 해서 찾는다. 저장과 같은 순서로 보며 인덱스와 파일을 바꾸지 않는다. */
export async function saveBlock(target: WriterCheckout): Promise<SaveBlock | null> {
	const site = await bindExperiment(target);
	if (await indexStaysLocked(site)) {
		return { message: '다른 Git 작업이 인덱스를 잠그고 있어 멈췄습니다. 그 작업을 마친 뒤 hub save를 실행하세요. ' +
			'실행 중인 Git이 없으면 git rev-parse --git-path index.lock이 알려 주는 파일을 치우세요.', paths: [] };
	}
	const head = await readHead(site);
	const tree = await treeOf(site, head);
	if (lstatSync(join(site.gitDir, 'index'), { throwIfNoEntry: false })) {
		const index = await readIndex(site);
		const staged = index ? difference(index, tree) : [];
		const previous = staged.length ? await interruptedTree(site, head) : null;
		if (!index || (staged.length && !(previous && !difference(index, previous).length))) {
			return { message: stagedNotice, paths: staged };
		}
	}
	const disk = await compareDisk(site, tree);
	if (!disk) {
		const added = (await visibleFiles(site)).filter((path) => !tree.has(path));
		const refused = added.filter((path) => !WritePath.parse(path));
		const paths = refused.length ? refused : added;
		return { message: '저장할 수 없는 이름이 있어 멈췄습니다. 다른 Git 저장소가 든 폴더는 작업 사본 밖으로 옮기고, ' +
			'대소문자만 다른 이름은 바꾼 뒤 hub save를 실행하세요: ' + named(paths), paths };
	}
	const paths = disk.unsafe.map((path) => path.text);
	return paths.length ? { message: '일반 파일로 읽을 수 없는 경로가 있어 저장하지 못했습니다. 링크와 너무 큰 파일은 ' +
		'작업 사본 밖으로 옮기거나 일반 파일로 바꾼 뒤 hub save를 실행하세요: ' + named(paths), paths } : null;
}

/** 임시 인덱스가 읽어 둔 변경 이외의 경로나 바이트를 커밋에 넣지 않았는지 대조한다. */
function matches(site: Checkout, before: Tree, after: Tree, changes: FileChange[]): boolean {
	const expected = new Map(before);
	for (const { path, bytes, mode } of changes) {
		if (bytes === null) expected.delete(path);
		else if (mode) expected.set(path, { mode, oid: blobName(site, bytes) });
		else return false;
	}
	return difference(expected, after).length === 0;
}

/**
 * 쓰기 큐 안에서 관리·파일 편집권·충돌 부재를 확인한 뒤 호출한다. 변경이 없으면 현재 커밋을 돌려준다.
 * 실패 뒤에는 HEAD를 다시 읽어서 호출한다. 이전 작업의 기록을 지우거나 실험 파일을 교체하지 않는다.
 * 파일은 그 기기의 편집자가 고친 것이므로, 다른 기기에서 반영이나 요청을 보내다가 저장하게 되어도 허브의 이름으로 남긴다.
 */
export function saveExperiment(
	target: WriterCheckout, expected: string, progress?: WriteProgress,
	message?: (before: Tree, changes: readonly FileChange[]) => string
): Promise<SaveReport> {
	return byHub(() => writeInTurn(async () => {
		if (target.branch === 'main' || target.gitDir === target.commonDir || ('owner' in target && target.owner !== 'files')) {
			throw new Error('파일 편집용 실험만 저장할 수 있습니다.');
		}
		const site = await bindExperiment(target);
		reclaimIndexLock(site);
		const head = await readHead(site);
		if (head.text !== expected) return report(head, 'conflict');
		const denied = await blocked(site, head);
		if (denied) return denied;
		const before = await treeOf(site, head);
		const pending = await alignIndex(site, head, before);
		if (pending) return pending;
		const disk = await compareDisk(site, before);
		if (!disk || disk.changes.length !== disk.different.length) return report(head, 'invalid');
		const stop = await blocked(site, head);
		if (stop) return stop;
		// 매체를 더한 저장은 실제 담을 파일과 원문을 대조한 뒤에만 원래 이름을 메시지에 넣는다.
		const subject = message?.(before, disk.changes) ?? FILES_TITLE;
		if (!disk.changes.length) return report(head, null);

		const next = await candidate(site, head, before, disk.changes, subject);
		const after = await treeOf(site, next);
		if (!matches(site, before, after, disk.changes)) return report(head, 'invalid');
		if (message) await progress?.('candidate', next.text);
		else await progress?.('candidate');
		// 파일은 여기서 다시 읽지 않는다. 그동안의 편집은 다음 저장의 몫이다.
		const changed = await whileUnlocked(site, async () => {
			await recheckWriter(site);
			const index = await readIndex(site);
			return !index || difference(index, before).length ? report(head, 'external') : blocked(site, head);
		}, busy(head));
		if (changed) return changed;
		publishFile(site, recordOf(site), Buffer.from(recordText(head.text, next.text)), 0o600, () => {
			confirmSaver(site);
			return true;
		});
		try {
			await moveBranch(site.root, site.ref, head.text, next.text);
		} catch (error) {
			const current = await readHead(site);
			if (current.text === head.text) throw error;
			if (current.text !== next.text) return report(current, 'conflict');
		}
		await progress?.('moved');
		return await alignIndex(site, next, after, before, progress) ??
			report(next, null, disk.different.map((path) => path.text));
	}));
}

type HubFile = { path: WritePath; bytes: Uint8Array; mode: FileMode };

/**
 * 허브가 만든 파일을 작업 사본에 놓는다. 커밋에 없던 이름은 비어 있을 때만, 있던 파일은 그 내용 그대로일 때만 놓는다.
 * 끝내 커밋하지 못하면 놓은 뒤로 아무도 고치지 않은 파일만 앞 내용으로 되돌리거나 거둔다.
 */
function placeFiles(site: Checkout, before: Tree, files: readonly HubFile[]) {
	const bits = (mode: FileMode) => (mode === '100755' ? 0o777 : 0o666) & ~process.umask();
	const stat = (file: string) => lstatSync(file, { bigint: true, throwIfNoEntry: false });
	const placed: { file: string; now: BigIntStats; old: ReturnType<typeof regularFile> }[] = [];
	const undo = () => {
		for (const { file, now, old } of placed) {
			const ours = () => unchanged(now, stat(file));
			if (old) publishFile(site, file, old.bytes, bits(old.mode), ours);
			else if (ours()) unlinkSync(file);
		}
	};
	try {
		for (const { path, bytes, mode } of files) {
			const file = locate(site, path, true);
			const entry = before.get(path.text);
			let old: ReturnType<typeof regularFile> = null;
			const untouched = () => {
				if (!file) return false;
				old = regularFile(file);
				return entry ? old?.mode === entry.mode && blobName(site, old.bytes) === entry.oid : !old;
			};
			if (!file || !publishFile(site, file, bytes, bits(mode), untouched, (now) => placed.push({ file, now, old }))) {
				undo();
				return null;
			}
		}
	} catch (error) {
		undo();
		throw error;
	}
	return undo;
}

/**
 * 방금 저장한 커밋 위에 허브가 만든 파일만 더하거나 바꾼다. 저장한 뒤에 편집자가 고친 다른 파일은 커밋에 넣지 않고 다음 저장에 맡기고,
 * 바꿀 파일을 고쳤으면 멈춘다. 파일을 브랜치보다 먼저 놓는다. 그 사이에 끊기면 고친 파일로 남아 다음 저장이 담지만, 차례가 반대면
 * 다음 저장이 앞 내용으로 되돌린 것으로 읽는다.
 */
export function putFiles(
	target: WriterCheckout, expected: string, files: readonly { path: string; bytes: Uint8Array }[], message: string
): Promise<WriteReport> {
	return writeInTurn(async () => {
		if (!('owner' in target) || target.owner !== 'files') throw new Error('파일 편집용 실험에만 더할 수 있습니다.');
		const site = await bindExperiment(target);
		const head = await readHead(site);
		if (head.text !== expected) return report(head, 'conflict');
		const before = await treeOf(site, head);
		const stop = await blocked(site, head) ?? await alignIndex(site, head, before);
		if (stop) return stop;
		const own = files.flatMap(({ path, bytes }): HubFile[] => {
			const name = WritePath.parse(path);
			return name ? [{ path: name, bytes, mode: before.get(path)?.mode ?? '100644' }] : [];
		});
		const names = own.map(({ path }) => path.text);
		if (own.length !== files.length || new Set(names).size !== names.length ||
			!distinctPaths(new Set([...before.keys(), ...names]))) return report(head, 'invalid');
		const changes = own.map(({ path, bytes, mode }): FileChange => ({ path: path.text, bytes, mode }));
		const next = await candidate(site, head, before, changes, message);
		const after = await treeOf(site, next);
		if (!matches(site, before, after, changes)) return report(head, 'invalid');
		const denied = await whileUnlocked(site, async () => {
			await recheckWriter(site);
			const index = await readIndex(site);
			return !index || difference(index, before).length ? report(head, 'external') : blocked(site, head);
		}, busy(head));
		if (denied) return denied;

		const undo = placeFiles(site, before, own);
		if (!undo) return report(head, 'external');
		try {
			publishFile(site, recordOf(site), Buffer.from(recordText(head.text, next.text)), 0o600, () => {
				confirmSaver(site);
				return true;
			});
			await moveBranch(site.root, site.ref, head.text, next.text);
		} catch (error) {
			const current = await readHead(site);
			if (current.text !== next.text) {
				undo();
				throw error;
			}
		}
		// 커밋과 파일은 이미 놓였다. 인덱스만 남았으면 다음 명령이나 저장이 앞에서 마무리한다.
		await alignIndex(site, next, after, before).catch(() => null);
		return report(next, null, names);
	});
}
