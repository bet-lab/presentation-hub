/** 자동 굽기와 CLI가 공유하는 캐시 잠금, 같은 덱의 게시 잠금에 같은 소유 확인을 적용한다. */
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
	lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, statSync
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { startupVolume } from '../../platform/volume.server.ts';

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

function proof(lock: string, key: string, root: string, owner: string, previous?: string): string {
	const node = statSync(process.execPath, { bigint: true });
	const namespace = process.platform === 'linux' ? readlinkSync('/proc/self/ns/pid') : '';
	return digest([hostname(), namespace, process.execPath, previous ?? String(node.dev), String(node.ino), String(node.birthtimeNs), lock, key, root, owner]);
}

// 옛 판의 잠금 이름과 서명 형식을 유지한다. macOS에서는 UUID의 첫 칸에 서명에 쓴 시동 장치 번호를 함께 남긴다.
// 다른 부팅의 표식만 그 번호로 다시 검증한다. PID·부팅·경로·기기 이름·각 inode와 생성 시각은 그대로 대조한다.
function ownerKey() {
	const dev = statSync(process.execPath, { bigint: true }).dev;
	const id = randomUUID();
	const key = startupVolume(dev) ? dev.toString(16).padStart(8, '0') + id.slice(8) : id;
	return process.pid + '-' + key + '.' + bootId();
}

function signed(lock: string, match: RegExpExecArray, root: string, owner: string) {
	const [, id, uuid, session, signature] = match;
	const key = id + '-' + uuid + '.' + session;
	if (signature === proof(lock, key, root, owner)) return true;
	const dev = statSync(process.execPath, { bigint: true }).dev;
	if (!startupVolume(dev) || bootId() === 'unknown' || session === 'unknown' || session === bootId() ||
		!root.startsWith(dev + '/') || !owner.startsWith(dev + '/')) return false;
	const old = String(parseInt(uuid.slice(0, 8), 16));
	return signature === proof(lock, key, old + root.slice(root.indexOf('/')), old + owner.slice(owner.indexOf('/')), old);
}

/** 같은 부팅의 PID 재사용이나 권한 거절은 종료의 근거가 되지 않는다. */
function ended(pid: number, session: string): boolean {
	if (pid > 0x7fffffff) return false;
	const current = bootId();
	if (session !== 'unknown' && current !== 'unknown' && session !== current) return true;
	try {
		process.kill(pid, 0);
		return false;
	} catch (error) {
		return code(error) === 'ESRCH';
	}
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

/** 원래 사본의 PID와 지금 정리하는 프로세스의 표식을 구분한다. 폴더를 옮기는 순간부터 회수 근거가 남는다. */
function detach(path: string, dir: string, sourcePid: string, owner: string): string | null {
	const prefix = join(dir, '.bake-done-' + sourcePid + '.');
	const key = ownerKey();
	const target = prefix + key + '.' + proof(prefix, key, identity(dir), owner);
	if (realpathSync(path) !== path || identity(path) !== owner) return null;
	renameSync(path, target);
	return target;
}

async function discard(path: string, sourcePid: string, owner: string): Promise<void> {
	if (identity(path) !== owner || !cacheWork(path, sourcePid)) return;
	if (realpathSync(path) === path && identity(path) === owner) await rm(path, { recursive: true, force: true });
}

/** 캐시 잠금을 얻은 뒤에만 회수한다. 다시 중단돼도 다음 실행에서 새 정리 주인의 종료를 확인할 수 있다. */
async function recoverDetached(dir: string, lock: string, claim: Claim, sources: readonly string[]): Promise<void> {
	const root = identity(dir);
	if (!root) return;
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch (error) {
		if (code(error) === 'EPERM' || code(error) === 'EACCES') return;
		throw error;
	}
	for (const name of names) {
		const prefix = /^\.bake-done-([1-9]\d{0,9})\./.exec(name);
		if (!prefix) continue;
		const match = marker.exec(name.slice(prefix[0].length));
		if (!match) continue;
		const [, id, , session] = match;
		const path = join(dir, name);
		if (sources.some((source) => source === path || source.startsWith(path + sep))) continue;
		try {
			const owner = identity(path);
			if (!owner || !signed(join(dir, prefix[0]), match, root, owner)) continue;
			if (!ended(Number(id), session) || identity(path) !== owner || !cacheWork(path, prefix[1])) continue;
			if (!owns(lock, claim) || identity(dir) !== root) return;
			const next = detach(path, dir, prefix[1], owner);
			if (next) await discard(next, prefix[1], owner);
		} catch (error) {
			// 이전 작업을 읽거나 치울 수 없어도 새 굽기는 진행한다.
			if (!['ENOENT', 'ENOTDIR', 'ENOTEMPTY', 'EEXIST', 'EPERM', 'EACCES', 'ELOOP', 'EBUSY'].some((value) => value === code(error))) throw error;
		}
	}
}

/** 이름을 바꿔 떼어 낸 작업만 정리한다. 회수 경쟁에서 이긴 새 주인의 경로를 따라가지 않는다. */
async function release(lock: string, claim: Claim, kind: Kind): Promise<boolean> {
	const path = join(lock, claim.name);
	const sourcePid = claim.name.split('-')[0];
	let detached: string | null = null;
	try {
		if (!owns(lock, claim)) return false;
		if (kind === 'bake') {
			if (!cacheWork(path, sourcePid) || !owns(lock, claim)) return false;
			detached = detach(path, dirname(lock), sourcePid, claim.owner);
			if (!detached) return false;
		} else rmdirSync(path);
		if (identity(lock) === claim.root) rmdirSync(lock);
	} catch (error) {
		if (!['ENOENT', 'ENOTEMPTY', 'EEXIST', 'EPERM', 'EACCES'].some((value) => value === code(error))) throw error;
		return false;
	}
	if (detached) await discard(detached, sourcePid, claim.owner);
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
		const [, id, , session] = match;
		const pid = Number(id);
		const path = join(lock, name);
		const owner = identity(path);
		if (!owner || (kind === 'publish' && readdirSync(path).length)) return 'busy';
		if (!signed(lock, match, root, owner)) return 'busy';
		if (!ended(pid, session)) return 'busy';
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
	dir: string, kind: Kind, run: (work: string, ownsLock: () => boolean) => Promise<T>, busy: () => T,
	sources: readonly string[] = []
): Promise<T> {
	const lock = join(dir, '.' + kind + '.lock');
	const previous = inspect(dir, kind);
	if (previous === 'busy') return busy();
	if (previous !== 'free') {
		if (!await release(lock, previous, kind)) return busy();
		if (realpathSync(dir) !== dir) throw new Error('잠금의 부모 폴더가 바뀌었다');
	}
	const key = ownerKey();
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
		if (kind === 'bake') {
			await recoverDetached(dir, lock, claim, sources);
			if (!owns(lock, claim)) return busy();
		}
		return await run(join(lock, claim.name), () => owns(lock, claim));
	} finally {
		await release(lock, claim, kind);
	}
}
