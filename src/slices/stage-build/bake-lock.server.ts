/** 자동 굽기와 CLI가 공유하는 캐시 잠금, 같은 덱의 게시 잠금에 같은 소유 확인을 적용한다. */
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
	lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, statSync
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';

const code = (error: unknown) => error instanceof Error && 'code' in error ? error.code : null;
const digest = (fields: string[]) => createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const marker = /^([1-9]\d{0,9})-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([0-9a-f]{64}|unknown)\.([0-9a-f]{64})$/;

/** 벽시계나 폴더의 나이로 부팅을 추정하지 않는다. 커널 식별값은 프로세스마다 한 번만 읽는다. */
let boot: string | undefined;
function bootId(): string {
	if (boot) return boot;
	try {
		const id = process.platform === 'darwin'
			? execFileSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] })
			: process.platform === 'linux' ? readFileSync('/proc/sys/kernel/random/boot_id', 'utf8') : '';
		const uuid = id.trim().toLowerCase();
		if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(uuid)) boot = digest([uuid]);
	} catch {
		// 부팅을 확인하지 못해도 같은 실행 환경에서 종료를 확인한 PID는 회수할 수 있다.
	}
	return boot ??= 'unknown';
}

/** 이름을 그대로 복사한 폴더와 다른 기기·실행 환경의 표식은 회수하지 않는다. */
function identity(path: string): string {
	const info = lstatSync(path, { bigint: true });
	if (!info.isDirectory() || (process.getuid && info.uid !== BigInt(process.getuid()))) return '';
	return [info.dev, info.ino, info.birthtimeNs, info.uid].join('/');
}

function proof(lock: string, key: string, root: string, owner: string): string {
	const node = statSync(process.execPath, { bigint: true });
	const namespace = process.platform === 'linux' ? readlinkSync('/proc/self/ns/pid') : '';
	return digest([hostname(), namespace, process.execPath, String(node.dev), String(node.ino), String(node.birthtimeNs), lock, key, root, owner]);
}

type Kind = 'bake' | 'publish';
type Claim = { root: string; name: string; owner: string };

function owns(lock: string, claim: Claim): boolean {
	try {
		return realpathSync(lock) === lock && identity(lock) === claim.root && identity(join(lock, claim.name)) === claim.owner;
	} catch (error) {
		if (code(error) === 'ENOENT') return false;
		throw error;
	}
}

/** 캐시의 작업 폴더는 비어 있지 않을 수 있다. 중단된 작업에 모르는 항목이 섞였으면 남긴다. */
function cacheWork(path: string, pid: string): boolean {
	return readdirSync(path, { withFileTypes: true }).every((item) => {
		if (!item.isDirectory()) return false;
		if (item.name === 'vite' || /^\.sources-([1-9]\d*)-[a-zA-Z0-9]{6}$/.exec(item.name)?.[1] === pid) return true;
		if (!['inline', 'folder', 'result'].includes(item.name) && !/^\.ph-bake-[0-9a-f-]{36}$/.test(item.name)) return false;
		const dir = join(path, item.name);
		return readdirSync(dir, { withFileTypes: true }).every((file) => {
			if (file.name === 'index.html') return file.isFile();
			if (file.name !== 'media' || !file.isDirectory()) return false;
			return readdirSync(join(dir, 'media'), { withFileTypes: true }).every((media) =>
				media.isFile() && /^[0-9a-f]{64}\.[a-z0-9]+$/.test(media.name));
		});
	});
}

/** 이름을 바꿔 떼어 낸 작업만 정리한다. 회수 경쟁에서 이긴 새 주인의 경로를 따라가지 않는다. */
async function release(lock: string, claim: Claim, kind: Kind): Promise<boolean> {
	const path = join(lock, claim.name);
	const detached = kind === 'bake' ? join(dirname(lock), '.bake-done-' + randomUUID()) : null;
	try {
		if (!owns(lock, claim)) return false;
		if (detached) {
			if (!cacheWork(path, claim.name.split('-')[0]) || !owns(lock, claim)) return false;
			renameSync(path, detached);
		} else rmdirSync(path);
		if (identity(lock) === claim.root) rmdirSync(lock);
	} catch (error) {
		if (!['ENOENT', 'ENOTEMPTY', 'EEXIST', 'EPERM', 'EACCES'].some((value) => value === code(error))) throw error;
		return false;
	}
	if (detached && realpathSync(detached) === detached && identity(detached) === claim.owner) {
		await rm(detached, { recursive: true, force: true });
	}
	return true;
}

