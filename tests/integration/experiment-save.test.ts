/** 합성 Git 두 판에서 파일 편집자의 원문·모드와 서버가 소유한 브랜치·인덱스를 따로 확인한다. */
import { execFileSync, spawnSync } from 'node:child_process';
import { tracingChannel } from 'node:diagnostics_channel';
import {
	chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { indexBusy, recoverSave, saveBlock, saveExperiment } from '../../src/slices/content-landing/experiment-save.server.ts';
import { createExperimentWatch } from '../../src/slices/content-landing/experiment-watch.server.ts';
import { prepareWriter, type WriterRoots, type WriteProgress } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';

const env = {
	PATH: process.env.PATH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
	GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
	GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid'
};
const cleanups: (() => Promise<void>)[] = [];
const formats = ['sha1', 'sha256'];
afterEach(async () => {
	vi.unstubAllEnvs();
	await cleanAll(cleanups.splice(0).toReversed());
});

/** 실제 라이브와 파일 편집용 작업 사본을 만든다. 허브의 Git은 임시 폴더 안에서만 초기화한다. */
async function fixture(format = 'sha1') {
	const { dir, cleanup } = await tempDir('ph-experiment-');
	cleanups.push(cleanup);
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const hubRoot = join(dir, 'hub');
	const live = join(dir, 'live');
	const root = join(dir, 'live.workspaces', 'draft');
	const file = (path: string) => join(root, path);
	const run = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).replace(/\n$/, '');
	const git = (...args: string[]) => run(root, ...args);
	for (const path of [hubRoot, live]) {
		run(dir, 'init', '-q', '-b', 'main', '--object-format=' + format, path);
		writeFileSync(join(path, '.gitignore'), 'ignored/\n.hub/\nnode_modules/\n');
		writeFileSync(join(path, 'story'), 'seed');
		writeFileSync(join(path, 'remove'), 'remove');
		writeFileSync(join(path, 'mode'), 'mode');
		run(path, 'add', '--all');
		run(path, 'commit', '-qm', 'seed');
	}
	run(live, 'worktree', 'add', '-q', '-b', 'draft', root);
	const experiment = { root, branch: 'draft' };
	const roots = { hubRoot, contentRoot: live, experiment };
	const target = await prepareWriter(roots, { readCheckout });
	if ('message' in target) throw new Error(target.message);
	const head = () => git('rev-parse', 'HEAD');
	const seed = head();
	const index = join(target.gitDir, 'index');
	const save = (expected = seed, progress?: WriteProgress) => inWriteQueue(() => saveExperiment(target, expected, progress));
	const state = () => ({ head: head(), index: readFileSync(index), story: readFileSync(file('story'), 'utf8') });
	return { live, file, root, roots, target, index, git, head, seed, save, state };
}

/** 바이트가 같더라도 작업 파일이 덮어써졌는지 확인한다. */
function image(path: string) {
	const s = lstatSync(path, { bigint: true });
	return [s.ino, s.mode, s.ctimeNs, readFileSync(path)];
}

