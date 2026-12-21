/** HEAD와 대조하는 작업 트리. 인덱스의 캐시·필터·시각에 기대지 않고 원문과 실행 비트를 읽는다. */
import { randomUUID } from 'node:crypto';
import {
	closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync,
	renameSync, unlinkSync, writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { GIT_BUFFER_LIMIT } from '../../platform/git.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { blobName, visibleFiles, type Entry, type Tree } from './objects.server.ts';
import { WritePath } from './write.values.ts';
import type { FileChange, FileMode } from './write.wire.ts';

/** null은 파일의 부재다. 확인할 수 없는 파일과 구별한다. */
type Image = { bytes: Uint8Array; mode: FileMode } | null;
const unsafe = Symbol('확인할 수 없는 경로');

/** 모든 차이를 분류한 뒤에만 복구하거나 확인받는다. */
export type DiskChanges = {
	different: WritePath[];
	unknown: WritePath[];
	changes: FileChange[];
};

/** 쓰려는 이름 둘이 같은 파일을 가리키거나 파일과 폴더가 서로 바뀌는 경우에는 진행하지 않는다. */
export function distinctPaths(names: Iterable<string>): boolean {
	const seen = new Set<string>();
	for (const name of names) {
		const key = name.normalize('NFC').toLowerCase();
		if (!WritePath.parse(name) || seen.has(key)) return false;
		seen.add(key);
	}
	for (const key of seen) {
		for (let i = key.indexOf('/'); i !== -1; i = key.indexOf('/', i + 1)) {
			if (seen.has(key.slice(0, i))) return false;
		}
	}
	return true;
}

/** 조상 하나씩 확인한다. 새 폴더가 필요하면 확인한 마지막 폴더 바로 아래에만 만든다. */
export function locate(site: Checkout, path: WritePath, create: boolean): string | null {
	const parts = path.text.split('/');
	const leaf = parts.pop();
	if (!leaf) throw new Error('파일 이름이 없습니다.');
	let dir = site.root;
	for (const name of parts) {
		dir = join(dir, name);
		let stat = lstatSync(dir, { throwIfNoEntry: false });
		if (!stat) {
			if (!create) return null;
			mkdirSync(dir);
			stat = lstatSync(dir);
		}
		if (!stat.isDirectory() || realpathSync.native(dir).normalize('NFC') !== dir.normalize('NFC') ||
			lstatSync(join(dir, '.git'), { throwIfNoEntry: false })) throw new Error('작업 폴더를 확인할 수 없습니다.');
	}
	return join(dir, leaf);
}

/** 열린 파일도 검사해 이름 검사 뒤 링크나 장치로 바뀌면 읽거나 덮지 않는다. */
export function regularFile(file: string): Exclude<Image, null> | null {
	const original = lstatSync(file, { throwIfNoEntry: false, bigint: true });
	if (!original) return null;
	if (!original.isFile() || original.nlink !== 1n || original.size > BigInt(GIT_BUFFER_LIMIT) ||
		realpathSync.native(file).normalize('NFC') !== file.normalize('NFC')) throw new Error('일반 파일을 확인할 수 없습니다.');
	const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = fstatSync(fd, { bigint: true });
		if (!stat.isFile() || stat.ino !== original.ino || stat.dev !== original.dev || stat.nlink !== 1n) {
			throw new Error('읽을 파일이 달라졌습니다.');
		}
		const bytes = readFileSync(fd);
		if (stat.ctimeNs !== fstatSync(fd, { bigint: true }).ctimeNs || BigInt(bytes.length) !== stat.size) {
			throw new Error('읽는 동안 파일이 달라졌습니다.');
		}
		return { bytes, mode: stat.mode & 0o100n ? '100755' : '100644' };
	} finally {
		closeSync(fd);
	}
}

/** 읽지 못한 경로를 삭제로 보고 받아들이지 않는다. */
function readDisk(site: Checkout, path: WritePath): Image | typeof unsafe {
	try {
		const file = locate(site, path, false);
		return file === null ? null : regularFile(file);
	} catch {
		return unsafe;
	}
}

