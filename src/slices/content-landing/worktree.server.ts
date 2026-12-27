/** HEAD와 대조하는 작업 트리. 인덱스의 캐시·필터·시각에 기대지 않고 원문과 실행 비트를 읽는다. */
import { randomUUID } from 'node:crypto';
import {
	closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync,
	renameSync, unlinkSync, writeFileSync, type BigIntStats
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { GIT_BUFFER_LIMIT } from '../../platform/git.server.ts';
import { checkAnchor, REPLACED_TRIES, type Checkout } from './checkout.server.ts';
import { knownFile, knownFolder, rememberDisk, unchanged, type KnownFile, type KnownFolder } from './known-files.server.ts';
import { blobName, visibleFiles, type Entry, type ReadonlyTree } from './objects.server.ts';
import { WritePath } from './write.values.ts';
import type { FileChange, FileMode } from './write.wire.ts';

/** null은 파일의 부재다. 확인할 수 없는 파일과 구별한다. */
type Image = { bytes: Uint8Array; mode: FileMode } | null;
const unsafe = Symbol('확인할 수 없는 경로');

/** 전체 대조는 서버를 이보다 오래 붙들지 않고 다른 요청에 차례를 준다. */
const SLICE_MS = 10;

/** 모든 차이를 분류한 뒤에만 복구하거나 확인받는다. */
export type DiskChanges = {
	different: WritePath[];
	unknown: WritePath[];
	changes: FileChange[];
	/** 링크나 폴더처럼 일반 파일로 읽지 못한 경로다. 하나라도 있으면 changes는 비어 있다. */
	unsafe: WritePath[];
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

/** 이름이 실제 파일 이름과 같은 일반 파일 하나를 읽는다. 없으면 null이다. */
export function regularFile(file: string): Exclude<Image, null> | null {
	const original = lstatSync(file, { throwIfNoEntry: false, bigint: true });
	if (!original) return null;
	if (realpathSync.native(file).normalize('NFC') !== file.normalize('NFC')) throw new Error('일반 파일을 확인할 수 없습니다.');
	return readRegular(file, original);
}

/**
 * Git이 새 파일로 통째로 바꾸는 인덱스만 이것으로 읽는다. 읽는 사이에 이름이 다른 파일을 가리키게 됐으면 그 파일을 처음부터 같은
 * 기준으로 다시 읽는다. 바뀐 내용은 호출자가 처음 읽은 판과 대조해 알아낸다. 사람이 고치는 내용 파일은 읽는 사이에 바뀐 것부터가
 * 외부 편집이므로 regularFile에서 멈춘다.
 */
export function replacedFile(file: string): ReturnType<typeof regularFile> {
	for (let left = REPLACED_TRIES; ; left--) {
		const before = statOf(file);
		try {
			return regularFile(file);
		} catch (error) {
			const now = statOf(file);
			if (left === 1 || (before ? before.nlink !== 0n && unchanged(before, now) : !now)) throw error;
		}
	}
}

const modeOf = (stat: BigIntStats): FileMode => stat.mode & 0o100n ? '100755' : '100644';

/** 열린 파일도 검사해 이름 검사 뒤 링크나 장치로 바뀌면 읽거나 덮지 않는다. */
function readRegular(file: string, original: BigIntStats): Exclude<Image, null> {
	if (!original.isFile() || original.nlink !== 1n || original.size > BigInt(GIT_BUFFER_LIMIT)) {
		throw new Error('일반 파일을 확인할 수 없습니다.');
	}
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
		return { bytes, mode: modeOf(stat) };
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

const statOf = (path: string) => lstatSync(path, { throwIfNoEntry: false, bigint: true });

/**
 * 대조 한 번이 함께 쓰는 폴더의 확인. 폴더를 처음 만날 때 실제로 있는 이름까지 읽어 두고, 파일마다 조상과 실제 이름을 다시 풀지 않는다.
 * find와 read는 확인할 수 없는 경로에서 던진다. find는 파일을 열지 않는다. still은 읽은 뒤로 파일과 그 위의 폴더가 모두 그대로인지 본다.
 * recall이 앞선 대조에서 본 그대로라고 알려 준 폴더의 이름은 다시 읽지 않는다. still을 모두 부른 뒤의 kept는 끝까지 그대로였던 폴더다.
 */
function openDisk(site: Checkout, recall: (name: string, stat: BigIntStats) => KnownFolder | null) {
	const at = Date.now();
	type Folder = KnownFolder;
	const folders = new Map<string, Folder | null>();
	const settled = new Map<string, Folder | null>();
	const place = (name: string) => join(site.root, name);
	const entries = (name: string) => new Set(readdirSync(place(name)).map((entry) => entry.normalize('NFC')));
	const lists = ({ names }: Folder, name: string) => names.has(basename(name).normalize('NFC'));

	/** 뿌리의 이름은 '.'이다. 없는 폴더는 null이다. */
	function folder(name: string): Folder | null {
		const cached = folders.get(name);
		if (cached !== undefined) return cached;
		const parent = name === '.' ? null : folder(dirname(name));
		const stat = name === '.' || parent ? statOf(place(name)) : undefined;
		const known = stat ? recall(name, stat) : null;
		if (stat && (!stat.isDirectory() || (parent && (!lists(parent, name) || (!known && statOf(place(join(name, '.git')))))))) {
			throw new Error('작업 폴더를 확인할 수 없습니다.');
		}
		const found = known ?? (stat ? { stat, names: entries(name), at } : null);
		folders.set(name, found);
		return found;
	}

	/** 끝에서 다시 본 폴더다. 항목이 늘거나 줄었으면 지금 있는 이름을 새로 읽는다. 폴더로 확인할 수 없으면 null이다. */
	function settle(name: string): Folder | null {
		const cached = settled.get(name);
		if (cached !== undefined) return cached;
		const before = folders.get(name);
		const parent = name === '.' ? null : settle(dirname(name));
		const stat = before && (name === '.' || (parent && lists(parent, name))) ? statOf(place(name)) : undefined;
		let found: Folder | null = null;
		if (before && stat?.isDirectory()) {
			if (unchanged(before.stat, stat)) found = before;
			else if (name === '.' || !statOf(place(join(name, '.git')))) found = { stat, names: entries(name), at };
		}
		settled.set(name, found);
		return found;
	}

	return {
		find({ text }: WritePath): BigIntStats | null {
			const parent = folder(dirname(text));
			const stat = parent ? statOf(place(text)) : undefined;
			if (!parent || !stat) return null;
			if (!lists(parent, text)) throw new Error('일반 파일을 확인할 수 없습니다.');
			return stat;
		},
		read: ({ text }: WritePath, stat: BigIntStats) => readRegular(place(text), stat),
		still({ text }: WritePath, stat: BigIntStats): boolean {
			try {
				const parent = settle(dirname(text));
				return !!parent && lists(parent, text) && unchanged(stat, statOf(place(text)));
			} catch {
				return false;
			}
		},
		kept: () => new Map([...settled].flatMap(([name, found]): [string, KnownFolder][] =>
			found && found === folders.get(name) ? [[name, found]] : []))
	};
}

/** 파일이 없을 때에는 양쪽에서 모두 없어야 일치한다. */
function matches(site: Checkout, file: Image | typeof unsafe, entry?: Entry): boolean {
	if (file === unsafe) return false;
	if (!file || !entry) return !file && !entry;
	return file.mode === entry.mode && blobName(site, file.bytes) === entry.oid;
}

/**
 * 다른 끝에만 있는 파일도 살핀다. 무시 규칙 뒤에 숨은 추가 대상도 확인한다. only를 주면 그 밖의 경로는 읽지 않는다.
 * 읽는 동안에는 다른 요청에 차례를 주고, 마지막에는 쉬지 않고 모든 파일이 읽은 그대로인지 다시 본다.
 * 결과는 끝난 순간의 차이다. 다만 추적하지 않는 파일의 목록은 시작할 때 한 번 읽으므로, 도는 동안 새로 생긴 파일은 다음 대조가 찾는다.
 */
export function compareDisk(
	site: Checkout, head: ReadonlyTree, other: ReadonlyTree = head, only: (path: string) => boolean = () => true
): Promise<DiskChanges | null> {
	return compare(site, head, other, only);
}

/**
 * 라이브의 대조다. 모든 폴더와 파일의 상태는 똑같이 매번 읽는다. 앞에서 읽은 뒤로 상태가 그대로인 폴더의 이름과, 상태가 그대로이면서
 * head와 같았던 파일만 다시 열지 않는다. head와 다른 파일은 늘 원문을 읽으므로 덮거나 지울 파일을 기억으로 판정하는 일은 없다. all은
 * 모든 폴더와 파일을 다시 읽는다.
 */
export function compareLive(site: Checkout, head: ReadonlyTree, other: ReadonlyTree = head, all = false): Promise<DiskChanges | null> {
	return compare(site, head, other, () => true, { all });
}

async function compare(
	site: Checkout, head: ReadonlyTree, other: ReadonlyTree, only: (path: string) => boolean, live?: { all: boolean }
): Promise<DiskChanges | null> {
	const at = Date.now();
	const paths = new Set([...head.keys(), ...other.keys(), ...await visibleFiles(site)].filter(only));
	if (!distinctPaths(paths)) return null;
	checkAnchor(site);
	type Change = { file: Image | typeof unsafe; expected: boolean };
	const judge = (path: WritePath, file: Image | typeof unsafe): Change | null =>
		matches(site, file, head.get(path.text)) ? null : { file, expected: matches(site, file, other.get(path.text)) };
	const disk = openDisk(site, (name, stat) => live && !live.all ? knownFolder(site, name, stat) : null);
	const known = (path: WritePath, stat: BigIntStats): KnownFile | null => {
		const file = live && !live.all ? knownFile(site, path.text, stat) : null;
		const entry = head.get(path.text);
		return file && file.oid === entry?.oid && modeOf(stat) === entry.mode ? file : null;
	};
	const same = new Map<string, KnownFile>();
	const seen: { path: WritePath; stat?: BigIntStats; change: Change | null; file?: KnownFile | null }[] = [];
	let since = performance.now();
	for (const name of [...paths].sort()) {
		const path = WritePath.parse(name);
		if (!path) return null;
		try {
			const stat = disk.find(path);
			const file = stat && known(path, stat);
			seen.push(stat ? { path, stat, file, change: file ? null : judge(path, disk.read(path, stat)) } :
				{ path, change: judge(path, null) });
		} catch {
			seen.push({ path, change: judge(path, unsafe) });
		}
		if (performance.now() - since > SLICE_MS) {
			await turn();
			since = performance.now();
		}
	}
	checkAnchor(site);
	const different: WritePath[] = [];
	const unknown: WritePath[] = [];
	const unsafePaths: WritePath[] = [];
	const changes: FileChange[] = [];
	for (const { path, stat, change, file } of seen) {
		const still = !!stat && disk.still(path, stat);
		const now = still ? change : judge(path, readDisk(site, path));
		const entry = head.get(path.text);
		if (still && !now && entry) same.set(path.text, file ?? { oid: entry.oid, stat, at });
		if (!now) continue;
		different.push(path);
		if (!now.expected) unknown.push(path);
		if (now.file === unsafe) unsafePaths.push(path);
		else changes.push(now.file ? { path: path.text, ...now.file } : { path: path.text, bytes: null });
	}
	if (live) rememberDisk(site, { files: same, folders: disk.kept() });
	return { different, unknown, changes: unsafePaths.length ? [] : changes, unsafe: unsafePaths };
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
	site: Checkout, file: string, bytes: Uint8Array, mode: number, unchanged: () => boolean,
	onPublish?: (file: BigIntStats) => void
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
		// 경로를 다시 열면 다른 요청이 같은 이름으로 놓은 파일을 우리 것으로 오인할 수 있다.
		onPublish?.(fstatSync(fd, { bigint: true }));
		return true;
	} finally {
		closeSync(fd);
		if (!published) unlinkSync(temporary);
	}
}
