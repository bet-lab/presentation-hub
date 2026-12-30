/** 임시 Git 리포에서 실제 파일·브랜치·인덱스와 프로세스 종료 뒤 복구를 함께 확인한다. */
import { ChildProcess, execFileSync, spawnSync } from 'node:child_process';
import {
	chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync,
	symlinkSync, unlinkSync, writeFileSync
} from 'node:fs';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveBranch } from '../../src/platform/git.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import {
	openWriteTransaction, type FileChange, type WriteProgress, type WriteTarget
} from '../../src/slices/content-landing/index.server.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	await cleanAll(cleanups.splice(0).toReversed());
});

const env = {
	PATH: process.env.PATH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
	GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
	GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid'
};
const left = 'probe/a.txt';
const right = 'probe/b.txt';
const changes = [left, right].map((path) => ({ path, bytes: Buffer.from('next') }));

/** 실제 작업 폴더와 무관한 사본이다. 같은 쪽을 가리키는 태그와 브랜치도 구분해야 한다. */
async function fixture(format = 'sha1') {
	const { root, cleanup } = await copyExampleContent();
	cleanups.push(cleanup);
	const file = (name: string) => join(root, name);
	const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).replace(/\n$/, '');
	git('init', '-q', '-b', 'main', '--object-format=' + format);
	mkdirSync(file('probe'));
	writeFileSync(file('.gitignore'), 'ignored/\nnode_modules/\n.hub/\n');
	for (const path of [left, right]) writeFileSync(file(path), 'seed');
	git('add', '--all');
	git('commit', '-qm', 'seed');
	const seed = git('rev-parse', 'HEAD');
	const target = { root, commonDir: file('.git'), gitDir: file('.git'), branch: 'main' };
	const index = file('.git/index');
	const journal = file('.git/hub-write.json');
	const open = (progress?: WriteProgress) => openWriteTransaction(target, progress);
	const save = async (files: FileChange[] = changes, progress?: WriteProgress) => {
		const tx = await open(progress);
		return inWriteQueue(() => tx.save({ expected: seed, changes: files, message: 'store' }));
	};
	const state = () => ({
		head: git('rev-parse', 'HEAD'), files: diskImage(root), index: readFileSync(index),
		record: existsSync(journal) ? readFileSync(journal) : null
	});
	return { root, file, git, seed, target, open, save, index, journal, state };
}

/** 앞 커밋에만 있는 원문을 하나 만들고, 그 객체를 치우거나 길이가 같은 다른 내용으로 바꾼다. */
function lone({ file, git }: Awaited<ReturnType<typeof fixture>>) {
	const text = '하나뿐인 원문';
	writeFileSync(file(left), text);
	git('commit', '-qam', 'only');
	const oid = git('rev-parse', 'HEAD:' + left);
	const object = file('.git/objects/' + oid.slice(0, 2) + '/' + oid.slice(2));
	const aside = file('.git/missing-blob');
	return {
		text, expected: git('rev-parse', 'HEAD'),
		vanish: () => renameSync(object, aside),
		spoil: () => {
			renameSync(object, aside);
			const size = Buffer.byteLength(text);
			writeFileSync(object, deflateSync('blob ' + size + '\0' + 'x'.repeat(size)));
		},
		repair: () => renameSync(aside, object)
	};
}

/** 인덱스·ignore 규칙에 관계없이 실제 파일과 모드, 링크 자체를 관찰한다. */
function diskImage(root: string): unknown[] {
	return readdirSync(root).filter((name) => name !== '.git').sort().map((name) => {
		const path = join(root, name);
		const stat = lstatSync(path);
		return [name, stat.mode, stat.isDirectory() ? diskImage(path) :
			stat.isSymbolicLink() ? readlinkSync(path) : readFileSync(path).toString('base64')];
	});
}

/** 별도 Node 프로세스가 정확한 단계에서 스스로 SIGKILL을 보낸다. 재시작도 새 프로세스다. */
function runProcess(target: WriteTarget, expected: string, stop?: string, commit?: string): void {
	const source = [
		"import { openWriteTransaction } from './src/slices/content-landing/index.server.ts';",
		"import { inWriteQueue } from './src/platform/write-queue.server.ts';",
		"const {target, expected, stop, commit, files} = JSON.parse(process.argv[1]);",
		"const tx = await openWriteTransaction(target, async (step, path) => {",
		"  if ((path ?? step) === stop) process.kill(process.pid, 'SIGKILL');",
		"});",
		"const changes = files.map(path => ({path, bytes: Buffer.from('next')}));",
		"const result = await inWriteQueue(() => !stop ? tx.recover() : commit ? tx.apply({expected, commit}) :",
		"  tx.save({expected, changes, message: 'interrupted'}));",
		"if (result.problem) throw new Error(JSON.stringify(result));"
	].join('\n');
	const run = spawnSync(process.execPath, [
		'--input-type=module', '--eval', source, JSON.stringify({ target, expected, stop, commit, files: [left, right] })
	], { cwd: HUB, encoding: 'utf8', env, timeout: 25_000 });
	expect(run.error).toBeUndefined();
	expect(run.signal, run.stderr).toBe(stop ? 'SIGKILL' : null);
	expect(run.status, run.stderr).toBe(stop ? null : 0);
}

