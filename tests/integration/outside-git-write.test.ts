/** 저장하는 도중 다른 Git 프로세스가 조회하거나 스테이징할 때를 단계마다 일으킨다. 저장소와 다른 프로세스는 모두 실제다. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, onTestFinished } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { bindCheckout } from '../../src/slices/content-landing/checkout.server.ts';
import { withIndexLock } from '../../src/slices/content-landing/index-lock.server.ts';
import { openWriteTransaction, type WriteProgress } from '../../src/slices/content-landing/index.server.ts';
import { holdLock, outsideStatus } from '../helpers/outside-git.ts';

const env = {
	PATH: process.env.PATH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
	GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
	GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid'
};
const changes = ['a.txt', 'b.txt'].map((path) => ({ path, bytes: Buffer.from('next') }));
type Step = Parameters<WriteProgress>[0];

function fixture() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ph-outside-git-')));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const file = (path: string) => join(root, path);
	const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).replace(/\n$/, '');
	git('init', '-q', '-b', 'main');
	for (const path of ['a.txt', 'b.txt', 'other.txt']) writeFileSync(file(path), 'seed');
	git('add', '--all');
	git('commit', '-qm', 'seed');
	const seed = git('rev-parse', 'HEAD');
	const target = { root, commonDir: file('.git'), gitDir: file('.git'), branch: 'main' };
	const index = file('.git/index');
	const save = async (progress?: WriteProgress) => {
		const tx = await openWriteTransaction(target, progress);
		return inWriteQueue(() => tx.save({ expected: seed, changes, message: '저장' }));
	};
	const recover = async () => {
		const tx = await openWriteTransaction(target);
		return inWriteQueue(tx.recover);
	};
	/** 작업 파일은 그대로 두고 인덱스에만 새 원문을 넣는다. */
	const stage = (name = 'draft.txt') =>
		git('update-index', '--add', '--cacheinfo', '100644', git('rev-parse', 'HEAD:other.txt'), name);
	return { root, file, git, seed, target, index, lock: index + '.lock', journal: file('.git/hub-write.json'), save, recover, stage };
}

/** 저장이 끝난 모습이다. 다른 프로세스의 잠금과 허브의 기록이 하나도 남지 않는다. */
function expectSaved({ git, file, journal, lock, seed }: ReturnType<typeof fixture>, head: string) {
	expect(git('rev-parse', 'HEAD', 'HEAD^')).toBe(head + '\n' + seed);
	expect(git('status', '--porcelain')).toBe('');
	expect(readFileSync(file('a.txt'), 'utf8')).toBe('next');
	expect(existsSync(journal)).toBe(false);
	expect(existsSync(lock)).toBe(false);
}

it.each<Step>(['candidate', 'recorded', 'moved', 'file', 'index', 'cleared'])(
	'%s 때 다른 프로세스의 git status가 인덱스의 파일 시각을 갱신해도 저장을 마친다', async (at) => {
		const repo = fixture();
		const refreshed: boolean[] = [];
		const result = await repo.save(async (step) => {
			if (step !== at) return;
			const before = readFileSync(repo.index);
			// 내용은 그대로 두고 시각만 바꿔 다음 조회가 인덱스를 다시 쓰게 한다.
			utimesSync(repo.file('other.txt'), new Date(), new Date(Date.now() - 60_000 * (refreshed.length + 1)));
			await outsideStatus(repo.root);
			refreshed.push(!readFileSync(repo.index).equals(before));
		});
		// 인덱스를 바꾸는 때에는 허브가 잠금을 쥐고 있어 조회가 갱신을 건너뛴다.
		expect(refreshed).toEqual(at === 'file' ? [true, true] : [at !== 'index']);
		expect(result.problem).toBeNull();
		expectSaved(repo, result.head);
	}
);