it.each(formats)('%s에서 원문·모드·추가·삭제만 한 번 저장하고 작업 파일과 라이브는 그대로 둔다', async (format) => {
	const { root, live, file, git, seed, save, head } = await fixture(format);
	const name = '-tab\tname\n.txt';
	writeFileSync(file(name), 'added');
	writeFileSync(file('story'), Buffer.from([0, 255, 10, 13]));
	chmodSync(file('mode'), 0o755);
	unlinkSync(file('remove'));
	for (const folder of ['ignored', '.hub', 'node_modules']) {
		mkdirSync(file(folder));
		symlinkSync(live, file(folder + '/link'));
	}
	const before = [file(name), file('story'), file('mode'), join(live, 'story'), join(live, '.git/index')].map(image);
	const result = await save();
	expect(result).toEqual({ head: head(), paths: [name, 'mode', 'remove', 'story'], problem: null });
	expect(head()).toHaveLength(format === 'sha1' ? 40 : 64);
	expect(git('rev-parse', 'HEAD^')).toBe(seed);
	expect(git('rev-parse', 'main')).toBe(seed);
	expect(execFileSync('git', ['show', 'HEAD:story'], { cwd: root, env })).toEqual(readFileSync(file('story')));
	expect(git('show', 'HEAD:' + name)).toBe('added');
	expect(git('ls-tree', 'HEAD', 'mode')).toMatch(/^100755 /);
	expect(git('ls-tree', 'HEAD', 'remove')).toBe('');
	expect(git('status', '--porcelain')).toBe('');
	expect(await save(result.head)).toEqual({ head: result.head, paths: [], problem: null });
	expect([file(name), file('story'), file('mode'), join(live, 'story'), join(live, '.git/index')].map(image)).toEqual(before);
	expect(existsSync(file('remove'))).toBe(false);
	expect(git('fsck', '--full', '--no-dangling', '--no-reflogs')).toBe('');
});

it.each(formats)('%s 후보를 만든 뒤의 재편집·추가·삭제 취소는 다음 커밋으로 남긴다', async (format) => {
	const { file, git, save, seed, head } = await fixture(format);
	writeFileSync(file('story'), 'first');
	unlinkSync(file('remove'));
	const first = await save(seed, async (step) => {
		if (step !== 'candidate') return;
		writeFileSync(file('story'), 'second');
		writeFileSync(file('remove'), 'remove');
		writeFileSync(file('added'), 'late');
	});
	expect(first.problem).toBeNull();
	expect(git('show', 'HEAD:story')).toBe('first');
	expect(git('ls-tree', 'HEAD', 'remove', 'added')).toBe('');
	expect(git('diff', '--cached')).toBe('');
	expect(readFileSync(file('story'), 'utf8')).toBe('second');
	expect((await save(seed)).problem).toBe('conflict');
	expect(head()).toBe(first.head);
	const second = await save(first.head);
	expect(second.paths).toEqual(['added', 'remove', 'story']);
	expect(git('show', 'HEAD:story')).toBe('second');
	expect(git('rev-parse', 'HEAD^')).toBe(first.head);
	expect(git('status', '--porcelain')).toBe('');
});

it('큐 밖과 라이브, 쓰기 표시가 없는 실험은 바꾸지 않는다', async () => {
	const { live, target, seed, save, file, state } = await fixture();
	writeFileSync(file('story'), 'pending');
	const before = state();
	await expect(saveExperiment(target, seed)).rejects.toThrow(/큐/);
	const admin = join(live, '.git');
	const main = { root: live, gitDir: admin, commonDir: admin, branch: 'main' };
	writeFileSync(join(live, 'story'), 'external');
	await expect(inWriteQueue(() => saveExperiment(main, seed))).rejects.toThrow();
	expect(readFileSync(join(live, 'story'), 'utf8')).toBe('external');
	unlinkSync(join(target.gitDir, 'presentation-hub-writer'));
	await expect(save()).rejects.toThrow();
	expect(state()).toEqual(before);
});

it('링크·외부 경로·복구 기록과 구별할 수 없는 변경은 안전한 파일까지 함께 보존한다', async () => {
	const { live, target, save, state, file } = await fixture();
	writeFileSync(file('story'), 'edited');
	const before = state();
	for (const create of [
		(path: string) => symlinkSync(live, path),
		(path: string) => linkSync(join(live, 'story'), path)
	]) {
		create(file('linked'));
		expect((await save()).problem).toBe('invalid');
		unlinkSync(file('linked'));
		expect(state()).toEqual(before);
	}
	writeFileSync(file('bad\\path'), 'bad');
	expect((await save()).problem).toBe('invalid');
	unlinkSync(file('bad\\path'));
	const record = join(target.gitDir, 'hub-write.json');
	writeFileSync(record, 'broken');
	expect((await save()).problem).toBe('journal');
	expect(readFileSync(record, 'utf8')).toBe('broken');
	expect(state()).toEqual(before);
});

