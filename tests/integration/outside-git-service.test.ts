/** 다른 Git의 잠금과 겹친 쓰기 서비스의 응답과, 끊긴 쓰기를 요청 없이 이어 가는 복구를 실제 Git에서 확인한다. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawnSync } from 'node:child_process';
import { tracingChannel } from 'node:diagnostics_channel';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { startCatchup } from '../../src/slices/content-landing/catchup.server.ts';
import {
	createExperimentOwner, createWriteService, HUB_COMMAND_VERSION, openWriteTransaction, prepareWriter, type WriteProgress
} from '../../src/slices/content-landing/index.server.ts';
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

/** 복구를 예약한 간격만 적는다. 기다리는 대신 next로 바로 시작하고, 그 시도가 다시 예약하거나 끝나면 돌아온다. */
function handClock() {
	const waits: number[] = [];
	let planned: (() => void) | undefined;
	return {
		waits,
		get idle() { return !planned; },
		start(ms: number, tick: () => void) {
			waits.push(ms);
			planned = tick;
			return () => { if (planned === tick) planned = undefined; };
		},
		async next() {
			if (!planned) throw new Error('예약한 복구가 없습니다.');
			const tick = planned;
			planned = undefined;
			tick();
			await delay(0);
			// 시도는 쓰기 큐를 거치므로, 뒤에 선 차례가 오면 끝난 것이다.
			await inWriteQueue(async () => undefined);
			await delay(0);
		}
	};
}

