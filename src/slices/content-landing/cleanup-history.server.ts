/** 실제로 지운 항목만 기기 데이터 폴더에 남긴다. 다른 회차의 이력은 수정하거나 지우지 않는다. */
import { createHash, randomUUID } from 'node:crypto';
import { accessSync, constants, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { CLEANUP_BATCH_SIZE, deletion, readDeletions } from './cleanup-history.wire.ts';
import type { CleanupEntry } from './sync-status.server.ts';
import { regularFile } from './worktree.server.ts';

/** 데이터 폴더는 허브와 내용의 경로 쌍에 전용이다. 소스·캐시·매체 등은 보호 경로로 받는다. */
type HistoryOptions = { dataDir: string; protectedPaths: readonly string[] };

/** read는 화면의 조회 포트다. 쓰기 실패 후에도 성공한 삭제를 메모리에서 읽을 수 있다. */
export type CleanupHistory = {
	/** 완료된 항목을 최신순으로 읽는다. 조회만으로는 폴더도 만들지 않는다. */
	read(): Promise<readonly CleanupEntry[]>;
	/** 안전한 항목부터 기록한다. 입력을 거절했거나 아직 저장하지 못한 항목이 있으면 false다. */
	record(entries: readonly CleanupEntry[]): Promise<boolean>;
	/** 미저장 항목을 재시도하고 새 삭제를 기록해도 되는지 확인한다. */
	flush(): Promise<boolean>;
};

const folder = 'cleanup-history-v1';
const fileName = /^([0-9a-f]{64})-[0-9a-f-]{36}\.json$/;

/** 아직 만들지 않은 경로도 가장 가까운 기존 부모의 실제 경로에서 대조한다. */
function location(path: string) {
	if (!isAbsolute(path)) throw new Error('이력 경로를 확인하세요.');
	let parent = resolve(path);
	while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
	const existing = realpathSync.native(parent);
	return { existing, full: join(existing, relative(parent, path)) };
}

/** 이름의 대소문자와 유니코드 정규화 차이로 같은 파일을 별도 경로로 보지 않는다. */
function contains(root: string, path: string) {
	const part = relative(root.normalize('NFC').toLowerCase(), path.normalize('NFC').toLowerCase());
	return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}

/** 데이터 폴더의 마지막 마디와 이력 폴더를 링크로 대신하지 않는다. 생성 전 보호 경로도 먼저 확인한다. */
function directory({ dataDir, protectedPaths }: HistoryOptions, create: boolean, writable: boolean, name = folder) {
	const { existing, full } = location(dataDir);
	const dir = join(full, name);
	if (full === dirname(full) || lstatSync(resolve(dataDir), { throwIfNoEntry: false })?.isSymbolicLink() ||
		protectedPaths.some((path) => {
			const source = location(path).full;
			return contains(path, dataDir) || contains(source, full) || contains(dir, source);
		})) throw new Error('정리 이력은 별도 데이터 폴더에 두세요.');
	for (const path of [full, dir]) {
		if (!lstatSync(path, { throwIfNoEntry: false })) {
			if (!create) {
				if (writable) {
					if (!lstatSync(existing).isDirectory()) throw new Error('이력을 보관할 수 없습니다.');
					accessSync(existing, constants.W_OK | constants.X_OK);
				}
				return null;
			}
			mkdirSync(path, { recursive: true, mode: 0o700 });
		}
		if (!lstatSync(path).isDirectory() || realpathSync.native(path) !== path ||
			lstatSync(join(path, '.git'), { throwIfNoEntry: false })) throw new Error('정리 이력 폴더가 바뀌었습니다.');
	}
	if (writable) accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK);
	return dir;
}

/** 삭제 이력과 같은 보호 경계를 쓰되 회차를 확인할 때 이력 전체를 열지 않는다. */
export function cleanupScheduleDirectory(options: HistoryOptions) {
	// 수동으로 만든 작업 사본은 관리 폴더 바깥에도 있다.
	for (let parent = location(options.dataDir).existing; parent !== dirname(parent); parent = dirname(parent)) {
		if (lstatSync(join(parent, '.git'), { throwIfNoEntry: false })) throw new Error('정리 일정은 저장소 밖에 두세요.');
	}
	const dir = directory(options, true, true, 'cleanup-schedule-v1');
	if (!dir) throw new Error('정리 일정 폴더가 없습니다.');
	return dir;
}