it('후보를 만든 뒤 워크트리 등록이 달라지면 브랜치와 인덱스를 건드리지 않는다', async () => {
	const { seed, save, file, state, live } = await fixture();
	writeFileSync(file('story'), 'pending');
	const before = state();
	const marker = readFileSync(file('.git'));
	await expect(save(seed, async (step) => {
		if (step === 'candidate') writeFileSync(file('.git'), 'gitdir: ' + join(live, '.git') + '\n');
	})).rejects.toThrow();
	writeFileSync(file('.git'), marker);
	expect(state()).toEqual(before);
});

it('다른 쓰기가 앞서면 이전 HEAD로 옮기지 않고 낯선 인덱스도 덮지 않는다', async () => {
	const { seed, file, save, git, head, state } = await fixture();
	writeFileSync(file('story'), 'pending');
	const ahead = git('commit-tree', 'HEAD^{tree}', '-p', seed, '-m', 'another');
	const failed = await save(seed, async (step) => {
		if (step === 'candidate') git('update-ref', 'refs/heads/draft', ahead, seed);
	});
	expect(failed.problem).toBe('conflict');
	expect(head()).toBe(ahead);
	git('add', 'story');
	writeFileSync(file('story'), 'later');
	const before = state();
	expect((await save(ahead)).problem).toBe('external');
	expect(state()).toEqual(before);
});

it.each(formats)('%s 이동 직후 다른 Git이 인덱스를 잠가 멈춰도 편집자가 취소한 변경을 다시 살리지 않는다', async (format) => {
	const { seed, file, save, git, head, index } = await fixture(format);
	const lock = index + '.lock';
	writeFileSync(file('story'), 'first');
	expect(await save(seed, async (step) => {
		if (step !== 'moved') return;
		writeFileSync(lock, 'busy');
		writeFileSync(file('story'), 'seed');
	})).toMatchObject({ problem: 'external', block: { message: indexBusy } });
	expect(readFileSync(lock, 'utf8')).toBe('busy');
	const first = head();
	expect(git('show', 'HEAD:story')).toBe('first');
	expect(readFileSync(file('story'), 'utf8')).toBe('seed');
	unlinkSync(lock);
	expect((await save(first)).paths).toEqual(['story']);
	expect(git('rev-parse', 'HEAD^')).toBe(first);
	expect(git('show', 'HEAD:story')).toBe('seed');
	expect(git('status', '--porcelain')).toBe('');
});

it.each(formats)('%s 인덱스를 맞추기 직전에 스테이징한 원문을 지우지 않고, 스테이징을 풀면 저장을 잇는다', async (format) => {
	const { seed, file, save, git, head } = await fixture(format);
	writeFileSync(file('story'), 'first');
	let staged = false;
	const race = { start({ options }: { options: { args: string[] } }) {
		// 후보를 만드는 read-tree는 앞 커밋을 읽는다. 브랜치를 옮긴 뒤 인덱스를 맞추는 때만 끼어든다.
		if (staged || !options.args.includes('read-tree') || options.args.includes(seed)) return;
		staged = true;
		writeFileSync(file('draft'), 'staged only');
		git('add', 'draft');
		unlinkSync(file('draft'));
	} };
	const spawns = tracingChannel<{ options: { args: string[] } }>('child_process.spawn');
	spawns.subscribe(race);
	const result = await save().finally(() => spawns.unsubscribe(race));
	expect(staged).toBe(true);
	expect(result).toMatchObject({ head: head(), problem: 'external' });
	expect(git('show', 'HEAD:story')).toBe('first');
	expect(git('show', ':draft')).toBe('staged only');
	expect((await save(head())).problem).toBe('external');
	expect(git('show', ':draft')).toBe('staged only');
	git('restore', '--staged', '.');
	expect(await save(head())).toEqual({ head: head(), paths: [], problem: null });
	expect(git('rev-parse', 'HEAD^')).toBe(seed);
	expect(git('status', '--porcelain')).toBe('');
});

