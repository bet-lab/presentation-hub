/** HEAD와 대조하는 작업 트리. 인덱스의 캐시·필터·시각에 기대지 않고 원문과 실행 비트를 읽는다. */
import { randomUUID } from 'node:crypto';
import {
	closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync,
	renameSync, unlinkSync, writeFileSync, type BigIntStats
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { GIT_BUFFER_LIMIT } from '../../platform/git.server.ts';
import { together } from '../../platform/together.server.ts';
import { checkAnchor, REPLACED_TRIES, type Checkout } from './checkout.server.ts';
import {
	knownFile, knownFolder, rememberDisk, rememberedOid, unchanged, type KnownFile, type KnownFolder
} from './known-files.server.ts';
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
 * find와 read는 확인할 수 없는 경로에서 던진다. find는 파일을 열지 않는다. recall이 앞선 대조에서 본 그대로라고 알려 준 폴더의 이름은 다시
 * 읽지 않는다. sweep은 폴더와 파일의 지금 상태를 새로 보는 훑기 한 번이다. now는 위의 폴더를 모두 확인한 파일의 지금 상태이고, kept에는
 * 이름을 읽기 앞뒤로 그대로였던 폴더가 남는다. forget은 다시 읽기 전에 앞서 읽은 이름을 잊는다.
 */
function openDisk(site: Checkout, recall: (name: string, stat: BigIntStats) => KnownFolder | null) {
	const at = Date.now();
	type Folder = KnownFolder;
	const folders = new Map<string, Folder | null>();
	const place = (name: string) => name === '.' ? site.root : site.root + '/' + name;
	const entries = (name: string) => new Set(readdirSync(place(name)).map((entry) => entry.normalize('NFC')));
	const lists = ({ names }: Folder, name: string) => names.has(basename(name).normalize('NFC'));

	/** 뿌리의 이름은 '.'이다. 없는 폴더는 null이다. */
	function folder(name: string): Folder | null {
		const cached = folders.get(name);
		if (cached !== undefined) return cached;
		const parent = name === '.' ? null : folder(dirname(name));
		const stat = name === '.' || parent ? statOf(place(name)) : undefined;
		const known = stat ? recall(name, stat) : null;
		if (stat && (!stat.isDirectory() || (parent && (!lists(parent, name) || (!known && statOf(place(name + '/.git'))))))) {
			throw new Error('작업 폴더를 확인할 수 없습니다.');
		}
		const found = known ?? (stat ? { stat, names: entries(name), at } : null);
		folders.set(name, found);
		return found;
	}

	function sweep() {
		const settled = new Map<string, Folder | null>();
		const kept = new Map<string, KnownFolder>();
		/**
		 * 끝에서 다시 본 폴더다. 처음 만나는 폴더도 있다. 그 아래에 기억으로만 본 파일뿐인 때다. 읽거나 기억한 뒤로 항목이 늘거나 줄었으면 지금
		 * 있는 이름을 새로 읽는다. 폴더로 확인할 수 없으면 null이다.
		 */
		function settle(name: string): Folder | null {
			const cached = settled.get(name);
			if (cached !== undefined) return cached;
			const parent = name === '.' ? null : settle(dirname(name));
			const stat = name === '.' || (parent && lists(parent, name)) ? statOf(place(name)) : undefined;
			let found: Folder | null = null;
			const met = folders.get(name);
			if (stat?.isDirectory() && met !== null) {
				const before = met ?? recall(name, stat);
				if (before && unchanged(before.stat, stat)) found = before;
				else if (name === '.' || !statOf(place(name + '/.git'))) found = { stat, names: entries(name), at };
				if (found && (found === before || unchanged(stat, statOf(place(name))))) kept.set(name, found);
			}
			settled.set(name, found);
			return found;
		}
		return {
			kept,
			now({ text }: WritePath): BigIntStats | undefined {
				try {
					const parent = settle(dirname(text));
					return parent && lists(parent, text) ? statOf(place(text)) : undefined;
				} catch {
					return undefined;
				}
			}
		};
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
		sweep,
		forget: () => folders.clear()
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
 * 추적하지 않는 파일의 목록과 트리에 든 파일을 함께 읽는다. 읽는 동안에는 다른 요청에 차례를 주고, 둘 다 끝난 뒤에 쉬지 않고 모든
 * 파일이 읽은 그대로인지 다시 본다. 결과는 끝난 순간의 차이다. 다만 추적하지 않는 파일의 목록은 한 번만 읽으므로, 읽은 뒤에 새로 생긴
 * 파일은 다음 대조가 찾는다.
 */
export function compareDisk(
	site: Checkout, head: ReadonlyTree, other: ReadonlyTree = head, only: (path: string) => boolean = () => true
): Promise<DiskChanges | null> {
	return compare(site, head, other, only);
}

/**
 * 라이브의 대조다. 마지막 훑기는 모든 폴더와 파일의 상태를 똑같이 매번 읽는다. 앞에서 읽은 뒤로 상태가 그대로인 폴더의 이름과, 상태가
 * 그대로이면서 head와 같았던 파일만 다시 열지 않는다. 그런 파일은 마지막 훑기에서 한 번만 보고, 달라졌으면 원문을 읽은 뒤 다시 훑는다.
 * head와 다른 파일은 늘 원문을 읽으므로 덮거나 지울 파일을 기억으로 판정하는 일은 없다. all은 모든 폴더와 파일을 다시 읽는다.
 * alongside에는 함께 시작한 다른 확인을 준다. 그것이 모두 끝난 뒤에야 추적하지 않는 파일의 목록을 읽고 마지막 훑기를 한다. 그래서 겹쳐
 * 읽어도 하나씩 기다릴 때와 같이, 그 확인이 끝날 때까지 바뀌거나 새로 생긴 것을 모두 찾는다. 그 확인이 실패하면 같은 오류로 끝난다.
 */
export function compareLive(
	site: Checkout, head: ReadonlyTree, other: ReadonlyTree = head, { all = false, alongside }: { all?: boolean; alongside?: Promise<unknown> } = {}
): Promise<DiskChanges | null> {
	return compare(site, head, other, () => true, { all, alongside });
}

async function compare(
	site: Checkout, head: ReadonlyTree, other: ReadonlyTree, only: (path: string) => boolean,
	live?: { all: boolean; alongside?: Promise<unknown> }
): Promise<DiskChanges | null> {
	const at = Date.now();
	type Change = { file: Image | typeof unsafe; expected: boolean };
	const judge = (path: WritePath, file: Image | typeof unsafe): Change | null =>
		matches(site, file, head.get(path.text)) ? null : { file, expected: matches(site, file, other.get(path.text)) };
	const disk = openDisk(site, (name, stat) => live && !live.all ? knownFolder(site, name, stat) : null);
	/** 앞선 대조가 head와 같다고 확인했고 지금도 그 상태 그대로인 파일이다. */
	const known = ({ text }: WritePath, stat: BigIntStats | undefined): KnownFile | null => {
		const file = stat ? knownFile(site, text, stat) : null;
		const entry = head.get(text);
		return file && stat && file.oid === entry?.oid && modeOf(stat) === entry.mode ? file : null;
	};
	/** later는 마지막 훑기에서 기억과 견주기로 하고 아직 보지 않은 파일이다. */
	const seen = new Map<string, { path: WritePath; stat?: BigIntStats; change: Change | null; later?: true }>();
	const look = async (names: Iterable<string>, trust = live !== undefined && !live.all) => {
		checkAnchor(site);
		let since = performance.now();
		for (const name of names) {
			const path = seen.has(name) ? null : WritePath.parse(name);
			if (!path) continue;
			const entry = trust ? head.get(name) : undefined;
			if (entry && rememberedOid(site, name) === entry.oid) {
				seen.set(name, { path, change: null, later: true });
				continue;
			}
			try {
				const stat = disk.find(path);
				seen.set(name, stat ? { path, stat, change: judge(path, disk.read(path, stat)) } : { path, change: judge(path, null) });
			} catch {
				seen.set(name, { path, change: judge(path, unsafe) });
			}
			if (performance.now() - since > SLICE_MS) {
				await turn();
				since = performance.now();
			}
		}
	};
	const tracked = new Set([...head.keys(), ...other.keys()].filter(only));
	const visibleNow = () => visibleFiles(site);
	const [visible] = await together([live?.alongside ? live.alongside.then(visibleNow) : visibleNow(), look(tracked)]);
	const paths = new Set([...tracked, ...visible.filter(only)]);
	// 쓸 수 없는 이름은 여기서 모두 걸러진다. 아래에서는 모든 경로를 읽었다.
	if (!distinctPaths(paths)) return null;
	await look(paths);
	const order = [...paths].sort();
	for (let again = true; ; again = false) {
		checkAnchor(site);
		const different: WritePath[] = [];
		const unknown: WritePath[] = [];
		const unsafePaths: WritePath[] = [];
		const changes: FileChange[] = [];
		const same = new Map<string, KnownFile>();
		const moved: string[] = [];
		const last = disk.sweep();
		for (const { path, stat, change, later } of order.flatMap((name) => seen.get(name) ?? [])) {
			const now = last.now(path);
			const kept = later ? known(path, now) : null;
			if (later && !kept) moved.push(path.text);
			if (moved.length && again) continue;
			const still = kept || (stat && unchanged(stat, now));
			const found = still ? change : judge(path, readDisk(site, path));
			const entry = head.get(path.text);
			if (kept) same.set(path.text, kept);
			else if (still && stat && !found && entry) same.set(path.text, { oid: entry.oid, stat, at });
			if (!found) continue;
			different.push(path);
			if (!found.expected) unknown.push(path);
			if (found.file === unsafe) unsafePaths.push(path);
			else changes.push(found.file ? { path: path.text, ...found.file } : { path: path.text, bytes: null });
		}
		if (moved.length && again) {
			// 기억과 달라진 파일이 많아도 서버를 오래 붙들지 않게 차례를 주며 읽고, 처음부터 다시 훑는다. 그사이 또 달라진 것은 그 자리에서 읽는다.
			for (const name of moved) seen.delete(name);
			disk.forget();
			await look(moved, false);
			continue;
		}
		if (live) rememberDisk(site, { files: same, folders: last.kept });
		return { different, unknown, changes: unsafePaths.length ? [] : changes, unsafe: unsafePaths };
	}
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
