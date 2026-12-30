import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { mkdir, readFile, readlink, rename, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withPublicationLock } from '../../src/slices/stage-build/bake-publish-lock.server.ts';
import { withBakeStaging } from '../../src/slices/stage-build/bake-store.server.ts';
import { tempDir } from '../helpers/build.ts';

let root: string;
let dir: string;
let lock: string;

beforeEach(async ({ onTestFinished }) => {
	const tmp = await tempDir('ph-publish-lock-');
	onTestFinished(tmp.cleanup);
	root = tmp.dir;
	dir = join(root, 'data', 'bakes', 'test');
	lock = join(dir, '.publish.lock');
	await mkdir(dir, { recursive: true });
});
afterEach(() => { vi.restoreAllMocks(); });

const acquire = () => withPublicationLock(dir, async () => 'acquired');

/** 실제로 잠금을 잡고 정리 전에 종료한다. 부팅을 바꿀 때만 자식의 커널 식별값을 대체한다. */
function interrupted(previousBoot = false) {
	const url = new URL('../../src/slices/stage-build/bake-publish-lock.server.ts', import.meta.url);
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import fs from 'node:fs';
		import cp from 'node:child_process';
		import { syncBuiltinESMExports } from 'node:module';
		if (${previousBoot}) {
			const uuid = '${randomUUID()}';
			const read = fs.readFileSync, exec = cp.execFileSync;
			fs.readFileSync = (path, ...args) => path === '/proc/sys/kernel/random/boot_id' ? uuid : read(path, ...args);
			cp.execFileSync = (path, ...args) => path === '/usr/sbin/sysctl' ? uuid : exec(path, ...args);
			if (process.platform === 'darwin') {
				for (const name of ['statSync', 'lstatSync']) {
					const original = fs[name];
					fs[name] = (...args) => {
						const stat = original(...args);
						if (typeof stat?.dev === 'bigint') stat.dev += 1n;
						return stat;
					};
				}
			}
			syncBuiltinESMExports();
		}
		const { withPublicationLock } = await import('${url.href}');
		await withPublicationLock(${JSON.stringify(dir)}, async () => process.exit(0));
		process.exit(1);
	`], { timeout: 10_000, encoding: 'utf8' });
	expect(child.status, child.stderr).toBe(0);
	return child.pid;
}

/** 시험이 만든 주인의 생존 확인만 가로챈다. */
function probe(pid: number, result: () => true) {
	const kill = process.kill.bind(process);
	return vi.spyOn(process, 'kill').mockImplementation((target, signal) =>
		target === pid && signal === 0 ? result() : kill(target, signal));
}

it('지난 부팅의 같은 주인이 남긴 표식만 회수한다. PID가 다시 쓰여도 오래된 시각만으로는 회수하지 않는다', async () => {
	const previous = interrupted(true);
	const check = probe(previous, () => true);
	expect(await acquire()).toBe('acquired');
	check.mockRestore();
	const pid = interrupted();
	const owner = join(lock, readdirSync(lock)[0]);
	const old = new Date(1);
	await utimes(lock, old, old);
	await utimes(owner, old, old);
	probe(pid, () => true);
	expect(await acquire()).toBeNull();
	expect((await stat(owner)).isDirectory()).toBe(true);
});

it('지난 부팅이라도 사용자가 파일을 추가한 표식과 기기를 확인할 수 없는 옛 표식은 남긴다', async () => {
	interrupted(true);
	const note = join(lock, readdirSync(lock)[0], 'notes');
	await writeFile(note, '보존');
	expect(await acquire()).toBeNull();
	expect(await readFile(note, 'utf8')).toBe('보존');
	await rename(lock, join(dir, 'kept'));
	await mkdir(lock);
	const empty = await stat(lock);
	expect(await acquire()).toBeNull();
	expect((await stat(lock)).ino).toBe(empty.ino);
	const old = join(lock, process.pid + '-' + randomUUID());
	await mkdir(old);
	expect(await acquire()).toBeNull();
	expect((await stat(old)).isDirectory()).toBe(true);
});

it('종료를 확인하는 사이 소유자 이름까지 같은 새 폴더로 바뀌면 회수하지 않는다', async () => {
	const pid = interrupted();
	const owner = join(lock, readdirSync(lock)[0]);
	let inode = 0;
	probe(pid, () => {
		renameSync(lock, join(dir, 'old'));
		mkdirSync(owner, { recursive: true });
		inode = statSync(owner).ino;
		throw Object.assign(new Error('종료'), { code: 'ESRCH' });
	});
	expect(await acquire()).toBeNull();
	expect(inode).toBeGreaterThan(0);
	expect((await stat(owner)).ino).toBe(inode);
});

it('마지막 입력 확인 중 잠금이 교체되면 최신 링크도 새 소유자도 건드리지 않는다', async () => {
	const version = { engine: 'chromium', browser: '1', comparator: '1' } as const;
	const onBusy = vi.fn();
	const input = {
		hubRoot: join(root, 'hub'), contentRoot: join(root, 'content'), cacheDir: join(root, 'cache'), dataDir: join(root, 'data'),
		sources: [], id: 'test', segmentIds: ['one'], hasPlaceholder: false, version, onBusy
	};
	const publish = (inputHash: string, unchanged: () => boolean) => withBakeStaging({ ...input, inputHash }, async (out) => {
		for (const file of ['deck.html', 'deck.zip']) await writeFile(join(out, file), inputHash);
		const hash = createHash('sha256').update(inputHash).digest('hex');
		return { htmlHash: hash, zipHash: hash, verdict: { hasPlaceholder: false, comparison: {
			ok: false, version, checks: [], failures: [{
				format: 'hub', phase: 'open', message: '실패', stop: null, segmentId: null, pixels: null, channel: null, evidence: null
			}]
		} } };
	}, () => true, unchanged);
	await publish('A', () => true);
	const previous = await readlink(join(dir, '.current'));
	const replacement = process.pid + '-' + randomUUID();
	expect(await publish('B', () => {
		renameSync(lock, join(dir, 'old'));
		mkdirSync(join(lock, replacement), { recursive: true });
		return true;
	})).toBeNull();
	expect(onBusy).toHaveBeenCalledOnce();
	expect(readdirSync(lock)).toEqual([replacement]);
	expect(await readlink(join(dir, '.current'))).toBe(previous);
});