describe('쓰기 큐와 Git 커밋', () => {
	it('겹친 요청을 순서대로 끝내고 중첩·예외 뒤에도 다음 요청을 실행한다', async () => {
		const { open, seed } = await fixture();
		const tx = await open();
		await expect(tx.recover()).rejects.toThrow();
		const ready = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const first = inWriteQueue(async () => {
			await expect(inWriteQueue(tx.recover)).rejects.toThrow();
			ready.resolve();
			await release.promise;
			throw new Error('검사 실패');
		});
		await ready.promise;
		const order: string[] = [];
		const second = inWriteQueue(async () => {
			order.push('begin');
			const saved = await tx.save({ expected: seed, changes, message: 'second' });
			order.push('end');
			return saved;
		});
		const last = inWriteQueue(async () => {
			order.push('last');
			return tx.save({ expected: seed, changes, message: 'stale' });
		});
		await Promise.resolve();
		expect(order).toEqual([]);
		release.resolve();
		await expect(first).rejects.toThrow('검사 실패');
		expect((await second).problem).toBeNull();
		expect((await last).problem).toBe('conflict');
		expect(order).toEqual(['begin', 'end', 'last']);
	});

	it.each(['sha1', 'sha256'])('%s 저장은 이진 원문·추가·삭제·실행 권한을 한 커밋에 묶는다', async (format) => {
		const { file, root, git, seed, save, open, journal } = await fixture(format);
		const other = await fixture();
		const prior = other.state();
		for (const [key, value] of Object.entries({
			GIT_DIR: other.file('.git'), GIT_WORK_TREE: other.root, GIT_INDEX_FILE: other.index,
			GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.worktree', GIT_CONFIG_VALUE_0: other.root,
			GIT_COMMON_DIR: other.file('.git'), GIT_OBJECT_DIRECTORY: other.file('.git/objects')
		})) vi.stubEnv(key, value);
		const name = '한글/-tab\tcolon:space \n.txt';
		const binary = Buffer.from([0, 10, 13, 128, 255, 0]);
		const result = await save([
			{ path: name, bytes: binary }, { path: left, bytes: Buffer.from('seed'), mode: '100755' },
			{ path: right, bytes: null }
		]);
		expect(result.problem).toBeNull();
		expect(result.head.length).toBe(format === 'sha1' ? 40 : 64);
		expect(git('rev-parse', 'HEAD^')).toBe(seed);
		expect(git('rev-parse', 'HEAD')).toBe(result.head);
		expect(readFileSync(join(root, name))).toEqual(binary);
		expect(lstatSync(file(left)).mode & 0o100).toBeTruthy();
		expect(existsSync(file(right))).toBe(false);
		expect(existsSync(journal)).toBe(false);
		expect(git('status', '--porcelain')).toBe('');
		const tx = await open();
		expect((await tx.read(name)).bytes).toEqual(binary);
		expect((await tx.read(name, seed)).bytes).toBeNull();
		expect((await tx.read(right)).bytes).toBeNull();
		expect((await tx.read(right, seed)).bytes).toEqual(Buffer.from('seed'));
		const again = await inWriteQueue(() => tx.save({ expected: result.head, changes, message: 'preserve mode' }));
		expect(again.problem).toBeNull();
		expect((await tx.read(left)).mode).toBe('100755');
		expect(other.state()).toEqual(prior);
	});

	it('저장 하나는 브랜치를 옮기기 앞뒤에 한 번씩만 커밋의 트리를 읽고, 다음 저장은 그 사이 사라진 객체를 찾는다', async () => {
		const { open, seed, git, file, state } = await fixture();
		const tx = await open();
		const spawn = vi.spyOn(ChildProcess.prototype as unknown as { spawn(o: { args?: string[] }): unknown }, 'spawn');
		const listed = () => spawn.mock.calls.map(([{ args }]) => args ?? []).filter((args) => args.includes('ls-tree')).map((args) => args.at(-1));
		const saved = await inWriteQueue(() => tx.save({ expected: seed, changes, message: 'store' }));
		expect(saved.problem).toBeNull();
		// 브랜치를 옮긴 뒤에는 파일을 바꾸기 전에 한 번 더 읽는다
		expect(listed().toSorted()).toEqual([seed, seed, saved.head, saved.head].toSorted());
		// 고치지 않는 파일의 객체다
		const oid = git('rev-parse', 'HEAD:.gitignore');
		renameSync(file('.git/objects/' + oid.slice(0, 2) + '/' + oid.slice(2)), file('.git/missing-blob'));
		const before = state();
		const again = { expected: saved.head, changes: [{ path: left, bytes: Buffer.from('again') }], message: 'again' };
		const refused = await inWriteQueue(() => tx.save(again)).catch((error: unknown) => error);
		expect(refused).not.toMatchObject({ problem: null });
		expect(state()).toEqual(before);
	});

	it('후보 검사가 거절되면 임시 인덱스만 사라지고 실제 파일과 인덱스는 그대로다', async () => {
		const { seed, open, state, target } = await fixture();
		const tx = await open();
		const before = state();
		const result = await inWriteQueue(() => tx.save({
			expected: seed, changes, message: 'refuse', validate: async (commit) => {
				expect((await tx.read(left, commit)).bytes).toEqual(Buffer.from('next'));
				expect((await tx.read(left)).bytes).toEqual(Buffer.from('seed'));
				return false;
			}
		}));
		expect(result.problem).toBe('invalid');
		expect(state()).toEqual(before);
		expect(readdirSync(target.gitDir).filter((name) => name.startsWith('hub-'))).toEqual([]);
	});

	it.each(['검사하는 동안', '기록한 직후'])('통째로 지울 폴더에 %s 무시하는 파일이나 빈 폴더가 생기면 아무것도 지우지 않는다', async (when) => {
		const { file, git, seed, open, journal } = await fixture();
		const removal = [left, right].map((path) => ({ path, bytes: null }));
		for (const add of [() => mkdirSync(file('probe/empty')), () => {
			mkdirSync(file('probe/ignored'));
			writeFileSync(file('probe/ignored/draft.txt'), '초안');
		}]) {
			const tx = await open(async (step) => { if (when === '기록한 직후' && step === 'recorded') add(); });
			const result = await inWriteQueue(() => tx.save({
				expected: seed, changes: removal, message: 'remove', folders: ['probe'],
				validate: async () => {
					if (when === '검사하는 동안') add();
					return true;
				}
			}));
			expect(result).toMatchObject({ head: seed, problem: 'conflict' });
			expect(git('rev-parse', 'HEAD')).toBe(seed);
			expect(existsSync(journal)).toBe(false);
			for (const path of [left, right]) expect(readFileSync(file(path), 'utf8')).toBe('seed');
			rmSync(file('probe/empty'), { recursive: true, force: true });
		}
		expect(readFileSync(file('probe/ignored/draft.txt'), 'utf8')).toBe('초안');
		rmSync(file('probe/ignored'), { recursive: true });
		const tx = await open();
		expect((await inWriteQueue(() => tx.save({ expected: seed, changes: removal, message: 'remove', folders: ['probe'] }))).problem).toBeNull();
		expect(readdirSync(file('probe'))).toEqual([]);
	});

	it('기대값이 다른 ref 갱신은 Git에서도 거절하고 기록 직후의 경합도 덮지 않는다', async () => {
		const { root, git, seed, save, state, open, journal } = await fixture();
		const rival = git('commit-tree', 'HEAD^{tree}', '-p', seed, '-m', 'race');
		const attempted = git('commit-tree', 'HEAD^{tree}', '-p', seed, '-m', 'attempt');
		const result = await save(changes, async (step) => {
			if (step === 'recorded') git('update-ref', 'refs/heads/main', rival, seed);
		});
		expect(result.problem).toBe('conflict');
		expect(existsSync(journal)).toBe(true);
		await expect(moveBranch(root, 'refs/heads/main', seed, attempted)).rejects.toThrow();
		expect(git('rev-parse', 'HEAD')).toBe(rival);
		const before = state();
		const tx = await open();
		expect((await inWriteQueue(tx.recover)).problem).toBe('journal');
		expect(state()).toEqual(before);
	});
});