it.each<Step>(['candidate', 'recorded', 'moved', 'file'])(
	'%s 때 다른 프로세스가 인덱스를 잠깐 잠가도 풀리기를 기다려 저장을 마친다', async (at) => {
		const repo = fixture();
		let held: Awaited<ReturnType<typeof holdLock>> | undefined;
		let ticks = 0;
		const timer = setInterval(() => { ticks++; }, 5);
		const result = await repo.save(async (step) => {
			if (step !== at) return;
			held ??= await holdLock(repo.lock, 700);
			ticks = 0;
		}).finally(() => clearInterval(timer));
		expect(await held?.released).toBe(0);
		// 기다리는 동안에도 서버의 다른 일은 계속된다.
		expect(ticks).toBeGreaterThan(5);
		expect(result.problem).toBeNull();
		expectSaved(repo, result.head);
	}
);

it.each(['승인', '버리기', '반영'])('%s도 단계마다 다른 프로세스가 조회하거나 잠깐 잠가도 한 번에 마친다', async (how) => {
	for (const kind of ['조회', '잠금']) {
		const repo = fixture();
		const { root, file, git, seed, target, lock } = repo;
		const commit = git('commit-tree', git('rev-parse', 'HEAD^{tree}'), '-p', seed, '-m', '반영할 커밋');
		let intruded = 0;
		const tx = await openWriteTransaction(target, async (step) => {
			if (step === 'index' || existsSync(lock)) return;
			intruded++;
			if (kind === '잠금') return void await holdLock(lock, 250);
			utimesSync(file('other.txt'), new Date(), new Date(Date.now() - 60_000 * intruded));
			await outsideStatus(root);
		});
		if (how !== '반영') writeFileSync(file('a.txt'), '외부 편집');
		const { changes } = await tx.inspect();
		const result = await inWriteQueue(() => how === '반영' ? tx.apply({ expected: seed, commit }) : tx.resolveExternal({
			expected: seed, changes, message: '변경 처리', action: how === '승인' ? 'accept' : 'discard'
		}));
		expect(result.problem).toBeNull();
		expect(intruded).toBeGreaterThan(0);
		while (existsSync(lock)) await delay(10);
		expect(git('rev-parse', 'HEAD') === seed).toBe(how === '버리기');
		expect(readFileSync(file('a.txt'), 'utf8')).toBe(how === '승인' ? '외부 편집' : 'seed');
		expect(git('status', '--porcelain')).toBe('');
		expect(existsSync(repo.journal)).toBe(false);
	}
});

it.each(['스테이징', 'assume-unchanged', 'skip-worktree', 'intent-to-add', '병합 충돌'])(
	'브랜치를 옮기기 전에 들어온 %s은 조회로 보지 않고 저장을 멈춘다', async (edit) => {
		const repo = fixture();
		const { git, file, seed, index } = repo;
		let edited: Buffer | undefined;
		const result = await repo.save(async (step) => {
			if (step !== 'recorded') return;
			if (edit === '스테이징') {
				repo.stage();
			} else if (edit === 'intent-to-add') {
				writeFileSync(file('draft.txt'), '초안');
				git('add', '-N', 'draft.txt');
			} else if (edit === '병합 충돌') {
				const oid = git('rev-parse', 'HEAD:a.txt');
				execFileSync('git', ['update-index', '--index-info'], {
					cwd: repo.root, env, input: `0 ${'0'.repeat(40)}\tother.txt\n100644 ${oid} 1\tother.txt\n100644 ${oid} 2\tother.txt\n`
				});
			} else {
				git('update-index', '--' + edit, 'other.txt');
			}
			edited = readFileSync(index);
		});
		expect(result).toMatchObject({ head: seed, problem: 'conflict' });
		expect(git('rev-parse', 'HEAD')).toBe(seed);
		expect(readFileSync(index)).toEqual(edited);
		expect(readFileSync(file('a.txt'), 'utf8')).toBe('seed');
		expect(existsSync(repo.journal)).toBe(true);
	}
);

