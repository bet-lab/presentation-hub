/** 파일을 덮거나 지우기 전에 실제 이름을 확보한다. 성공 판정 전까지 되돌릴 원문은 비공개 폴더에 남긴다. */
import { randomUUID } from 'node:crypto';
import {
	chmodSync, linkSync, lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import * as v from 'valibot';
import { previousDevice, rememberLocation, restoredStamp, sameLocation } from './record-location.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { confirmWriter, recheckWriter } from './writer-guard.server.ts';
import { ownerGone } from './index-lock.server.ts';
import { blobName, intact, type Entry, type Tree } from './objects.server.ts';
import { distinctPaths, locate, regularFile } from './worktree.server.ts';
import { ObjectName, WritePath } from './write.values.ts';
import type { FileChange, FileMode } from './write.wire.ts';

/** 원래 이름과 확보한 원문, 게시한 파일을 구별한다. 파일 내용은 기록에 넣지 않는다. */
const modeBits = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(0o777));
const original = v.strictObject({ oid: v.string(), mode: modeBits });
const item = v.strictObject({
	path: v.string(), before: v.nullable(original),
	next: v.nullable(v.strictObject({ inode: v.pipe(v.string(), v.regex(/^\d+:\d+:\d+$/)), mode: modeBits }))
});
const manifest = v.strictObject({
	identity: v.string(), directory: v.string(), head: v.string(), record: v.nullable(v.string()), pid: v.number(), files: v.array(item)
});
/** 한 경로의 시작 상태와 허브가 게시할 inode다. */
type Item = v.InferOutput<typeof item>;
/** 관리 폴더의 소유와 복구 범위를 묶는다. */
type Manifest = v.InferOutput<typeof manifest>;
/** HEAD에서 실제 blob까지 모두 읽은 뒤 넘겨받는 한 경로다. */
export type Replacement = { change: FileChange; target: { bytes: Uint8Array; mode: FileMode } | null };
/**
 * tree는 HEAD의 파일이고 other는 바꾸기 전 커밋의 파일이다. 커밋을 옮기지 않는 버리기에서는 둘이 같다. stored이면 other의 원문이 Git에
 * 온전할 때만 확보한 사본을 지운다. 따라잡기의 other에는 버리기로 고른 편집처럼 Git에 없는 원문도 있어 표시하지 않는다.
 */
export type Sides = { tree: Tree; other: Tree; stored?: boolean };

/** 워크트리마다 독립적이다. 진단과 GET은 유무만 본다. */
const folder = (site: Pick<Checkout, 'gitDir'>) => join(site.gitDir, 'hub-restore');
/** 심볼릭 링크 자체와 부재를 구분한다. */
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false, bigint: true });
/** 진단 중에는 보류된 복구가 있어도 손대지 않는다. */
export const pendingRestore = (site: Pick<Checkout, 'gitDir'>): boolean => !!stat(folder(site));

/** 준비한 사본을 넣은 디렉터리만 뒤이어 사용한다. 링크나 교체한 디렉터리는 거절한다. */
function directory(dir: string): string {
	const info = stat(dir);
	if (!info?.isDirectory() || (info.mode & 0o077n)) throw new Error('복구 폴더가 바뀌었습니다.');
	return info.dev + ':' + info.ino;
}

/** 재시작에서도 새로 생긴 같은 이름의 파일을 허브가 게시한 것으로 보지 않는다. */
function inode(path: string): string | null {
	const info = stat(path);
	return info && info.isFile() ? [info.dev, info.ino, info.birthtimeNs].join(':') : null;
}

/** 접근 권한은 실제 원본에서 가져오고 Git의 실행 비트만 적용한다. */
function permissions(prior: number | undefined, mode: FileMode): number {
	const access = prior === undefined ? 0o666 & ~process.umask() : prior & 0o666;
	const execute = prior !== undefined && (prior & 0o100) ? prior & 0o111 : ((access & 0o444) >> 2) | 0o100;
	return mode === '100755' ? access | execute : access;
}

