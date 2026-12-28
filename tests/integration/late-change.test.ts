/** 저장과 복구가 여러 확인을 함께 읽는 동안 바뀐 것도 앞 단계가 모두 끝난 뒤의 대조가 찾는다. */
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { bindCheckout, readHead } from '../../src/slices/content-landing/checkout.server.ts';
import { readLibraryFiles } from '../../src/slices/content-landing/committed-files.server.ts';
import { openWriteTransaction } from '../../src/slices/content-landing/index.server.ts';
import { treeOf } from '../../src/slices/content-landing/objects.server.ts';
import { compareLive } from '../../src/slices/content-landing/worktree.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

/** edit은 쓰기 자격을 다시 본 뒤에, stored는 앞 커밋의 원문을 확인한 뒤에 끼워 넣을 일이다. 한 번만 한다. denied는 거둔 쓰기 자격이다. */
const late = vi.hoisted(() => ({ edit: null as (() => void) | null, stored: null as (() => void) | null, denied: false }));
vi.mock(import('../../src/slices/content-landing/writer-guard.server.ts'), async (original) => {
	const actual = await original();
	return {
		...actual,
		recheckWriter: async (site) => {
			await actual.recheckWriter(site);
			if (late.denied) throw new Error('쓰기 자격을 거뒀습니다.');
			const { edit } = late;
			late.edit = null;
			if (!edit) return;
			// 함께 시작한 대조가 이 확인을 기다리지 않으면 그사이에 끝난다.
			await new Promise((resolve) => setTimeout(resolve, 300));
			edit();
		}
	};
});
vi.mock(import('../../src/slices/content-landing/objects.server.ts'), async (original) => {
	const actual = await original();
	return {
		...actual,
		intact: async (...args) => {
			const whole = await actual.intact(...args);
			const { stored } = late;
			late.stored = null;
			if (!stored) return whole;
			await new Promise((resolve) => setTimeout(resolve, 300));
			stored();
			return whole;
		}
	};
});
afterEach(() => { Object.assign(late, { edit: null, stored: null, denied: false }); });

const files = ['decks/a/deck.json', 'decks/b/deck.json', 'notes.txt'];

/** 앞선 대조가 파일을 모두 기억한 저장소다. 처음 step에 이르면 다음 자격 확인 뒤에 edit을 끼워 넣는다. */
async function setup(step?: string, edit?: (at: (name: string) => string) => void) {
	const { dir, cleanup } = await tempDir('hub-late-');
	onTestFinished(cleanup);
	const root = join(dir, 'live');
	const at = (name: string) => join(root, name);
	for (const name of files) {
		fs.mkdirSync(dirname(at(name)), { recursive: true });
		fs.writeFileSync(at(name), 'seed ' + name);
		fs.utimesSync(at(name), 1, 1);
	}
	const git = gitIn(root);
	await git('init', '-q', '--template=', '-b', 'main');
	await git('config', 'maintenance.auto', 'false');
	await git('add', '-Af');
	await git('commit', '-qm', 'seed');
	const target = { root, commonDir: at('.git'), branch: 'main' };
	let waiting = edit;
	const tx = await openWriteTransaction(target, async (now) => {
		if (now !== step || !waiting) return;
		const act = waiting;
		waiting = undefined;
		late.edit = () => act(at);
	});
	const site = await bindCheckout(target);
	expect((await inWriteQueue(() => tx.recover())).problem).toBeNull();
	return { at, git, tx, site, head: await readHead(site) };
}

const edits: [string, string, (at: (name: string) => string) => void][] = [
	['고친 파일', 'notes.txt', (at) => fs.writeFileSync(at('notes.txt'), '밖에서 고친 글')],
	['지운 파일', 'notes.txt', (at) => fs.unlinkSync(at('notes.txt'))],
	['새 파일', 'decks/a/new.txt', (at) => fs.writeFileSync(at('decks/a/new.txt'), '밖에서 만든 글')]
];