it.each(formats)('%s 저장을 마친 뒤 직전 커밋과 같게 스테이징한 변경은 풀지 않고 알린다', async (format) => {
	const { seed, file, save, git, head, target } = await fixture(format);
	writeFileSync(file('story'), 'newest');
	expect((await save()).problem).toBeNull();
	git('restore', '--source=HEAD^', '--staged', '--', 'story');
	const staged = git('diff', '--cached');
	const saved = head();
	expect(await inWriteQueue(() => saveBlock(target))).toMatchObject({
		message: expect.stringContaining('git restore --staged .'), paths: ['story']
	});
	expect(await save(saved)).toEqual({ head: saved, paths: [], problem: 'external' });
	expect(git('diff', '--cached')).toBe(staged);
	expect(readFileSync(file('story'), 'utf8')).toBe('newest');
	git('restore', '--staged', '.');
	expect((await save(saved)).problem).toBeNull();
	expect(git('rev-parse', 'HEAD^')).toBe(seed);
});

/** 자식 프로세스를 저장 도중 강제로 끝내 JS의 finally가 해 주는 복구에 기대지 않는다. */
function interrupt(roots: WriterRoots, expected: string, stop: string) {
	const source = [
		"import fs from 'node:fs';",
		"import { syncBuiltinESMExports } from 'node:module';",
		"import { saveExperiment } from './src/slices/content-landing/experiment-save.server.ts';",
		"import { inWriteQueue } from './src/platform/write-queue.server.ts';",
		"import { prepareWriter } from './src/slices/content-landing/writer-guard.server.ts';",
		"import { gitText } from './src/platform/git.server.ts';",
		"async function readCheckout(folder) {",
		"  const parts = await gitText(folder, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']);",
		"  const [root, commonDir] = parts.split('\\n');",
		"  const branch = await gitText(folder, ['branch', '--show-current']);",
		"  return root === folder ? {commonDir, branch} : null;",
		"}",
		"const {roots, expected, stop} = JSON.parse(process.argv[1]);",
		"const link = fs.linkSync;",
		"fs.linkSync = (from, to) => {",
		"  link(from, to);",
		"  if (stop === 'lock' && to.endsWith('index.lock')) process.kill(process.pid, 'SIGKILL');",
		"};",
		"const unlink = fs.unlinkSync;",
		"fs.unlinkSync = (path) => {",
		"  unlink(path);",
		"  if (stop === 'unlocked' && path.endsWith('index.lock')) process.kill(process.pid, 'SIGKILL');",
		"};",
		"syncBuiltinESMExports();",
		"const target = await prepareWriter(roots, { readCheckout }, 'inspect');",
		"if ('message' in target) throw new Error(target.message);",
		"await inWriteQueue(() => saveExperiment(target, expected, async step => {",
		"  if (step === stop) process.kill(process.pid, 'SIGKILL');",
		"}));"
	].join('\n');
	const run = spawnSync(process.execPath, ['--input-type=module', '--eval', source, JSON.stringify({ roots, expected, stop })],
		{ cwd: HUB, env, timeout: 25_000, encoding: 'utf8' });
	expect(run.signal, run.stderr).toBe('SIGKILL');
}

