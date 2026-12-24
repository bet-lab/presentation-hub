/** 다른 Git의 잠금과 겹친 쓰기 서비스의 응답과, 끊긴 쓰기를 요청 없이 이어 가는 복구를 실제 Git에서 확인한다. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, createWriteService, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { createRecoverySchedule } from '../../src/slices/content-landing/recovery-schedule.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { holdLock, outsideStatus } from '../helpers/outside-git.ts';

const origin = 'https://hub.example';
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	await cleanAll(cleanups.splice(0).toReversed());
	vi.unstubAllEnvs();
});

async function fixture() {
	const repo = await contentRepo();
	cleanups.push(repo.cleanup);
	const home = dirname(repo.root);
	vi.stubEnv('HOME', home);
	vi.stubEnv('XDG_CONFIG_HOME', home);
	const hubRoot = join(home, 'hub');
	await mkdir(hubRoot);
	await gitIn(hubRoot)('init', '-q', '-b', 'main');
	for (const part of ['node_modules', 'skills']) await symlink(join(HUB, part), join(hubRoot, part));
	const file = (path: string) => join(repo.root, path);
	await mkdir(file('write-tests'));
	await writeFile(file('write-tests/a.json'), '{"title":"처음"}');
	await repo.git('add', 'write-tests');
	await repo.git('commit', '-qm', '자료');
	const paused = new Set<string>();
	const roots = { hubRoot, contentRoot: repo.root };
	const start = () => {
		const service = createWriteService(roots, {
			readCheckout, validate: async () => true,
			experiments: {
				delayMs: 120_000, prepare: async () => true,
				builds: {
					pause: async (name) => { paused.add(name); },
					resume: async (name) => { paused.delete(name); },
					errors: async () => []
				},
				authoring: async (commit) => ({ state: 'checked', commit, errors: [] })
			}
		}, { testResources: true });
		cleanups.push(service.close);
		const review = async () => {
			const body: unknown = await (await service.review(new Request(origin + '/api/hub/write-review'))).json();
			return body;
		};
		const put = async (title: string) => {
			const current = await service.testResource(new Request(origin), 'a');
			return service.testResource(new Request(origin, {
				method: 'PUT', body: JSON.stringify({ title }),
				headers: { origin, 'content-type': 'application/json', 'if-match': current.headers.get('etag') ?? '' }
			}), 'a');
		};
		return { ...service, review, put };
	};
	const head = async (...args: string[]) => (await repo.git('rev-parse', ...args, 'HEAD')).trim();
	const lock = file('.git/index.lock');
	/** 다음에 브랜치를 옮기는 바로 그 순간에 다른 Git의 오래된 잠금이 나타나게 한다. */
	const lockOnMove = async () => {
		const ready = file('.git/hold-next');
		await writeFile(ready, '다른 작업');
		await utimes(ready, new Date(), new Date(Date.now() - 60_000));
		await writeFile(file('.git/hooks/reference-transaction'), [
			'#!/bin/sh', 'test "$1" = committed || exit 0', 'dir=$(git rev-parse --absolute-git-dir) || exit 1',
			'test ! -f "$dir/hold-next" || mv "$dir/hold-next" "$dir/index.lock"', ''
		].join('\n'), { mode: 0o700 });
	};
	return { repo, roots, file, head, start, lock, lockOnMove, paused, record: file('.git/hub-write.json') };
}

/** 기록이 사라질 때까지 기다린다. 요청은 보내지 않는다. */
async function settled(...records: string[]) {
	for (const until = Date.now() + 15_000; records.some((path) => existsSync(path)); await delay(20)) {
		if (Date.now() > until) throw new Error('기록이 남았습니다: ' + records.join(', '));
	}
}

it('잠깐 잡힌 잠금과 겹쳐도 시작 복구를 마치고, 홈의 상태에 멈춤으로 알리지 않으며 저장을 받는다', async () => {
	const { file, start, lock, record, repo } = await fixture();
	await unlink(file('.git/index'));
	const starting = await holdLock(lock, 700);
	const service = start();
	expect(await service.ready).toEqual({});
	expect(await starting.released).toBe(0);

	const reading = await holdLock(lock, 700);
	expect(await service.review()).toMatchObject({ state: 'clean' });
	expect(await reading.released).toBe(0);

	const writing = await holdLock(lock, 700);
	expect((await service.put('둘째')).status).toBe(204);
	expect(await writing.released).toBe(0);
	expect(existsSync(record)).toBe(false);
	expect(await repo.git('status', '--porcelain')).toBe('');
});

