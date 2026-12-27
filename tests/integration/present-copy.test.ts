/** 저장이 끝나지 않은 덱의 발표. 빌드한 허브에서 검사를 붙들어 저장이 도는 동안을 만들고, 네 화면이 같은 사본을 읽는지 본다. */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, symlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createPresentCopies } from '../../src/slices/deck-editing/index.server.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { outsideSources } from '../../src/slices/stage-build/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { book, experiment, fixture, format, original } from './deck-save-fixture.ts';

// 발표가 저장을 기다리면 붙들어 둔 검사가 풀리지 않아 시험이 시간을 넘긴다.
vi.setConfig({ testTimeout: 240_000 });

const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const titled = (title: string): DeckJson => ({ ...book, title, segments: [{ ...book.segments[0], props: { title } }] });

/** 검사를 붙들 수 있는 허브. base는 라이브의 빈 글이나 작업 공간의 앞머리다. */
async function open(repo: Awaited<ReturnType<typeof fixture>>, base = '') {
	const barrier = await builderBarrier();
	repo.close.push(barrier.cleanup);
	const loader = fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url));
	const hub = await repo.start(['--import', loader], { PH_TEST_BUILDER: barrier.builderJs });
	repo.close.push(barrier.open);
	expect((await fetch(hub.url + base + '/decks.json')).status, hub.output()).toBe(200);
	const send = (path: string, method: string, body: string, headers: Record<string, string>) =>
		fetch(hub.url + '/api' + base + '/decks/book' + path, { method, body, headers: { origin: hub.url, 'content-type': 'application/json', ...headers } });
	return {
		hub, barrier, page: pages(hub, base + '/decks/book'),
		save: (deck: DeckJson, from: string) => send('', 'PUT', format(deck), { 'if-match': tagOf(from) }),
		keep: async (deck: DeckJson, from: string) => {
			const response = await send('/present', 'POST', format(deck), { 'if-match': tagOf(from) });
			const answer: { copy: string } = await response.json();
			expect(response.status, JSON.stringify(answer) + hub.output()).toBe(201);
			expect(response.headers.get('cache-control')).toBe('no-store');
			return '?copy=' + answer.copy;
		},
		send
	};
}

/** 문서에 실린 부트 값과 그 덱의 제목 */
function pages(hub: Hub, deck: string) {
	return async (address: string) => {
		const response = await fetch(hub.url + (address.startsWith('/decks/') || address.startsWith('/w/') ? address : deck + address));
		const html = await response.text();
		expect(response.status, address + html.slice(0, 300) + hub.output()).toBe(200);
		const boot = JSON.parse(/id="ph-boot">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}');
		return { title: String(boot.deck?.title), presenter: String(boot.presenter), frame: String(boot.frame), pictures: String(boot.pictures) };
	};
}