const interruptions = formats.flatMap((format) => ['candidate', 'moved', 'lock', 'index'].map((step) => ({ format, step })));
it.each(interruptions)('$format $step 강제 종료 뒤 파일과 커밋을 보존하고 인덱스만 복구한다', async ({ format, step }) => {
	const { seed, roots, target, save, git, head, file } = await fixture(format);
	writeFileSync(file('story'), 'first');
	const prior = image(file('story'));
	interrupt(roots, seed, step);
	expect(head() === seed).toBe(step === 'candidate');
	// 끊긴 저장의 인덱스는 사용자의 스테이징이 아니므로 상태에도 알리지 않는다. 남은 잠금은 다음 저장이 회수한다.
	if (step === 'candidate' || step === 'moved') expect(await inWriteQueue(() => saveBlock(target))).toBeNull();
	const restarted = await save(head());
	expect(restarted.problem).toBeNull();
	expect(git('rev-parse', 'HEAD^')).toBe(seed);
	expect(git('show', 'HEAD:story')).toBe('first');
	expect(git('status', '--porcelain')).toBe('');
	expect(image(file('story'))).toEqual(prior);
	for (const name of ['hub-write.json', 'hub-save.json', 'index.lock']) expect(existsSync(join(target.gitDir, name))).toBe(false);
	// 복구를 마친 뒤 같은 모양으로 스테이징하면 끊긴 저장이 아니다.
	git('restore', '--source=HEAD^', '--staged', '--', 'story');
	expect((await save(head())).problem).toBe('external');
});

it.each(formats)('%s 인덱스 잠금을 푼 직후 강제 종료돼도 그 뒤의 스테이징을 끊긴 저장으로 읽지 않는다', async (format) => {
	const { seed, roots, save, git, head, file } = await fixture(format);
	writeFileSync(file('story'), 'first');
	interrupt(roots, seed, 'unlocked');
	const saved = head();
	expect(git('rev-parse', 'HEAD^')).toBe(seed);
	git('restore', '--source=HEAD^', '--staged', '--', 'story');
	const staged = git('diff', '--cached');
	expect(staged).not.toBe('');
	expect(await save(saved)).toEqual({ head: saved, paths: [], problem: 'external' });
	expect(git('diff', '--cached')).toBe(staged);
	expect(readFileSync(file('story'), 'utf8')).toBe('first');
});

it.each(['moved', 'lock', 'index'])('%s에서 끊긴 저장을 새 커밋 없이 마무리하고 그 뒤의 편집은 파일에만 남긴다', async (step) => {
	const { seed, roots, target, git, head, file } = await fixture();
	writeFileSync(file('story'), 'first');
	interrupt(roots, seed, step);
	const saved = head();
	expect(saved).not.toBe(seed);
	writeFileSync(file('story'), 'second');
	await inWriteQueue(() => recoverSave(target));
	expect(head()).toBe(saved);
	expect(git('diff', '--cached')).toBe('');
	expect(git('show', ':story')).toBe('first');
	expect(readFileSync(file('story'), 'utf8')).toBe('second');
	for (const name of ['hub-save.json', 'index.lock']) expect(existsSync(join(target.gitDir, name))).toBe(false);
	expect(await inWriteQueue(() => saveBlock(target))).toBeNull();
});

it('끊긴 저장 뒤 사용자가 스테이징한 변경은 마무리하면서 지우지 않는다', async () => {
	const { seed, roots, target, git, head, file } = await fixture();
	writeFileSync(file('story'), 'first');
	interrupt(roots, seed, 'moved');
	const saved = head();
	writeFileSync(file('draft'), 'staged only');
	git('add', 'draft');
	unlinkSync(file('draft'));
	await inWriteQueue(() => recoverSave(target));
	expect(head()).toBe(saved);
	expect(git('show', ':draft')).toBe('staged only');
	expect(await inWriteQueue(() => saveBlock(target))).toMatchObject({ message: expect.stringContaining('git restore --staged .') });
});