describe('이동 전 요청 취소', () => {
	it('받아들이기 기록 직후 다른 파일이 바뀌면 기록만 거두고 새 변경 전체를 검토할 수 있다', async () => {
		const { file, seed, index, journal, open, git } = await fixture();
		writeFileSync(file(left), 'reviewed');
		const before = readFileSync(index);
		const tx = await open(async (step) => {
			if (step === 'recorded') writeFileSync(file(right), 'another edit');
		});
		const review = await tx.inspect();
		const result = await inWriteQueue(() => tx.resolveExternal({
			expected: seed, changes: review.changes, message: 'accept', action: 'accept'
		}));
		expect(result).toMatchObject({ head: seed, problem: 'conflict' });
		expect(git('rev-parse', 'HEAD')).toBe(seed);
		expect(readFileSync(index)).toEqual(before);
		expect(existsSync(journal)).toBe(false);
		expect((await tx.inspect()).paths).toEqual([left, right]);
		expect((await inWriteQueue((await open()).recover)).problem).toBe('external');
		expect(readFileSync(file(left), 'utf8')).toBe('reviewed');
		expect(readFileSync(file(right), 'utf8')).toBe('another edit');
	});

	it.each(['save', 'apply'])('%s의 ref 잠금 경합은 기록을 남기지 않고 다른 Git의 잠금을 보존한다', async (action) => {
		const { file, seed, journal, open, git, state } = await fixture();
		const lock = file('.git/refs/heads/main.lock');
		const commit = git('commit-tree', 'HEAD^{tree}', '-p', seed, '-m', 'apply');
		const before = state();
		const tx = await open(async (step) => {
			if (step === 'recorded') writeFileSync(lock, 'busy', { flag: 'wx' });
		});
		const result = await inWriteQueue(() => action === 'apply' ?
			tx.apply({ expected: seed, commit }) : tx.save({ expected: seed, changes, message: 'save' }));
		expect(result).toMatchObject({ problem: 'conflict', head: seed });
		expect(readFileSync(lock, 'utf8')).toBe('busy');
		expect(existsSync(journal)).toBe(false);
		expect(state()).toEqual(before);
		unlinkSync(lock);
		expect((await tx.inspect()).problem).toBeNull();
	});

	it.each(['같은 바이트로 교체', '인덱스 변경', '복구 폴더 생성'])('%s 시에는 미이동 기록도 보존한다', async (race) => {
		const { file, seed, save, git, state, journal } = await fixture();
		let held: ReturnType<typeof state> | undefined;
		const result = await save(changes, async (step) => {
			if (step !== 'recorded') return;
			if (race === '같은 바이트로 교체') {
				renameSync(journal, journal + '.saved');
				writeFileSync(journal, readFileSync(journal + '.saved'));
			} else if (race === '인덱스 변경') {
				git('update-index', '--assume-unchanged', left);
			} else {
				mkdirSync(file('.git/hub-restore'));
			}
			held = state();
		});
		expect(result).toMatchObject({ problem: 'conflict', head: seed });
		expect(existsSync(journal)).toBe(true);
		expect(state()).toEqual(held);
	});
});

