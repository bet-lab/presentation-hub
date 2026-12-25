/** 실제 Git의 무시 규칙과 작업 폴더를 쓰기 단계마다 바꿔 본다. */
import { existsSync, mkdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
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
	if (step === 'recorded') {
		// 브랜치가 그대로이고 자신의 기록임을 확인한 호출만 그 기록을 회수한다.
		expect(existsSync(f.journal)).toBe(false);
	} else {
		const record = readFileSync(f.journal);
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

it.each(['file', 'index'])('%s 직후 중단돼도 삭제한 덱의 기록에서 빈 폴더만 찾아 정리한다', async stop => {
	const nested = 'decks/book/requests/sub/one.json';
	const f = await setup({ [nested]: 'request', 'decks/other/deck.json': 'other' });
	const apply = await f.proposal({ [deck]: null, [nested]: null });
	mkdirSync(f.file('decks/empty'));
	f.put('decks/other/notes.local', 'mine');
	await expect(apply(async (phase, path) => {
		if (phase !== stop || (stop === 'file' && path !== nested)) return;
		expect(existsSync(f.file(deck))).toBe(false);
		expect(existsSync(f.file(nested))).toBe(false);
		throw new Error('중단');
	})).rejects.toThrow('중단');
	expect(existsSync(f.journal)).toBe(true);
	if (stop === 'file') {
		// 교체 묶음 안의 예외는 두 원문을 함께 복원한다. 다음 복구가 삭제를 다시 마친다.
		expect(f.read(deck)).toBe('old');
		expect(f.read(nested)).toBe('request');
	} else {
		expect(existsSync(f.file(deck))).toBe(false);
		expect(existsSync(f.file(nested))).toBe(false);
	}
	expect(existsSync(f.file(dirname(deck)))).toBe(true);
	const end = await f.head();
	expect(end).not.toBe(f.expected);
	expect(await f.recover()).toEqual({ head: end, problem: null, paths: [deck, nested] });
	expect(existsSync(f.file(dirname(deck)))).toBe(false);
	expect(existsSync(f.file('decks/empty'))).toBe(true);
	expect(f.read('decks/other/deck.json')).toBe('other');
	expect(f.read('decks/other/notes.local')).toBe('mine');
	expect(existsSync(f.journal)).toBe(false);
	expect((await f.recover()).problem).toBeNull();
	expect(await f.git('status', '--porcelain')).toBe('');
});

it.each(['무시된 파일', '별도 폴더', '무시된 링크', '미추적 파일'])('사라질 덱 안의 %s 때문에 반영을 멈춰도 기존 파일을 보존한다', async kind => {
	const f = await setup();
	const apply = await f.proposal({ [deck]: null });
	const local = 'decks/book/' + (kind === '미추적 파일' ? 'external' : 'notes.local');
	if (kind === '별도 폴더') mkdirSync(f.file(local));
	else if (kind === '무시된 링크') symlinkSync(f.file('.gitignore'), f.file(local));
	else f.put(local, 'mine');
	const index = f.index();
	expect((await apply()).problem).toBe(kind === '미추적 파일' ? 'external' : 'conflict');
	expect(await f.head()).toBe(f.expected);
	expect(f.index()).toEqual(index);
	expect(f.read(deck)).toBe('old');
	expect(existsSync(f.journal)).toBe(false);
	expect(existsSync(f.file(local))).toBe(true);
	if (kind === '무시된 링크') expect(readlinkSync(f.file(local))).toBe(f.file('.gitignore'));
	else if (kind !== '별도 폴더') expect(f.read(local)).toBe('mine');
});

it.each(['시작 전', 'file', 'index'])('Finder 파일은 %s 생겨도 사라지는 덱 폴더와 함께 지운다', async when => {
	const nested = 'decks/book/notes/one.txt';
	const finder = ['decks/book/.DS_Store', 'decks/book/notes/.DS_Store'];
	const f = await setup({ '.gitignore': rules + '.DS_Store\n', [nested]: 'note', 'decks/other/deck.json': 'other' });
	const apply = await f.proposal({ [deck]: null, [nested]: null });
	const open = () => { for (const name of [...finder, 'decks/other/.DS_Store']) f.put(name, 'Finder'); };
	if (when === '시작 전') open();
	const result = await apply(async step => { if (step === when) open(); });
	expect(result).toMatchObject({ problem: null, paths: [deck, nested] });
	expect(existsSync(f.file('decks/book'))).toBe(false);
	expect(f.read('decks/other/.DS_Store')).toBe('Finder');
	expect(existsSync(f.journal)).toBe(false);
	expect(await f.git('status', '--porcelain')).toBe('');
});

it.each(['폴더', '링크'])('이름만 .DS_Store인 %s는 Finder 파일로 보지 않는다', async kind => {
	const f = await setup({ '.gitignore': rules + '.DS_Store\n' });
	const apply = await f.proposal({ [deck]: null });
	const local = f.file('decks/book/.DS_Store');
	if (kind === '폴더') mkdirSync(local);
	else symlinkSync(f.file('.gitignore'), local);
	expect((await apply()).problem).toBe('conflict');
	expect(await f.head()).toBe(f.expected);
	expect(f.read(deck)).toBe('old');
	expect(existsSync(local)).toBe(true);
	expect(existsSync(f.journal)).toBe(false);
});

it('풀어 적은 한글 이름의 파일과 폴더도 커밋한 것으로 알아보고 덱 폴더와 함께 지운다', async () => {
	const name = 'decks/book/첨부/설명.txt'.normalize('NFD');
	const f = await setup({ [name]: 'note' });
	const files = (await f.git('ls-tree', '-r', '-z', '--name-only', 'HEAD', 'decks/book')).split('\0').filter(Boolean);
	const apply = await f.proposal(Object.fromEntries(files.map((file) => [file, null])));
	expect(await apply()).toMatchObject({ problem: null });
	expect(existsSync(f.file('decks/book'))).toBe(false);
	expect(await f.git('status', '--porcelain')).toBe('');
});

// macOS의 파일 시스템은 두 이름을 한 파일로 본다.
it.skipIf(process.platform === 'darwin')('글자가 같은 다른 이름의 로컬 파일은 커밋한 파일로 보지 않는다', async () => {
	const name = 'decks/book/메모.local'.normalize('NFC');
	const f = await setup({ '.gitignore': '*.local\n', [name]: 'note' });
	const apply = await f.proposal({ [deck]: null, [name]: null });
	f.put(name.normalize('NFD'), 'mine');
	expect((await apply()).problem).toBe('conflict');
	expect(await f.head()).toBe(f.expected);
	expect(f.read(name)).toBe('note');
	expect(f.read(name.normalize('NFD'))).toBe('mine');
});

it('덱 파일 삭제 직후 생긴 로컬 파일을 인덱스 교체 전에 확인하고 기록을 보존한다', async () => {
	const f = await setup();
	const apply = await f.proposal({ [deck]: null });
	const note = 'decks/book/notes.local';
	const index = f.index();
	const result = await apply(async step => {
		if (step === 'file') f.put(note, 'late');
	});
	expect(result.problem).toBe('conflict');
	expect(f.index()).toEqual(index);
	const record = readFileSync(f.journal);
	expect((await f.recover()).problem).toBe('journal');
	expect(f.read(note)).toBe('late');
	expect(readFileSync(f.journal)).toEqual(record);
	expect(f.index()).toEqual(index);
	renameSync(f.file(note), join(dirname(f.root), 'saved'));
	expect(await f.recover()).toEqual({ problem: null, head: result.head, paths: [deck] });
	expect(existsSync(f.file(dirname(deck)))).toBe(false);
	expect(await f.git('status', '--porcelain')).toBe('');
});

it('삭제 뒤 바뀐 상위 링크를 따라가지 않고 다시 연결해도 기록 밖 수정이 남으면 정리하지 않는다', async () => {
	const f = await setup({ 'other.txt': 'old' });
	const apply = await f.proposal({ [deck]: null });
	const original = join(dirname(f.root), 'original');
	const outside = join(dirname(f.root), 'outside');
	mkdirSync(join(outside, 'book'), { recursive: true });
	const outcome = await apply(async step => {
		if (step === 'file') {
			renameSync(f.file('decks'), original);
			symlinkSync(outside, f.file('decks'));
		}
	});
	expect(outcome.problem).not.toBeNull();
	const record = readFileSync(f.journal);
	const index = f.index();
	expect((await f.recover()).problem).toBe('journal');
	expect(readlinkSync(f.file('decks'))).toBe(outside);
	expect(existsSync(join(outside, 'book'))).toBe(true);
	renameSync(f.file('decks'), join(dirname(f.root), 'link'));
	renameSync(original, f.file('decks'));
	f.put('other.txt', 'external');
	expect((await f.recover()).problem).toBe('journal');
	expect(f.read('other.txt')).toBe('external');
	expect(existsSync(f.file(dirname(deck)))).toBe(true);
	expect(readFileSync(f.journal)).toEqual(record);
	expect(f.index()).toEqual(index);
	f.put('other.txt', 'old');
	expect((await f.recover()).problem).toBeNull();
	expect(existsSync(f.file(dirname(deck)))).toBe(false);
	expect(existsSync(join(outside, 'book'))).toBe(true);
});
