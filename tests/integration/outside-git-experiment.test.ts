/** 실험의 저장과 따라잡기도 다른 Git의 조회와 겹친다. 라이브와 실험 모두 실제 워크트리다. */
import { execFileSync } from 'node:child_process';
import {
	existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync
} from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { startCatchup } from '../../src/slices/content-landing/catchup.server.ts';
import { bindExperiment } from '../../src/slices/content-landing/experiment-owner.server.ts';
import { recoverSave, saveBlock, saveExperiment } from '../../src/slices/content-landing/experiment-save.server.ts';
import { withIndexLock } from '../../src/slices/content-landing/index-lock.server.ts';
import { prepareWriter, type WriteProgress } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { holdLock, outsideStatus } from '../helpers/outside-git.ts';

const env = {
	PATH: process.env.PATH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
	GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
	GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid'
};

async function fixture() {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ph-outside-experiment-')));
	onTestFinished(() => {
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const run = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).replace(/\n$/, '');
	const live = join(dir, 'live');
	const root = join(dir, 'live.workspaces/draft');
	for (const path of [join(dir, 'hub'), live]) {
		run(dir, 'init', '-q', '-b', 'main', path);
		for (const name of ['story', 'other']) writeFileSync(join(path, name), 'seed');
		run(path, 'add', '--all');
		run(path, 'commit', '-qm', 'seed');
	}
	run(live, 'worktree', 'add', '-q', '-b', 'draft', root);
	const target = await prepareWriter(
		{ hubRoot: join(dir, 'hub'), contentRoot: live, experiment: { root, branch: 'draft' } }, { readCheckout }
	);
	if ('message' in target) throw new Error(target.message);
	const git = (...args: string[]) => run(root, ...args);
	const seed = git('rev-parse', 'HEAD');
	const file = (path: string) => join(root, path);
	const index = join(target.gitDir, 'index');
	const save = (progress?: WriteProgress) => inWriteQueue(() => saveExperiment(target, seed, progress));
	/** 내용은 그대로 두고 시각만 바꿔 다음 조회가 인덱스를 다시 쓰게 한다. */
	const refresh = async () => {
		const before = readFileSync(index);
		utimesSync(file('other'), new Date(), new Date(Date.now() - 60_000));
		await outsideStatus(root);
		expect(readFileSync(index).equals(before)).toBe(false);
	};
	/** 작업 파일은 그대로 두고 인덱스에만 새 원문을 넣은 판이다. */
	const staged = () => {
		const before = readFileSync(index);
		git('update-index', '--add', '--cacheinfo', '100644', git('rev-parse', 'HEAD:other'), 'draft.txt');
		const after = readFileSync(index);
		writeFileSync(index, before);
		return after;
	};
	return { live, run, root, target, git, seed, file, index, lock: index + '.lock', save, refresh, staged };
}

it.each(['처음', 'candidate', 'moved'])('%s에 다른 Git이 인덱스를 잠깐 잠그거나 갱신해도 실험을 저장한다', async (at) => {
	for (const how of ['잠금', '갱신']) {
		const repo = await fixture();
		writeFileSync(repo.file('story'), 'edit');
		let held: Awaited<ReturnType<typeof holdLock>> | undefined;
		const intrude = async () => {
			if (how === '잠금') held = await holdLock(repo.lock, 700);
			else await repo.refresh();
		};
		if (at === '처음') await intrude();
		const result = await repo.save(async (step) => { if (step === at) await intrude(); });
		expect(await held?.released ?? 0).toBe(0);
		expect(result).toEqual({ head: repo.git('rev-parse', 'HEAD'), paths: ['story'], problem: null });
		expect(repo.git('rev-parse', 'HEAD^')).toBe(repo.seed);
		expect(repo.git('show', 'HEAD:story')).toBe('edit');
		expect(repo.git('status', '--porcelain')).toBe('');
		for (const name of ['hub-save.json', 'index.lock']) expect(existsSync(join(repo.target.gitDir, name))).toBe(false);
	}
});

it.each(['처음', 'candidate'])('%s에 잠금을 쥔 Git이 기다리는 동안 스테이징을 넣으면 커밋하지 않는다', async (at) => {
	const repo = await fixture();
	writeFileSync(repo.file('story'), 'edit');
	const after = repo.staged();
	const intrude = () => {
		writeFileSync(repo.lock, after, { flag: 'wx' });
		setTimeout(() => renameSync(repo.lock, repo.index), 700);
	};
	if (at === '처음') intrude();
	const result = await repo.save(async (step) => { if (step === at) intrude(); });
	expect(result).toMatchObject({ head: repo.seed, problem: 'external' });
	expect(repo.git('rev-parse', 'HEAD')).toBe(repo.seed);
	expect(readFileSync(repo.index)).toEqual(after);
	expect(readFileSync(repo.file('story'), 'utf8')).toBe('edit');
});

/** 허브의 인덱스 조회가 답을 낸 뒤, 허브가 그 답을 쓰기 전에 끼어드는 다른 Git이다. */
function afterReading(live: string, script: string) {
	const bin = join(live, '../bin');
	mkdirSync(bin);
	writeFileSync(join(bin, 'git'), [
		'#!/bin/sh', 'PATH=${PATH#*:}', 'git "$@"', 'code=$?', 'case "$*" in *"ls-files --stage"*)', script, ';; esac', 'exit $code', ''
	].join('\n'), { mode: 0o700 });
	vi.stubEnv('PATH', bin + ':' + process.env.PATH);
}

it.each(['판정이 끝난 뒤에', '판정이 끝나기 전에'])(
	'인덱스를 읽은 직후에 잠근 Git이 %s 스테이징을 넣고 풀어도 그 앞의 판정으로 커밋하지 않는다', async (when) => {
		const repo = await fixture();
		writeFileSync(repo.file('story'), 'edit');
		const after = repo.staged();
		const armed = join(repo.live, '../armed');
		const release = `mv '${repo.lock}' '${repo.index}'`;
		afterReading(repo.live, `if mv '${armed}' '${repo.lock}' 2>/dev/null; then\n` +
			(when === '판정이 끝난 뒤에' ? `(sleep 0.7; ${release}) </dev/null >/dev/null 2>&1 &` : release) + '\nfi');
		const result = await repo.save(async (step) => { if (step === 'candidate') writeFileSync(armed, after); });
		expect(existsSync(armed)).toBe(false);
		expect(result).toMatchObject({ head: repo.seed, problem: 'external' });
		expect(repo.git('rev-parse', 'HEAD')).toBe(repo.seed);
		expect(readFileSync(repo.index)).toEqual(after);
		expect(existsSync(join(repo.target.gitDir, 'hub-save.json'))).toBe(false);
	}
);

it('판정할 때마다 다른 Git이 인덱스를 바꾸면 저장하지 않고 멈추고, 그치면 다음 저장에서 마친다', async () => {
	const repo = await fixture();
	writeFileSync(repo.file('story'), 'edit');
	const busy = join(repo.live, '../busy');
	const flip = `git -C '${repo.root}' update-index`;
	afterReading(repo.live, `if test -f '${busy}'; then\n${flip} --assume-unchanged other\n` +
		`if test -s '${busy}'; then ${flip} --no-assume-unchanged other; : > '${busy}'; else echo on > '${busy}'; fi\nfi`);
	await expect(repo.save(async (step) => { if (step === 'candidate') writeFileSync(busy, ''); })).rejects.toThrow('바뀝니다');
	expect(repo.git('rev-parse', 'HEAD')).toBe(repo.seed);
	unlinkSync(busy);
	expect((await repo.save()).problem).toBeNull();
	expect(repo.git('show', 'HEAD:story')).toBe('edit');
});

it('잠금을 기다리는 동안 쓰기 허가가 바뀌면 잠금을 얻어도 인덱스를 판정하지 않는다', async () => {
	const repo = await fixture();
	const site = await bindExperiment(repo.target);
	writeFileSync(repo.lock, '', { flag: 'wx' });
	setTimeout(() => {
		repo.git('config', 'core.hooksPath', 'changed-hooks');
		unlinkSync(repo.lock);
	}, 300);
	const judge = vi.fn(async () => true);
	await expect(inWriteQueue(() => withIndexLock(site, judge))).rejects.toThrow(/core.hooksPath/);
	expect(judge).not.toHaveBeenCalled();
	expect(existsSync(repo.lock)).toBe(false);
});

it('잠깐 잡힌 잠금은 저장이 멈춘 까닭으로 알리지 않고, 남아 있는 잠금만 지우지 않고 알린다', async () => {
	const { target, lock } = await fixture();
	const held = await holdLock(lock, 700);
	expect(await inWriteQueue(() => saveBlock(target))).toBeNull();
	expect(await held.released).toBe(0);
	writeFileSync(lock, '다른 작업');
	utimesSync(lock, new Date(), new Date(Date.now() - 60_000));
	expect(await inWriteQueue(() => saveBlock(target))).toMatchObject({ message: expect.stringContaining('index.lock') });
	expect(readFileSync(lock, 'utf8')).toBe('다른 작업');
});

it('끊긴 저장의 인덱스는 잠깐 잡힌 잠금이 풀리면 마무리하고, 남아 있는 잠금이면 기록을 둔 채 멈춘다', async () => {
	const repo = await fixture();
	const { target, lock, git } = repo;
	writeFileSync(repo.file('story'), 'edit');
	await expect(repo.save(async (step) => {
		if (step !== 'moved') return;
		writeFileSync(lock, '다른 작업');
		utimesSync(lock, new Date(), new Date(Date.now() - 60_000));
	})).rejects.toThrow('잠겨');
	const record = join(target.gitDir, 'hub-save.json');
	await expect(inWriteQueue(() => recoverSave(target))).rejects.toThrow('잠겨');
	expect(existsSync(record)).toBe(true);
	expect(readFileSync(lock, 'utf8')).toBe('다른 작업');
	unlinkSync(lock);
	const held = await holdLock(lock, 700);
	await inWriteQueue(() => recoverSave(target));
	expect(await held.released).toBe(0);
	expect(existsSync(record)).toBe(false);
	expect(git('status', '--porcelain')).toBe('');
	expect(git('rev-parse', 'HEAD^')).toBe(repo.seed);
});

it.each(['candidate', 'recorded', 'moved'] as const)('%s 때 다른 Git이 조회해도 따라잡기를 마친다', async (at) => {
	for (const how of ['잠금', '갱신']) {
		const { live, run, target, seed, git, lock, refresh } = await fixture();
		writeFileSync(join(live, 'story'), 'live edit');
		run(live, 'commit', '-qam', 'live');
		const theirs = run(live, 'rev-parse', 'HEAD');
		const result = await inWriteQueue(() => startCatchup(target, seed, theirs, async (step) => {
			if (step !== at) return;
			if (how === '잠금') await holdLock(lock, 700);
			else await refresh();
		}));
		expect(result).toEqual({ head: theirs, active: false, problem: null, unresolved: [] });
		expect(git('status', '--porcelain')).toBe('');
		expect(existsSync(join(target.gitDir, 'hub-catchup.json'))).toBe(false);
	}
});