describe('프로세스 중단 뒤의 파일과 인덱스', () => {
	it.each([
		['candidate', false, false, 0, 0], ['recorded', true, false, 0, 0], ['moved', true, true, 2, 2],
		[left, true, true, 1, 2], [right, true, true, 0, 2], ['index', true, true, 0, 0], ['cleared', false, true, 0, 0]
	] as const)('%s 직후 종료하면 시작 또는 끝 커밋 하나로 복구한다', async (stop, recorded, moved, dirty, staged) => {
		const { target, seed, git, file, journal, state } = await fixture();
		runProcess(target, seed, stop);
		const head = git('rev-parse', 'HEAD');
		expect(head !== seed).toBe(moved);
		expect(existsSync(journal)).toBe(recorded);
		if (recorded) {
			const record = JSON.parse(readFileSync(journal, 'utf8'));
			expect(record).toEqual({ from: seed, to: moved ? head : expect.stringMatching(/^[0-9a-f]{40}$/), paths: [left, right] });
		}
		expect(git('diff', '--name-only', 'HEAD').split('\n').filter(Boolean)).toHaveLength(dirty);
		expect(git('diff', '--cached', '--name-only', 'HEAD').split('\n').filter(Boolean)).toHaveLength(staged);
		runProcess(target, seed);
		expect(git('rev-parse', 'HEAD')).toBe(head);
		expect(git('status', '--porcelain')).toBe('');
		for (const name of [left, right]) expect(readFileSync(file(name), 'utf8')).toBe(moved ? 'next' : 'seed');
		expect(existsSync(journal)).toBe(false);
		const clean = state();
		runProcess(target, seed);
		expect(state()).toEqual(clean);
	});

	it('이미 만든 두 부모 병합의 부분 적용을 같은 커밋으로 마치고 다른 워크트리는 건드리지 않는다', async () => {
		const { target, seed, git, file, state } = await fixture();
		const root = join(dirname(target.root), 'linked');
		git('worktree', 'add', '-q', '-b', 'experiment', root, 'HEAD');
		const gitDir = git('-C', root, 'rev-parse', '--absolute-git-dir');
		const linked = { ...target, root, gitDir, branch: 'experiment' };
		const topic = git('commit-tree', 'HEAD^{tree}', '-p', seed, '-m', 'topic');
		const tx = await openWriteTransaction(target);
		let tree = '';
		await inWriteQueue(() => tx.save({
			expected: seed, changes, message: 'tree',
			validate: async (commit) => {
				tree = git('rev-parse', commit + '^{tree}');
				return false;
			}
		}));
		const merge = git('commit-tree', tree, '-p', seed, '-p', topic, '-m', 'merge');
		writeFileSync(file(left), 'unrelated');
		writeFileSync(file('.git/hub-write.json'), 'leave alone');
		const prior = state();
		runProcess(linked, seed, left, merge);
		expect(existsSync(join(gitDir, 'hub-write.json'))).toBe(true);
		expect(readFileSync(join(root, right), 'utf8')).toBe('seed');
		runProcess(linked, seed);
		expect(git('-C', root, 'rev-parse', 'HEAD')).toBe(merge);
		expect(git('-C', root, 'show', '-s', '--format=%P', 'HEAD')).toBe(seed + ' ' + topic);
		expect(git('-C', root, 'status', '--porcelain')).toBe('');
		expect(existsSync(join(gitDir, 'hub-write.json'))).toBe(false);
		expect(state()).toEqual(prior);
	});

	it('인덱스 잠금 실패 후 다음 요청이 복구하고 중복 커밋을 만들지 않는다', async () => {
		const { save, index, journal, git, seed } = await fixture();
		const lock = index + '.lock';
		await expect(save(changes, async (step) => {
			if (step === 'moved') writeFileSync(lock, 'held', { flag: 'wx' });
		})).rejects.toThrow();
		const head = git('rev-parse', 'HEAD');
		expect(head).not.toBe(seed);
		expect(readFileSync(lock, 'utf8')).toBe('held');
		expect(existsSync(journal)).toBe(true);
		unlinkSync(lock);
		expect((await save()).problem).toBe('conflict');
		expect(git('rev-parse', 'HEAD')).toBe(head);
		expect(git('status', '--porcelain')).toBe('');
		expect(existsSync(journal)).toBe(false);
	});

	it('인덱스가 없어지면 파일은 그대로 두고 HEAD에서 다시 만든다', async () => {
		const { save, open, git, index, state } = await fixture();
		await save();
		const files = state().files;
		unlinkSync(index);
		const tx = await open();
		expect(await tx.inspect()).toMatchObject({ problem: null, changes: [] });
		expect(existsSync(index)).toBe(false);
		expect((await inWriteQueue(tx.recover)).problem).toBeNull();
		expect(state().files).toEqual(files);
		expect(git('status', '--porcelain')).toBe('');
	});

	it('파일이 HEAD와 같아도 인덱스에만 있는 원문은 지우지 않고, 스테이징을 풀면 다시 쓴다', async () => {
		const { save, open, git, file, state } = await fixture();
		await save();
		const saved = git('rev-parse', 'HEAD');
		writeFileSync(file(left), 'staged only');
		writeFileSync(file('draft.txt'), 'new and staged only');
		git('add', left, 'draft.txt');
		writeFileSync(file(left), 'next');
		unlinkSync(file('draft.txt'));
		const before = state();
		const tx = await open();
		const stopped = { problem: 'external', paths: ['draft.txt', left] };
		expect(await tx.inspect()).toMatchObject({ ...stopped, changes: [], issue: 'staged' });
		expect(await inWriteQueue(tx.recover)).toMatchObject(stopped);
		expect(await inWriteQueue(() => tx.save({ expected: saved, changes, message: 'later' }))).toMatchObject(stopped);
		expect(state()).toEqual(before);
		expect(git('show', ':draft.txt')).toBe('new and staged only');
		expect(git('show', ':' + left)).toBe('staged only');
		git('restore', '--staged', '.');
		expect((await tx.inspect()).problem).toBeNull();
		expect((await inWriteQueue(tx.recover)).problem).toBeNull();
	});
});