/** 파일이 없을 때에는 양쪽에서 모두 없어야 일치한다. */
function matches(site: Checkout, file: Image | typeof unsafe, entry?: Entry): boolean {
	if (file === unsafe) return false;
	if (!file || !entry) return !file && !entry;
	return file.mode === entry.mode && blobName(site, file.bytes) === entry.oid;
}

/** 다른 끝에만 있는 파일도 살핀다. 무시 규칙 뒤에 숨은 추가 대상도 확인한다. */
export async function compareDisk(site: Checkout, head: Tree, other: Tree = head): Promise<DiskChanges | null> {
	const paths = new Set([...head.keys(), ...other.keys(), ...await visibleFiles(site)]);
	if (!distinctPaths(paths)) return null;
	checkAnchor(site);
	const different: WritePath[] = [];
	const unknown: WritePath[] = [];
	const changes: FileChange[] = [];
	for (const name of [...paths].sort()) {
		const path = WritePath.parse(name);
		if (!path) return null;
		const file = readDisk(site, path);
		if (matches(site, file, head.get(name))) continue;
		different.push(path);
		if (!matches(site, file, other.get(name))) unknown.push(path);
		if (file === unsafe) continue;
		changes.push(file ? { path: name, ...file } : { path: name, bytes: null });
	}
	return { different, unknown, changes: different.length === changes.length ? changes : [] };
}

/** 같은 파일의 원문·실행 권한을 모두 확인한다. 입력 순서도 확인 화면의 순서로 고정한다. */
export function sameChanges(left: readonly FileChange[], right: readonly FileChange[]): boolean {
	return left.length === right.length && left.every((file, i) => {
		const other = right[i];
		if (file.path !== other.path || file.mode !== other.mode) return false;
		if (file.bytes === null || other.bytes === null) return file.bytes === other.bytes;
		return Buffer.from(file.bytes).equals(other.bytes);
	});
}

/** 관리 폴더와 장치가 다른 워크트리에서만 교체할 경로 옆에 임시 파일을 쓴다. */
export function publishFile(
	site: Checkout, file: string, bytes: Uint8Array, mode: number, unchanged: () => boolean
): boolean {
	checkAnchor(site);
	const dir = dirname(file);
	const staging = lstatSync(site.gitDir).dev === lstatSync(dir).dev ? site.gitDir : dir;
	const temporary = join(staging, 'hub-pending-' + randomUUID());
	let published = false;
	const fd = openSync(temporary, 'wx', 0o600);
	try {
		writeFileSync(fd, bytes, { flush: true });
		fchmodSync(fd, mode);
		checkAnchor(site);
		if (!unchanged()) return false;
		renameSync(temporary, file);
		published = true;
		return true;
	} finally {
		closeSync(fd);
		if (!published) unlinkSync(temporary);
	}
}

/** 확인한 차이 하나만 복구한다. 마지막 비교에서 달라졌으면 현재 파일을 남긴다. */
export function restoreFile(site: Checkout, current: FileChange, target: Image): boolean {
	const path = WritePath.parse(current.path);
	if (!path) return false;
	const unchanged = (): boolean => {
		const now = readDisk(site, path);
		if (now === unsafe) return false;
		if (now === null) return current.bytes === null;
		return current.bytes !== null && now.mode === current.mode && Buffer.from(now.bytes).equals(current.bytes);
	};
	checkAnchor(site);
	if (!unchanged()) return false;
	const file = locate(site, path, target !== null);
	if (!file) return false;
	if (target) {
		// 기존 파일의 읽기·쓰기 권한은 유지하고 Git이 아는 실행 비트만 맞춘다.
		const prior = lstatSync(file, { throwIfNoEntry: false })?.mode;
		const access = prior === undefined ? 0o666 & ~process.umask() : prior & 0o666;
		const execute = prior !== undefined && (prior & 0o100) ? prior & 0o111 : ((access & 0o444) >> 2) | 0o100;
		const mode = target.mode === '100755' ? access | execute : access;
		return publishFile(site, file, target.bytes, mode, unchanged);
	}
	if (!unchanged()) return false;
	unlinkSync(file);
	return true;
}