/** 다른 기기, 바뀐 표식, 현재 부팅에서의 PID 재사용과 권한 거절은 모두 대기한다. */
function inspect(dir: string, kind: Kind): 'free' | 'busy' | Claim {
	if (realpathSync(dir) !== dir) throw new Error('잠금의 부모 폴더가 바뀌었다');
	const lock = join(dir, '.' + kind + '.lock');
	try {
		const root = identity(lock);
		if (!root) {
			if (!lstatSync(lock).isDirectory()) throw new Error('잠금 자리에 다른 파일이 있다');
			return 'busy';
		}
		const names = readdirSync(lock);
		if (names.length !== 1) return 'busy';
		const [name] = names;
		const match = marker.exec(name);
		// 옛 PID-UUID 표식에는 기기·부팅 정보가 없다. 살아 있는 주인과 구별할 수 없으면 기다린다.
		if (!match) return 'busy';
		const [, id, uuid, session, signature] = match;
		const pid = Number(id);
		const path = join(lock, name);
		const owner = identity(path);
		if (!owner || pid > 0x7fffffff || (kind === 'publish' && readdirSync(path).length)) return 'busy';
		if (signature !== proof(lock, id + '-' + uuid + '.' + session, root, owner)) return 'busy';
		const current = bootId();
		if (session === 'unknown' || current === 'unknown' || session === current) {
			try {
				process.kill(pid, 0);
				return 'busy';
			} catch (error) {
				if (code(error) !== 'ESRCH') return 'busy';
			}
		}
		return { root, name, owner };
	} catch (error) {
		if (code(error) === 'ENOENT') return 'free';
		if (code(error) === 'EPERM' || code(error) === 'EACCES') return 'busy';
		throw error;
	}
}

/** 굽기 전에 읽기만 한다. 실제 게시 때 다시 확인해 잠금을 얻어야 한다. */
export function publicationAvailable(dir: string): boolean {
	return inspect(dir, 'publish') !== 'busy';
}

/** 소유자 폴더가 들어 있는 잠금끼리는 원자 교체가 실패하므로 한 프로세스만 진입한다. */
export async function withProcessLock<T>(
	dir: string, kind: Kind, run: (work: string, ownsLock: () => boolean) => Promise<T>, busy: () => T
): Promise<T> {
	const lock = join(dir, '.' + kind + '.lock');
	const previous = inspect(dir, kind);
	if (previous === 'busy') return busy();
	if (previous !== 'free') {
		if (!await release(lock, previous, kind)) return busy();
		if (realpathSync(dir) !== dir) throw new Error('잠금의 부모 폴더가 바뀌었다');
	}
	const key = process.pid + '-' + randomUUID() + '.' + bootId();
	const proposed = mkdtempSync(join(dir, '.' + kind + '-'));
	const root = identity(proposed);
	mkdirSync(join(proposed, key), { mode: 0o700 });
	const owner = identity(join(proposed, key));
	const claim = { root, name: key, owner };
	try {
		const name = key + '.' + proof(lock, key, root, owner);
		renameSync(join(proposed, key), join(proposed, name));
		claim.name = name;
		renameSync(proposed, lock);
	} catch (error) {
		await release(proposed, claim, kind);
		if (code(error) === 'EEXIST' || code(error) === 'ENOTEMPTY') return busy();
		throw error;
	}
	try {
		return await run(join(lock, claim.name), () => owns(lock, claim));
	} finally {
		await release(lock, claim, kind);
	}
}
