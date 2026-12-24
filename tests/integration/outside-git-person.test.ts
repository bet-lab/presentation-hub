/** 끊긴 반영의 후보를 다시 빌드할지는 사람을 기다리는 상태인지로 정한다. 그 판정이 읽기만 하며 실제 복구의 결과와 맞는지 상태마다 확인한다. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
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
	return { root, file, git, target, stage, index: file('.git/index'), journal: file('.git/hub-write.json') };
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
	['다음 파일을 꺼내고 새 파일을 놓기 전에 끊긴 저장', 'file', ({ file }) => renameSync(file('a.txt'), file('.git/hub-restore/old-1')), false],
	['파일을 바꾸다 끊긴 뒤의 스테이징', 'file', ({ stage }) => stage(), true]
];

it.each(states)('%s에서 사람을 기다린다고 본 것과 실제 복구의 결과가 같다', async (_, at, edit, person) => {
	const repo = fixture();
	if (at) await interrupt(repo, at);
	edit(repo);
	const look = () => [repo.git('status', '--porcelain'), existsSync(repo.index) && readFileSync(repo.index), existsSync(repo.journal)];
	const before = look();
	const tx = await openWriteTransaction(repo.target);
	expect(await inWriteQueue(tx.awaitsPerson)).toBe(person);
	expect(look()).toEqual(before);
	const { problem } = await inWriteQueue(tx.recover);
	expect(problem === null).toBe(!person);
	// 사람을 기다리는 상태는 복구를 불러도 그대로 남는다.
	expect(await inWriteQueue(tx.awaitsPerson)).toBe(person);
	if (person) expect(look()).toEqual(before);
	else expect([repo.git('status', '--porcelain'), existsSync(repo.journal)]).toEqual(['', false]);
});

it('파일을 바꾸다 끊긴 저장은 사람이 풀 것이 더 있어도 먼저 되돌린 뒤에 기다린다', async () => {
	const repo = fixture();
	await interrupt(repo, 'file');
	mkdirSync(repo.file('decks/old/notes'));
	const tx = await openWriteTransaction(repo.target);
	expect(await inWriteQueue(tx.awaitsPerson)).toBe(false);
	expect((await inWriteQueue(tx.recover)).problem).toBe('journal');
	expect(existsSync(repo.file('.git/hub-restore'))).toBe(false);
	expect(await inWriteQueue(tx.awaitsPerson)).toBe(true);
});