describe('중단된 쓰기에서 알 수 없는 값을 보존한다', () => {
	it.each([
		'기록 밖 수정', '미추적', '제삼의 원문', '실행 비트', '손상', '목록 누락', '기록 분실', '제삼의 HEAD', '제삼의 인덱스', '링크'
	])('%s 시 다른 파일 하나도 맞추지 않고 다음 쓰기를 막는다', async (problem) => {
		const { seed, target, open, state, journal, file, git } = await fixture();
		runProcess(target, seed, 'moved');
		if (problem === '기록 밖 수정') writeFileSync(file('.gitignore'), 'changed\n');
		if (problem === '미추적') writeFileSync(file('new.txt'), 'untracked');
		if (problem === '제삼의 원문') writeFileSync(file(right), 'other');
		if (problem === '실행 비트') chmodSync(file(right), 0o755);
		if (problem === '손상') writeFileSync(journal, '{bad');
		if (problem === '목록 누락') {
			const record = JSON.parse(readFileSync(journal, 'utf8'));
			writeFileSync(journal, JSON.stringify({ ...record, paths: [left] }));
		}
		if (problem === '기록 분실') unlinkSync(journal);
		if (problem === '제삼의 HEAD') {
			const rival = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'third');
			git('update-ref', 'refs/heads/main', rival, git('rev-parse', 'HEAD'));
		}
		if (problem === '제삼의 인덱스') git('update-index', '--add', '--cacheinfo', '100644', git('rev-parse', 'HEAD:' + left), left);
		if (problem === '링크') {
			unlinkSync(file(right));
			symlinkSync(file(left), file(right));
		}
		const before = state();
		const tx = await open();
		const blocked = problem === '기록 분실' ? 'external' : 'journal';
		const result = await inWriteQueue(tx.recover);
		expect(result.problem).toBe(blocked);
		expect((await tx.inspect()).changes).toEqual([]);
		const expected = before.head;
		expect((await inWriteQueue(() => tx.save({ expected, changes, message: 'retry' }))).problem).toBe(blocked);
		expect((await inWriteQueue(() => tx.apply({ expected, commit: seed }))).problem).toBe(blocked);
		expect((await inWriteQueue(() => tx.resolveExternal({
			expected, changes, message: 'unexpected', action: 'discard'
		}))).problem).not.toBeNull();
		expect(state()).toEqual(before);
	});

	it('여러 커밋을 건너뛴 반영에서 처음과 끝 사이의 추가·삭제·모드 변경을 복구한다', async () => {
		const { git, seed, open, target, journal, file } = await fixture();
		const tx = await open();
		const edits: FileChange[] = [
			{ path: 'added/nested.txt', bytes: Buffer.from('add') }, { path: left, bytes: null },
			{ path: right, bytes: Buffer.from('seed'), mode: '100755' }
		];
		let first = '';
		await inWriteQueue(() => tx.save({
			expected: seed, changes: edits, message: 'one', validate: async (commit) => {
				first = commit;
				return false;
			}
		}));
		const end = git('commit-tree', first + '^{tree}', '-p', first, '-m', 'two');
		runProcess(target, seed, 'added/nested.txt', end);
		expect(JSON.parse(readFileSync(journal, 'utf8'))).toEqual({ from: seed, to: end, paths: ['added/nested.txt', left, right] });
		expect(readFileSync(file('added/nested.txt'), 'utf8')).toBe('add');
		expect(existsSync(file(left))).toBe(true);
		runProcess(target, seed);
		expect(existsSync(file(left))).toBe(false);
		expect(lstatSync(file(right)).mode & 0o100).toBeTruthy();
		expect(git('status', '--porcelain')).toBe('');
		expect(git('rev-parse', 'HEAD')).toBe(end);
	});
});

