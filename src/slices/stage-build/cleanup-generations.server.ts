import { createHash } from 'node:crypto';
import { constants, linkSync, lstatSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { volume } from '../../platform/volume.server.ts';
import { withPublicationLock } from './bake-publish-lock.server.ts';
import { ownedGeneration } from './generation-files.server.ts';
import { directoryStamp, readHeads, usageDir } from './generation-use.server.ts';

type Options = {
	cacheDir: string;
	cachePath?: string;
	protectedPaths: readonly string[];
	retentionMs?: number;
	now?: () => number;
};
type Entry = { category: 'generation' | 'cache'; name: string; deletedAt: string };
type Result = { entries: Entry[]; skipped: boolean };

const info = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const inside = (base: string, path: string) => {
	const rel = relative(base, path);
	return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
};

/** 아직 없는 보호 경로도 가장 가까운 기존 조상에서 링크를 푼다. 끊긴 링크와 읽기 오류는 실패다. */
function resolved(path: string): string {
	if (info(path)) return realpathSync(path);
	const parent = dirname(path);
	if (parent === path) throw new Error('보호 경로를 확인할 수 없다');
	return join(resolved(parent), basename(path));
}

function guard(options: Options) {
	const { cacheDir, cachePath = cacheDir, protectedPaths } = options;
	if (!isAbsolute(cacheDir) || !isAbsolute(cachePath) || !protectedPaths.length || !protectedPaths.every(isAbsolute)) {
		throw new Error('보호할 폴더를 알 수 없다');
	}
	const stamp = directoryStamp(cacheDir);
	return () => {
		if (realpathSync(cachePath) !== cacheDir || directoryStamp(cacheDir) !== stamp) throw new Error('캐시 폴더가 바뀌었다');
		for (const source of protectedPaths) {
			for (const path of [source, resolved(source)]) {
				if (inside(cacheDir, path) || inside(path, cacheDir)) throw new Error('정리와 보존 경로가 겹친다');
			}
		}
	};
}

/** 확인할 수 없는 주인은 살아 있는 것으로 본다. 중단된 작업의 빈 표식만 회수한다. */
function active(home: string, name: string, owner: string): boolean {
	const path = join(home, name);
	const pid = Number(owner);
	if (!Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff) throw new Error('사용자를 확인할 수 없다');
	if (!info(path)) return false;
	directoryStamp(path);
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
	}
	rmdirSync(path);
	return false;
}

async function generations(cache: string, check: () => void, cutoff: number, deletedAt: string, result: Result) {
	const home = usageDir(cache);
	if (!info(home)) return;
	const stamp = directoryStamp(home);
	const checkHome = () => {
		check();
		if (directoryStamp(home) !== stamp) throw new Error('세대 기록 폴더가 바뀌었다');
	};
	// 읽기와 게시 등록만 같은 잠금을 쓴다. 빌더나 반영 작업이 돌면 기다리지 않고 다음 회차로 넘긴다.
	const ok = await withPublicationLock(home, async () => {
		checkHome();
		const held = new Set<string>();
		const records = [];
		for (const name of readdirSync(home)) {
			if (name.startsWith('job-')) {
				const job = /^job-([1-9]\d*)-[a-f0-9-]{36}$/.exec(name);
				if (!job || active(home, name, job[1])) return false;
			} else if (name.startsWith('open-')) {
				const opened = /^open-([a-f0-9]{16})-([1-9]\d*)$/.exec(name);
				if (!opened) return false;
				const last = info(join(home, name));
				if (!last?.isDirectory()) return false;
				if (last.mtimeMs >= cutoff || active(home, name, opened[2])) held.add(opened[1]);
			} else if (name.startsWith('watch-')) {
				const watch = /^watch-([1-9]\d*)-[a-f0-9]{64}-([a-f0-9]{16})(?:-([a-f0-9]{16}))?$/.exec(name);
				if (!watch) return false;
				if (active(home, name, watch[1])) {
					held.add(watch[2]);
					if (watch[3]) held.add(watch[3]);
				}
			} else if (name.startsWith('heads-')) {
				if (!/^heads-[a-f0-9]{64}$/.test(name)) return false;
				for (const id of await readHeads(join(home, name))) held.add(id);
			} else {
				const record = /^([a-f0-9]{16})-([a-f0-9]{64})\.json$/.exec(name);
				if (record) records.push(record);
			}
		}
		for (const [name, id, hash] of records) {
			if (held.has(id) || (info(join(home, name))?.mtimeMs ?? Infinity) >= cutoff) continue;
			try {
				const discard = await ownedGeneration(cache, home, id, hash);
				if (discard(checkHome, cutoff)) result.entries.push({ category: 'generation', name: id, deletedAt });
			} catch {
				result.skipped = true;
			}
		}
		return true;
	});
	if (!ok) result.skipped = true;
}

