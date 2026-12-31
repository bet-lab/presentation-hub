/** diskutil만 잠시 응답하지 않는 시동 디스크에서 허브를 재시작하지 않고 복구한다. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { manualClock, origin, syncService } from '../helpers/sync-service.ts';
import { writerHookPath } from '../../src/slices/content-landing/writer-route.server.ts';
import { oldProof } from '../helpers/old-hook.ts';

const disk = vi.hoisted(() => ({ fail: true, calls: 0 }));
vi.mock('node:child_process', async (original) => {
	const real = await original<typeof import('node:child_process')>();
	const execFileSync = (file: string, ...args: unknown[]) => {
		if (file === '/usr/sbin/diskutil') {
			disk.calls++;
			if (disk.fail) throw Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' });
		}
		return (real.execFileSync as (...a: unknown[]) => unknown)(file, ...args);
	};
	return { ...real, execFileSync, default: { ...real, execFileSync } };
});

const stat = (path: string) => lstatSync(path, { bigint: true });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

it.runIf(process.platform === 'darwin')('같은 장치의 옛 훅은 볼륨 조회가 없어도 확인하고, 옛 회차는 볼륨 조회 회복 뒤 이어 간다', async () => {
	const { first, dir, open, base, advance, head } = await syncService();
	const seed = open();
	await seed.ready;
	await seed.close();
	const git = join(first, '.git');
	const entry = join(dir, 'pre-commit');
	await writeFile(entry, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
	const route = { entry, origin: 'file:global', version: 'git' };
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', oldProof(route, stat('/').dev));
	expect(writerHookPath(route, git)).toBe(entry);
	expect(disk.calls).toBe(0);
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', undefined);
	const identity = [first, git, git].map((path) => (stat(path).dev + 1n) + ':' + stat(path).ino).join('/');
	const report = { state: 'synced', stage: 'done', problem: null, retry: 'none', head: base, remote: base, experiment: null };
	await writeFile(join(git, 'hub-sync-' + hash('origin') + '.json'), JSON.stringify({
		version: 1, identity, report, lastSyncedAt: '2026-12-01T00:00:00.000Z'
	}));
	const remote = await advance('원격 변경');
	const { clock, ticks, expire } = manualClock();
	const service = open({ clock });
	await service.ready;
	expect(disk.calls).toBeGreaterThan(0);
	expect([...ticks.values()]).toEqual([300_000]);
	expect(await head()).toBe(base);
	disk.fail = false;
	expire(300_000);
	await expect.poll(head, { timeout: 20_000 }).toBe(remote);
}, 40_000);

it.runIf(process.platform === 'darwin')('새 훅 진단에 필요한 볼륨을 처음에 확인하지 못하면 같은 허브가 쓰기 허가를 다시 받는다', async ({ onTestFinished }) => {
	const { open, dir } = await syncService();
	const entry = join(dir, 'hooks', 'pre-commit');
	await mkdir(join(dir, 'hooks'));
	await writeFile(entry, '#!/bin/sh\ncommon=$(git rev-parse --git-common-dir) || exit 1\nexec "$common/hooks/pre-commit"\n', { mode: 0o700 });
	await writeFile(join(dir, '.gitconfig'), '[core]\n\thooksPath = "~/hooks"\n');
	const proof = execFileSync(process.execPath, ['scripts/verify-writer-hook.ts', '--trust', entry], { encoding: 'utf8' });
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', proof.trim());
	disk.fail = false;
	const provider = await import('../../src/platform/volume.server.ts');
	const query = vi.spyOn(provider, 'volume').mockImplementation(() => { throw new provider.VolumeUnavailable(); });
	onTestFinished(() => query.mockRestore());
	const service = open();
	const published = service.startPublication(() => ({ close: async () => {} }));
	onTestFinished(async () => { await service.close(); await published.close(); });
	const review = () => service.review(new Request(origin + '/api/hub/changes')).then((reply) => reply.json());
	expect(await Promise.race([service.ready, new Promise((resolve) => setTimeout(resolve, 4_000, '대기'))])).toEqual({});
	expect(await published.read(async () => '열림')).toBe('열림');
	expect(await service.status()).toMatchObject({ writeBlocked: true });
	expect(await review()).toMatchObject({ state: 'blocked', message: expect.stringContaining('디스크') });
	query.mockRestore();
	await expect.poll(review, { timeout: 20_000, interval: 500 }).toMatchObject({ state: 'clean' });
	expect((await service.run()).state).toBe('synced');
}, 40_000);

it('볼륨을 확인하지 못해도 발표할 세대를 설치하고 열되 다시 확인되지 않는 캐시는 지우지 않는다', async ({ onTestFinished }) => {
	const { dir } = await syncService();
	const { withGenerationJob, holdGeneration, usageHome } = await import('../../src/slices/stage-build/generation-use.server.ts');
	const { installGeneration } = await import('../../src/slices/stage-build/generation-files.server.ts');
	const provider = await import('../../src/platform/volume.server.ts');
	const query = vi.spyOn(provider, 'volume').mockImplementation(() => { throw new provider.VolumeUnavailable(); });
	onTestFinished(() => query.mockRestore());
	const cache = join(dir, 'cache');
	const id = 'a'.repeat(16);
	const tmp = join(cache, 'building');
	await withGenerationJob(cache, async () => {
		await mkdir(tmp);
		await mkdir(join(cache, 'generations'));
		await writeFile(join(tmp, 'manifest.json'), '{}');
		await installGeneration(cache, id, tmp);
	});
	await holdGeneration(cache, id);
	const home = await usageHome(cache);
	const posted = (await readdir(home)).find((name) => name.startsWith(id + '-'));
	expect(posted).toBeUndefined();
	expect(await readFile(join(cache, 'generations', id, 'manifest.json'), 'utf8')).toBe('{}');
});