it.each(['스테이징', '이름 바꾸기', 'assume-unchanged', 'skip-worktree'])(
	'파일을 바꾸는 동안 들어온 %s은 인덱스를 덮지 않고 기록과 함께 남긴다', async (edit) => {
		const repo = fixture();
		let edited: Buffer | undefined;
		const result = await repo.save(async (step, path) => {
			if (step !== 'file' || path !== 'b.txt') return;
			if (edit === '스테이징') {
				repo.stage();
			} else if (edit === '이름 바꾸기') {
				// 항목 수도 이름의 길이도 그대로다.
				repo.git('update-index', '--force-remove', 'other.txt');
				repo.stage('othes.txt');
			} else {
				repo.git('update-index', '--' + edit, 'other.txt');
			}
			edited = readFileSync(repo.index);
		});
		expect(result.problem).not.toBeNull();
		expect(readFileSync(repo.index)).toEqual(edited);
		expect(existsSync(repo.journal)).toBe(true);
	}
);

it('기다리던 잠금을 쥔 Git이 스테이징을 넣으면 덮지 않고, 스테이징을 풀면 이어서 마친다', async () => {
	const repo = fixture();
	const { git, index, lock } = repo;
	let staged: Buffer | undefined;
	const result = await repo.save(async (step, path) => {
		if (step !== 'file' || path !== 'b.txt') return;
		// Git은 새 인덱스를 잠금 파일에 다 쓴 뒤 이름을 바꿔 넣는다. 저장은 그 사이에 잠금을 기다린다.
		const before = readFileSync(index);
		repo.stage();
		staged = readFileSync(index);
		writeFileSync(index, before);
		writeFileSync(lock, staged, { flag: 'wx' });
		setTimeout(() => renameSync(lock, index), 700);
	});
	expect(result.problem).not.toBeNull();
	expect(readFileSync(index)).toEqual(staged);
	expect(existsSync(repo.journal)).toBe(true);
	expect((await repo.recover()).problem).toBe('journal');
	git('update-index', '--force-remove', 'draft.txt');
	expect((await repo.recover()).problem).toBeNull();
	expectSaved(repo, git('rev-parse', 'HEAD'));
});

it('기록을 거두기 전에 잠금을 기다리는 동안 바뀐 파일도 잠금 안에서 다시 판정한다', async () => {
	const repo = fixture();
	const { git, file, seed, lock } = repo;
	const result = await repo.save(async (step) => {
		if (step !== 'recorded') return;
		// 외부 편집 하나로 저장이 취소로 들어가고, 읽을 수 없는 이름은 잠금을 기다리는 동안 생긴다.
		writeFileSync(file('other.txt'), '외부 편집');
		writeFileSync(lock, '', { flag: 'wx' });
		setTimeout(() => {
			git('init', '-q', 'nested');
			unlinkSync(lock);
		}, 700);
	});
	expect(result).toMatchObject({ head: seed, problem: 'conflict' });
	expect(existsSync(repo.journal)).toBe(true);
	expect(readFileSync(file('other.txt'), 'utf8')).toBe('외부 편집');
});

it('풀리지 않는 잠금은 2초 안팎에서 포기하고, 이미 오래된 잠금은 기다리지 않으며 어느 쪽도 지우지 않는다', async () => {
	const repo = fixture();
	const site = await bindCheckout(repo.target);
	const refusedAfter = async () => {
		const from = performance.now();
		await expect(withIndexLock(site, async () => 'run')).rejects.toMatchObject({ code: 'EEXIST' });
		return performance.now() - from;
	};
	writeFileSync(repo.lock, '다른 작업');
	expect(await refusedAfter()).toBeGreaterThan(1500);
	utimesSync(repo.lock, new Date(), new Date(Date.now() - 60_000));
	expect(await refusedAfter()).toBeLessThan(1500);
	// 시계가 어긋나 나이를 알 수 없는 잠금도 끝없이 기다리지 않는다.
	utimesSync(repo.lock, new Date(), new Date(Date.now() + 3_600_000));
	expect(await refusedAfter()).toBeGreaterThan(1500);
	expect(readFileSync(repo.lock, 'utf8')).toBe('다른 작업');
	unlinkSync(repo.lock);
	expect(await withIndexLock(site, async (held) => held())).toBe(true);
});