it('남아 있는 잠금은 같은 말로 알리고, 치우면 다른 요청이 없어도 끊긴 저장을 마친다', async () => {
	const { file, start, lock, lockOnMove, record, head, repo } = await fixture();
	const service = start();
	await service.ready;
	const before = await head();
	await lockOnMove();
	const refused = await service.put('둘째');
	expect(refused.status).toBe(503);
	expect(await refused.json()).toEqual({ message: expect.stringContaining('index.lock') });
	expect(await service.review()).toMatchObject({ state: 'blocked', message: expect.stringContaining('index.lock') });
	// 잠겨 있는 동안 되풀이한 복구도 잠금과 기록을 지우지 않는다.
	await delay(1000);
	expect(await readFile(lock, 'utf8')).toBe('다른 작업');
	expect(existsSync(record)).toBe(true);
	await unlink(lock);
	await settled(record);
	expect(await head('HEAD^')).toContain(before);
	expect(await repo.git('status', '--porcelain')).toBe('');
	expect(await readFile(file('write-tests/a.json'), 'utf8')).toBe('{"title":"둘째"}');
	expect(await service.review()).toMatchObject({ state: 'clean' });
});

it('끊긴 뒤 들어온 스테이징은 복구를 되풀이해도 그대로 두고 사람이 풀 때까지 멈춘다', async () => {
	const { file, start, lock, lockOnMove, record, repo } = await fixture();
	const service = start();
	await service.ready;
	const index = file('.git/index');
	const clean = await readFile(index);
	await repo.git('update-index', '--add', '--cacheinfo', '100644', (await repo.git('rev-parse', 'HEAD:package.json')).trim(), 'draft.txt');
	const staged = await readFile(index);
	await writeFile(index, clean);
	await lockOnMove();
	expect((await service.put('둘째')).status).toBe(503);
	// 잠금을 쥔 Git이 일을 마치며 새 인덱스를 넣는다.
	await writeFile(lock, staged);
	await rename(lock, index);
	await delay(1500);
	expect(await readFile(index)).toEqual(staged);
	expect(existsSync(record)).toBe(true);
	expect(await service.review()).toMatchObject({ state: 'blocked' });
});

it('서버를 닫으면 복구를 더 시도하지 않고, 시작 복구가 거절된 서버와 읽기 전용은 처음부터 시도하지 않는다', async () => {
	const { file, start, lock, lockOnMove, record, repo } = await fixture();
	const first = start();
	await first.ready;
	await lockOnMove();
	expect((await first.put('둘째')).status).toBe(503);
	await first.close();
	await unlink(lock);
	await delay(1200);
	expect(existsSync(record)).toBe(true);

	await writeFile(lock, '다른 작업');
	await utimes(lock, new Date(), new Date(Date.now() - 60_000));
	const blocked = start();
	expect(await blocked.ready).toEqual({ startBlocked: true });
	await blocked.close();
	const still = start();
	expect(await still.ready).toEqual({ startBlocked: true });
	await unlink(lock);
	expect(await still.review()).toMatchObject({ state: 'blocked' });
	await delay(1200);
	expect(existsSync(record)).toBe(true);

	await repo.git('config', 'core.hooksPath', file('private-hooks'));
	const readOnly = start();
	expect(await readOnly.ready).toEqual({ startBlocked: true });
	await delay(1200);
	expect(existsSync(record)).toBe(true);
});

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function takeExperiments({ roots }: Fixture, names: [name: string, by: 'hub' | 'files'][]) {
	return inWriteQueue(async () => {
		const live = await prepareWriter(roots, { readCheckout });
		if ('message' in live) throw new Error(live.message);
		const owner = createExperimentOwner(roots.hubRoot, { readCheckout, prepare: async () => true, resolving: async () => false });
		const taken = [];
		for (const [name, by] of names) {
			const tree = await owner.take(live, name, by);
			if ('message' in tree) throw new Error(tree.message);
			taken.push(tree);
		}
		return taken;
	});
}

/** 실험의 저장이 브랜치를 옮긴 직후에 끊긴 모습을 만들고, 남은 기록의 자리를 돌려준다. */
async function interrupt(tree: Awaited<ReturnType<typeof takeExperiments>>[number]) {
	const git = gitIn(tree.root);
	await writeFile(join(tree.root, 'write-tests/a.json'), '{"title":"' + tree.name + '"}');
	await git('commit', '-qm', '끊긴 저장', 'write-tests/a.json');
	const [to, seed] = (await git('rev-parse', 'HEAD', 'HEAD^')).trim().split('\n');
	await git('read-tree', seed);
	const hub = tree.owner === 'hub';
	if (hub) await writeFile(join(tree.root, 'write-tests/a.json'), '{"title":"처음"}');
	const path = join(tree.gitDir, hub ? 'hub-write.json' : 'hub-save.json');
	await writeFile(path, JSON.stringify({ from: seed, to, ...(hub && { paths: ['write-tests/a.json'] }) }));
	return path;
}