it.each(edits)('쓰기를 시작하는 확인은 쓰기 자격을 보는 동안 바뀐 것도 찾는다. %s', async (_, path, edit) => {
	const { at, tx } = await setup();
	late.edit = () => edit(at);
	expect(await inWriteQueue(() => tx.recover())).toMatchObject({ problem: 'external', paths: [path] });
	expect(late.edit).toBeNull();
});

it.each([false, true])('함께 시작한 확인이 끝날 때까지 새로 생긴 파일도 찾는다. 모두 다시 읽기 %s', async (all) => {
	const { at, site, head } = await setup();
	const tree = await treeOf(site, head);
	const alongside = new Promise((resolve) => setTimeout(resolve, 300)).then(() => fs.writeFileSync(at('decks/a/new.txt'), '새 글'));
	expect((await compareLive(site, tree, tree, { all, alongside }))?.different.map(({ text }) => text)).toEqual(['decks/a/new.txt']);
});

it('파일을 바꾼 뒤 마지막 확인을 하는 동안 새 파일이 생기면 버리기를 되돌려 고치던 글을 지킨다', async () => {
	const { at, tx, head } = await setup('file', (path) => fs.writeFileSync(path('decks/a/new.txt'), '새 글'));
	fs.writeFileSync(at('notes.txt'), '고치던 글');
	const { changes } = await tx.inspect();
	const dropped = await inWriteQueue(() => tx.resolveExternal({ action: 'discard', expected: head.text, changes, message: '' }));
	expect(dropped.problem).toBe('conflict');
	expect(late.edit).toBeNull();
	expect(fs.readFileSync(at('notes.txt'), 'utf8')).toBe('고치던 글');
	expect(fs.readFileSync(at('decks/a/new.txt'), 'utf8')).toBe('새 글');
});

it('파일을 바꾼 뒤 쓰기 자격을 다시 보는 동안 브랜치가 다른 커밋으로 옮겨져도 버리기를 되돌려 고치던 글을 지킨다', async () => {
	let other = '';
	const { at, git, tx, head } = await setup('file', (path) => fs.writeFileSync(path('.git/refs/heads/main'), other + '\n'));
	other = (await git('commit-tree', 'HEAD^{tree}', '-m', 'other')).trim();
	fs.writeFileSync(at('notes.txt'), '고치던 글');
	const { changes } = await tx.inspect();
	const dropped = await inWriteQueue(() => tx.resolveExternal({ action: 'discard', expected: head.text, changes, message: '' }));
	expect(late.edit).toBeNull();
	expect((await git('rev-parse', 'HEAD')).trim()).toBe(other);
	expect(dropped.problem).toBe('conflict');
	expect(fs.readFileSync(at('notes.txt'), 'utf8')).toBe('고치던 글');
});

it('인덱스를 바꾼 뒤 마지막 확인을 하는 동안 새 파일이 생기면 저장 기록을 남겨 다음에 이어서 마친다', async () => {
	const { at, tx, head } = await setup('index', (path) => fs.writeFileSync(path('decks/a/new.txt'), '새 글'));
	const saved = await inWriteQueue(() => tx.save({
		expected: head.text, message: '저장', changes: [{ path: 'notes.txt', bytes: Buffer.from('저장한 글') }]
	}));
	expect(late.edit).toBeNull();
	expect(saved.problem).toBe('conflict');
	expect(fs.existsSync(at('.git/hub-write.json'))).toBe(true);
	fs.unlinkSync(at('decks/a/new.txt'));
	expect((await inWriteQueue(() => tx.recover())).problem).toBeNull();
	expect(fs.existsSync(at('.git/hub-write.json'))).toBe(false);
	expect(fs.readFileSync(at('notes.txt'), 'utf8')).toBe('저장한 글');
});

