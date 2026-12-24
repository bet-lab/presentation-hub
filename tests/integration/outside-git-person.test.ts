/** 끊긴 반영의 후보는 prepareRecovery가 막지 않을 때만 다시 빌드한다. 그 판정이 실제 복구의 결과와 맞는지, 바꾸던 파일의 되돌리기 말고는 아무것도 고치지 않는지 상태마다 확인한다. */
import { execFileSync } from 'node:child_process';
import { tracingChannel } from 'node:diagnostics_channel';
import {
	chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync,
	writeFileSync
} from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { openWriteTransaction, type WriteProgress } from '../../src/slices/content-landing/index.server.ts';

const env = {
	PATH: process.env.PATH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
	GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
	GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid'
};

function fixture() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ph-outside-person-')));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const file = (path: string) => join(root, path);
	const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).replace(/\n$/, '');
	git('init', '-q', '-b', 'main');
	mkdirSync(file('decks/old'), { recursive: true });
	for (const path of ['a.txt', 'b.txt', 'other.txt', 'decks/old/deck.json']) writeFileSync(file(path), 'seed');
	writeFileSync(file('.gitignore'), 'secret\n');
	git('add', '--all');
	git('commit', '-qm', 'seed');
	const target = { root, commonDir: file('.git'), gitDir: file('.git'), branch: 'main' };
	const stage = () => git('update-index', '--add', '--cacheinfo', '100644', git('rev-parse', 'HEAD:other.txt'), 'draft.txt');
	/** 편집기처럼 새 파일을 만들어 이름을 바꿔 놓는다. */
	const swap = (path: string, text: string) => {
		writeFileSync(file(path + '.swap'), text);
		renameSync(file(path + '.swap'), file(path));
	};
	return { root, file, git, target, stage, swap, index: file('.git/index'), journal: file('.git/hub-write.json'), taken: file('.git/hub-restore') };
}
type Repo = ReturnType<typeof fixture>;

/** 파일 둘을 고치고 숨김 규칙과 덱 하나를 지우는 저장을 정한 단계에서 끊는다. */
async function interrupt({ file, git, target }: Repo, at: 'moved' | 'file') {
	const hook = file('.git/hooks/pre-commit');
	const stop: WriteProgress = async (step) => {
		if (step !== at) return;
		if (at === 'moved') throw new Error('끊김');
		// 파일을 바꾸다 쓰기 권한을 잃으면 되돌리지도 못해 원문 묶음이 남는다. 관리하지 않는 리포에 훅이 생기면 허가를 다시 받아야 한다.
		mkdirSync(dirname(hook), { recursive: true });
		writeFileSync(hook, '');
	};
	const tx = await openWriteTransaction(target, stop);
	const next = Buffer.from('next');
	await expect(inWriteQueue(() => tx.save({
		expected: git('rev-parse', 'HEAD'), message: '저장', changes: [
			{ path: 'a.txt', bytes: next }, { path: 'b.txt', bytes: next },
			{ path: '.gitignore', bytes: Buffer.from('') }, { path: 'decks/old/deck.json', bytes: null }
		]
	}))).rejects.toThrow();
	rmSync(hook, { force: true });
	expect(existsSync(file('.git/hub-restore'))).toBe(at === 'file');
}

/** 다음에 바꿀 파일을 원문 묶음으로 옮기고 새 파일을 놓기 전에 끊긴 모습이다. */
const takeNext = ({ file, taken }: Repo) => renameSync(file('a.txt'), join(taken, 'old-1'));

