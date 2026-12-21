/** 실제 Git의 무시 규칙과 작업 폴더를 쓰기 단계마다 바꿔 본다. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { openWriteTransaction, type WriteProgress } from '../../src/slices/content-landing/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

const rules = 'notes.local\nnode_modules/\n';
const deck = 'decks/book/deck.json';

async function setup(extra: Record<string, string> = {}, format = 'sha1') {
	const { dir, cleanup } = await tempDir('hub-write-folders-');
	onTestFinished(cleanup);
	const root = join(dir, 'live');
	const file = (name: string) => join(root, name);
	const read = (name: string) => readFileSync(file(name), 'utf8');
	const put = (name: string, text: string) => {
		mkdirSync(dirname(file(name)), { recursive: true });
		writeFileSync(file(name), text);
	};
	for (const [name, bytes] of Object.entries({ '.gitignore': rules, [deck]: 'old', ...extra })) put(name, bytes);
	const git = gitIn(root);
	await git('init', '-q', '--template=', '--object-format=' + format, '-b', 'main');
	await git('add', '-f', '-A');
	await git('commit', '-qm', 'seed');
	const head = async () => (await git('rev-parse', 'HEAD')).trim();
	const expected = await head();
	const index = () => readFileSync(file('.git/index'));
	const journal = file('.git/hub-write.json');
	const open = (progress?: WriteProgress) => openWriteTransaction({ root, commonDir: file('.git'), branch: 'main' }, progress);
	const recover = async () => inWriteQueue((await open()).recover);
	// 실제 인덱스와 파일에 닿지 않고 자손 커밋을 고정한다.
	const proposal = async (edit: Record<string, string | null>) => {
		const tx = await open();
		let commit = '';
		const changes = Object.entries(edit).map(([path, value]) => ({ path, bytes: value === null ? null : Buffer.from(value) }));
		const result = await inWriteQueue(() => tx.save({
			expected, changes, message: 'experiment', validate: async oid => { commit = oid; return false; }
		}));
		expect(result.problem).toBe('invalid');
		expect(commit).not.toBe('');
		return async (progress?: WriteProgress) => {
			const writer = await open(progress);
			return inWriteQueue(() => writer.apply({ expected, commit }));
		};
	};
	return { root, file, read, put, git, head, expected, index, journal, recover, proposal };
}

it.each<{ name: string; seed: Record<string, string>; edit: Record<string, string | null> }>([
	{ name: '루트 규칙 삭제', seed: {}, edit: { '.gitignore': null } },
	{ name: '하위 규칙의 예외', seed: {}, edit: { 'decks/.gitignore': '!book/notes.local\n' } },
	{ name: '하위 규칙 삭제', seed: { '.gitignore': '', 'decks/.gitignore': 'notes.local\n' }, edit: { 'decks/.gitignore': null } },
	{ name: '규칙 두 개의 교체 사이', seed: {}, edit: { '.gitignore': '', 'decks/.gitignore': 'notes.local\n' } }
])('$name 때 무시된 파일이 드러나면 기록도 쓰지 않는다', async ({ seed, edit }) => {
	const f = await setup(seed);
	const apply = await f.proposal({ ...edit, [deck]: 'next' });
	f.put('decks/book/notes.local', 'mine');
	const index = f.index();
	const steps: string[] = [];
	expect(await apply(async step => { steps.push(step); })).toMatchObject({ problem: 'conflict', head: f.expected });
	expect(steps).toEqual(['candidate']);
	expect(await f.head()).toBe(f.expected);
	expect(f.read('decks/book/notes.local')).toBe('mine');
	expect(f.read(deck)).toBe('old');
	expect(f.index()).toEqual(index);
	expect(existsSync(f.journal)).toBe(false);
	expect(await f.git('status', '--porcelain')).toBe('');
});

it('정보 폴더·로컬 하위 규칙·특수 이름과 디렉터리 무시를 Git으로 판정해 안전한 변경은 반영한다', async () => {
	const f = await setup({ '.gitignore': rules + 'private/.gitignore\n*.txt\n', 'decks/.gitignore': 'other\n' }, 'sha256');
	const apply = await f.proposal({
		'.gitignore': 'private/.gitignore\nnode_modules/\n*.txt\n', 'decks/.gitignore': null, [deck]: 'next'
	});
	f.put('.git/info/exclude', '/notes.local\n');
	f.put('notes.local', 'info');
	f.put('.git/excluded', 'per-repository\n');
	await f.git('config', 'core.excludesFile', '.git/excluded');
	f.put('per-repository', 'ignored');
	f.put('private/.gitignore', 'notes.local\n');
	f.put('private/notes.local', 'nested');
	f.put(':(glob)name\n한글.txt', 'colon');
	f.put('node_modules/pkg/.gitignore', 'ignored\n');
	f.put('node_modules/pkg/config', 'installed');
	expect((await apply()).problem).toBeNull();
	expect(f.read(deck)).toBe('next');
	expect(f.read('private/notes.local')).toBe('nested');
	expect(f.read('notes.local')).toBe('info');
	expect(await f.git('status', '--porcelain')).toBe('');
});

it.each(['recorded', 'moved'])('%s 뒤에 생긴 로컬 파일도 복구가 건드리지 않는다', async step => {
	const f = await setup();
	const apply = await f.proposal({ '.gitignore': 'node_modules/\n', [deck]: 'next' });
	const index = f.index();
	const result = await apply(async phase => { if (phase === step) f.put('notes.local', 'late'); });
	expect(result.problem).toBe(step === 'recorded' ? 'conflict' : 'journal');
	expect(await f.head()).toBe(result.head);
	expect(result.head === f.expected).toBe(step === 'recorded');
	const record = readFileSync(f.journal);
	if (step === 'moved') {
		expect((await f.recover()).problem).toBe('journal');
		expect(readFileSync(f.journal)).toEqual(record);
	}
	expect(f.index()).toEqual(index);
	expect(f.read('.gitignore')).toBe(rules);
	expect(f.read(deck)).toBe('old');
	expect(f.read('notes.local')).toBe('late');
	renameSync(f.file('notes.local'), join(dirname(f.root), 'note'));
	expect((await f.recover()).problem).toBeNull();
	expect(existsSync(f.journal)).toBe(false);
	expect(f.read(deck)).toBe(step === 'recorded' ? 'old' : 'next');
	expect(await f.git('status', '--porcelain')).toBe('');
});