describe('확인받은 외부 변경만 처리한다', () => {
	it.each(['accept', 'discard'] as const)('%s는 확인한 추가·삭제·바이트와 권한을 전체 단위로 처리한다', async (action) => {
		const { open, file, seed, state, git, journal } = await fixture();
		const tx = await open();
		const before = state();
		chmodSync(file(left), 0o755);
		unlinkSync(file(right));
		const bytes = Buffer.from([255, 0, 255]);
		writeFileSync(file('new'), bytes);
		const outside = state();
		const review = await tx.inspect();
		expect(review.problem).toBe('external');
		expect(review.changes).toEqual([
			{ path: 'new', mode: '100644', bytes },
			{ path: left, mode: '100755', bytes: Buffer.from('seed') },
			{ path: right, bytes: null }
		]);
		expect(state()).toEqual(outside);
		expect((await inWriteQueue(() => tx.save({ expected: seed, changes, message: 'ordinary' }))).problem).toBe('external');
		expect(state()).toEqual(outside);
		const options = { expected: review.head, changes: review.changes, message: 'decision', action };
		const validate = async (commit: string) => {
			expect(action).toBe('accept');
			expect((await tx.read('new', commit)).bytes).toEqual(bytes);
			return true;
		};
		if (action === 'accept') {
			expect((await inWriteQueue(() => tx.resolveExternal({ ...options, validate: async () => false }))).problem).toBe('invalid');
			expect(state()).toEqual(outside);
		}
		const result = await inWriteQueue(() => tx.resolveExternal({ ...options, validate }));
		expect(result.problem).toBeNull();
		expect(git('rev-parse', action === 'accept' ? 'HEAD^' : 'HEAD')).toBe(seed);
		expect(state().files).toEqual(action === 'accept' ? outside.files : before.files);
		expect(existsSync(journal)).toBe(false);
		expect(git('status', '--porcelain')).toBe('');
		expect((await inWriteQueue(() => tx.resolveExternal(options))).problem).toBe('conflict');
	});

	it.each(['accept', 'discard'] as const)('%s는 원문·실행 비트·경로와 확인한 트리가 달라지면 그대로 둔다', async (action) => {
		const { open, file, seed, state } = await fixture();
		const tx = await open();
		writeFileSync(file(left), 'review');
		const review = await tx.inspect();
		const options = { expected: seed, changes: review.changes, action, message: 'old' };
		for (const change of [
			() => writeFileSync(file(left), 'edit 2'),
			() => { writeFileSync(file(left), 'review'); chmodSync(file(left), 0o755); },
			() => { chmodSync(file(left), 0o644); writeFileSync(file('extra'), 'extra'); }
		]) {
			change();
			const before = state();
			expect((await inWriteQueue(() => tx.resolveExternal(options))).problem).toBe('conflict');
			expect(state()).toEqual(before);
		}
	});

	it('수락 후보 검사 중 다시 쓴 내용을 지우거나 커밋하지 않는다', async () => {
		const { open, file, seed, git, journal } = await fixture();
		const tx = await open();
		writeFileSync(file(left), 'review');
		const review = await tx.inspect();
		const result = await inWriteQueue(() => tx.resolveExternal({
			expected: seed, changes: review.changes, message: 'reviewed', action: 'accept',
			validate: async () => {
				writeFileSync(file(left), 'late');
				return true;
			}
		}));
		expect(result.problem).toBe('conflict');
		expect(readFileSync(file(left), 'utf8')).toBe('late');
		expect(git('rev-parse', 'HEAD')).toBe(seed);
		expect(existsSync(journal)).toBe(false);
	});

	it('인덱스에만 있던 추가 파일도 외부 변경이고 진단으로 인덱스를 쓰지 않는다', async () => {
		const { file, git, open, state } = await fixture();
		writeFileSync(file('staged'), 'only on disk and index');
		git('add', 'staged');
		const before = state();
		const tx = await open();
		expect(await tx.inspect()).toMatchObject({ problem: 'external', changes: [], paths: ['staged'] });
		expect((await inWriteQueue(tx.recover)).problem).toBe('external');
		expect(state()).toEqual(before);
	});
});

