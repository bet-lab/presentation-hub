/** 덱의 파일 이름을 바꾸면 폴더와 최종본의 기록이 커밋 하나로 옮겨지고, 이력과 고친 때가 옛 이름에서 이어지는지 실제 Git에서 본다. */
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { listDecksForScreen } from '../../src/apps/decks.server.ts';
import { deckRenamedTo } from '../../src/slices/content-landing/index.server.ts';
import { format } from './deck-save-fixture.ts';
import { deckFile, openFinals, row, tagOf } from './finals-fixture.ts';

vi.setConfig({ testTimeout: 120_000 });

const fileOf = (id: string) => 'decks/' + id + '/deck.json';
type History = { versions: { commit: string; tag: string; kind: string; difference: object | null }[] };

async function open(files: Record<string, string> = {}) {
	const f = await openFinals({ files });
	const rename = async (id: string, to: unknown, headers?: Record<string, string>) => f.answer(await f.service.decks(
		f.send('POST', '/api/decks/' + id + '/rename', { to }, headers ?? { 'if-match': await f.tag(fileOf(id)) }), { id, rename: true }
	));
	const history = async (id: string): Promise<History> =>
		(await f.service.decks(new Request('https://hub.example/history'), { id, history: true })).json();
	const version = (id: string, commit: string) => f.service.decks(new Request('https://hub.example/version'), { id, history: true, commit });
	const edited = async () => Object.fromEntries((await listDecksForScreen({ contentRoot: f.root, scenes: f.metas })).decks.map((deck) => [deck.id, deck.edited]));
	return { ...f, rename, history, version, edited, get service() { return f.service; } };
}