it('저장이 도는 동안에도 누른 순간의 덱으로 발표를 열고, 그 뒤에 무엇이 저장돼도 네 화면이 같은 덱을 읽는다', async () => {
	const repo = await fixture();
	const { hub, barrier, page, save, keep } = await open(repo);
	const first = titled('먼저 보낸 제목');
	const shown = titled('누른 순간의 제목');
	const builds = await barrier.starts();
	await barrier.hold();
	const saving = save(first, original);
	await barrier.started(builds + 1);

	const copy = await keep(shown, original);
	const talk = await page('/present' + copy);
	expect(talk).toMatchObject({ title: '누른 순간의 제목', presenter: '/decks/book/presenter' + copy });
	const presenter = await page(talk.presenter);
	expect(presenter.frame).toContain('/decks/book/card' + copy + '&input=');
	expect((await page(presenter.frame)).title).toBe('누른 순간의 제목');
	const picture = presenter.pictures.replace('{at}', '0');
	expect(picture).toContain('copy=' + copy.slice('?copy='.length));
	const drawn = await fetch(hub.url + picture);
	expect([drawn.status, drawn.headers.get('content-type')], hub.output()).toEqual([200, 'image/png']);
	// 사본은 저장이 아니다.
	expect((await page('/present')).title).toBe('책');
	expect(await repo.head()).toBe(repo.initial);

	await barrier.open();
	expect((await saving).status, hub.output()).toBe(204);
	expect((await page('/present' + copy)).title).toBe('누른 순간의 제목');
	expect((await save(shown, format(first))).status).toBe(204);
	const landed = await page('/present');
	expect(landed).toMatchObject({ title: '누른 순간의 제목', presenter: '/decks/book/presenter' });
	// 사본의 판은 그 덱이 저장된 판과 같다. 발표자 보기가 이 값으로 덱이 바뀌었는지 가린다.
	const inputOf = (frame: string) => new URL(frame, hub.url).searchParams.get('input');
	expect(inputOf((await page(landed.presenter)).frame)).toBe(inputOf(presenter.frame));
	expect((await save(titled('발표를 연 뒤의 제목'), format(shown))).status).toBe(204);
	expect((await page('/present')).title).toBe('발표를 연 뒤의 제목');
	// 이미 연 발표와 거기서 여는 발표자 보기, 발표자 보기에서 다시 여는 발표 화면이 모두 같은 덱이다.
	expect(await page('/present' + copy)).toEqual(talk);
	expect((await page(talk.presenter)).frame).toBe(presenter.frame);
	expect((await page(presenter.frame)).title).toBe('누른 순간의 제목');
	expect((await fetch(hub.url + picture)).status, hub.output()).toBe(200);
	expect(await repo.git('status', '--porcelain')).toBe('');
});

it('작업 공간의 발표도 저장을 기다리지 않고, 라이브의 같은 덱과 섞이지 않는다', async () => {
	const repo = await fixture();
	const tree = await experiment(repo.root);
	const { barrier, page, save, keep, hub } = await open(repo, '/w/paper');
	const shown = titled('실험의 제목');
	const builds = await barrier.starts();
	await barrier.hold();
	const saving = save(titled('먼저 보낸 제목'), original);
	await barrier.started(builds + 1);
	const copy = await keep(shown, original);
	const talk = await page('/present' + copy);
	expect(talk).toMatchObject({ title: '실험의 제목', presenter: '/w/paper/decks/book/presenter' + copy });
	const presenter = await page(talk.presenter);
	expect(presenter.frame).toBe('/w/paper/decks/book/card' + copy);
	expect((await page(presenter.frame)).title).toBe('실험의 제목');
	expect((await page('/decks/book/present' + copy)).title).toBe('책');
	await barrier.open();
	expect((await saving).status, hub.output()).toBe(204);
	expect((await gitIn(tree.root)('show', 'HEAD:decks/book/deck.json'))).toContain('먼저 보낸 제목');
	expect((await page('/present')).title).toBe('먼저 보낸 제목');
	expect(await page('/present' + copy)).toEqual(talk);
});

it('다른 탭이 먼저 저장했거나 나중에 저장해도, 저장하지 못한 이 화면의 덱으로 발표한다', async () => {
	const repo = await fixture();
	const { page, save, keep } = await open(repo);
	const early = await keep(titled('이 화면의 제목'), original);
	expect((await save(titled('다른 탭의 제목'), original)).status).toBe(204);
	const late = await keep(titled('더 고친 제목'), original);
	expect((await save(titled('그다음 제목'), format(titled('다른 탭의 제목')))).status).toBe(204);
	expect((await page('/present' + early)).title).toBe('이 화면의 제목');
	expect((await page('/present' + late)).title).toBe('더 고친 제목');
	expect((await page('/present')).title).toBe('그다음 제목');
});