describe('경로와 쓰기 경계', () => {
	it('이탈·관리 경로와 두 번 쓴 경로, 파일 아래 추가, 없는 삭제는 모두 거절한다', async () => {
		const { open, seed, state } = await fixture();
		const tx = await open();
		const before = state();
		const add = (path: string) => ({ path, bytes: Buffer.from('do not write') });
		for (const files of [
			...['', '/abs', 'a//b', 'a/./b', '../outside', 'x/../a', '.gIt/HEAD', 'x/.git/index', '.hub/flag',
				'node_modules/a', 'a\\b', 'NUL\0x', left + '/nested'].map((path) => [add(path)]),
			[add(left), add(left)], [add('case'), add('CASE')], [{ path: 'missing', bytes: null }]
		]) {
			const result = await inWriteQueue(() => tx.save({ expected: seed, changes: files, message: 'invalid' }));
			expect(result.problem).toBe('invalid');
		}
		expect(state()).toEqual(before);
	});

	it('추가 자리에 먼저 들어선 무시 파일과 없는 부모의 링크도 보존한다', async () => {
		const { file, save, state } = await fixture();
		mkdirSync(file('ignored'));
		writeFileSync(file('ignored/existing'), 'keep');
		symlinkSync(file('probe'), file('ignored/link'));
		const before = state();
		for (const path of ['ignored/existing', 'ignored/link/new/child']) {
			expect((await save([{ path, bytes: Buffer.from('replace') }])).problem).toBe('conflict');
		}
		expect(state()).toEqual(before);
	});

	it('추적한 파일의 링크와 하드 링크는 해결 가능한 외부 수정으로 내주지 않는다', async () => {
		const { file, open, state } = await fixture();
		const tx = await open();
		for (const makeLink of [linkSync, symlinkSync]) {
			unlinkSync(file(left));
			makeLink(file(right), file(left));
			const before = state();
			expect(await tx.inspect()).toMatchObject({ problem: 'external', changes: [] });
			expect((await inWriteQueue(tx.recover)).problem).toBe('external');
			expect(state()).toEqual(before);
		}
	});

	it('기록 뒤 바뀐 부모 링크를 따라가지 않고 기록과 원본을 지킨다', async () => {
		const { root, file, seed, save, git, journal, open } = await fixture();
		const outside = join(dirname(root), 'outside');
		const result = await save(changes, async (step) => {
			if (step !== 'recorded') return;
			renameSync(file('probe'), outside);
			symlinkSync(outside, file('probe'));
		});
		expect(result.problem).toBe('conflict');
		expect(git('rev-parse', 'HEAD')).toBe(seed);
		const record = readFileSync(journal);
		expect((await inWriteQueue((await open()).recover)).problem).toBe('journal');
		expect(readFileSync(journal)).toEqual(record);
		expect(readFileSync(join(outside, 'a.txt'), 'utf8')).toBe('seed');
	});

	it('잘못 지정한 뿌리·공용 폴더·워크트리·브랜치와 요청 도중의 브랜치 교체를 거절한다', async () => {
		const { file, target, save, git, seed, state } = await fixture();
		const before = state();
		for (const mismatch of [
			{ root: file('probe') }, { commonDir: file('probe') }, { gitDir: target.root }, { branch: 'heads/main' }
		]) await expect(openWriteTransaction({ ...target, ...mismatch })).rejects.toThrow();
		expect(state()).toEqual(before);
		git('branch', 'elsewhere');
		await expect(save(changes, async (step) => {
			if (step === 'recorded') git('symbolic-ref', 'HEAD', 'refs/heads/elsewhere');
		})).rejects.toThrow();
		expect(git('rev-parse', 'refs/heads/main')).toBe(seed);
		expect(git('rev-parse', 'refs/heads/elsewhere')).toBe(seed);
		expect(state().files).toEqual(before.files);
	});
});

