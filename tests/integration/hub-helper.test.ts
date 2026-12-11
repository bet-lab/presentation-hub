import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstat, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { HUB_ROOT } from '../../vite/paths.ts';
import { closeAllHubs, startHub } from '../helpers/hub.ts';

// 허브 도우미(tests/helpers/hub.ts)가 node_modules 에 두는 것들
const MODULES = join(HUB_ROOT, 'node_modules');
const LOCK = join(MODULES, '.hub-start.lock');

// 끝난 프로세스의 번호
async function deadPid(): Promise<number> {
	const child = spawn(process.execPath, ['-e', '']);
	await once(child, 'exit');
	return child.pid!;
}

const exists = (path: string) =>
	lstat(path).then(
		() => true,
		() => false
	);

const cacheDirsOf = async (pid: number) => (await readdir(MODULES)).filter((name) => name.startsWith(`.vite-hub-${pid}-`));

it.each([
	['a lock file of a killed process', async () => writeFile(LOCK, `${await deadPid()} ${randomUUID()}`, { flag: 'wx' })],
	['an empty lock folder left by the earlier helper', () => mkdir(LOCK)]
])('starts without waiting when the start lock is %s', async (_label, leave) => {
	await leave();
	try {
		const t0 = Date.now();
		const hub = await startHub();
		await hub.close();
		expect(Date.now() - t0).toBeLessThan(10_000);
		expect(await exists(LOCK)).toBe(false);
	} finally {
		await rm(LOCK, { recursive: true, force: true });
	}
});

it('removes cache folders that dead processes left and keeps those of live ones', async () => {
	const left = join(MODULES, `.vite-hub-${await deadPid()}-${randomUUID()}`);
	const live = join(MODULES, `.vite-hub-${process.pid}-${randomUUID()}`);
	await mkdir(left);
	await mkdir(live);
	try {
		const hub = await startHub();
		await hub.close();
		expect(await exists(left)).toBe(false);
		expect(await exists(live)).toBe(true);
	} finally {
		await rm(left, { recursive: true, force: true });
		await rm(live, { recursive: true, force: true });
	}
});

it('closeAllHubs ends a start that is still waiting for the lock', async () => {
	// 살아 있는 프로세스(이 시험)가 잠금을 쥐고 있다
	await writeFile(LOCK, `${process.pid} ${randomUUID()}`, { flag: 'wx' });
	try {
		const start = startHub();
		await sleep(300);
		await closeAllHubs();
		await expect(start).rejects.toThrow('거둬들였다');
	} finally {
		await rm(LOCK, { force: true });
	}
	expect(await cacheDirsOf(process.pid)).toEqual([]);
});

it('closeAllHubs closes a hub its caller never closed', async () => {
	const hub = await startHub();
	await closeAllHubs();
	expect(hub.server.httpServer?.listening).toBe(false);
	expect(await cacheDirsOf(process.pid)).toEqual([]);
});