it('실제 감시는 인계 뒤 남은 편집과 첫 저장 도중 이름 변경으로 다시 쓴 파일을 각각 저장한다', async () => {
	const { file, git, save, head, root } = await fixture();
	const reports: string[] = [];
	const errors: unknown[] = [];
	const watcher = createExperimentWatch({
		delayMs: 50,
		save: async () => {
			const result = await save(head(), async (step) => {
				if (step !== 'candidate' || reports.length > 0) return;
				writeFileSync(file('pending'), 'last');
				renameSync(file('pending'), file('story'));
			});
			if (result.problem !== null) throw new Error(result.problem);
			if (result.paths.length) reports.push(result.head);
		},
		onError: (_, error) => { errors.push(error); }
	});
	cleanups.push(watcher.close);
	const tree = { name: 'draft', root, owner: 'files' as const };
	watcher.track(tree, true);
	writeFileSync(file('story'), 'during');
	watcher.track(tree);
	// 운영체제의 알림이 빠지면 30초마다 하는 대조가 두 번째 편집을 찾는다
	await vi.waitFor(() => expect(reports).toHaveLength(2), { timeout: 65_000 });
	await watcher.close();
	expect(errors).toEqual([]);
	expect(git('show', 'HEAD^:story')).toBe('during');
	expect(git('show', 'HEAD:story')).toBe('last');
	expect(git('status', '--porcelain')).toBe('');
}, 90_000);

it.each(formats)('%s 먼저 잡힌 인덱스 잠금이 있으면 해제한 뒤 변경을 한 번만 저장한다', async (format) => {
	const { file, save, index, state, seed, git } = await fixture(format);
	writeFileSync(file('story'), 'busy');
	const before = state();
	writeFileSync(index + '.lock', 'other');
	expect(await save()).toMatchObject({ problem: 'external', block: { message: indexBusy } });
	expect(state()).toEqual(before);
	expect(readFileSync(index + '.lock', 'utf8')).toBe('other');
	unlinkSync(index + '.lock');
	expect((await save()).paths).toEqual(['story']);
	expect(git('rev-parse', 'HEAD^')).toBe(seed);
});

it('감시를 등록한 쓰기가 아직 진행 중이면 그 뒤에 자동 저장 요청을 줄 세운다', async () => {
	const { file, save, git, root } = await fixture();
	const done = Promise.withResolvers<void>();
	let tick: (() => void) | undefined;
	const watcher = createExperimentWatch({
		clock: (_, callback) => {
			tick = callback;
			return () => { tick = undefined; };
		},
		watch: () => () => {},
		save: async () => {
			await save();
			done.resolve();
		},
		onError: (_, error) => done.reject(error)
	});
	cleanups.push(watcher.close);
	await inWriteQueue(async () => {
		watcher.track({ name: 'draft', root, owner: 'files' });
		tick?.();
		writeFileSync(file('story'), 'last');
	});
	await done.promise;
	expect(git('show', 'HEAD:story')).toBe('last');
});

it.each(['candidate', 'moved'])('%s 뒤 훅 경로가 바뀌면 저장을 멈추고 재개할 때 편집자의 변경을 따로 남긴다', async (stop) => {
	const { file, git, seed, head, save, index } = await fixture();
	const story = file('story');
	writeFileSync(story, '후보 원문');
	const before = readFileSync(index);
	await expect(save(seed, async (step) => {
		if (step !== stop) return;
		git('config', 'core.hooksPath', 'changed-hooks');
		writeFileSync(story, '편집자의 새 원문');
	})).rejects.toThrow(/core.hooksPath/);
	const interrupted = head();
	expect(interrupted !== seed).toBe(stop === 'moved');
	if (stop === 'moved') expect(git('show', 'HEAD:story')).toBe('후보 원문');
	const edited = image(story);
	await expect(save(interrupted)).rejects.toThrow(/core.hooksPath/);
	expect(readFileSync(index)).toEqual(before);
	expect(image(story)).toEqual(edited);
	git('config', '--unset', 'core.hooksPath');
	expect((await save(interrupted)).paths).toEqual(['story']);
	expect(git('rev-parse', 'HEAD^')).toBe(interrupted);
	expect(git('show', 'HEAD:story')).toBe('편집자의 새 원문');
	expect(image(story)).toEqual(edited);
	expect(git('status', '--porcelain')).toBe('');
});