describe('복구 도중의 추가 실패', () => {
	it('브랜치를 옮긴 다음 인덱스를 잃어도 파일을 먼저 확인하고 인덱스를 다시 만든다', async () => {
		const { open, git, target, index, seed, journal } = await fixture();
		runProcess(target, seed, 'moved');
		unlinkSync(index);
		const tx = await open();
		expect((await inWriteQueue(tx.recover)).problem).toBeNull();
		expect(existsSync(index)).toBe(true);
		expect(existsSync(journal)).toBe(false);
		expect(git('status', '--porcelain')).toBe('');
	});

	it('마지막 파일의 Git 객체를 읽을 수 없다면 첫 파일도 건드리지 않는다', async () => {
		const { open, git, save, file, state } = await fixture();
		await expect(save([changes[0], { path: right, bytes: Buffer.from('unique') }], async (step) => {
			if (step === 'moved') throw new Error('stop');
		})).rejects.toThrow('stop');
		const oid = git('rev-parse', 'HEAD:' + right);
		renameSync(file('.git/objects/' + oid.slice(0, 2) + '/' + oid.slice(2)), file('.git/missing-blob'));
		const before = state();
		const tx = await open();
		expect((await inWriteQueue(tx.recover)).problem).toBe('journal');
		expect(state()).toEqual(before);
	});

	it.each([
		['moved', 'vanish', 'journal'], ['moved', 'spoil', 'journal'], ['file', 'vanish', 'conflict'], ['file', 'spoil', 'conflict']
	] as const)('지울 파일의 앞 원문이 Git에서 사라지거나 상하면 작업 폴더에 남은 원문을 지우지 않는다. %s 단계, %s', async (at, damage, problem) => {
		const site = await fixture();
		const { file, journal, open } = site;
		const original = lone(site);
		const tx = await open(async (step) => {
			if (step === at) original[damage]();
		});
		const deleted = { expected: original.expected, changes: [{ path: left, bytes: null }], message: 'delete' };
		expect((await inWriteQueue(() => tx.save(deleted))).problem).toBe(problem);
		expect(readFileSync(file(left), 'utf8')).toBe(original.text);
		expect(existsSync(journal)).toBe(true);
		// 다시 켜도 원문이 없는 동안에는 파일을 건드리지 않고, 돌아오면 멈춘 자리에서 이어 간다
		const again = await open();
		expect(await inWriteQueue(again.prepareRecovery)).toBe('person');
		expect((await inWriteQueue(again.recover)).problem).toBe('journal');
		expect(readFileSync(file(left), 'utf8')).toBe(original.text);
		original.repair();
		expect((await inWriteQueue(again.recover)).problem).toBeNull();
		expect(existsSync(file(left))).toBe(false);
	});

	it.each(['vanish', 'spoil'] as const)('검사하는 사이 바꿀 파일의 앞 원문이 Git에서 상하면 브랜치도 파일도 그대로 둔다. %s', async (damage) => {
		const site = await fixture();
		const original = lone(site);
		const before = site.state();
		const tx = await site.open();
		const validate = async () => {
			original[damage]();
			return true;
		};
		const edit = { expected: original.expected, changes: [{ path: left, bytes: Buffer.from('next') }], message: 'edit', validate };
		await expect(inWriteQueue(() => tx.save(edit))).rejects.toThrow('앞 커밋의 원문');
		expect(site.state()).toEqual(before);
	});

	it('한 파일을 복구한 사이 다음 파일이 새 값이 되면 덮어쓰지 않는다', async () => {
		const { save, file, journal, open } = await fixture();
		const result = await save(changes, async (step, path) => {
			if (step === 'file' && path === left) writeFileSync(file(right), 'late');
		});
		expect(result.problem).toBe('conflict');
		expect(readFileSync(file(right), 'utf8')).toBe('late');
		expect(existsSync(journal)).toBe(true);
		expect((await inWriteQueue((await open()).recover)).problem).toBe('journal');
		expect(readFileSync(file(right), 'utf8')).toBe('late');
	});
});

it('같은 요청에서 겹친 실행을 거절해도 이미 시작한 쓰기가 끝나야 뒤 요청을 받는다', async () => {
	const { open, seed } = await fixture();
	const tx = await open();
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const pending: Promise<unknown>[] = [];
	const order: string[] = [];
	const first = inWriteQueue(async () => {
		pending.push(tx.save({ expected: seed, changes, message: 'first', validate: async () => {
			entered.resolve();
			await release.promise;
			order.push('first');
			return true;
		} }));
		await entered.promise;
		return tx.recover();
	});
	await expect(first).rejects.toThrow();
	const next = inWriteQueue(async () => { order.push('second'); });
	release.resolve();
	await Promise.all([...pending, next]);
	expect(order).toEqual(['first', 'second']);
});

it('기존 파일을 교체할 때 소유자에게만 있던 읽기 권한을 넓히지 않는다', async () => {
	const { save, file } = await fixture();
	chmodSync(file(left), 0o600);
	expect((await save()).problem).toBeNull();
	expect(lstatSync(file(left)).mode & 0o777).toBe(0o600);
});

it.runIf(process.platform === 'darwin')('위치 파일을 안전하게 쓸 수 없으면 브랜치 이동과 쓰기 기록 전에 거절한다', async () => {
	const { file, save, state } = await fixture();
	const path = file('.git/hub-location.json');
	symlinkSync(file('probe/a.txt'), path);
	const before = state();
	await expect(save()).rejects.toThrow();
	expect(state()).toEqual(before);
	expect(readlinkSync(path)).toBe(file('probe/a.txt'));
});

it.runIf(process.platform === 'darwin')('이미 브랜치가 이동한 쓰기는 새 위치에서 인수하지 않고 기록과 원문을 유지한다', async () => {
	const { file, save, open, state } = await fixture();
	await expect(save(changes, async (step) => {
		if (step === 'moved') throw new Error('중단');
	})).rejects.toThrow('중단');
	const anchor = file('.git/hub-location.json');
	const location = JSON.parse(readFileSync(anchor, 'utf8'));
	location.folders[0][1] = 'volume-other';
	writeFileSync(anchor, JSON.stringify(location));
	const before = state();
	const tx = await open();
	expect((await inWriteQueue(tx.recover)).problem).toBe('journal');
	expect(state()).toEqual(before);
	expect(readFileSync(anchor, 'utf8')).toBe(JSON.stringify(location));
});