/** 변경이 무효가 되거나 프로세스가 죽기 전에는 임시 폴더에 검토 원문이 들어가지 않는다. */
function prepare(site: Checkout, dir: string, { change, target }: Replacement, i: number): Item | null {
	const path = WritePath.parse(change.path);
	if (!path) return null;
	const file = locate(site, path, false);
	const info = file && stat(file);
	if (info && (!info.isFile() || info.nlink !== 1n)) return null;
	const mode = info ? Number(info.mode & 0o777n) : undefined;
	if ((mode === undefined) !== (change.bytes === null)) return null;
	const before = change.bytes !== null && mode !== undefined ? { oid: blobName(site, change.bytes), mode } : null;
	if (!target) return { path: path.text, before, next: null };
	const temp = join(dir, 'new-' + i);
	const access = permissions(mode, target.mode);
	writeFileSync(temp, target.bytes, { flag: 'wx', mode: 0o600, flush: true });
	chmodSync(temp, access);
	const id = inode(temp);
	if (!id) throw new Error('게시할 임시 파일을 확인할 수 없습니다.');
	return { path: path.text, before, next: { inode: id, mode: access } };
}

/** 경로로 읽었던 판이 아니라, 이름을 옮겨 실제 확보한 일반 파일의 원문과 권한을 대조한다. */
function matches(path: string, site: Checkout, oid: string, mode: number): boolean {
	const image = regularFile(path);
	return !!image && blobName(site, image.bytes) === oid && (lstatSync(path).mode & 0o777) === mode;
}

/** 원문과 실행 비트가 커밋의 항목과 같으면 그 파일은 없어도 Git에서 다시 꺼낼 수 있다. */
function committed(path: string, site: Checkout, entry: Entry | undefined): boolean {
	const image = regularFile(path);
	return !!image && !!entry && image.mode === entry.mode && blobName(site, image.bytes) === entry.oid;
}

/** 게시와 되돌리기 모두 비어 있는 이름만 얻는다. 강제 종료 뒤 같은 inode의 두 이름이 남아도 재개된다. */
function put(source: string, file: string): boolean {
	const id = inode(source);
	if (!id) return false;
	if (!stat(file)) {
		try {
			linkSync(source, file);
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
		}
	}
	if (inode(file) !== id) return false;
	unlinkSync(source);
	return true;
}

/** 대상이 추가라면 그 자리에 아무것도 쓰지 않는다. 기존 파일은 경로를 지우지 않고 비공개 이름으로 옮긴다. */
function replace(site: Checkout, entry: Item, i: number, reviewed: FileChange): boolean {
	checkAnchor(site);
	const path = WritePath.parse(entry.path);
	if (!path) return false;
	const file = locate(site, path, entry.next !== null);
	if (!file) return false;
	const old = join(folder(site), 'old-' + i);
	if (entry.before) {
		if (stat(old) || !stat(file)) return false;
		renameSync(file, old);
		const actual = regularFile(old);
		if (!actual || !reviewed.bytes || !Buffer.from(actual.bytes).equals(reviewed.bytes) ||
			actual.mode !== reviewed.mode || (lstatSync(old).mode & 0o777) !== entry.before.mode) return false;
	}
	if (!entry.next) return !stat(file);
	const next = join(folder(site), 'new-' + i);
	return locate(site, path, false) === file && inode(next) === entry.next.inode && put(next, file);
}

