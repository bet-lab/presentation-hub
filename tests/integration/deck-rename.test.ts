/** 덱의 파일 이름을 바꾸면 폴더와 최종본의 기록이 커밋 하나로 옮겨지고, 이력과 고친 때가 옛 이름에서 이어지는지 실제 Git에서 본다. */
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { listDecksForScreen, listSlides } from '../../src/apps/decks.server.ts';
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
	/** 다른 덱을 이 이름으로 새로 만든다. */
	const make = async (id: string) => {
		expect((await f.create(id, { deck: { ...f.deck, id, title: '새 덱', segments: [row('new', 'title')] } })).status).toBe(201);
	};
	return { ...f, rename, history, version, edited, make, get service() { return f.service; } };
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
		await f.make('talk');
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
		await f.kept();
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
		// 최종본의 기록에는 옛 이름이 남지만 지금 덱의 것으로 보인다. 그 덱까지 지웠으면 원래 덱이 없는 최종본이다.
		const kept = async () => (await f.list()).body.finals.map(({ deck }: { deck: object }) => deck);
		expect(await kept()).toEqual([{ id: 'moved', title: '발표', exists: true }]);
		expect(await deckRenamedTo(f.root, 'talk')).toBe('moved');
		await f.git('rm', '-qr', 'decks/moved');
		await f.git('commit', '-qm', '삭제');
		expect(await kept()).toEqual([{ id: 'talk', title: '발표', exists: false }]);
	});

	it('다른 기기가 그동안 옛 이름으로 저장하고 합친 것도 이력에 있고, 옛 이름으로 다시 만든 덱은 섞이지 않는다', async () => {
		const f = await open();
		const { make } = f;
		const first = await f.head();
		// 이름이 적힌 줄과 떨어진 곳을 고친다. 붙은 줄을 고치면 Git이 충돌로 낸다.
		const noted = (id: string, notes: string) => format({ ...f.deck, id, segments: f.deck.segments.map((row, i) => i ? row : { ...row, notes }) });
		const save = async (notes: string) => {
			await f.put({ [fileOf('talk')]: noted('talk', notes) });
			await f.git('commit', '-qam', '덱 talk 저장');
			return f.head();
		};
		await f.git('checkout', '-qb', 'other');
		const [one, two] = [await save('하나'), await save('둘')];
		await f.git('checkout', '-q', 'main');
		expect((await f.rename('talk', 'next')).status).toBe(204);
		const renamed = await f.head();
		await f.git('merge', '-q', '--no-edit', 'other');
		const merged = await f.head();
		expect(await f.git('show', 'HEAD:' + fileOf('next'))).toBe(noted('next', '둘'));
		await make('talk');
		const made = await f.head();

		const { versions } = await f.history('next');
		expect(versions.map(({ commit }) => commit).sort()).toEqual([merged, renamed, two, one, first].filter((commit) => commit !== one).sort());
		expect([versions[0].commit, versions.at(-1)?.commit]).toEqual([merged, first]);
		expect(await (await f.version('next', one)).text()).toBe(noted('next', '하나'));
		expect((await f.version('next', made)).status).toBe(404);
	});

	it('다른 덱이 쓰던 이름으로 바꾸거나 떠난 이름으로 새로 만들어도, 이력과 옛 판은 저마다 자기 덱의 것이다', async () => {
		const f = await open();
		const first = await f.head();
		const [talk, article] = await Promise.all(['talk', 'article'].map(async (id) => JSON.parse(await f.git('show', 'HEAD:' + fileOf(id)))));
		expect((await f.rename('article', 'third')).status).toBe(204);
		expect((await f.rename('talk', 'article')).status).toBe(204);
		await f.make('talk');
		const made = await f.head();
		const begun = (await f.git('log', '--format=%H', '--diff-filter=A', first, '--', fileOf('article'))).trim();
		const old = async (id: string, commit: string) => (await f.version(id, commit)).json();
		expect(await old('article', first)).toEqual({ ...talk, id: 'article' });
		expect(await old('third', begun)).toEqual({ ...article, id: 'third' });
		expect((await f.version('talk', first)).status).toBe(404);
		expect((await f.history('talk')).versions.map(({ commit, kind }) => [commit, kind])).toEqual([[made, 'create']]);
		expect((await f.history('article')).versions.map(({ kind }) => kind)).toEqual(['rename', 'other']);
	});

	it('바이트까지 같은 다른 덱이 이름을 이어 쓰면, 앞 덱을 보고 보낸 저장은 태그가 맞아도 거절한다', async () => {
		const f = await open();
		const twin = format({ ...f.deck, id: 'twin' });
		await f.put({ [fileOf('twin')]: twin });
		await f.git('add', '-A');
		await f.git('commit', '-qm', '같은 내용의 덱');
		const born = async () => (await listSlides({ contentRoot: f.root, scenes: f.metas, generation: undefined })).decks.find(({ id }) => id === 'talk')?.since ?? '';
		const save = async (since: string, title: string) => (await f.answer(await f.service.decks(
			f.send('PUT', '/api/decks/talk', format({ ...f.deck, title }), { 'if-match': await f.tag(fileOf('talk')), 'x-deck-since': since }), { id: 'talk' }
		))).status;
		const seen = await born();
		expect(seen).toMatch(/^[0-9a-f]{40}$/);
		// 내용을 고쳐도 같은 덱이다
		expect(await save(seen, '고친 발표')).toBe(204);
		expect(await save(seen, f.deck.title)).toBe(204);
		const tag = await f.tag(fileOf('talk'));
		expect((await f.rename('talk', 'archive')).status).toBe(204);
		expect((await f.rename('twin', 'talk')).status).toBe(204);
		expect(await f.tag(fileOf('talk'))).toBe(tag);
		const head = await f.head();
		expect(await save(seen, '잘못 갈 저장')).toBe(412);
		expect(await save('main', '잘못 갈 저장')).toBe(400);
		expect(await f.head()).toBe(head);
		expect(await born()).not.toBe(seen);
		expect(await save(await born(), '맞는 저장')).toBe(204);

		// 다른 갈래에서 지웠다 되돌린 이력을 합쳐도, 그대로 있던 덱의 저장은 막지 않는다
		await f.git('checkout', '-qb', 'side');
		await f.git('rm', '-q', '-r', 'decks/talk');
		await f.git('commit', '-qm', '지움', '--date', '2026-01-01T00:00:00Z');
		await f.git('revert', '--no-edit', 'HEAD');
		await f.git('checkout', '-q', 'main');
		await f.git('merge', '-q', '--no-ff', '--no-edit', 'side');
		expect(await save(await born(), '합친 뒤의 저장')).toBe(204);
	});

	it('이름을 바꾼 쪽을 그대로 고른 합치기도 이력에 있어, 버린 저장이 지금 덱으로 보이지 않는다', async () => {
		const f = await open();
		const noted = (id: string, notes: string) => format({ ...f.deck, id, segments: f.deck.segments.map((row, i) => i ? row : { ...row, notes }) });
		await f.git('checkout', '-qb', 'other');
		await f.put({ [fileOf('talk')]: noted('talk', '버린 쪽') });
		await f.git('commit', '-qam', '덱 talk 저장', '--date', '2030-01-01T00:00:00Z');
		const dropped = await f.head();
		await f.git('checkout', '-q', 'main');
		expect((await f.rename('talk', 'next')).status).toBe(204);
		await f.git('merge', '-q', '--no-commit', '-X', 'ours', 'other');
		await f.git('checkout', 'HEAD', '--', fileOf('next'));
		await f.git('commit', '-qm', 'Merge other');
		const merged = await f.head();
		const { versions } = await f.history('next');
		expect([versions[0].commit, versions[0].kind]).toEqual([merged, 'merge']);
		expect(versions[0].tag).toBe(await f.tag(fileOf('next')));
		expect(await (await f.version('next', merged)).text()).toBe(await f.git('show', 'HEAD:' + fileOf('next')));
		expect(versions.map(({ commit }) => commit)).toContain(dropped);
	});

	it('옛 이름으로 다른 덱을 만든 뒤에 옛 이름의 저장을 합쳐도, 맨 위의 판이 지금 덱이다', async () => {
		const f = await open();
		await f.git('checkout', '-qb', 'other');
		await f.put({ [fileOf('talk')]: format({ ...f.deck, title: '버린 쪽' }) });
		await f.git('commit', '-qam', '덱 talk 저장', '--date', '2030-01-01T00:00:00Z');
		await f.git('checkout', '-q', 'main');
		expect((await f.rename('talk', 'next')).status).toBe(204);
		await f.make('talk');
		await f.git('merge', '-q', '-s', 'ours', '--no-edit', 'other');
		const merged = await f.head();
		const { versions } = await f.history('next');
		expect([versions[0].commit, versions[0].kind, versions[0].tag]).toEqual([merged, 'merge', await f.tag(fileOf('next'))]);
		expect(versions.map(({ kind }) => kind).sort()).toEqual(['merge', 'other', 'rename', 'save']);
	});

	it('작업 사본에서 이름을 바꾼 덱의 최종본은 옛 이름을 다른 덱이 써도 그 덱의 것이 되지 않는다', async () => {
		const f = await open();
		const { id } = await f.kept();
		await f.service.close();
		await f.git('mv', 'decks/talk', 'decks/moved');
		await f.put({ [fileOf('moved')]: format({ ...f.deck, id: 'moved' }) });
		await f.git('add', '-A');
		await f.git('commit', '-qm', '실험 작업 사본 저장');
		await f.restart({ 'README.md': '다른 일' });
		await f.make('talk');
		const owner = async () => (await f.list()).body.finals.map(({ deck }: { deck: object }) => deck);
		const written = async () => JSON.parse(await f.git('show', 'HEAD:finals/' + id + '/final.json')).deck.id;
		expect(await owner()).toEqual([{ id: 'moved', title: '발표', exists: true }]);
		expect((await f.rename('talk', 'third')).status).toBe(204);
		expect([await written(), await owner()]).toEqual(['talk', [{ id: 'moved', title: '발표', exists: true }]]);
		expect((await f.rename('moved', 'fourth')).status).toBe(204);
		expect([await written(), await owner()]).toEqual(['fourth', [{ id: 'fourth', title: '발표', exists: true }]]);
	});

	it('최종본의 기록에서 허브가 모르는 칸을 남긴다', async () => {
		const f = await open();
		const { id } = await f.kept();
		const file = 'finals/' + id + '/final.json';
		const record = JSON.parse(await f.git('show', 'HEAD:' + file));
		const more = { ...record, later: 1, deck: { ...record.deck, later: 2 } };
		await f.commit({ [file]: JSON.stringify(more, null, '\t') + '\n' });
		expect((await f.rename('talk', 'next')).status).toBe(204);
		expect(JSON.parse(await f.git('show', 'HEAD:' + file))).toEqual({ ...more, deck: { ...more.deck, id: 'next' } });
	});

	it('손으로 적은 덱도 id의 값만 바꿔 이력이 이어지고, 이을 수 없는 덱은 바꾸지 않는다', async () => {
		const f = await open();
		const written = (deck: object) => JSON.stringify(deck, null, '\t') + '\n';
		await f.service.close();
		// 버전과 글 안의 id는 덱의 id가 아니다.
		const deck = { ...f.deck, title: '"id": "talk"' };
		await f.put({ [fileOf('talk')]: written(deck) });
		await f.git('commit', '-qam', '손으로 적음');
		await f.restart({ 'README.md': '다른 일' });
		expect((await f.rename('talk', 'kr-cn-talk-261230')).status).toBe(204);
		expect(await f.git('show', 'HEAD:' + fileOf('kr-cn-talk-261230'))).toBe(written({ ...deck, id: 'kr-cn-talk-261230' }));
		expect((await f.history('kr-cn-talk-261230')).versions.map(({ kind }) => kind)).toContain('rename');
		expect(await deckRenamedTo(f.root, 'talk')).toBe('kr-cn-talk-261230');
		// 한 줄로 적으면 이름만 바꿔도 Git이 다른 파일로 본다.
		await f.service.close();
		await f.put({ [fileOf('article')]: JSON.stringify({ ...deck, id: 'article' }) });
		await f.git('commit', '-qam', '한 줄로 적음');
		await f.restart({ 'README.md': '또 다른 일' });
		const before = await f.head();
		expect(await f.rename('article', 'kr-cn-article-261230')).toMatchObject({ status: 409, body: { message: expect.stringContaining('이력이 끊겨') } });
		expect(await f.head()).toBe(before);
		expect(existsSync(join(f.root, fileOf('article')))).toBe(true);
	});

	it('옛 주소는 이름을 바꾼 뒤의 길만 따라가, 그 이름을 다시 쓴 덱으로 가지 않는다', async () => {
		const f = await open();
		const { make } = f;
		const go = async (from: string, to: string) => { expect((await f.rename(from, to)).status).toBe(204); };
		const drop = async (id: string) => {
			await f.git('rm', '-qr', 'decks/' + id);
			await f.git('commit', '-qm', '덱 ' + id + ' 삭제');
		};
		await go('talk', 'middle');
		await go('middle', 'last');
		await make('middle');
		expect(await deckRenamedTo(f.root, 'talk')).toBe('last');
		// 옛 이름으로 새로 만들었다가 지운 덱은 지운 것이다.
		await make('talk');
		await drop('talk');
		expect(await deckRenamedTo(f.root, 'talk')).toBeNull();
		// 처음 이름으로 돌아온 덱은 그 이름에서 다른 곳으로 보내지 않는다.
		await go('last', 'talk');
		expect(await deckRenamedTo(f.root, 'last')).toBe('talk');
		expect(await deckRenamedTo(f.root, 'talk')).toBeNull();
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

it('새 열쇠를 저장하고 복제·이름 변경·최종본 복원 뒤에도 커밋에 같은 값이 남는다', async () => {
	const f = await open();
	const added = {
		language: 'mixed', sections: [{ id: 'intro', name: '시작' }], runs: [{ id: 'brief', name: '요약', segments: ['cover'] }],
		footer: { text: '발표' }, firstPage: 2
	};
	const slide = { section: 'intro', links: [{ at: '/title', to: { segment: 'chart' } }], marks: [{ at: '/title', text: '앞', accent: true }] };
	const first = { ...f.deck.segments[0], ...slide };
	const next = { ...f.deck, ...added, segments: [first, ...f.deck.segments.slice(1)] };
	await f.save(next);
	const saved = async (id: string) => JSON.parse(await f.git('show', 'HEAD:' + fileOf(id)));
	expect(await saved('talk')).toEqual(next);
	expect((await f.create('copy', { from: 'talk', etag: await f.tag() })).status).toBe(201);
	expect(await saved('copy')).toMatchObject({ ...next, id: 'copy', title: '발표 사본' });
	const final = await f.kept();
	expect((await f.rename('talk', 'later')).status).toBe(204);
	expect(await saved('later')).toEqual({ ...next, id: 'later' });
	expect((await f.create('again', { final: final.id, title: '다시' })).status).toBe(201);
	const again = await saved('again');
	expect(again).toMatchObject(added);
	expect(again.segments[0]).toEqual(first);
	await f.clean();
});

it('지원하지 않는 원본은 태그가 맞아도 덮어쓰거나 이름을 바꾸지 않는다', async () => {
	const f = await open();
	const text = format({ ...f.deck, segments: [{ ...f.deck.segments[0], futureSlide: true }] });
	const other = { ...f.deck, id: 'other' };
	await f.restart({ [deckFile]: text, [fileOf('other')]: format(other) });
	const head = await f.head();
	const moved = await f.service.decks(f.send('POST', '/api/decks/talk/move', {
		to: { id: 'other', etag: await f.tag(fileOf('other')) }, count: 1, undo: false,
		from: f.deck, deck: { ...other, title: '바뀜' }
	}, { 'if-match': await f.tag() }), { id: 'talk', move: true });
	expect(await f.answer(moved)).toMatchObject({ status: 422, body: { issues: [{ deck: 'from', path: '/segments/0/futureSlide' }] } });
	const saved = await f.answer(await f.decks('PUT', 'talk', format(f.deck), { 'if-match': await f.tag() }));
	expect(saved).toMatchObject({ status: 422, body: { issues: [{ path: '/segments/0/futureSlide', message: expect.stringContaining('업데이트') }] } });
	expect((await f.rename('talk', 'later')).status).toBe(422);
	expect(await f.head()).toBe(head);
	expect(await f.git('show', 'HEAD:' + deckFile)).toBe(text);
	await f.clean();
});

it('발표에서 제외한 장을 저장·복제·이름 변경할 때 원본의 노트와 표시가 남는다', async () => {
	const f = await open();
	const first = { ...f.deck.segments[0], skip: true, notes: '보관하는 노트' };
	const next = { ...f.deck, segments: [first, ...f.deck.segments.slice(1)] };
	await f.save(next);
	expect((await f.create('copy', { from: 'talk', etag: await f.tag() })).status).toBe(201);
	expect((await f.rename('talk', 'later')).status).toBe(204);
	for (const id of ['copy', 'later']) expect(JSON.parse(await f.git('show', 'HEAD:' + fileOf(id))).segments).toEqual(next.segments);
	await f.clean();
});
