/** 같은 보관 폴더를 쓰는 프로세스끼리 덱 하나의 게시와 이전 판 정리만 직렬화한다. */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, realpath, rename, rmdir } from 'node:fs/promises';
import { join } from 'node:path';

const code = (error: unknown) => error instanceof Error && 'code' in error ? error.code : null;

/** 주인마다 다른 빈 폴더만 지운다. 다른 프로세스가 먼저 회수한 뒤 들어온 새 주인의 이름은 다르다. */
async function release(lock: string, owner: string): Promise<void> {
	if (await realpath(lock) !== lock) throw new Error('게시 잠금 폴더가 바뀌었다');
	await rmdir(join(lock, owner));
	await rmdir(lock).catch((error: unknown) => {
		if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].some((value) => value === code(error))) throw error;
	});
}

/** 살아 있는 주인은 기다리지 않는다. 비정상 종료한 주인의 빈 표식 외에는 어떤 파일도 지우지 않는다. */
async function available(lock: string): Promise<boolean> {
	try {
		if (!(await lstat(lock)).isDirectory()) throw new Error('게시 잠금 자리에 다른 파일이 있다');
		const owners = await readdir(lock);
		if (!owners.length) return true;
		const [owner] = owners;
		const pid = Number(/^([1-9]\d*)-[0-9a-f-]{36}$/.exec(owner)?.[1]);
		if (owners.length !== 1 || !Number.isSafeInteger(pid) || pid > 0x7fffffff) throw new Error('게시 잠금 주인을 확인할 수 없다');
		try {
			process.kill(pid, 0);
			return false;
		} catch (error) {
			if (code(error) !== 'ESRCH') throw error;
		}
		await release(lock, owner);
		return true;
	} catch (error) {
		if (code(error) === 'ENOENT') return true;
		throw error;
	}
}

/** 소스와 분리된 실제 덱 폴더에서만 쓴다. 주인이 든 폴더로 원자 교체하며, 경합한 쪽은 null을 받고 다시 대조한다. */
export async function withPublicationLock<T>(dir: string, run: () => Promise<T>): Promise<T | null> {
	if (await realpath(dir) !== dir) throw new Error('게시 폴더가 바뀌었다');
	const lock = join(dir, '.publish.lock');
	if (!await available(lock)) return null;
	const owner = `${process.pid}-${randomUUID()}`;
	const proposed = await mkdtemp(join(dir, '.publish-'));
	try {
		await mkdir(join(proposed, owner));
		await rename(proposed, lock);
	} catch (error) {
		await release(proposed, owner);
		if (code(error) === 'EEXIST' || code(error) === 'ENOTEMPTY') return null;
		throw error;
	}
	try {
		return await run();
	} finally {
		await release(lock, owner);
	}
}