/** 중단 시에도 허브가 게시한 그 파일만 회수한다. 회수 순간 새로 들어온 판은 먼저 원래 이름으로 돌려놓는다. */
function undo(site: Checkout, { tree, other }: Sides, entry: Item, i: number): boolean {
	checkAnchor(site);
	const path = WritePath.parse(entry.path);
	if (!path) return false;
	const old = join(folder(site), 'old-' + i);
	const next = join(folder(site), 'new-' + i);
	const taken = join(folder(site), 'undo-' + i);
	const file = locate(site, path, false);
	if (!file) return !stat(old) && !stat(taken);
	if (entry.before && !stat(old) && entry.next && inode(file) === entry.next.inode) return false;
	const target = tree.get(entry.path);
	if (target && entry.next) {
		const ours = (name: string) => inode(name) === entry.next?.inode && matches(name, site, target.oid, entry.next.mode);
		// link가 성공하고 임시 이름을 지우기 직전 끊긴 경우다.
		if (stat(next) && inode(next) === entry.next.inode && inode(file) === entry.next.inode) unlinkSync(next);
		if (!stat(taken) && ours(file)) renameSync(file, taken);
		if (stat(taken)) {
			if (ours(taken)) unlinkSync(taken);
			else if (!put(taken, file)) return false;
		}
	}
	if (!stat(old) || put(old, file)) return true;
	// 사람이 그 자리를 이미 HEAD의 판으로 정리했다. 확보한 원문도 앞 커밋에 있으면 돌려놓을 것이 없다.
	if (!committed(file, site, target) || !committed(old, site, other.get(entry.path))) return false;
	unlinkSync(old);
	return true;
}

/** 확정한 뒤에는 목록에서 분리하고, 이 요청이 쓴 이름만 정리한다. */
function retire(site: Checkout, dir: string, plan: Manifest): void {
	checkAnchor(site);
	if (directory(dir) !== plan.directory) throw new Error('복구 폴더가 바뀌었습니다.');
	const done = join(site.gitDir, 'hub-finished-' + randomUUID());
	renameSync(dir, done);
	for (const [i, entry] of plan.files.entries()) {
		const old = join(done, 'old-' + i);
		const next = join(done, 'new-' + i);
		if (entry.before && stat(old) && matches(old, site, entry.before.oid, entry.before.mode)) unlinkSync(old);
		if (entry.next && inode(next) === entry.next.inode) unlinkSync(next);
	}
	if (readdirSync(done).some((name) => name !== 'plan.json')) throw new Error('복구 사본을 보존했습니다.');
	if (stat(join(done, 'plan.json'))) unlinkSync(join(done, 'plan.json'));
	rmdirSync(done);
}

/** 확보한 원문을 지워도 되는 근거는 앞 커밋이다. Git에서 온전히 읽지 못한 원문만 근거에서 뺀다. 다른 파일의 되돌리기까지 막지 않는다. */
export async function grounded(site: Checkout, sides: Sides, paths: readonly string[]): Promise<Sides> {
	if (!sides.stored || await intact(site, sides.other, paths)) return sides;
	const other = new Map<string, Entry>();
	for (const path of paths) {
		const entry = sides.other.get(path);
		if (entry && await intact(site, sides.other, [path])) other.set(path, entry);
	}
	return { ...sides, other };
}

/** 한 파일에서 다른 편집과 겹쳐도 나머지 원문 복원을 계속한다. 겹친 양쪽은 기록과 함께 보류한다. */
function rollback(site: Checkout, sides: Sides, plan: Manifest): boolean {
	if (directory(folder(site)) !== plan.directory) return false;
	const { files } = plan;
	let restored = true;
	for (let i = files.length - 1; i >= 0; i--) {
		try {
			if (!undo(site, sides, files[i], i)) restored = false;
		} catch {
			restored = false;
		}
	}
	if (restored) retire(site, folder(site), plan);
	return restored;
}