/** 파일 안의 모든 바이트를 확인해 완성된 묶음과 쓰다가 끊긴 묶음을 구분한다. */
function digest(bytes: Uint8Array) {
	return createHash('sha256').update(bytes).digest('hex');
}

/** 매번 새 파일만 열어 동시 기록과 재시도도 기존 이력을 덮지 않는다. */
async function persist(options: HistoryOptions, entries: readonly CleanupEntry[]) {
	const dir = directory(options, true, true);
	if (!dir) throw new Error('이력 폴더가 없습니다.');
	const bytes = Buffer.from(JSON.stringify({ version: 1, entries }));
	const path = join(dir, digest(bytes) + '-' + randomUUID() + '.json');
	const file = await open(path, 'wx', 0o600);
	try {
		if (directory(options, false, true) !== dir) throw new Error('정리 이력 폴더가 바뀌었습니다.');
		await file.writeFile(bytes);
		await file.sync();
		const stored = regularFile(path);
		if (!stored || !bytes.equals(stored.bytes)) throw new Error('정리 이력 기록을 확인하지 못했습니다.');
	} finally {
		await file.close();
	}
}

/** 한 파일이 손상되거나 사라져도 다른 회차의 성공분은 숨기지 않는다. */
function load(dir: string, name: string) {
	const match = fileName.exec(name);
	if (!match) return [];
	try {
		const path = join(dir, name);
		if (lstatSync(path).size > CLEANUP_BATCH_SIZE * 512) return [];
		const image = regularFile(path);
		if (!image || digest(image.bytes) !== match[1]) return [];
		return readDeletions(new TextDecoder('utf-8', { fatal: true }).decode(image.bytes));
	} catch {
		return [];
	}
}

/** 같은 범주·이름·삭제 시각의 중복 전달만 합친다. 나중에 다시 만든 파일의 삭제는 별도 이력이다. */
function key(entry: CleanupEntry) {
	return JSON.stringify([entry.category, entry.name, Date.parse(entry.deletedAt)]);
}

/** 기록을 직렬화하고 GET에서는 쓰기 큐나 미완 회차의 종료를 기다리지 않는다. */
export function createCleanupHistory(options: HistoryOptions): CleanupHistory {
	const pending = new Map<string, CleanupEntry>();
	let writing = Promise.resolve(true);

	/** 저장이 확인된 묶음만 보류 목록에서 지운다. */
	async function save() {
		if (!pending.size) directory(options, false, true);
		const entries = [...pending.values()];
		for (let i = 0; i < entries.length; i += CLEANUP_BATCH_SIZE) {
			const batch = entries.slice(i, i + CLEANUP_BATCH_SIZE);
			await persist(options, batch);
			for (const item of batch) pending.delete(key(item));
		}
		return true;
	}

	/** 디스크 예외 원문을 호출자에게 넘기지 않는다. 뒤의 요청은 같은 성공분부터 재시도한다. */
	function flush() {
		writing = writing.then(save).catch(() => false);
		return writing;
	}

	/** 호출자가 건넨 배열을 보관하지 않고 허용한 필드만 새로 만든다. */
	async function record(entries: readonly CleanupEntry[]) {
		let valid = true;
		for (const raw of entries) {
			const item = deletion(raw);
			if (item) pending.set(key(item), item);
			else valid = false;
		}
		return await flush() && valid;
	}

	/** 파일 목록을 읽는 도중 저장을 마쳐도 보류 목록에서 빠진 항목을 잃지 않는다. */
	async function read() {
		const collected = new Map(pending);
		try {
			const dir = directory(options, false, false);
			if (dir) {
				for (const name of await readdir(dir)) {
					for (const item of load(dir, name)) collected.set(key(item), item);
				}
			}
		} catch {
			if (!collected.size) throw new Error('정리 이력을 읽을 수 없습니다.');
		}
		return Array.from(collected.values(), (item) => ({ ...item }))
			.sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt));
	}

	return { read, record, flush };
}