async function matchesThumbnail(cache: string, parent: string, home: string, file: string, key: string, cutoff: number) {
	const stat = lstatSync(file);
	if (!stat.isFile() || stat.nlink !== 1 || stat.mtimeMs >= cutoff || realpathSync(file) !== file) return false;
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
	try {
		const digest = createHash('sha256');
		for await (const chunk of handle.createReadStream({ autoClose: false })) digest.update(chunk);
		for (const path of [cache, parent, home, file]) {
			const stat = lstatSync(path, { bigint: true });
			digest.update([volume(stat.dev), stat.ino, stat.birthtimeNs].join('-'));
		}
		const current = lstatSync(file);
		return digest.digest('hex') === key && current.dev === stat.dev && current.ino === stat.ino &&
			current.ctimeMs === stat.ctimeMs && current.mtimeMs < cutoff && current.nlink === 1;
	} finally {
		await handle.close();
	}
}

function thumbnailReaders(home: string) {
	const readers = join(home, 'readers');
	if (!info(readers)) return false;
	directoryStamp(readers);
	return readdirSync(readers).some((name) => {
		const reader = /^read-([1-9]\d*)-[a-f0-9-]{36}$/.exec(name);
		return !reader || active(readers, name, reader[1]);
	});
}

async function thumbnails(cache: string, check: () => void, cutoff: number, deletedAt: string, result: Result) {
	const home = join(cache, '.hub-thumbnails-v1');
	const parent = join(cache, 'thumbnails');
	if (!info(home) || !info(parent)) return;
	const stamp = directoryStamp(home);
	const folder = directoryStamp(parent);
	const unchanged = () => {
		check();
		if (directoryStamp(home) !== stamp || directoryStamp(parent) !== folder) throw new Error('그림 캐시 폴더가 바뀌었다');
	};
	const ok = await withPublicationLock(home, async () => {
		unchanged();
		if (thumbnailReaders(home)) return false;
		const names = readdirSync(home);
		const pending = new Set(readdirSync(parent).filter((name) => name.endsWith('.tmp')).map((name) => name.slice(0, 64)));
		for (const name of names) {
			const match = /^([a-f0-9]{64})-([a-f0-9]{64})$/.exec(name);
			if (!match || pending.has(match[1])) continue;
			const [, key, digest] = match;
			const file = join(parent, key + '.png');
			const marker = join(home, name);
			const retired = marker + '.retired';
			try {
				const owner = directoryStamp(marker);
				if (readdirSync(marker).length) continue;
				const moving = !info(retired);
				if (moving) {
					if (!info(file)) {
						// 용량 한도로 이미 걷힌 그림의 빈 기록은 삭제 이력에 올리지 않는다.
						if (lstatSync(marker).mtimeMs < cutoff && directoryStamp(marker) === owner) {
							unchanged();
							rmdirSync(marker);
						}
						continue;
					}
					if (!await matchesThumbnail(cache, parent, home, file, digest, cutoff)) continue;
					if (thumbnailReaders(home)) return false;
					unchanged();
					renameSync(file, retired);
				}
				unchanged();
				if (!await matchesThumbnail(cache, parent, home, retired, digest, cutoff) || thumbnailReaders(home)) {
					// 읽기나 게시가 끼어들었다. 새 파일을 덮어쓰지 않고 원래 이름이 비어 있을 때만 복구한다.
					if (moving) {
						unchanged();
						linkSync(retired, file);
						unlinkSync(retired);
					}
					result.skipped = true;
					continue;
				}
				unchanged();
				unlinkSync(retired);
				result.entries.push({ category: 'cache', name: 'thumbnails/' + key + '.png', deletedAt });
				if (directoryStamp(marker) === owner) rmdirSync(marker);
			} catch {
				result.skipped = true;
			}
		}
		return true;
	});
	if (!ok) result.skipped = true;
}

/** 기록을 쓴 빌더와 촬영기만 정리 대상이다. 캐시의 다른 하위 폴더나 데이터 폴더를 탐색하지 않는다. */
export async function cleanupGenerations(options: Options): Promise<Result> {
	const result: Result = { entries: [], skipped: false };
	try {
		const now = (options.now ?? Date.now)();
		const keep = options.retentionMs ?? 30 * 86_400_000;
		if (!Number.isSafeInteger(now) || !Number.isSafeInteger(keep) || keep <= 0) return { entries: [], skipped: true };
		const deletedAt = new Date(now).toISOString();
		const check = guard(options);
		check();
		await generations(options.cacheDir, check, now - keep, deletedAt, result);
		check();
		await thumbnails(options.cacheDir, check, now - keep, deletedAt, result);
	} catch {
		result.skipped = true;
	}
	return result;
}
