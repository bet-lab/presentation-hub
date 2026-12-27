/** 실제 Git·파일 연산의 경계에 별도 편집, 스테이징, 강제 종료를 끼워 넣어 원문 보존을 확인한다. */
import { execFileSync, spawnSync } from 'node:child_process';
import { tracingChannel } from 'node:diagnostics_channel';
import { chmodSync, existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { openWriteTransaction, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(() => {
	vi.unstubAllEnvs();
	return cleanAll(cleanups.splice(0));
});
const env = {
	PATH: process.env.PATH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
	GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
	GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid'
};

/** 두 경로의 검토본은 커밋에 넣지 않는다. 작업 폴더와 인덱스, 관리 파일을 각각 관찰한다. */
async function fixture(linked = false) {
	const { dir, cleanup } = await tempDir('hub-restore-');
	cleanups.push(cleanup);
	const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trimEnd();
	git('init', '-qb', 'main');
	for (const name of ['a', 'b']) writeFileSync(join(dir, name), 'seed');
	git('add', '-A');
	git('commit', '-qm', 'seed');
	const root = linked ? join(dir, 'linked') : dir;
	if (linked) git('worktree', 'add', '-qb', 'other', root);
	const gitDir = git('-C', root, 'rev-parse', '--absolute-git-dir');
	const target = { root, gitDir, commonDir: join(dir, '.git'), branch: linked ? 'other' : 'main' };
	const file = (name: string) => join(root, name);
	const read = (name: string) => readFileSync(file(name), 'utf8');
	const pending = () => existsSync(join(gitDir, 'hub-restore'));
	const journal = () => existsSync(join(gitDir, 'hub-write.json'));
	const tx = await openWriteTransaction(target);
	const recover = () => inWriteQueue(tx.recover);
	const run = (race: string, action = 'discard') => {
		const result = spawnSync(process.execPath, ['--input-type=module', '-e', child, JSON.stringify({ target, race, action })],
			{ cwd: HUB, env, encoding: 'utf8', timeout: 25_000 });
		expect(result.error).toBeUndefined();
		if (race.startsWith('kill-')) {
			expect(result.signal, result.stderr).toBe('SIGKILL');
			return;
		}
		expect(result.status, result.stderr).toBe(0);
		return JSON.parse(result.stdout);
	};
	return { git, gitDir, dir, file, read, pending, journal, tx, recover, run };
}

// 자식만 계측한다. 편집기와 Git도 실제 시스템 호출을 하며 허브 호출의 인자나 결과는 바꾸지 않는다.
const child = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { execFileSync } from 'node:child_process';
import { tracingChannel } from 'node:diagnostics_channel';
import { join } from 'node:path';
import { openWriteTransaction } from './src/slices/content-landing/index.server.ts';
import { inWriteQueue } from './src/platform/write-queue.server.ts';
const { target, race, action } = JSON.parse(process.argv[1]);
const file = name => join(target.root, name);
const git = (...args) => execFileSync('git', args, { cwd: target.root, encoding: 'utf8' }).trimEnd();
let fired = false;
const kill = () => process.kill(process.pid, 'SIGKILL');
const edit = name => {
	fired = true;
	execFileSync(process.execPath, ['-e', "const fs=require('node:fs'),p=process.argv[1];fs.writeFileSync(p+'.swap','unseen',{mode:0o600});fs.renameSync(p+'.swap',p)", file(name)]);
};
const tx = await openWriteTransaction(target, async (step, name) => {
	if (step === 'moved' && race === 'kill-moved' || step === 'index' && race === 'kill-index') kill();
	if (step === 'file' && name === 'a') {
		if (race === 'kill-first') kill();
		if (race === 'second') edit('b');
		if (race === 'after-first') edit('a');
		if (race === 'fail') throw new Error('interrupted');
	}
});
for (const op of ['renameSync','unlinkSync','linkSync']) {
	const apply = fs[op];
	fs[op] = (...args) => {
		const p = race === 'added' ? 'c' : 'a';
		if (!fired && args.includes(file(p))) {
			if (['modified','added'].includes(race)) edit(p);
			if (race === 'gap' && op === 'linkSync' && args[1] === file(p)) edit(p);
		}
		if (race === 'locked' && op === 'renameSync' && args[1] === join(target.gitDir, 'index')) {
			try { git('update-index','--force-remove','b'); } catch (error) {
				if (!error.stderr.includes('index.lock')) throw error;
				fired = true;
			}
		}
		const result = apply(...args);
		if (race === 'kill-take' && op === 'renameSync' && args[0] === file('a')) kill();
		if (race === 'kill-install' && op === 'linkSync' && args[1] === file('a')) kill();
		if (race === 'kill-lock' && args[1] === join(target.gitDir, 'index.lock')) kill();
		return result;
	};
}
syncBuiltinESMExports();
tracingChannel('child_process.spawn').subscribe({ start({options}) {
	if (fired || options.file !== 'git') return;
	if (race === 'blobs' && options.args.includes('cat-file') && options.args.includes('blob')) edit('b');
	if (race === 'stage' && options.args.includes('read-tree')) {
		fired = true;
		const oid = git('hash-object','-w',file('extra'));
		git('update-index','--add','--cacheinfo','100644',oid,'b');
	}
}});
const expected = git('rev-parse','HEAD');
const changes = action === 'save' ? ['a','b'].map(path=>({path,bytes:Buffer.from('next')})) : (await tx.inspect()).changes;
const input = { expected, changes, message:'store', action };
const report = await inWriteQueue(() => action === 'save' ? tx.save(input) : action === 'recover' ? tx.recover() : tx.resolveExternal(input))
	.catch(error => { if (race === 'fail' && error.message === 'interrupted') return {problem:'interrupted'}; throw error; });
console.log(JSON.stringify({fired,...report}));
`;

it.each(['modified', 'added'])('%s 버리기 직전 원자적으로 저장한 새 원문과 접근 권한을 지킨다', async (race) => {
	const { file, read, run, pending } = await fixture();
	const name = race === 'added' ? 'c' : 'a';
	writeFileSync(file(name), 'reviewed');
	expect(run(race)).toMatchObject({ fired: true, problem: 'conflict' });
	expect(read(name)).toBe('unseen');
	expect(lstatSync(file(name)).mode & 0o777).toBe(0o600);
	expect(pending()).toBe(false);
});

it.each(['blobs', 'second', 'fail'])('%s 도중 버리기가 무효가 되면 앞 파일도 검토본으로 남긴다', async (race) => {
	const { file, read, run, pending } = await fixture();
	for (const name of ['a', 'b']) writeFileSync(file(name), 'reviewed');
	chmodSync(file('a'), 0o700);
	expect(run(race).problem).toBe(race === 'fail' ? 'interrupted' : 'conflict');
	expect(read('a')).toBe('reviewed');
	expect(lstatSync(file('a')).mode & 0o777).toBe(0o700);
	expect(read('b')).toBe(race === 'fail' ? 'reviewed' : 'unseen');
	expect(pending()).toBe(false);
});

it.each(['gap', 'after-first'])('%s에서 편집기가 다시 쓴 파일과 이전 검토본을 함께 보전하고 조회는 상태를 바꾸지 않는다', async (race) => {
	const { file, read, run, pending, gitDir, tx } = await fixture();
	writeFileSync(file('a'), 'reviewed');
	writeFileSync(file('b'), 'reviewed');
	expect(run(race)).toMatchObject({ fired: true, problem: 'journal' });
	expect(read('a')).toBe('unseen');
	expect(read('b')).toBe('reviewed');
	expect((await tx.inspect()).problem).toBe('journal');
	expect(readFileSync(join(gitDir, 'hub-restore', 'old-0'), 'utf8')).toBe('reviewed');
	expect(pending()).toBe(true);
});

it.each(['kill-first', 'kill-take', 'kill-install'])('%s 직후 버리기는 전체 검토본으로 재개하고 다른 워크트리를 건드리지 않는다', async (race) => {
	const { file, read, run, pending, dir, recover, tx } = await fixture(true);
	for (const name of ['a', 'b']) writeFileSync(file(name), 'reviewed');
	run(race);
	expect((await tx.inspect()).problem).toBe('journal');
	expect(pending()).toBe(true);
	expect((await recover()).problem).toBe('external');
	expect([read('a'), read('b')]).toEqual(['reviewed', 'reviewed']);
	expect(pending()).toBe(false);
	expect(readFileSync(join(dir, 'a'), 'utf8')).toBe('seed');
});

it('끊긴 버리기가 꺼내 둔 검토본은 그 자리에 HEAD의 파일이 있어도 지우지 않고, 자리를 비우면 되돌린다', async () => {
	const { file, read, run, pending, gitDir, recover } = await fixture();
	const taken = join(gitDir, 'hub-restore', 'old-0');
	writeFileSync(file('a'), 'reviewed');
	run('kill-take');
	writeFileSync(file('a'), 'seed');
	expect((await recover()).problem).toBe('journal');
	expect([read('a'), readFileSync(taken, 'utf8')]).toEqual(['seed', 'reviewed']);
	unlinkSync(file('a'));
	expect((await recover()).problem).toBe('external');
	expect([read('a'), pending()]).toEqual(['reviewed', false]);
});

it('끊긴 저장이 꺼내 둔 앞 원문은 사람이 그 자리를 HEAD의 판으로 정리했어도, 앞 커밋의 원문이 Git에서 상했으면 지우지 않는다', async () => {
	const { file, git, run, pending, gitDir, recover } = await fixture();
	const taken = join(gitDir, 'hub-restore', 'old-0');
	run('kill-take', 'save');
	writeFileSync(file('a'), 'next');
	const oid = git('rev-parse', 'HEAD~1:a');
	const object = file('.git/objects/' + oid.slice(0, 2) + '/' + oid.slice(2));
	renameSync(object, object + '.aside');
	writeFileSync(object, deflateSync('blob 4\0xxxx'));
	expect((await recover()).problem).toBe('journal');
	expect(readFileSync(taken, 'utf8')).toBe('seed');
	renameSync(object + '.aside', object);
	expect((await recover()).problem).toBeNull();
	expect(pending()).toBe(false);
});

it('꺼내 둔 원문이 Git에 온전하면, 이미 HEAD의 판이 된 다른 파일의 앞 원문이 상했어도 저장을 마친다', async () => {
	const { file, git, run, pending, journal, recover } = await fixture();
	writeFileSync(file('b'), 'prior');
	git('commit', '-qam', 'prior');
	run('kill-take', 'save');
	for (const name of ['a', 'b']) writeFileSync(file(name), 'next');
	const oid = git('rev-parse', 'HEAD~1:b');
	const object = file('.git/objects/' + oid.slice(0, 2) + '/' + oid.slice(2));
	renameSync(object, object + '.aside');
	writeFileSync(object, deflateSync('blob 5\0xxxxx'));
	expect((await recover()).problem).toBeNull();
	expect([pending(), journal()]).toEqual([false, false]);
});

it.each(['kill-lock', 'kill-index', 'kill-take', 'kill-install'])('%s 뒤 저장을 중복 커밋 없이 마치며 자신이 남긴 잠금만 회수한다', async (race) => {
	const { run, read, recover, git, gitDir, journal } = await fixture();
	run(race, 'save');
	expect(journal()).toBe(true);
	expect((await recover()).problem).toBeNull();
	expect([read('a'), read('b')]).toEqual(['next', 'next']);
	expect(git('rev-list', '--count', 'HEAD')).toBe('2');
	expect(git('status', '--porcelain')).toBe('');
	expect(existsSync(join(gitDir, 'index.lock'))).toBe(false);
	expect(journal()).toBe(false);
});

it('인덱스 재생성 직전 별도로 스테이지한 원문과 경로, 기록을 모두 보존한다', async () => {
	const { file, git, run, journal } = await fixture();
	run('kill-moved', 'save');
	writeFileSync(file('.git/info/exclude'), 'extra\n');
	writeFileSync(file('extra'), 'partial');
	expect(run('stage', 'recover')).toMatchObject({ fired: true, problem: 'conflict' });
	expect(git('show', ':b')).toBe('partial');
	expect(journal()).toBe(true);
});

it('일반 저장 도중에도 바뀐 실제 원문을 덮지 않고 커밋과 중단 기록을 보존한다', async () => {
	const { run, read, journal, git, recover } = await fixture();
	expect(run('modified', 'save')).toMatchObject({ fired: true, problem: 'conflict' });
	expect(read('a')).toBe('unseen');
	expect(git('show', 'HEAD:a')).toBe('next');
	expect(journal()).toBe(true);
	expect((await recover()).problem).toBe('journal');
});

it.each(['file', 'index', 'outside'])('교체 중 종료 뒤 %s가 두 끝과 다르면 다른 파일도 그대로 둔다', async (race) => {
	const { run, file, read, git, recover, pending, journal } = await fixture();
	run('kill-first', 'save');
	if (race === 'file') writeFileSync(file('b'), 'unseen');
	if (race === 'index') git('update-index', '--force-remove', 'b');
	if (race === 'outside') writeFileSync(file('not-in-batch'), 'unseen');
	expect((await recover()).problem).toBe('journal');
	expect(read('a')).toBe('next');
	expect(read('b')).toBe(race === 'file' ? 'unseen' : 'seed');
	expect(pending()).toBe(true);
	expect(journal()).toBe(true);
});

it('기록 없이 사라진 인덱스를 다시 만드는 도중의 별도 스테이징도 보존한다', async () => {
	const { file, git, gitDir, run, journal } = await fixture();
	unlinkSync(join(gitDir, 'index'));
	writeFileSync(file('.git/info/exclude'), 'extra\n');
	writeFileSync(file('extra'), 'partial');
	expect(run('stage', 'recover')).toMatchObject({ fired: true, problem: 'conflict' });
	expect(git('show', ':b')).toBe('partial');
	expect(journal()).toBe(false);
});

it('인덱스 교체 경계에서 실제 Git의 쓰기를 거절하고 잠금을 해제하면 다시 스테이징할 수 있다', async () => {
	const { git, run, journal } = await fixture();
	run('kill-moved', 'save');
	expect(run('locked', 'recover')).toMatchObject({ fired: true, problem: null });
	expect(git('show', ':b')).toBe('next');
	expect(journal()).toBe(false);
	git('update-index', '--force-remove', 'b');
	expect(git('diff', '--cached', '--name-only')).toBe('b');
});

it('종료한 쓰기 프로세스의 잠금 자리에 다른 프로세스가 들어오면 가져가지 않는다', async () => {
	const { gitDir, run, recover, journal } = await fixture();
	run('kill-lock', 'save');
	const lock = join(gitDir, 'index.lock');
	renameSync(lock, lock + '.previous');
	writeFileSync(lock, 'another writer', { flag: 'wx' });
	await expect(recover()).rejects.toThrow();
	expect(readFileSync(lock, 'utf8')).toBe('another writer');
	expect(journal()).toBe(true);
});

it('삭제한 파일을 되살리는 마지막 순간 같은 자리에 생긴 새 원문을 지킨다', async () => {
	const { run, file, read } = await fixture();
	unlinkSync(file('a'));
	expect(run('gap')).toMatchObject({ fired: true, problem: 'conflict' });
	expect(read('a')).toBe('unseen');
});

it.each(['discard', 'discard-final', 'moved', 'file', 'index'])('%s 중 훅 권한이 사라지면 파일 변경이나 기록 삭제를 시작하지 않는다', async (point) => {
	// 자식 Git과 달리 prepareWriter는 이 시험 프로세스에서 훅 설정을 읽는다.
	const home = await tempDir('hub-restore-home-');
	cleanups.push(home.cleanup);
	vi.stubEnv('HOME', home.dir);
	vi.stubEnv('XDG_CONFIG_HOME', home.dir);
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', undefined);
	const hub = await fixture();
	const { dir, git, gitDir, file, read, journal, pending } = await fixture();
	const target = await prepareWriter({ hubRoot: hub.dir, contentRoot: dir }, { readCheckout });
	if ('message' in target) throw new Error(target.message);
	const hook = join(gitDir, 'hooks/pre-commit');
	const revoke = () => chmodSync(hook, 0o600);
	const tx = await openWriteTransaction(target, async (step) => { if (step === point) revoke(); });
	const expected = git('rev-parse', 'HEAD');
	if (point.startsWith('discard')) {
		writeFileSync(file('a'), 'reviewed');
		const { changes } = await tx.inspect();
		const trace = tracingChannel<{ options: { file: string; args: string[] } }>('child_process.spawn');
		let prepared = false;
		const sub = {
			start({ options }: { options: { file: string; args: string[] } }) {
				if (options.file !== 'git') return;
				if (options.args.includes('cat-file') && options.args.includes('blob')) prepared = true;
				if (prepared && (point === 'discard' || options.args.includes('--others'))) revoke();
			}
		};
		trace.subscribe(sub);
		try {
			await expect(inWriteQueue(() => tx.resolveExternal({
				expected, changes, message: 'discard', action: 'discard'
			}))).rejects.toThrow();
		} finally {
			trace.unsubscribe(sub);
		}
		expect(read('a')).toBe('reviewed');
		expect(pending()).toBe(false);
		expect(journal()).toBe(false);
	} else {
		await expect(inWriteQueue(() => tx.save({
			expected, changes: [{ path: 'a', bytes: Buffer.from('next') }], message: 'save'
		}))).rejects.toThrow();
		expect(journal()).toBe(true);
		expect(read('a')).toBe(point === 'moved' ? 'seed' : 'next');
		expect(pending()).toBe(point === 'file');
		expect(git('show', ':a')).toBe(point === 'index' ? 'next' : 'seed');
		chmodSync(hook, 0o700);
		const resumed = await openWriteTransaction(target);
		expect((await inWriteQueue(resumed.recover)).problem).toBeNull();
		expect(read('a')).toBe('next');
		expect(journal()).toBe(false);
	}
});