it('인덱스를 바꾼 뒤 쓰기 자격을 다시 보는 동안 인덱스가 앞의 것으로 바뀌면 저장 기록을 남겨 다음에 이어서 마친다', async () => {
	let index = Buffer.alloc(0);
	const { at, git, tx, head } = await setup('index', (path) => fs.writeFileSync(path('.git/index'), index));
	index = fs.readFileSync(at('.git/index'));
	const saved = await inWriteQueue(() => tx.save({
		expected: head.text, message: '저장', changes: [{ path: 'notes.txt', bytes: Buffer.from('저장한 글') }]
	}));
	expect(late.edit).toBeNull();
	expect(saved.problem).toBe('conflict');
	expect(fs.existsSync(at('.git/hub-write.json'))).toBe(true);
	expect((await inWriteQueue(() => tx.recover())).problem).toBeNull();
	expect(fs.existsSync(at('.git/hub-write.json'))).toBe(false);
	expect(await git('status', '--porcelain')).toBe('');
});

const strays: [string, (at: (name: string) => string, other: string) => void, (at: (name: string) => string) => void][] = [
	['옮겨진 브랜치', (at, other) => fs.writeFileSync(at('.git/refs/heads/main'), other + '\n'), () => {}],
	['거둔 쓰기 자격', () => { late.denied = true; }, () => { late.denied = false; }],
	['새 링크', (at) => fs.symlinkSync('notes.txt', at('decks/a/link')), (at) => fs.unlinkSync(at('decks/a/link'))]
];

it.each(strays)('덮을 파일의 앞 원문을 확인하는 동안 생긴 변경을 찾으면 저장 기록을 쓰지 않고 거절한다. %s', async (_, stray, undo) => {
	const { at, git, tx, head } = await setup();
	const other = (await git('commit-tree', 'HEAD^{tree}', '-m', 'other')).trim();
	late.stored = () => stray(at, other);
	const saved = await inWriteQueue(() => tx.save({
		expected: head.text, message: '저장', changes: [{ path: 'notes.txt', bytes: Buffer.from('저장한 글') }]
	})).then(({ problem }) => problem, () => 'refused');
	expect(late.stored).toBeNull();
	expect(saved).not.toBeNull();
	expect(fs.existsSync(at('.git/hub-write.json'))).toBe(false);
	expect(fs.readFileSync(at('notes.txt'), 'utf8')).toBe('seed notes.txt');
	undo(at);
	expect((await inWriteQueue(() => tx.recover())).problem).toBeNull();
});

it('저장 기록에 커밋이 아닌 이름이 있으면 그 목록을 커밋으로 기억하지 않는다', async () => {
	const { at, git, tx, site, head } = await setup();
	const tree = (await git('rev-parse', 'HEAD^{tree}')).trim();
	fs.writeFileSync(at('.git/hub-write.json'), JSON.stringify({ from: head.text, to: tree, paths: ['notes.txt'] }));
	expect((await inWriteQueue(() => tx.recover())).problem).toBe('journal');
	await expect(tx.read('notes.txt', tree)).rejects.toThrow('커밋 파일을 읽을 수 없습니다.');
	await expect(readLibraryFiles(site, tree)).rejects.toThrow('파일을 읽을 커밋을 확인하세요.');
});

it('브랜치가 커밋이 아닌 것을 가리키면 읽지 않고, 그 목록을 커밋으로 기억하지도 않는다', async () => {
	const { at, git, tx, site, head } = await setup();
	const tree = (await git('rev-parse', 'HEAD^{tree}')).trim();
	fs.writeFileSync(at('.git/refs/heads/main'), tree + '\n');
	await expect(inWriteQueue(() => tx.recover())).rejects.toThrow();
	await expect(tx.inspect()).rejects.toThrow();
	fs.writeFileSync(at('.git/refs/heads/main'), head.text + '\n');
	await expect(tx.read('notes.txt', tree)).rejects.toThrow('커밋 파일을 읽을 수 없습니다.');
	await expect(readLibraryFiles(site, tree)).rejects.toThrow('파일을 읽을 커밋을 확인하세요.');
});
