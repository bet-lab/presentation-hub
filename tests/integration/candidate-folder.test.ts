/** 강제 종료로 남은 검사 사본을 회수한다. 주인의 종료를 확인할 수 없는 폴더는 남긴다. */
import { spawnSync } from 'node:child_process';
import { cp, mkdir, readdir, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
	openCandidateFolder, removeCandidateFolder, sweepCandidateFolders
} from '../../src/slices/stage-build/candidate-folder.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function scratch() {
	const { dir, cleanup } = await tempDir('ph-sweep-');
	cleanups.push(cleanup);
	vi.stubEnv('TMPDIR', dir);
	return dir;
}

/** 다른 허브가 사본을 만들고 강제 종료된 상태를 만든다. */
async function abandoned(dir: string) {
	const before = new Set(await readdir(dir));
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import { openCandidateFolder } from './src/slices/stage-build/candidate-folder.server.ts';
		await openCandidateFolder();
		process.kill(process.pid, 'SIGKILL');
	`], { cwd: HUB, encoding: 'utf8', timeout: 30_000 });
	expect(child.signal, child.stderr).toBe('SIGKILL');
	const left = (await readdir(dir)).filter((name) => !before.has(name));
	expect(left).toHaveLength(1);
	return left[0];
}

it('종료를 확인한 허브의 사본만 지우고 살아 있거나 주인을 확인할 수 없는 폴더와 링크 밖의 파일은 남긴다', async () => {
	const dir = await scratch();
	const dead = await abandoned(dir);
	const outside = join(dir, 'outside');
	await mkdir(outside);
	await writeFile(join(outside, 'keep'), '원본');
	await mkdir(join(dir, dead, 'content'));
	await symlink(outside, join(dir, dead, 'content/link'));
	// 표식까지 복사한 폴더와 표식이 없는 폴더는 허브가 만든 자리라는 근거가 없다.
	const copied = dead.slice(0, -6) + 'copied';
	const linked = dead.slice(0, -6) + 'linked';
	await cp(join(dir, dead), join(dir, copied), { recursive: true, verbatimSymlinks: true });
	await symlink(join(dir, dead), join(dir, linked));
	await mkdir(join(dir, 'ph-write-abcdef'));
	const live = await openCandidateFolder();
	await sweepCandidateFolders();
	expect(await readdir(live)).toHaveLength(1);
	await removeCandidateFolder(live);
	expect((await readdir(dir)).sort()).toEqual([copied, linked, 'outside', 'ph-write-abcdef'].sort());
	expect(await readdir(outside)).toEqual(['keep']);
});

it('허브가 끝난 뒤에도 빌더가 쓰는 사본은 그 빌더가 끝난 다음에 지운다', async () => {
	const dir = await scratch();
	const cache = join(dir, await abandoned(dir), 'cache');
	const sources = (pid: number) => join(cache, '.sources-' + pid + '-abcdef');
	await mkdir(sources(process.pid), { recursive: true });
	await sweepCandidateFolders();
	expect(await readdir(cache)).toHaveLength(1);
	await rename(sources(process.pid), sources(spawnSync(process.execPath, ['-e', '']).pid));
	await sweepCandidateFolders();
	expect(await readdir(dir)).toEqual([]);
});

it('반영 도중 강제 종료된 서버의 검사 사본을 다음 시작에서 치운다', { timeout: 180_000 }, async () => {
	const { root, git, addWorktree, cleanup } = await contentRepo();
	cleanups.push(cleanup);
	const home = dirname(root);
	const checks = join(home, 'checks');
	await mkdir(checks);
	await unlink(join(root, 'scenes/sample-card/preview.json'));
	await git('commit', '-qam', '검사할 내용');
	const draft = await addWorktree('draft', 'book');
	await writeFile(join(draft, 'memo.txt'), '반영할 글');
	await gitIn(draft)('add', 'memo.txt');
	await gitIn(draft)('commit', '-qm', '반영');
	const left = async () => (await readdir(checks)).filter((name) => name.startsWith('ph-write-'));
	const open = async (env: Record<string, string>, nodeArgs: string[] = []): Promise<Hub> => {
		const hub = await startHub({ content: root, nodeArgs, env: {
			HOME: home, XDG_CONFIG_HOME: home, TMPDIR: checks, HUB_WRITER_HOOK_PROOF: '', pnpm_config_offline: 'true', ...env
		} });
		cleanups.push(hub.close);
		return hub;
	};
	const hub = await open({ PH_INTERRUPT_AFTER_RENAME: join(root, '.git/hub-write.json') },
		['--import', join(HUB, 'tests/helpers/write-interrupt.ts')]);
	const landing = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, 'land'], draft);
	expect(landing.code).toBe(1);
	const dead = await left();
	expect(dead, landing.output + hub.output()).toHaveLength(1);
	await hub.close();
	await open({});
	expect(await left()).not.toContain(dead[0]);
	// 새 서버도 켜지며 저장 검사를 준비하는 동안 자기 사본을 하나 둔다. 준비가 끝나면 그것까지 치운다.
	await expect.poll(left, { timeout: 120_000, interval: 250 }).toEqual([]);
});
