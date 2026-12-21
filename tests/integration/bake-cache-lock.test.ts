import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { autoBake } from '../../src/slices/stage-build/auto-bake.server.ts';
import { withBakeLock } from '../../src/slices/stage-build/bake-output.server.ts';
import { copyExampleContent, HUB, tempDir } from '../helpers/build.ts';

afterEach(() => { vi.restoreAllMocks(); });

it('캐시 잠금 주인의 생존 확인이 EPERM이면 작업 파일을 남기고 자동 굽기에 경합으로 알린다', async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-cache-lock-');
	onTestFinished(tmp.cleanup);
	const cacheDir = join(tmp.dir, 'cache');
	const stagingDir = join(tmp.dir, 'stage');
	await mkdir(stagingDir);
	const req = { hubRoot: HUB, contentRoot: content.root, cacheDir, id: 'demo', stagingDir };
	await withBakeLock(cacheDir, [], async (work) => {
		await mkdir(join(work, 'result'));
		const file = join(work, 'result', 'index.html');
		await writeFile(file, '작업 중');
		const kill = process.kill.bind(process);
		const check = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
			if (pid === process.pid && signal === 0) throw Object.assign(new Error('권한 없음'), { code: 'EPERM' });
			return kill(pid, signal);
		});
		expect(await autoBake(req, bakePorts)).toMatchObject({ ok: false, reason: 'busy' });
		expect(check).toHaveBeenCalledWith(process.pid, 0);
		expect(await readFile(file, 'utf8')).toBe('작업 중');
		expect(await readdir(stagingDir)).toEqual([]);
	}, (message) => { throw new Error(message); });
	expect(await readdir(cacheDir)).toEqual([]);
});

const acquire = (cache: string) => withBakeLock(cache, [], async () => 'acquired', () => 'busy');

it('옛 PID와 이름만 남은 캐시, 손상된 소유자와 링크는 재귀 삭제하거나 사용하지 않는다', async ({ onTestFinished }) => {
	const tmp = await tempDir('ph-old-cache-lock-');
	onTestFinished(tmp.cleanup);
	const cache = join(tmp.dir, 'cache');
	const lock = join(cache, '.bake.lock');
	const name = process.pid + '-' + randomUUID();
	const old = join(lock, name);
	await mkdir(old, { recursive: true });
	const note = join(old, 'notes');
	await writeFile(note, '보존');
	const kill = process.kill.bind(process);
	vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
		if (pid === process.pid && signal === 0) throw Object.assign(new Error('종료'), { code: 'ESRCH' });
		return kill(pid, signal);
	});
	expect(await acquire(cache)).toBe('busy');
	expect(await readFile(note, 'utf8')).toBe('보존');
	await rename(lock, join(tmp.dir, 'old'));
	await mkdir(lock);
	await symlink(join(tmp.dir, 'old'), join(lock, 'unknown'));
	expect(await acquire(cache)).toBe('busy');
	expect(await readFile(join(tmp.dir, 'old', name, 'notes'), 'utf8')).toBe('보존');
});

it('주인 이름과 PID를 그대로 복사해도 나중에 바뀐 폴더는 지우지 않는다', async ({ onTestFinished }) => {
	const tmp = await tempDir('ph-replaced-cache-lock-');
	onTestFinished(tmp.cleanup);
	const lock = join(tmp.dir, '.bake.lock');
	const moved = join(tmp.dir, 'old');
	let saved = '';
	await withBakeLock(tmp.dir, [], async () => {
		const [name] = await readdir(lock);
		await rename(lock, moved);
		const replacement = join(lock, name);
		await mkdir(replacement, { recursive: true });
		saved = join(replacement, 'notes');
		await writeFile(saved, '새 주인');
	}, (message) => { throw new Error(message); });
	expect(await readFile(saved, 'utf8')).toBe('새 주인');
	expect(await acquire(tmp.dir)).toBe('busy');
});

function interrupt(cache: string, previousBoot: boolean) {
	const url = new URL('../../src/slices/stage-build/bake-output.server.ts', import.meta.url);
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import fs from 'node:fs';
		import cp from 'node:child_process';
		import { syncBuiltinESMExports } from 'node:module';
		if (${previousBoot}) {
			const uuid = '${randomUUID()}';
			const read = fs.readFileSync, exec = cp.execFileSync;
			fs.readFileSync = (path, ...args) => path === '/proc/sys/kernel/random/boot_id' ? uuid : read(path, ...args);
			cp.execFileSync = (path, ...args) => path === '/usr/sbin/sysctl' ? uuid : exec(path, ...args);
			syncBuiltinESMExports();
		}
		const { withBakeLock } = await import('${url.href}');
		await withBakeLock(${JSON.stringify(cache)}, [], async () => process.exit(0), () => process.exit(1));
	`], { timeout: 10_000, encoding: 'utf8' });
	expect(child.status, child.stderr).toBe(0);
	return child.pid;
}

it('확인된 이전 부팅은 회수하고 같은 부팅에서 재사용된 PID와 주인이 바뀐 작업은 남긴다', async ({ onTestFinished }) => {
	const tmp = await tempDir('ph-cache-reboot-');
	onTestFinished(tmp.cleanup);
	const cache = tmp.dir;
	const lock = join(cache, '.bake.lock');
	const kill = process.kill.bind(process);
	let pid = interrupt(cache, true);
	const probe = vi.spyOn(process, 'kill').mockImplementation((target, signal) => target === pid && signal === 0 ? true : kill(target, signal));
	expect(await acquire(cache)).toBe('acquired');
	pid = interrupt(cache, false);
	expect(await acquire(cache)).toBe('busy');
	expect(probe).toHaveBeenCalledWith(pid, 0);
	const owner = join(lock, (await readdir(lock))[0]);
	const old = new Date(1);
	await utimes(lock, old, old);
	await utimes(owner, old, old);
	expect(await acquire(cache)).toBe('busy');
	expect((await stat(owner)).isDirectory()).toBe(true);
});

it.for(['notes', 'folder/media/notes'])('작업 프로세스가 사라졌어도 추가한 파일을 보존한다 (%s)', async (path, { onTestFinished }) => {
	const tmp = await tempDir('ph-cache-notes-');
	onTestFinished(tmp.cleanup);
	interrupt(tmp.dir, false);
	const lock = join(tmp.dir, '.bake.lock');
	const owner = join(lock, (await readdir(lock))[0]);
	await mkdir(join(owner, 'folder', 'media'), { recursive: true });
	const note = join(owner, path);
	await writeFile(note, '보존');
	expect(await acquire(tmp.dir)).toBe('busy');
	expect(await readFile(note, 'utf8')).toBe('보존');
});

it('작업 공간의 파일을 소스로 쓰면 잠금을 회수하기 전에 거절한다', async ({ onTestFinished }) => {
	const tmp = await tempDir('ph-cache-source-');
	onTestFinished(tmp.cleanup);
	interrupt(tmp.dir, false);
	const lock = join(tmp.dir, '.bake.lock');
	const result = join(lock, (await readdir(lock))[0], 'result');
	await mkdir(result);
	const source = join(result, 'index.html');
	await writeFile(source, '원본');
	await expect(withBakeLock(tmp.dir, [source], async () => true, () => false)).rejects.toThrow('소스·매체');
	expect(await readFile(source, 'utf8')).toBe('원본');
});