/** 상태를 만들고, 그 상태에서 사람을 기다리는지 적는다. */
const states: [name: string, at: 'moved' | 'file' | null, edit: (repo: Repo) => unknown, person: boolean][] = [
	['기록도 변경도 없는 라이브', null, () => undefined, false],
	['기록 없는 외부 편집', null, ({ file }) => writeFileSync(file('a.txt'), '외부 편집'), true],
	['기록 없는 스테이징', null, ({ stage }) => stage(), true],
	['브랜치만 옮긴 저장', 'moved', () => undefined, false],
	['그 뒤 인덱스가 사라진 저장', 'moved', ({ index }) => unlinkSync(index), false],
	['그 뒤에 들어온 스테이징', 'moved', ({ stage }) => stage(), true],
	['그 뒤에 저장할 파일을 고친 외부 편집', 'moved', ({ file }) => writeFileSync(file('a.txt'), '외부 편집'), true],
	['그 뒤에 다른 파일을 고친 외부 편집', 'moved', ({ file }) => writeFileSync(file('other.txt'), '외부 편집'), true],
	['그 뒤에 생긴 읽을 수 없는 폴더', 'moved', ({ git }) => git('init', '-q', 'nested'), true],
	['그 뒤에 손상된 기록', 'moved', ({ journal }) => writeFileSync(journal, '{'), true],
	['숨김 규칙이 바뀌면 드러날 파일', 'moved', ({ file }) => writeFileSync(file('secret'), '비공개'), true],
	['지울 덱 폴더에 새로 생긴 폴더', 'moved', ({ file }) => mkdirSync(file('decks/old/notes')), true],
	['파일을 바꾸다 끊긴 저장', 'file', () => undefined, false],
	['다음 파일을 꺼내고 새 파일을 놓기 전에 끊긴 저장', 'file', takeNext, false],
	['파일을 바꾸다 끊긴 뒤의 스테이징', 'file', ({ stage }) => stage(), true],
	['바꾼 파일을 새 파일로 바꿔 놓은 외부 편집', 'file', ({ swap }) => swap('.gitignore', '외부 편집\n'), true],
	['바꾼 파일을 제자리에서 고친 외부 편집', 'file', ({ file }) => writeFileSync(file('.gitignore'), '외부 편집\n'), true],
	['꺼낸 파일의 자리에 새로 쓴 외부 편집', 'file', (repo) => {
		takeNext(repo);
		writeFileSync(repo.file('a.txt'), '외부 편집');
	}, true],
	['아직 바꾸지 않은 파일을 고친 외부 편집', 'file', ({ file }) => writeFileSync(file('b.txt'), '외부 편집'), true],
	['외부 편집을 치워 자리를 비운 저장', 'file', ({ file }) => unlinkSync(file('.gitignore')), false],
	['외부 편집을 새 커밋의 파일로 되돌린 저장', 'file', ({ swap, git }) => {
		swap('.gitignore', '외부 편집\n');
		git('restore', '--source=HEAD', '--worktree', '--', '.gitignore');
	}, false],
	['꺼낸 파일의 자리를 새 커밋의 파일로 채운 저장', 'file', (repo) => {
		takeNext(repo);
		repo.git('restore', '--source=HEAD', '--worktree', '--', 'a.txt');
	}, false],
	['작업 폴더와 인덱스를 모두 새 커밋으로 되돌린 저장', 'file', (repo) => {
		takeNext(repo);
		repo.git('reset', '-q', '--hard', 'HEAD');
	}, false],
	['파일 하나만 인덱스까지 되돌려 두 커밋이 섞인 스테이징', 'file', ({ swap, git }) => {
		swap('.gitignore', '외부 편집\n');
		git('checkout', '-q', 'HEAD', '--', '.gitignore');
	}, true]
];

it.each(states)('%s에서 사람을 기다린다고 본 것과 실제 복구의 결과가 같다', async (_, at, edit, person) => {
	const repo = fixture();
	if (at) await interrupt(repo, at);
	edit(repo);
	/** 작업 파일은 원문까지 본다. 원문 묶음에 남은 이름도 함께 본다. */
	const look = () => [
		repo.git('status', '--porcelain'), repo.git('diff', 'HEAD'), existsSync(repo.index) && readFileSync(repo.index),
		existsSync(repo.journal), existsSync(repo.taken) && readdirSync(repo.taken)
	];
	const before = look();
	const tx = await openWriteTransaction(repo.target);
	const waiting = person ? 'person' : null;
	expect(await inWriteQueue(tx.prepareRecovery)).toBe(waiting);
	// 파일을 바꾸다 끊겼으면 되돌리기는 여기서 마친다. 사람을 기다리는 상태에서는 그것도 하지 않는다.
	if (person || at !== 'file') expect(look()).toEqual(before);
	else expect([existsSync(repo.taken), existsSync(repo.journal)]).toEqual([false, true]);
	const { problem } = await inWriteQueue(tx.recover);
	expect(problem === null).toBe(!person);
	// 사람을 기다리는 상태는 복구를 불러도 그대로 남는다.
	expect(await inWriteQueue(tx.prepareRecovery)).toBe(waiting);
	if (person) expect(look()).toEqual(before);
	else expect([repo.git('status', '--porcelain'), existsSync(repo.journal), existsSync(repo.taken)]).toEqual(['', false, false]);
});

