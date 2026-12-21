/** 같은 보관 폴더를 쓰는 프로세스끼리 덱 하나의 게시와 이전 판 정리만 직렬화한다. */
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
	lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, statSync
} from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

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

type Claim = { root: string; name: string; owner: string };

function owns(lock: string, claim: Claim): boolean {
	try {
		return realpathSync(lock) === lock && identity(lock) === claim.root && identity(join(lock, claim.name)) === claim.owner;
	} catch (error) {
		if (code(error) === 'ENOENT') return false;
		throw error;
	}
}

/** 두 폴더의 신원을 다시 확인하고 빈 표식만 지운다. 먼저 들어온 새 주인의 폴더는 건드리지 않는다. */
function release(lock: string, claim: Claim): void {
	if (!owns(lock, claim)) return;
	try {
		rmdirSync(join(lock, claim.name));
		if (identity(lock) === claim.root) rmdirSync(lock);
	} catch (error) {
		if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].some((value) => value === code(error))) throw error;
	}
}

/** 굽기 전에는 검사만 한다. 실제 게시 때에는 종료가 확실한 같은 기기의 주인만 회수한다. */
export function publicationAvailable(dir: string, recover = false): boolean {
	if (realpathSync(dir) !== dir) throw new Error('게시 폴더가 바뀌었다');
	const lock = join(dir, '.publish.lock');
	try {
		const root = identity(lock);
		if (!root) {
			if (!lstatSync(lock).isDirectory()) throw new Error('게시 잠금 자리에 다른 파일이 있다');
			return false;
		}
		const names = readdirSync(lock);
		if (names.length !== 1) return false;
		const [name] = names;
		const match = marker.exec(name);
		// 옛 PID-UUID 표식에는 기기·부팅 정보가 없다. 살아 있는 주인과 구별할 수 없으면 기다린다.
		if (!match) return false;
		const [, id, uuid, session, signature] = match;
		const pid = Number(id);
		const path = join(lock, name);
		const owner = identity(path);
		if (!owner || pid > 0x7fffffff || readdirSync(path).length) return false;
		if (signature !== proof(lock, id + '-' + uuid + '.' + session, root, owner)) return false;
		const current = bootId();
		if (session === 'unknown' || current === 'unknown' || session === current) {
			try {
				process.kill(pid, 0);
				return false;
			} catch (error) {
				if (code(error) !== 'ESRCH') return false;
			}
		}
		if (recover) release(lock, { root, name, owner });
		return true;
	} catch (error) {
		if (code(error) === 'ENOENT') return true;
		if (code(error) === 'EPERM' || code(error) === 'EACCES') return false;
		throw error;
	}
}

/** 사전 검사 뒤에도 다른 서버가 들어올 수 있다. 주인 표식을 담은 폴더로 원자 교체해야만 게시한다. */
export async function withPublicationLock<T>(
	dir: string, run: (ownsLock: () => boolean) => Promise<T>, onBusy?: () => void
): Promise<T | null> {
	const busy = () => { onBusy?.(); return null; };
	if (!publicationAvailable(dir, true)) return busy();
	const lock = join(dir, '.publish.lock');
	const key = process.pid + '-' + randomUUID() + '.' + bootId();
	const proposed = mkdtempSync(join(dir, '.publish-'));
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
		release(proposed, claim);
		if (code(error) === 'EEXIST' || code(error) === 'ENOTEMPTY') return busy();
		throw error;
	}
	try {
		return await run(() => owns(lock, claim));
	} finally {
		release(lock, claim);
	}
}