it('조건·출처·덱 검사에 실패하면 사본을 적지 않고, 없는 사본의 주소는 저장된 덱을 연다', async () => {
	const repo = await fixture();
	const { hub, page, send } = await open(repo);
	const good = { 'if-match': tagOf(original) };
	const text = format(titled('제목'));
	const status = async (method: string, body: string, headers: Record<string, string>) => (await send('/present', method, body, headers)).status;
	expect(await status('PUT', text, good)).toBe(405);
	expect(await status('POST', text, {})).toBe(428);
	expect(await status('POST', text, { ...good, origin: 'https://other.example' })).toBe(403);
	expect(await status('POST', text, { ...good, 'x-deck-media': 'abc' })).toBe(400);
	expect(await status('POST', text, { ...good, 'x-deck-media': 'f'.repeat(32) })).toBe(409);
	expect(await status('POST', ' '.repeat(512 * 1024) + '{}', good)).toBe(413);
	const wrong = await send('/present', 'POST', format({ ...book, canvas: { w: 0, h: 0 } }), good);
	expect(wrong.status).toBe(422);
	expect(await wrong.json()).toMatchObject({ message: '덱의 내용에 잘못된 것이 있어 발표를 열지 않았습니다.', issues: expect.any(Array) });
	expect((await fetch(hub.url + '/api/w/none/decks/book/present', {
		method: 'POST', body: text, headers: { origin: hub.url, 'content-type': 'application/json', ...good }
	})).status).toBe(404);
	for (const copy of ['f'.repeat(64), encodeURIComponent('../../library'), '']) {
		expect((await page('/present?copy=' + copy)).title).toBe('책');
	}
	expect((await fetch(hub.url + '/decks/none/present?copy=' + 'f'.repeat(64))).status).toBe(404);
	expect(await repo.head()).toBe(repo.initial);
});

const talk = { id: 'talk' };
const DAY = 24 * 60 * 60 * 1000;
const copyOf = (text: string) => ({ text, originals: [] });

/** 허브 없이 사본의 폴더만 연다. */
async function store() {
	const { dir, cleanup } = await tempDir('ph-presents-');
	onTestFinished(cleanup);
	const contentRoot = join(dir, 'content');
	const dataDir = join(dir, 'data');
	await mkdir(contentRoot);
	const at = (path: string) => createPresentCopies({ dataDir: path, contentRoot, folder: (folder) => outsideSources(folder, [contentRoot]) });
	const root = join(dataDir, 'presents');
	const list = async () => (await readdir(root, { recursive: true })).filter((name) => name.endsWith('.json'));
	return {
		at, contentRoot, dataDir, root, list, copies: at(dataDir),
		/** 적어 둔 사본을 모두 그만큼 오래전에 연 것으로 바꾼다. */
		age: async (ms: number) => {
			const time = new Date(Date.now() - ms);
			for (const name of await list()) await utimes(join(root, name), time, time);
		}
	};
}

it('이름과 덱, 작업 공간이 모두 맞아야 연다', async () => {
	const { copies, list } = await store();
	const copy = { text: '라이브', originals: ['a'.repeat(64)] };
	const name = await copies.keep(talk, copy);
	expect(await copies.read(talk, name)).toEqual({ name, ...copy });
	expect(await copies.read({ id: 'other' }, name)).toBeUndefined();
	expect(await copies.read({ ...talk, workspace: 'paper' }, name)).toBeUndefined();
	for (const wrong of ['../' + name, 'f'.repeat(64), '', null]) expect(await copies.read(talk, wrong)).toBeUndefined();
	expect(await copies.keep(talk, copy)).toBe(name);
	expect(await list()).toHaveLength(1);
});

it('내용이 바뀐 사본은 저장된 덱으로 바꾸지 않고 던진다', async () => {
	const { copies, root, list } = await store();
	const name = await copies.keep(talk, copyOf('누른 덱'));
	const [file] = await list();
	await writeFile(join(root, file), JSON.stringify(copyOf('바뀐 덱')));
	await expect(copies.read(talk, name)).rejects.toThrow('발표 사본의 내용이 이름과 다르다');
});