describe('덱의 파일 이름 바꾸기', () => {
	it('폴더의 파일을 모두 옮기고 덱과 최종본에 적힌 이름을 고친 커밋 하나를 남긴다', async () => {
		const f = await open({ 'decks/talk/record.md': '# 기록\r\n', 'decks/talk/requests/0.json': '{}' });
		await f.git('update-index', '--chmod=+x', 'decks/talk/record.md');
		await f.git('commit', '-qm', '실행 권한');
		await f.git('checkout', '-q', '--', 'decks');
		const [mine, other] = [await f.kept(), await f.kept({ name: '가을 학회' })];
		const before = await f.head();
		const { status, etag, body } = await f.rename('talk', 'talk-261230');
		expect([status, body]).toEqual([204, null]);
		const text = await f.git('show', 'HEAD:' + fileOf('talk-261230'));
		expect(text).toBe(format({ ...f.deck, id: 'talk-261230' }));
		expect(etag).toBe(tagOf(text));
		expect((await f.git('rev-parse', 'HEAD^')).trim()).toBe(before);
		expect((await f.git('log', '-1', '--format=%s')).trim()).toBe('덱 talk-261230 이름 바꾸기 (이전 이름 talk)');
		expect((await f.git('diff', '--no-renames', '--name-status', 'HEAD^', 'HEAD')).trim().split('\n')).toEqual([
			...['deck.json', 'record.md', 'requests/0.json'].flatMap((name) => ['A\tdecks/talk-261230/' + name]),
			...['deck.json', 'record.md', 'requests/0.json'].flatMap((name) => ['D\tdecks/talk/' + name]),
			...[mine.id, other.id].sort().map((id) => 'M\tfinals/' + id + '/final.json')
		]);
		expect(await f.git('ls-tree', 'HEAD', 'decks/talk-261230/record.md')).toMatch(/^100755 /);
		expect(existsSync(join(f.root, 'decks/talk'))).toBe(false);
		await f.clean();

		// 최종본의 바이트는 그대로고, 어느 덱의 것인지만 새 이름으로 잇는다.
		const { finals } = (await f.list()).body;
		expect(finals.map(({ deck }: { deck: object }) => deck)).toEqual([1, 2].map(() => ({ id: 'talk-261230', title: '발표', exists: true })));
		expect((await f.create('again', { final: mine.id, title: '다시' })).status).toBe(201);
	});

	it('이력은 옛 이름의 저장까지 이어지고, 옛 판도 지금 이름의 덱으로 준다. 고친 때는 이름을 바꾼 때가 아니다', async () => {
		const f = await open();
		const first = await f.head();
		await f.save({ ...f.deck, title: '고친 발표' });
		const second = await f.head();
		const at = (await f.edited()).talk;
		await f.git('commit', '--allow-empty', '-qm', '다른 일');
		expect((await f.rename('talk', 'middle')).status).toBe(204);
		const third = await f.head();
		expect((await f.rename('middle', 'final-name')).status).toBe(204);
		const fourth = await f.head();
		expect((await f.edited())['final-name']).toBe(at);
		const { versions } = await f.history('final-name');
		expect(versions.map(({ commit, kind }) => [commit, kind])).toEqual([[fourth, 'rename'], [third, 'rename'], [second, 'save'], [first, 'other']]);
		expect(versions[0].tag).toBe(await f.tag(fileOf('final-name')));
		const none = { added: [], removed: [], changed: [], moved: [], settings: [] };
		expect(versions.slice(0, 3).map(({ difference }) => difference)).toEqual([none, none, { ...none, settings: ['title'] }]);
		for (const [commit, title] of [[first, '발표'], [second, '고친 발표'], [third, '고친 발표'], [fourth, '고친 발표']]) {
			const old = await f.version('final-name', commit);
			expect(await old.text(), commit).toBe(format({ ...f.deck, id: 'final-name', title }));
		}
		for (const old of ['talk', 'middle']) expect(await deckRenamedTo(f.root, old)).toBe('final-name');
		expect(await deckRenamedTo(f.root, 'article')).toBeNull();
		expect(await deckRenamedTo(f.root, 'none')).toBeNull();

		// 옛 이름으로 새로 만든 덱은 다른 덱이다.
		expect((await f.create('talk', { deck: { ...f.deck, title: '새 덱', segments: [row('new', 'title')] } })).status).toBe(201);
		const made = await f.head();
		expect((await f.history('final-name')).versions).toHaveLength(4);
		expect((await f.version('final-name', made)).status).toBe(404);
		expect((await f.edited())['final-name']).toBe(at);
		// 이름을 바꾼 뒤 지운 덱의 옛 주소는 보낼 곳이 없다.
		const { git } = f;
		await git('rm', '-qr', 'decks/final-name');
		await git('commit', '-qm', '삭제');
		expect(await deckRenamedTo(f.root, 'middle')).toBeNull();
	});

	it('작업 사본에서 폴더를 옮기며 고친 덱도 이어지고, 그때 고친 것은 고친 때로 센다', async () => {
		const f = await open();
		await f.service.close();
		await f.git('mv', 'decks/talk', 'decks/moved');
		await f.put({ [fileOf('moved')]: format({ ...f.deck, id: 'moved', title: '옮기며 고침' }) });
		await f.git('add', '-A');
		await f.git('commit', '-qm', '실험 작업 사본 저장', '--date', '2030-01-01T00:00:00Z');
		await f.restart({ 'README.md': '다른 일' });
		const { versions } = await f.history('moved');
		expect(versions.map(({ kind }) => kind)).toEqual(['files', 'other']);
		expect(versions[0].difference).toMatchObject({ added: [], removed: [], settings: ['title'] });
		expect((await f.edited()).moved).toBe(Date.parse('2030-01-01T00:00:00Z'));
		expect(await deckRenamedTo(f.root, 'talk')).toBe('moved');
	});

	it('이름이나 조건이 맞지 않으면 아무것도 바꾸지 않는다', async () => {
		const f = await open();
		const before = await f.head();
		const tag = await f.tag(deckFile);
		for (const to of ['', 'talk', 'Talk', '발표', 'a--b', '../out', 'a/b', 3, null]) expect((await f.rename('talk', to)).status, String(to)).toBe(400);
		expect(await f.rename('talk', 'book')).toMatchObject({ status: 412, body: { message: '같은 이름의 덱이 이미 있습니다. 다른 이름을 적어 주세요.' } });
		expect((await f.rename('talk', 'next', {})).status).toBe(428);
		expect(await f.rename('talk', 'next', { 'if-match': tagOf('다른 판') })).toMatchObject({
			status: 412, body: { message: '그 사이 덱이 바뀌었습니다. 목록을 확인하고 다시 바꿔 주세요.' }
		});
		expect((await f.rename('none', 'next', { 'if-match': tag })).status).toBe(404);
		expect((await f.rename('talk', 'next', { 'if-match': tag, origin: 'https://other.example' })).status).toBe(403);
		// 커밋하지 않은 폴더가 새 이름의 자리에 있다.
		await mkdir(join(f.root, 'decks/next'));
		expect((await f.rename('talk', 'next')).status).toBe(412);
		await rm(join(f.root, 'decks/next'), { recursive: true });
		await writeFile(join(f.root, 'decks/talk/.DS_Store'), 'Finder');
		await mkdir(join(f.root, 'decks/talk/empty'));
		expect(await f.rename('talk', 'next')).toMatchObject({
			status: 409, body: { message: '덱 폴더에 허브가 모르는 파일이 있어 이름을 바꾸지 않았습니다: empty' }
		});
		await rm(join(f.root, 'decks/talk/empty'), { recursive: true });
		f.checks.valid = false;
		expect(await f.rename('talk', 'next')).toMatchObject({ status: 422 });
		f.checks.valid = true;
		expect(await f.head()).toBe(before);
		expect(existsSync(join(f.root, 'decks/next'))).toBe(false);
		// Finder가 남긴 파일은 덱의 내용이 아니라 함께 치운다.
		expect((await f.rename('talk', 'next')).status).toBe(204);
		expect(existsSync(join(f.root, 'decks/talk'))).toBe(false);
		await f.clean();
	});

	it('실험의 덱은 이 주소로 바꾸지 않는다', async () => {
		const f = await open();
		const response = await f.service.decks(f.send('POST', '/api/w/paper/decks/talk/rename', { to: 'next' }, { 'if-match': await f.tag() }), {
			id: 'talk', name: 'paper', rename: true
		});
		expect(response.status).toBe(404);
	});
});