type Extra = Pick<Parameters<typeof createWriteService>[1], 'landing' | 'recoveryClock'>;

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
	const start = (extra?: Extra) => {
		const service = createWriteService(roots, {
			...extra, readCheckout, validate: async () => true,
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
		const land = async (branch: string) => service.land(new Request(origin + '/api/hub/land', {
			method: 'POST', body: JSON.stringify({ branch }),
			headers: { origin, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION }
		}));
		return { ...service, review, put, land };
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
	/** 작업 파일은 그대로 두고 인덱스에만 새 파일을 넣은 판이다. 실제 인덱스는 되돌려 둔다. */
	const staged = async () => {
		const index = file('.git/index');
		const clean = await readFile(index);
		await repo.git('update-index', '--add', '--cacheinfo', '100644', (await repo.git('rev-parse', 'HEAD:package.json')).trim(), 'draft.txt');
		const after = await readFile(index);
		await writeFile(index, clean);
		return after;
	};
	return { repo, roots, file, head, start, lock, lockOnMove, paused, staged, record: file('.git/hub-write.json') };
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
	const { file, start, lock, lockOnMove, record, repo, staged } = await fixture();
	const clock = handClock();
	const service = start({ recoveryClock: clock.start });
	await service.ready;
	const index = file('.git/index');
	const mine = await staged();
	await lockOnMove();
	expect((await service.put('둘째')).status).toBe(503);
	await clock.next();
	expect(clock.waits).toEqual([250, 500]);
	// 잠금을 쥔 Git이 일을 마치며 새 인덱스를 넣는다.
	await writeFile(lock, mine);
	await rename(lock, index);
	await clock.next();
	await clock.next();
	expect(clock.waits).toEqual([250, 500, 60_000, 60_000]);
	expect(await readFile(index)).toEqual(mine);
	expect(existsSync(record)).toBe(true);
	expect(await service.review()).toMatchObject({ state: 'blocked' });
	await repo.git('update-index', '--force-remove', 'draft.txt');
	await clock.next();
	expect([clock.idle, existsSync(record), await repo.git('status', '--porcelain')]).toEqual([true, false, '']);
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

type Taken = Awaited<ReturnType<typeof takeExperiments>>[number];

/** 실험의 저장이 브랜치를 옮긴 직후에 끊긴 모습을 만들고, 남은 기록의 자리를 돌려준다. */
async function interrupt(tree: Taken) {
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

it('시작할 때 잠금에 막힌 실험의 기록도 사람을 기다리는 것보다 자주 다시 보고, 잠금을 치우면 요청 없이 마무리한다', async () => {
	const at = await fixture();
	const [tree] = await takeExperiments(at, [['paper', 'files']]);
	const record = await interrupt(tree);
	const lock = join(tree.gitDir, 'index.lock');
	await writeFile(lock, '다른 작업');
	await utimes(lock, new Date(), new Date(Date.now() - 60_000));
	const clock = handClock();
	expect(await at.start({ recoveryClock: clock.start }).ready).toEqual({});
	await clock.next();
	expect(clock.waits).toEqual([250, 500]);
	expect(existsSync(record)).toBe(true);
	expect(await readFile(lock, 'utf8')).toBe('다른 작업');
	await unlink(lock);
	await clock.next();
	expect([clock.idle, existsSync(record)]).toEqual([true, false]);
	expect(await gitIn(tree.root)('status', '--porcelain')).toBe('');
});

it('매체를 더하다 끊긴 실험과 충돌을 푸는 중인 실험의 기록은 그 명령을 기다리며 스스로 다시 시도하지 않는다', async () => {
	const at = await fixture();
	const [adding, resolving] = await takeExperiments(at, [['adding', 'files'], ['resolving', 'files']]);
	const mine = gitIn(resolving.root);
	await writeFile(join(resolving.root, 'write-tests/a.json'), '{"title":"실험"}');
	await mine('commit', '-qm', '실험의 편집', 'write-tests/a.json');
	await writeFile(at.file('write-tests/a.json'), '{"title":"라이브"}');
	await at.repo.git('commit', '-qm', '라이브의 편집', 'write-tests/a.json');
	const [ours, theirs] = [(await mine('rev-parse', 'HEAD')).trim(), await at.head()];
	expect(await inWriteQueue(() => startCatchup(resolving, ours, theirs))).toMatchObject({ active: true });
	const records = [await interrupt(adding), join(adding.gitDir, 'hub-media-add.json'), join(resolving.gitDir, 'hub-catchup.json')];
	await writeFile(records[1], '더하던 매체');
	const before = await Promise.all(records.map((path) => readFile(path, 'utf8')));
	const clock = handClock();
	const service = at.start({ recoveryClock: clock.start });
	expect(await service.ready).toEqual({});
	expect((await service.put('둘째')).status).toBe(204);
	expect([clock.idle, clock.waits]).toEqual([true, []]);
	expect(await Promise.all(records.map((path) => readFile(path, 'utf8')))).toEqual(before);
	// 매체를 더하는 명령이 제 기록을 거두면 함께 끊긴 저장은 여기서 이어 간다.
	await unlink(records[1]);
	expect((await service.put('셋째')).status).toBe(204);
	await clock.next();
	expect([clock.idle, clock.waits, records.map((path) => existsSync(path))]).toEqual([true, [250], [false, false, true]]);
});

it('실험에 사람이 풀 기록만 남으면 1분 뒤에 다시 보고, 시작할 때 멈춘 실험은 마치는 대로 감시와 빌드를 연다', async () => {
	const at = await fixture();
	const [browser, person] = await takeExperiments(at, [['browser', 'hub'], ['person', 'files']]);
	const records = [await interrupt(browser), await interrupt(person)];
	const mine = gitIn(person.root);
	await mine('update-index', '--add', '--cacheinfo', '100644', (await mine('rev-parse', 'HEAD:package.json')).trim(), 'draft.txt');
	const lock = join(browser.gitDir, 'index.lock');
	await writeFile(lock, '다른 작업');
	await utimes(lock, new Date(), new Date(Date.now() - 60_000));
	const clock = handClock();
	const service = at.start({ recoveryClock: clock.start });
	expect(await service.ready).toEqual({});
	expect(at.paused).toEqual(new Set(['browser']));
	await clock.next();
	expect(clock.waits).toEqual([250, 500]);
	await unlink(lock);
	await clock.next();
	expect(at.paused).toEqual(new Set());
	expect(records.map((path) => existsSync(path))).toEqual([false, true]);
	expect(clock.waits).toEqual([250, 500, 60_000]);
	expect(await mine('diff', '--cached', '--name-only')).toContain('draft.txt');
	await mine('update-index', '--force-remove', 'draft.txt');
	await clock.next();
	expect([clock.idle, existsSync(records[1])]).toEqual([true, false]);
});

it('버리는 중이거나 작업 폴더가 없어진 실험의 기록은 고치지 않고 1분에 한 번만 다시 본다', async () => {
	const at = await fixture();
	const [dropping, gone] = await takeExperiments(at, [['dropping', 'files'], ['gone', 'files']]);
	const clock = handClock();
	const service = at.start({ recoveryClock: clock.start });
	await service.ready;
	const records = [await interrupt(dropping), await interrupt(gone)];
	const before = await Promise.all(records.map((path) => readFile(path, 'utf8')));
	await mkdir(at.file('.git/presentation-hub-drops'), { mode: 0o700 });
	await writeFile(at.file('.git/presentation-hub-drops/dropping'), '버리는 중');
	await rm(gone.root, { recursive: true });
	expect((await service.put('둘째')).status).toBe(204);
	await clock.next();
	expect(clock.waits).toEqual([250, 60_000]);
	expect(await Promise.all(records.map((path) => readFile(path, 'utf8')))).toEqual(before);
	// 버리기를 거두면 그 실험만 이어서 마친다.
	await unlink(at.file('.git/presentation-hub-drops/dropping'));
	await clock.next();
	expect(records.map((path) => existsSync(path))).toEqual([false, true]);
	expect(clock.waits).toEqual([250, 60_000, 60_000]);
});

/** 브라우저로 편집하는 실험의 파일을 바꾸는 도중에 쓰기 허가를 잃게 한다. 되돌리지도 못하므로 원문 묶음이 남는다. */
async function stopReplacing(
	at: Fixture, tree: Taken, write: (tx: Awaited<ReturnType<typeof openWriteTransaction>>, expected: string) => Promise<unknown>
) {
	let reached = false;
	const stop: WriteProgress = async (step) => {
		if (step !== 'file') return;
		reached = true;
		await at.repo.git('config', 'core.hooksPath', 'changed-hooks');
	};
	const tx = await openWriteTransaction(tree, stop);
	const { head } = await tx.inspect();
	await expect(inWriteQueue(() => write(tx, head))).rejects.toThrow();
	await at.repo.git('config', '--unset', 'core.hooksPath');
	expect(reached).toBe(true);
}

it.each(['시작할 때', '도는 중에'])('파일을 바꾸다 끊긴 실험의 저장과 버리기, 끊긴 따라잡기를 %s 마무리하고 감시와 빌드를 연다', async (when) => {
	const at = await fixture();
	const trees = await takeExperiments(at, [['saving', 'hub'], ['discarding', 'hub'], ['catching', 'hub']]);
	const [saving, discarding, catching] = trees;
	const path = 'write-tests/a.json';
	await writeFile(at.file('write-tests/b.json'), '{"title":"라이브"}');
	await at.repo.git('add', 'write-tests/b.json');
	await at.repo.git('commit', '-qm', '라이브의 새 자료');
	const theirs = await at.head();

	const clock = handClock();
	const service = when === '도는 중에' ? at.start({ recoveryClock: clock.start }) : null;
	await service?.ready;
	await stopReplacing(at, saving, (tx, expected) => tx.save({
		expected, changes: [{ path, bytes: Buffer.from('{"title":"끊긴 저장"}') }], message: '끊긴 저장'
	}));
	await writeFile(join(discarding.root, path), '{"title":"버릴 편집"}');
	await stopReplacing(at, discarding, async (tx, expected) => tx.resolveExternal({
		expected, changes: (await tx.inspect()).changes, action: 'discard', message: '버리기'
	}));
	const lock = join(catching.gitDir, 'index.lock');
	const ours = (await gitIn(catching.root)('rev-parse', 'HEAD')).trim();
	await expect(inWriteQueue(() => startCatchup(catching, ours, theirs, async (step) => {
		if (step !== 'moved') return;
		await writeFile(lock, '다른 작업');
		await utimes(lock, new Date(), new Date(Date.now() - 60_000));
	}))).rejects.toThrow();
	await unlink(lock);
	const names = await Promise.all(trees.map(async ({ gitDir }) =>
		(await readdir(gitDir)).filter((name) => ['hub-write.json', 'hub-restore', 'hub-catchup.json'].includes(name)).sort()));
	expect(names).toEqual([['hub-restore', 'hub-write.json'], ['hub-restore'], ['hub-catchup.json']]);

	if (service) {
		expect((await service.put('둘째')).status).toBe(204);
		await clock.next();
	} else {
		expect(await at.start({ recoveryClock: clock.start }).ready).toEqual({});
	}
	expect([clock.idle, clock.waits]).toEqual([true, service ? [250] : []]);
	expect(at.paused).toEqual(new Set());
	for (const { root, gitDir, name } of trees) {
		// 끊긴 버리기는 버리려던 편집을 되돌려 놓고 다시 고르게 한다.
		expect(await gitIn(root)('status', '--porcelain')).toBe(name === 'discarding' ? ' M ' + path + '\n' : '');
		expect((await readdir(gitDir)).filter((name) => /^hub-(write|restore|catchup)/.test(name))).toEqual([]);
	}
	expect(await readFile(join(saving.root, path), 'utf8')).toBe('{"title":"끊긴 저장"}');
	expect(await readFile(join(discarding.root, path), 'utf8')).toBe('{"title":"버릴 편집"}');
	expect((await gitIn(catching.root)('rev-parse', 'HEAD^1', 'HEAD^2')).trim().split('\n')).toEqual([ours, theirs]);
});

/** 작업 사본이 없는 브랜치에 커밋 하나를 만든다. 후보는 빌드하는 대신 부른 횟수만 센다. */
async function landing({ repo, file }: Fixture) {
	await writeFile(file('write-tests/a.json'), '{"title":"실험"}');
	await repo.git('commit', '-qm', '실험의 저장', 'write-tests/a.json');
	await repo.git('branch', 'idea');
	await repo.git('reset', '-q', '--hard', 'HEAD^');
	const state = { built: 0, publishing: true };
	const ports = {
		withCandidate: async (commit: string, use: (candidate: { commit: string }) => Promise<void>) => {
			state.built++;
			await use({ commit });
			return true;
		},
		publish: async (_: unknown, apply: () => Promise<unknown>) => {
			const done = await apply();
			if (!state.publishing) throw new Error('게시 실패');
			return done === true;
		}
	};
	return { state, ports };
}

it('반영이 끊긴 뒤 잠금이나 스테이징이 남아 있는 동안에는 후보를 다시 빌드하지 않고, 풀리면 한 번 빌드해 마친다', async () => {
	const at = await fixture();
	const { repo, file, lock, lockOnMove, record, staged } = at;
	const { state, ports } = await landing(at);
	const clock = handClock();
	const service = at.start({ landing: ports, recoveryClock: clock.start });
	await service.ready;
	const mine = await staged();
	await lockOnMove();
	const refused = await service.land('idea');
	expect([refused.status, state.built]).toEqual([503, 1]);
	await clock.next();
	expect([state.built, clock.waits]).toEqual([1, [250, 500]]);

	// 잠금을 쥔 Git이 일을 마치며 새 인덱스를 넣는다.
	await writeFile(lock, mine);
	await rename(lock, file('.git/index'));
	await clock.next();
	expect((await service.put('둘째')).status).toBe(503);
	expect([state.built, clock.waits]).toEqual([1, [250, 500, 60_000]]);
	expect(await readFile(file('.git/index'))).toEqual(mine);
	expect(existsSync(record)).toBe(true);

	await repo.git('update-index', '--force-remove', 'draft.txt');
	await clock.next();
	expect([state.built, clock.idle, existsSync(record)]).toEqual([2, true, false]);
	expect(await repo.git('status', '--porcelain')).toBe('');
	expect(await repo.git('show', 'HEAD:write-tests/a.json')).toBe('{"title":"실험"}');
	expect(await service.review()).toMatchObject({ state: 'clean' });
});

it('옮긴 브랜치에 밖에서 고친 파일이 있으면 끊긴 반영의 후보를 다시 빌드하지 않는다', async () => {
	const at = await fixture();
	const { state, ports } = await landing(at);
	const clock = handClock();
	const service = at.start({ landing: ports, recoveryClock: clock.start });
	await service.ready;
	await at.lockOnMove();
	expect((await service.land('idea')).status).toBe(503);
	await unlink(at.lock);
	await writeFile(at.file('write-tests/a.json'), '{"title":"밖에서 저장"}');
	await clock.next();
	expect([state.built, clock.waits]).toEqual([1, [250, 60_000]]);
	expect(await readFile(at.file('write-tests/a.json'), 'utf8')).toBe('{"title":"밖에서 저장"}');
	await at.repo.git('checkout', '-q', 'HEAD', '--', 'write-tests/a.json');
	await clock.next();
	expect([state.built, clock.idle, existsSync(at.record)]).toEqual([2, true, false]);
});

/** 허브가 원문을 꺼내고 새 파일을 놓은 뒤 마지막 대조로 Git을 부르는 순간, 편집기가 같은 파일을 한 번 저장한다. */
function saveWhileReplacing({ file }: Fixture, save: () => void) {
	const trace = tracingChannel('child_process.spawn');
	const editor = {
		start() {
			if (!existsSync(file('.git/hub-restore/old-0'))) return;
			trace.unsubscribe(editor);
			save();
		}
	};
	trace.subscribe(editor);
	cleanups.push(async () => { trace.unsubscribe(editor); });
}

it.each(['새 파일로 바꿔 놓은', '제자리에 쓴'])('반영이 파일을 바꾸는 도중에 같은 파일에 %s 외부 편집이 있으면 후보를 다시 빌드하지 않고, 정리하면 한 번 빌드해 마친다', async (how) => {
	const at = await fixture();
	const { state, ports } = await landing(at);
	const clock = handClock();
	const service = at.start({ landing: ports, recoveryClock: clock.start });
	await service.ready;
	const path = at.file('write-tests/a.json');
	const mine = '{"title":"밖에서 저장"}';
	saveWhileReplacing(at, () => {
		if (how === '제자리에 쓴') return writeFileSync(path, mine);
		writeFileSync(at.file('.git/swap'), mine);
		renameSync(at.file('.git/swap'), path);
	});
	expect((await service.land('idea')).status).toBe(503);
	const kept = async () => [await readFile(path, 'utf8'), (await readdir(at.file('.git/hub-restore'))).sort(), existsSync(at.record)];
	const both = [mine, ['old-0', 'plan.json'], true];
	expect(await kept()).toEqual(both);
	await clock.next();
	expect((await service.put('둘째')).status).toBe(503);
	await clock.next();
	expect([state.built, clock.waits]).toEqual([1, [250, 60_000, 60_000]]);
	expect(await kept()).toEqual(both);

	await at.repo.git('checkout', '-q', 'HEAD', '--', 'write-tests/a.json');
	await clock.next();
	expect([state.built, clock.idle, existsSync(at.record), existsSync(at.file('.git/hub-restore'))]).toEqual([2, true, false, false]);
	expect([await at.repo.git('status', '--porcelain'), await readFile(path, 'utf8')]).toEqual(['', '{"title":"실험"}']);
	expect(await service.review()).toMatchObject({ state: 'clean' });
});

it('파일까지 다 옮기고 게시만 끊긴 반영도 요청 없이 이어 가되, 매번 빌드하므로 1분에 한 번만 시도한다', async () => {
	const at = await fixture();
	const { state, ports } = await landing(at);
	const clock = handClock();
	const service = at.start({ landing: ports, recoveryClock: clock.start });
	await service.ready;
	state.publishing = false;
	expect((await service.land('idea')).status).toBe(503);
	expect(existsSync(at.record)).toBe(false);
	expect(await service.review()).toMatchObject({ state: 'blocked' });
	await clock.next();
	expect([state.built, clock.waits]).toEqual([2, [250, 60_000]]);
	state.publishing = true;
	await clock.next();
	expect([state.built, clock.idle]).toEqual([3, true]);
	expect(await service.review()).toMatchObject({ state: 'clean' });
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