/** 시작 때 원래 워크트리, HEAD, 중단 기록과 게시 대상을 다시 확인한다. 불명확한 사본에는 쓰지 않는다. */
export function resumeRestore(
	site: Checkout, head: string, record: string | null, sides: Sides, unknown: readonly WritePath[], scope?: Set<string>
): boolean {
	checkAnchor(site);
	const dir = folder(site);
	const info = stat(dir);
	if (!info?.isDirectory() || (info.mode & 0o077n)) return false;
	const raw = regularFile(join(dir, 'plan.json'))?.bytes.toString();
	if (!raw) return false;
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return false;
	}
	const parsed = v.safeParse(manifest, data);
	if (!parsed.success || JSON.stringify(parsed.output) !== raw) return false;
	const plan = parsed.output;
	if (!sameLocation(site, plan.identity)) return false;
	const old = previousDevice(site.identity, plan.identity);
	plan.directory = restoredStamp(plan.directory, old);
	for (const { next } of plan.files) if (next) next.inode = restoredStamp(next.inode, old);
	if (plan.directory !== directory(dir) || plan.head !== head || plan.record !== record ||
		(plan.pid !== process.pid && !ownerGone(plan.pid)) || !distinctPaths(plan.files.map((f) => f.path)) ||
		!plan.files.length || plan.files.some((f) => (scope && !scope.has(f.path)) || sides.tree.has(f.path) !== !!f.next ||
			(f.before ? !ObjectName.parse(f.before.oid, site.format) : !f.next))) return false;
	// 중단된 이름 변경의 빈자리와 link 직후의 두 이름 외에는 낯선 파일을 하나라도 만나면 모두 보류한다.
	if (scope) {
		for (const path of unknown) {
			const i = plan.files.findIndex((f) => f.path === path.text);
			const file = locate(site, path, false);
			if (i < 0 || !file) return false;
			const originals = ['old-', 'new-', 'undo-'].map((prefix) => join(dir, prefix + i));
			if (stat(file) ? !originals.some((p) => inode(p) && inode(p) === inode(file)) :
				!stat(originals[0]) && !stat(originals[2])) return false;
		}
	}
	return rollback(site, sides, plan);
}

/** 모든 출력을 준비한 뒤 전체를 한 번 더 판정한다. 마지막 확인에 실패하거나 예외가 나면 묶음째 되돌린다. */
export async function replaceBatch(
	site: Checkout, head: string, record: string | null, sides: Sides, changes: Replacement[],
	verify: (completed: boolean) => Promise<boolean>, progress?: (path: string) => Promise<void>
): Promise<boolean> {
	checkAnchor(site);
	if (record === null) rememberLocation(site);
	const dir = join(site.gitDir, 'hub-preparing-' + randomUUID());
	mkdirSync(dir, { mode: 0o700 });
	const plan: Manifest = { identity: site.identity, directory: directory(dir), head, record, pid: process.pid, files: [] };
	let active = false;
	try {
		for (const [i, change] of changes.entries()) {
			const entry = prepare(site, dir, change, i);
			if (!entry) return false;
			plan.files.push(entry);
		}
		writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan), { flag: 'wx', mode: 0o600, flush: true });
		if (!await verify(false) || pendingRestore(site)) return false;
		checkAnchor(site);
		renameSync(dir, folder(site));
		active = true;
		for (const [i, entry] of plan.files.entries()) {
			confirmWriter(site);
			if (directory(folder(site)) !== plan.directory || !replace(site, entry, i, changes[i].change)) return false;
			if (progress) await progress(entry.path);
		}
		// 앞 커밋의 원문은 확보한 사본을 지운 뒤에도 Git에 남아 있어야 한다. 버리기로 확인받은 외부 수정은 앞 커밋에 없다.
		const kept = plan.files.filter(({ path, before }) => before && sides.other.get(path)?.oid === before.oid);
		if (sides.stored && !await intact(site, sides.other, kept.map(({ path }) => path))) return false;
		if (!await verify(true)) return false;
		checkAnchor(site);
		if (directory(folder(site)) !== plan.directory ||
			regularFile(join(folder(site), 'plan.json'))?.bytes.toString() !== JSON.stringify(plan)) return false;
		for (const [i, entry] of plan.files.entries()) {
			const path = WritePath.parse(entry.path);
			const file = path && locate(site, path, false);
			if (!file || (entry.next ? inode(file) !== entry.next.inode : stat(file))) return false;
			if (entry.before && !matches(join(folder(site), 'old-' + i), site, entry.before.oid, entry.before.mode)) return false;
		}
		retire(site, folder(site), plan);
		active = false;
		return true;
	} finally {
		if (active && pendingRestore(site)) {
			// 쓰기 권한까지 잃었다면 되돌리기도 권한을 회복한 뒤의 복구에 맡긴다.
			const found = await grounded(site, sides, plan.files.map(({ path }) => path));
			await recheckWriter(site);
			confirmWriter(site);
			rollback(site, found, plan);
		} else if (stat(dir)) retire(site, dir, plan);
	}
}