it('끊긴 실험의 기록도 라이브 쓰기가 끝난 뒤 스스로 마무리하고, 사용자의 스테이징은 남긴다', async () => {
	const at = await fixture();
	const trees = await takeExperiments(at, [['browser', 'hub'], ['paper', 'files'], ['person', 'files']]);
	const service = at.start();
	await service.ready;
	const records = [];
	for (const tree of trees) records.push(await interrupt(tree));
	const [browser, paper, person] = records;
	const mine = gitIn(trees[2].root);
	await mine('update-index', '--add', '--cacheinfo', '100644', (await mine('rev-parse', 'HEAD:package.json')).trim(), 'draft.txt');
	expect((await service.put('둘째')).status).toBe(204);
	await settled(browser, paper);
	for (const { root, name } of trees.slice(0, 2)) {
		expect(await gitIn(root)('status', '--porcelain')).toBe('');
		expect(await readFile(join(root, 'write-tests/a.json'), 'utf8')).toBe('{"title":"' + name + '"}');
	}
	expect(existsSync(person)).toBe(true);
	expect(await mine('diff', '--cached', '--name-only')).toContain('draft.txt');
	expect(await at.repo.git('status', '--porcelain')).toBe('');
});

it('시작할 때 잠금에 막힌 실험의 기록도 잠금을 치우면 요청 없이 마무리한다', async () => {
	const at = await fixture();
	const [tree] = await takeExperiments(at, [['paper', 'files']]);
	const record = await interrupt(tree);
	const lock = join(tree.gitDir, 'index.lock');
	await writeFile(lock, '다른 작업');
	await utimes(lock, new Date(), new Date(Date.now() - 60_000));
	expect(await at.start().ready).toEqual({});
	expect(existsSync(record)).toBe(true);
	expect(await readFile(lock, 'utf8')).toBe('다른 작업');
	await unlink(lock);
	await settled(record);
	expect(await gitIn(tree.root)('status', '--porcelain')).toBe('');
});

it('지원하지 않는 링크가 든 라이브도 시작할 때 잠깐 잡힌 잠금 때문에 닫지 않고 읽기 전용으로 연다', async () => {
	const { repo, start, lock, file } = await fixture();
	await symlink('package.json', file('link.json'));
	await repo.git('add', 'link.json');
	await repo.git('commit', '-qm', '링크');
	const held = await holdLock(lock, 700);
	expect(await start().ready).toEqual({});
	expect(await held.released).toBe(0);
});

it('조회는 끊긴 기록을 보아도 파일과 Git을 바꾸지 않는다', async () => {
	const { start, lockOnMove, repo, file } = await fixture();
	const service = start();
	await service.ready;
	await lockOnMove();
	expect((await service.put('둘째')).status).toBe(503);
	await service.close();
	await unlink(file('.git/index.lock'));
	await outsideStatus(repo.root);
	const state = async () => [await readFile(file('.git/index')), (await readdir(file('.git'))).sort(), await repo.git('status', '--porcelain')];
	const before = await state();
	for (let i = 0; i < 3; i++) await service.review();
	await delay(500);
	expect(await state()).toEqual(before);
});

it('쓰기 요청 안에서 예약해도 복구는 그 요청의 문맥을 물려받지 않는다', async () => {
	const request = new AsyncLocalStorage<string>();
	const seen = Promise.withResolvers<unknown>();
	const schedule = createRecoverySchedule({
		left: () => 'record',
		recover: async () => {
			seen.resolve(request.getStore());
			return 'person';
		}
	});
	cleanups.push(schedule.close);
	request.run('앞 요청', () => schedule.check());
	expect(await seen.promise).toBeUndefined();
});

it('복구를 기다리는 타이머는 프로세스의 종료를 막지 않는다', () => {
	const source = [
		"import { createRecoverySchedule } from './src/slices/content-landing/recovery-schedule.server.ts';",
		"createRecoverySchedule({ left: () => 'record', recover: async () => { console.log('retried'); return 'retry'; } }).check();"
	].join('\n');
	const run = spawnSync(process.execPath, ['--input-type=module', '--eval', source], { cwd: HUB, encoding: 'utf8', timeout: 20_000 });
	expect([run.status, run.stdout]).toEqual([0, '']);
});
