/** 빌드한 허브가 후보를 검사하는 동안 합성 Git의 쓰기 허가를 바꾼다. */
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { landCommit, openWriteTransaction, prepareWriter, type LandPorts, HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(() => cleanAll(cleanup.splice(0).reverse()));

const land = (hub: Hub, branch = 'proposal') => fetch(hub.url + '/api/hub/land', {
	method: 'POST', body: JSON.stringify({ branch }),
	headers: { origin: hub.url, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION }
});

async function list(hub: Hub) {
	const response = await fetch(hub.url + '/decks.json');
	expect(response.status, hub.output()).toBe(200);
	return response.json();
}

async function repository(linked: boolean) {
	const repo = await contentRepo();
	cleanup.push(repo.cleanup);
	const home = dirname(repo.root);
	// 실제 화면을 그리는 검사를 요구하지 않는 예제 사본에서만 실행한다.
	await unlink(join(repo.root, 'scenes/sample-card/preview.json'));
	await putDeck(repo.root, 'book', deckJson({ id: 'book', title: '기존' }));
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '기존');
	const draft = await repo.addWorktree('draft', 'proposal');
	await putDeck(draft, 'book', deckJson({ id: 'book', title: '후보' }));
	await gitIn(draft)('commit', '-qam', '후보');
	const target = (await repo.git('rev-parse', 'proposal')).trim();
	const root = linked ? join(home, 'live') : repo.root;
	if (linked) {
		await repo.git('switch', '-qc', 'base');
		await repo.git('worktree', 'add', '-q', root, 'main');
	}
	const git = gitIn(root);
	const admin = (await git('rev-parse', '--absolute-git-dir')).trim();
	const marker = join(admin, 'presentation-hub-writer');
	const hook = join(repo.root, '.git/hooks/pre-commit');
	const journal = join(admin, 'hub-write.json');
	const state = async () => ({
		head: (await git('rev-parse', 'main')).trim(), ref: await readFile(join(admin, 'HEAD')),
		index: await readFile(join(admin, 'index')), file: await readFile(join(root, 'decks/book/deck.json')),
		record: await readFile(journal).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== 'ENOENT') throw error;
			return null;
		})
	});
	return { home, root, git, admin, target, marker, hook, state };
}

async function fixture(linked: boolean) {
	const { home, root, git, admin, target, marker, hook, state } = await repository(linked);
	const barrier = await builderBarrier();
	cleanup.push(barrier.cleanup);
	const start = async () => {
		const hub = await startHub({
			content: root, nodeArgs: ['--import', fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url))],
			env: { HOME: home, XDG_CONFIG_HOME: home, pnpm_config_offline: 'true', PH_TEST_BUILDER: barrier.builderJs }
		});
		cleanup.push(hub.close, barrier.open);
		return hub;
	};
	const hub = await start();
	const before = await list(hub);
	const revoke = async (branch: string) => {
		const builds = await barrier.starts();
		await barrier.hold();
		const response = land(hub, branch);
		await barrier.started(builds + 1);
		await git('config', '--local', 'core.hooksPath', 'other-hooks');
		await barrier.open();
		return response;
	};
	const interrupt = async () => {
		const lock = join(admin, 'index.lock');
		await writeFile(lock, '다른 쓰기', { flag: 'wx' });
		expect((await land(hub)).status, hub.output()).toBe(503);
		await unlink(lock);
		const pending = await state();
		expect(pending.head).toBe(target);
		expect(pending.record).not.toBeNull();
		return pending;
	};
	return { hub, start, git, target, marker, hook, state, before, revoke, interrupt, barrier };
}

