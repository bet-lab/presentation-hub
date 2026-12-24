/** Git이 쓰는 워크트리별 index.lock을 독점해 판정한 인덱스만 교체한다. */
import { randomUUID } from 'node:crypto';
import { chmodSync, linkSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { gitBytes, withTemporaryIndex } from '../../platform/git.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { sameEntries } from './index-image.server.ts';
import { replacedFile } from './worktree.server.ts';
import { recheckWriter, type WriterCheckout } from './writer-guard.server.ts';
import type { ObjectName } from './write.values.ts';

/** 작업 사본의 스테이징을 만나 멈춘 때의 안내다. 풀면 인덱스가 HEAD와 같아져 같은 명령을 이을 수 있다. */
export const stagedNotice = '작업 사본에 스테이징된 변경이 있어 멈췄습니다. 작업 파일과 스테이징은 그대로 있습니다. ' +
	'git diff --cached로 내용을 확인하고, 스테이징에만 있는 파일은 git show :<경로>로 작업 사본 밖에 따로 저장하세요. ' +
	'그 뒤 git restore --staged . 로 스테이징을 풀고 다시 실행하세요.';

/**
 * git status는 파일을 대조하는 동안 잠금을 쥔다. 파일 수백 개에 수십 ms이고, 기기가 바쁘면 그 열 배도 걸린다. 그보다 훨씬 오래가는
 * 잠금은 커밋 편집기를 열어 두었거나 죽은 Git이 남긴 것이라 더 기다려도 풀리지 않는다. 쓰기 큐의 다음 요청도 함께 기다리므로 2초에서
 * 멈추고, 이미 2초 넘게 남아 있던 잠금은 기다리지 않는다.
 */
const LOCK_WAIT_MS = 2000;

/** 여기서 쉰 시간만 센다. 기다리는 사이에 호출자가 판정하느라 쓴 시간은 넣지 않는다. 잠깐 쉬고 다시 볼 만하면 true, 그만둘 때면 false다. */
export function lockWait(): (lock: Stats | undefined) => Promise<boolean> {
	let left = LOCK_WAIT_MS;
	return async (lock) => {
		if (left <= 0 || (lock && Date.now() - lock.mtimeMs >= LOCK_WAIT_MS)) return false;
		const from = performance.now();
		await delay(10);
		left -= performance.now() - from;
		return true;
	};
}

const lockAt = ({ gitDir }: Pick<WriterCheckout, 'gitDir'>) => lstatSync(join(gitDir, 'index.lock'), { throwIfNoEntry: false });
export const indexLocked = (site: Pick<WriterCheckout, 'gitDir'>): boolean => !!lockAt(site);

/** 잠깐 잡힌 잠금은 풀릴 때까지 기다린다. 그래도 남아 있으면 true다. 기다린 뒤에는 앞선 판정을 다시 해야 한다. */
export async function staysLocked(find: () => Stats | undefined, wait = lockWait()): Promise<boolean> {
	for (let lock = find(); lock; lock = find()) if (!await wait(lock)) return true;
	return false;
}

export const indexStaysLocked = (site: Pick<WriterCheckout, 'gitDir'>, wait?: ReturnType<typeof lockWait>) =>
	staysLocked(() => lockAt(site), wait);

/** 인덱스를 처음 읽은 뒤 별도 Git이 넣은 변경은 기록이 없는 복구에서도 덮지 않는다. */
export function indexSnapshot(site: Checkout): Buffer | null {
	checkAnchor(site);
	const image = replacedFile(join(site.gitDir, 'index'));
	return image ? Buffer.from(image.bytes) : null;
}

/**
 * 조회가 갱신한 파일 시각은 스테이징이 아니므로 다르게 보지 않는다. Git의 stage 0 목록에 보이지 않는 플래그와 충돌 단계까지 그 밖의
 * 내용은 모두 비교한다. 바이트로만 비교하고 처음부터 다시 판정하면 시각만 바뀐 것과 숨긴 플래그를 구별하지 못해 플래그를 지운다.
 */
export function sameIndex(site: Checkout, expected: Buffer | null): boolean {
	const current = indexSnapshot(site);
	if (current === null || expected === null) return current === expected;
	return current.equals(expected) || sameEntries(current, expected, site.format);
}

/** 이름만 같은 다른 프로세스의 잠금은 만지지 않는다. 양쪽이 이 호출의 같은 inode여야 한다. */
function owns(lock: string, owner: string): boolean {
	const a = lstatSync(lock, { bigint: true, throwIfNoEntry: false });
	const b = lstatSync(owner, { bigint: true, throwIfNoEntry: false });
	return !!a && !!b && a.isFile() && a.nlink === 2n && a.dev === b.dev && a.ino === b.ino;
}

/** 살아 있거나 확인할 수 없는 PID는 회수하지 않는다. */
export function ownerGone(pid: number): boolean {
	if (!Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff) return false;
	try {
		process.kill(pid, 0);
		return false;
	} catch (error) {
		return error instanceof Error && 'code' in error && error.code === 'ESRCH';
	}
}

/** 단일 서버의 큐에서만 호출한다. 강제 종료로 남은 허브의 두 이름을 확인한 뒤에만 회수한다. */
export function reclaimIndexLock(site: Checkout): void {
	checkAnchor(site);
	const lock = join(site.gitDir, 'index.lock');
	const stat = lstatSync(lock, { throwIfNoEntry: false });
	if (!stat?.isFile() || stat.nlink !== 2 || stat.size > 100) return;
	const name = readFileSync(lock, 'utf8');
	const pid = /^hub-index-owner-([1-9]\d*)-[a-f0-9-]{36}$/.exec(name)?.[1];
	if (!pid || !ownerGone(Number(pid))) return;
	const owner = join(site.gitDir, name);
	if (!owns(lock, owner)) return;
	unlinkSync(lock);
	unlinkSync(owner);
}

/**
 * 게시 직전에도 소유권을 확인한다. Git의 배타 생성과 같은 규칙으로 잠근다. 먼저 잡힌 잠금은 잠깐 기다려 보고, 그래도 남으면 거절한다.
 * 기다리는 동안 권한이 바뀔 수 있으므로 잡은 뒤에 다시 확인한다. 인덱스·브랜치·파일의 판정은 모두 run 안에 있다.
 */
export async function withIndexLock<T>(site: Checkout, run: (held: () => boolean) => Promise<T>): Promise<T> {
	checkAnchor(site);
	const name = 'hub-index-owner-' + process.pid + '-' + randomUUID();
	const owner = join(site.gitDir, name);
	const lock = join(site.gitDir, 'index.lock');
	writeFileSync(owner, name, { flag: 'wx', mode: 0o600, flush: true });
	const created = lstatSync(owner, { bigint: true });
	const ours = () => {
		const current = lstatSync(owner, { bigint: true, throwIfNoEntry: false });
		return current?.dev === created.dev && current.ino === created.ino;
	};
	const held = () => ours() && owns(lock, owner);
	try {
		let waited = false;
		for (const wait = lockWait(); ; waited = true) {
			try {
				linkSync(owner, lock);
				break;
			} catch (error) {
				if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST') || !await wait(lockAt(site))) throw error;
			}
		}
		if (waited) await recheckWriter(site);
		return await run(held);
	} finally {
		if (held()) unlinkSync(lock);
		if (ours()) unlinkSync(owner);
	}
}

/** 후보는 별도 인덱스다. 잠긴 실제 파일이 아직 원래 판일 때만 권한을 유지한 채 한 번에 바꾼다. */
export function installIndex(site: Checkout, candidate: string, expected: Buffer | null, held: () => boolean): boolean {
	const index = join(site.gitDir, 'index');
	checkAnchor(site);
	const mode = lstatSync(index, { throwIfNoEntry: false })?.mode;
	if (mode !== undefined) chmodSync(candidate, mode & 0o777);
	if (!held() || !sameIndex(site, expected)) return false;
	renameSync(candidate, index);
	return true;
}

/**
 * 커밋의 인덱스를 따로 만든 뒤, 잠금 안에서 known이 지금 인덱스를 다시 읽어 허락할 때만 바꾼다.
 * 앞서 읽은 인덱스와 대조하지 않고 known의 판정을 따른다.
 * installed는 바꾼 뒤에도 잠금을 쥔 채 실행한다. 중단 기록은 여기서 지워야 잠금보다 오래 남지 않는다.
 */
export function rebuildIndex(
	site: Checkout, commit: ObjectName, known: () => Promise<boolean>, installed?: () => Promise<boolean>
): Promise<boolean> {
	return withTemporaryIndex(site.gitDir, async (candidate) => {
		await gitBytes(site.root, ['read-tree', commit.text], { index: candidate });
		return withIndexLock(site, async (held) => {
			const image = indexSnapshot(site);
			return await known() && installIndex(site, candidate, image, held) && (!installed || await installed());
		});
	});
}