/** 꺼낸 원문을 지워도 되는 것은 그 원문이 앞 커밋에 있고 그 자리에 HEAD의 파일이 있을 때뿐이다. 하나라도 다르면 사람에게 맡긴다. */
it.each<[name: string, taken: string, mode: number, here: string]>([
	['그 자리에 앞 커밋의 원문을 다시 썼으면', 'seed', 0o644, 'seed'],
	['꺼낸 원문이 어느 커밋에도 없으면', '외부 편집', 0o644, 'next'],
	['꺼낸 원문의 실행 권한이 앞 커밋과 다르면', 'seed', 0o755, 'next']
])('다음 파일을 꺼낸 채 끊긴 저장에서 %s 둘 다 남기고, 자리를 비우면 꺼낸 원문을 되돌린다', async (_, text, mode, here) => {
	const repo = fixture();
	await interrupt(repo, 'file');
	const [path, taken] = [repo.file('a.txt'), join(repo.taken, 'old-1')];
	writeFileSync(path, text);
	chmodSync(path, mode);
	takeNext(repo);
	writeFileSync(path, here);
	const look = () => [path, taken].map((file) => [readFileSync(file, 'utf8'), lstatSync(file).mode & 0o777]);
	const before = look();
	const tx = await openWriteTransaction(repo.target);
	for (let turn = 0; turn < 2; turn++) {
		expect(await inWriteQueue(tx.prepareRecovery)).toBe('person');
		expect((await inWriteQueue(tx.recover)).problem).toBe('journal');
		expect(look()).toEqual(before);
	}
	unlinkSync(path);
	// 되돌린 파일이 앞 커밋의 것이면 저장을 잇는다. 아니면 되돌린 채로 사람을 기다린다.
	const ours = text === 'seed' && mode === 0o644;
	expect(await inWriteQueue(tx.prepareRecovery)).toBe(ours ? null : 'person');
	expect([readFileSync(path, 'utf8'), lstatSync(path).mode & 0o777, existsSync(repo.taken)]).toEqual([text, mode, false]);
	expect((await inWriteQueue(tx.recover)).problem).toBe(ours ? null : 'journal');
	expect(readFileSync(path, 'utf8')).toBe(ours ? 'next' : text);
});

it('파일을 바꾸다 끊긴 저장은 사람이 풀 것이 더 있어도 먼저 되돌린 뒤에 기다린다', async () => {
	const repo = fixture();
	await interrupt(repo, 'file');
	mkdirSync(repo.file('decks/old/notes'));
	const tx = await openWriteTransaction(repo.target);
	expect(await inWriteQueue(tx.prepareRecovery)).toBe('person');
	expect([existsSync(repo.taken), readFileSync(repo.file('.gitignore'), 'utf8')]).toEqual([false, 'secret\n']);
	expect((await inWriteQueue(tx.recover)).problem).toBe('journal');
	expect(await inWriteQueue(tx.prepareRecovery)).toBe('person');
	rmSync(repo.file('decks/old/notes'), { recursive: true });
	expect(await inWriteQueue(tx.prepareRecovery)).toBeNull();
	expect((await inWriteQueue(tx.recover)).problem).toBeNull();
	expect([repo.git('status', '--porcelain'), readFileSync(repo.file('.gitignore'), 'utf8')]).toEqual(['', '']);
});

it('되돌려도 되는지 보는 사이에 다른 Git이 인덱스를 쓰면 되돌리지 않고 곧 다시 시도하게 한다', async () => {
	const repo = fixture();
	await interrupt(repo, 'file');
	const tx = await openWriteTransaction(repo.target);
	const trace = tracingChannel<{ options: { args: string[] } }>('child_process.spawn');
	const other = {
		start({ options }: { options: { args: string[] } }) {
			if (!options.args.includes('--others')) return;
			trace.unsubscribe(other);
			repo.git('update-index', '--assume-unchanged', 'other.txt');
		}
	};
	trace.subscribe(other);
	onTestFinished(() => { trace.unsubscribe(other); });
	const names = readdirSync(repo.taken);
	expect(await inWriteQueue(tx.prepareRecovery)).toBe('retry');
	expect(repo.git('ls-files', '-v', 'other.txt')).toBe('h other.txt');
	expect([readdirSync(repo.taken), existsSync(repo.journal), readFileSync(repo.file('.gitignore'), 'utf8')]).toEqual([names, true, '']);
	expect(await inWriteQueue(tx.prepareRecovery)).toBeNull();
	expect([existsSync(repo.taken), readFileSync(repo.file('.gitignore'), 'utf8')]).toEqual([false, 'secret\n']);
	expect((await inWriteQueue(tx.recover)).problem).toBeNull();
	expect([repo.git('status', '--porcelain'), readFileSync(repo.file('.gitignore'), 'utf8')]).toEqual(['', '']);
});