it('반영 검사 중 훅 경로가 바뀌면 기존 세대를 유지하고 조회·다음 쓰기로 훅을 재설치하지 않는다', { timeout: 120_000 }, async () => {
	const { hub, git, hook, state, before, revoke, barrier } = await fixture(false);
	const original = await state();
	expect(original.record).toBeNull();
	const reply = await revoke('proposal');
	expect(reply.status, hub.output()).toBe(403);
	expect(await reply.json()).toMatchObject({ state: 'rejected', code: 'read-only' });
	expect(await list(hub)).toEqual(before);
	expect(await state()).toEqual(original);

	const builds = await barrier.starts();
	await git('config', '--local', '--unset', 'core.hooksPath');
	await rename(hook, hook + '.saved');
	expect((await fetch(hub.url + '/api/hub/write-review')).status).toBe(200);
	expect((await land(hub)).status).toBe(403);
	await expect(stat(hook)).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await barrier.starts()).toBe(builds);
	expect(await state()).toEqual(original);
	await rename(hook + '.saved', hook);
	expect((await land(hub)).status, hub.output()).toBe(200);
});

it('연결 라이브의 재개 검사 중 허가를 잃으면 기록과 읽기 차단을 유지하다가 권한 회복 뒤 재개한다', { timeout: 120_000 }, async () => {
	const { hub, git, target, state, revoke, interrupt, barrier } = await fixture(true);
	const pending = await interrupt();
	const reply = await revoke('missing');
	expect(reply.status, hub.output()).toBe(503);
	expect(await reply.json()).toMatchObject({ state: 'unknown', code: 'recovery-needed' });
	const builds = await barrier.starts();
	expect((await land(hub, 'missing')).status).toBe(503);
	expect(await barrier.starts()).toBe(builds);
	expect((await fetch(hub.url + '/decks.json')).status).toBe(503);
	expect(await (await fetch(hub.url + '/api/hub/write-review')).json()).toMatchObject({ state: 'blocked' });
	expect(await state()).toEqual(pending);

	await git('config', '--local', '--unset', 'core.hooksPath');
	expect((await land(hub, 'missing')).status, hub.output()).toBe(404);
	expect(await state()).toMatchObject({ head: target, record: null });
	expect((await list(hub)).decks).toContainEqual(expect.objectContaining({ id: 'book', title: '후보' }));
});

it('중단 기록이 있는 상태에서 재시작해도 사라진 쓰기 표시를 새로 만들지 않는다', { timeout: 120_000 }, async () => {
	const { hub, start, marker, state, interrupt } = await fixture(true);
	const pending = await interrupt();
	await hub.close();
	await rename(marker, marker + '.saved');
	const blocked = await start();
	expect((await fetch(blocked.url + '/decks.json')).status).toBe(503);
	expect((await land(blocked)).status).toBe(503);
	expect(await (await fetch(blocked.url + '/api/hub/write-review')).json()).toMatchObject({ state: 'blocked' });
	await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await state()).toEqual(pending);
});

it.each(['recorded', 'moved'])('기록을 남긴 반영이 %s 직후 권한을 잃으면 최근 HEAD를 보고하고 게시를 보류한다', async (step) => {
	const { root, home, state, marker, target } = await repository(true);
	vi.stubEnv('HOME', home);
	vi.stubEnv('XDG_CONFIG_HOME', home);
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', undefined);
	cleanup.push(async () => { vi.unstubAllEnvs(); });
	const writer = await prepareWriter({ hubRoot: HUB, contentRoot: root }, { readCheckout });
	if ('message' in writer) throw new Error(writer.message);
	const before = await state();
	let interrupted: Awaited<ReturnType<typeof state>> | undefined;
	const tx = await openWriteTransaction(writer, async (at) => {
		if (at !== step) return;
		await rename(marker, marker + '.saved');
		interrupted = await state();
	});
	const decisions: (boolean | 'interrupted' | 'unmoved')[] = [];
	const ports: LandPorts<{ commit: string }> = {
		tx,
		withCandidate: async (commit, use) => { await use({ commit }); return true; },
		publish: async (_, apply) => {
			const decision = await apply();
			decisions.push(decision);
			return decision === true;
		}
	};
	const result = await inWriteQueue(() => landCommit({ root, source: target }, ports));
	expect(result).toMatchObject({ problem: 'recovery', head: step === 'recorded' ? before.head : target, commit: target });
	expect(decisions).toEqual(['interrupted']);
	expect(await state()).toEqual(interrupted);
	await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
});