it('마지막으로 연 지 7일이 지난 사본만 다음에 적을 때 지운다. 허브가 적지 않은 파일은 두고 링크는 따라가지 않는다', async () => {
	const { copies, root, list, age, contentRoot } = await store();
	const old = await copies.keep(talk, copyOf('옛 덱'));
	const used = await copies.keep({ id: 'used' }, copyOf('연 덱'));
	const [file] = await list();
	const other = join(dirname(join(root, file)), 'dead-beef.json');
	const outside = join(contentRoot, 'f'.repeat(64) + '.json');
	await writeFile(other, '');
	await writeFile(outside, '');
	await age(8 * DAY);
	await utimes(outside, new Date(0), new Date(0));
	await symlink(contentRoot, join(root, 'e'.repeat(64)));
	expect((await copies.read({ id: 'used' }, used))?.text).toBe('연 덱');
	await copies.keep({ id: 'new' }, copyOf('새 덱'));
	expect(await copies.read(talk, old)).toBeUndefined();
	expect((await copies.read({ id: 'used' }, used))?.text).toBe('연 덱');
	expect([await readFile(other, 'utf8'), await readFile(outside, 'utf8')]).toEqual(['', '']);
});

it('다시 열 수 있는 라이브 발표의 덱만 모아 준다. 작업 공간과 다른 콘텐츠의 사본, 기한이 지난 사본, 내용이 바뀐 사본은 뺀다', async () => {
	const { copies, root, list, age, contentRoot, dataDir } = await store();
	expect(await copies.decks()).toEqual([]);
	const deck = (id: string, title: string) => copyOf(format({ ...book, id, title }));
	const titles = async () => (await copies.decks()).map(({ path, bytes }) => [path, JSON.parse(Buffer.from(bytes).toString()).title]).sort();
	await copies.keep(talk, deck('talk', '오래된 판'));
	await age(8 * DAY);
	const other = createPresentCopies({ dataDir, contentRoot: contentRoot + '-other', folder: (folder) => outsideSources(folder, [contentRoot]) });
	const old = await list();
	expect(await titles()).toEqual([]);
	expect(old).toHaveLength(1);
	expect(await list()).toEqual([]);

	await copies.keep(talk, deck('talk', '먼저 연 판'));
	await copies.keep(talk, deck('talk', '나중에 연 판'));
	await copies.keep({ id: 'other' }, deck('other', '다른 덱'));
	await copies.keep({ ...talk, workspace: 'paper' }, deck('talk', '실험의 판'));
	await other.keep(talk, deck('talk', '다른 콘텐츠의 판'));
	const before = await list();
	const broken = await copies.keep({ id: 'broken' }, deck('broken', '바뀔 판'));
	const [file] = (await list()).filter((name) => !before.includes(name));
	expect(file).toContain(broken);
	await writeFile(join(root, file), JSON.stringify(deck('broken', '바뀐 판')));
	await writeFile(join(root, dirname(file), 'dead-beef.json'), '');
	await writeFile(join(root, '메모.txt'), '');
	expect(await titles()).toEqual([
		['decks/other/deck.json', '다른 덱'], ['decks/talk/deck.json', '나중에 연 판'], ['decks/talk/deck.json', '먼저 연 판']
	]);
});

it('데이터 폴더나 그 안의 폴더가 콘텐츠 리포로 이어지면 적지 않는다', async () => {
	const { at, copies, contentRoot, dataDir } = await store();
	await expect(at(join(contentRoot, 'data')).keep(talk, copyOf('덱'))).rejects.toThrow('쓸 수 없다');
	await mkdir(dataDir);
	await symlink(contentRoot, join(dataDir, 'presents'));
	await expect(copies.keep(talk, copyOf('덱'))).rejects.toThrow('쓸 수 없다');
	expect(await readdir(contentRoot)).toEqual([]);
});
