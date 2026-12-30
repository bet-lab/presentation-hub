/** 저장이 끝나지 않은 덱의 발표. 빌드한 허브에서 검사를 붙들어 저장이 도는 동안을 만들고, 네 화면이 같은 사본을 읽는지 본다. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { chmod, mkdir, readdir, readFile, rename, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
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

/** 문서에 실린 부트 값과 그 덱의 제목. references와 requests는 발표 문서에만 있다 */
function pages(hub: Hub, deck: string) {
	return async (address: string) => {
		const response = await fetch(hub.url + (address.startsWith('/decks/') || address.startsWith('/w/') ? address : deck + address));
		const html = await response.text();
		expect(response.status, address + html.slice(0, 300) + hub.output()).toBe(200);
		const boot = JSON.parse(/id="ph-boot">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}');
		return {
			title: String(boot.deck?.title), presenter: String(boot.presenter), frame: String(boot.frame), pictures: String(boot.pictures),
			references: boot.references, requests: boot.requests
		};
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
	// 에이전트용 주소도 보고 있는 덱의 것이고, 편집 화면은 사본이 아니라 덱을 연다
	expect(talk).toMatchObject({
		title: '누른 순간의 제목', presenter: '/decks/book/presenter' + copy,
		references: {
			deck: '덱 「누른 순간의 제목」 (decks/book/deck.json)',
			slides: [{ line: expect.stringContaining('누른 순간의 제목'), edit: '/decks/book/edit?segment=' + shown.segments[0].id }]
		},
		requests: { url: '/api/requests', deck: 'book' }
	});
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
	expect(talk).toMatchObject({
		title: '실험의 제목', presenter: '/w/paper/decks/book/presenter' + copy,
		references: {
			deck: '덱 「실험의 제목」 (decks/book/deck.json, 실험 paper)',
			slides: [{ edit: '/w/paper/decks/book/edit?segment=' + shown.segments[0].id }]
		},
		requests: { url: '/api/w/paper/requests', deck: 'book' }
	});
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
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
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
		at, dir, contentRoot, dataDir, root, list, copies: at(dataDir),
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
	// 같은 내용을 다시 적어도 앞의 사본을 덮지 않는다.
	const again = await copies.keep(talk, copy);
	expect(await copies.read(talk, again)).toEqual({ name: again, ...copy });
	expect(again).not.toBe(name);
	expect(await list()).toHaveLength(2);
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
	await age(7 * DAY - 60_000);
	// 이름과 자리만 보고 가리는지 드러나도록, 이 콘텐츠에서 적은 지난 사본과 내용이 같다.
	const expired = await readFile(join(root, file), 'utf8');
	for (const path of [other, outside]) {
		await writeFile(path, expired);
		await utimes(path, new Date(0), new Date(0));
	}
	await symlink(contentRoot, join(root, 'e'.repeat(64)));
	// 기한 안에 다시 열면 그때부터 7일을 다시 센다.
	const fileOf = async (name: string) => join(root, (await list()).find((path) => path.endsWith(name + '.json')) ?? '');
	expect((await copies.read({ id: 'used' }, used))?.text).toBe('연 덱');
	expect(Date.now() - (await stat(await fileOf(used))).mtimeMs).toBeLessThan(DAY);
	const opened = async (ago: number) => { const time = new Date(Date.now() - ago); await utimes(await fileOf(old), time, time); };
	const left = async () => (await list()).filter((path) => path.endsWith(old + '.json')).length;
	await copies.keep({ id: 'new' }, copyOf('새 덱'));
	expect(await left()).toBe(1);
	await opened(7 * DAY + 60_000);
	expect([await copies.read(talk, old), await left()]).toEqual([undefined, 1]);
	await copies.keep({ id: 'new' }, copyOf('새 덱'));
	expect([await copies.read(talk, old), await left()]).toEqual([undefined, 0]);
	expect((await copies.read({ id: 'used' }, used))?.text).toBe('연 덱');
	expect([await readFile(other, 'utf8'), await readFile(outside, 'utf8')]).toEqual([expired, expired]);
});

const deckCopy = (id: string, title: string) => copyOf(format({ ...book, id, title }));
/** 모은 덱의 id와 제목이다. */
const titlesOf = async (copies: ReturnType<typeof createPresentCopies>) =>
	(await copies.decks()).map(({ path, bytes }) => path.split('/')[1] + ' ' + JSON.parse(Buffer.from(bytes).toString()).title).sort();

it('다시 열 수 있는 라이브 발표의 덱만 모은다. 작업 공간과 다른 콘텐츠의 사본, 7일 넘게 열지 않은 사본은 빼고, 아무것도 지우지 않는다', async () => {
	const { copies, root, list, age, contentRoot, dataDir, dir } = await store();
	expect(await copies.decks()).toEqual([]);
	const old = await copies.keep(talk, deckCopy('talk', '오래된 판'));
	await age(8 * DAY);
	// 세지 않는 사본은 치우기 전이라도 열리지 않는다. 그 장면이 지워졌을 수 있다.
	expect([await titlesOf(copies), await copies.read(talk, old), (await list()).length]).toEqual([[], undefined, 1]);
	await age(7 * DAY - 60_000);
	expect((await copies.read(talk, old))?.name).toBe(old);
	expect(await titlesOf(copies)).toEqual(['talk 오래된 판']);

	const other = createPresentCopies({ dataDir, contentRoot: contentRoot + '-other', folder: (folder) => outsideSources(folder, [contentRoot]) });
	await copies.keep(talk, deckCopy('talk', '새 판'));
	await copies.keep({ ...talk, workspace: 'paper' }, deckCopy('talk', '실험의 판'));
	await other.keep(talk, deckCopy('talk', '다른 콘텐츠의 판'));
	// 발표는 링크로 옮겨 둔 폴더의 사본도 연다.
	const before = await readdir(root);
	const moved = await copies.keep({ id: 'moved' }, deckCopy('moved', '옮긴 판'));
	const [home] = (await readdir(root)).filter((name) => !before.includes(name));
	await rename(join(root, home), join(dir, 'elsewhere'));
	await symlink(join(dir, 'elsewhere'), join(root, home));
	expect((await copies.read({ id: 'moved' }, moved))?.name).toBe(moved);
	expect(await titlesOf(copies)).toEqual(['moved 옮긴 판', 'talk 새 판', 'talk 오래된 판']);
	expect(await titlesOf(other)).toEqual(['talk 다른 콘텐츠의 판']);
});

it('발표로 열 수 없는 사본이 섞여도 나머지를 모은다. 잠깐 읽지 못한 것일 수 있으면 던진다', async () => {
	const { at: another, copies, root, list, contentRoot } = await store();
	await copies.keep(talk, deckCopy('talk', '성한 판'));
	const [good] = await list();
	const at = (body: string) => join(root, dirname(good), createHash('sha256').update(body).digest('hex') + '.json');
	await copies.keep({ id: 'cut' }, copyOf('{'));
	const texts = [
		'null', JSON.stringify({ id: 'talk', title: '꼴이 틀린 판', segments: [{ scene: 'lone' }] }), JSON.stringify({ ...book, id: 'talk', v: 9999 }),
		JSON.stringify({ ...book, id: 'other' }), JSON.stringify({ ...book, id: 'talk', segments: [book.segments[0], book.segments[0]] })
	];
	for (const body of ['{', 'null', JSON.stringify({ originals: [] }), ...texts.map((text) => JSON.stringify(copyOf(text)))]) await writeFile(at(body), body);
	await writeFile(at('바뀌기 전'), JSON.stringify(deckCopy('talk', '바뀐 판')));
	// 허브가 적지 않은 이름은 읽지 않으므로, 읽을 수 없어도 멈추지 않는다.
	await writeFile(join(root, good + '.bak'), await readFile(join(root, good)), { mode: 0 });
	await mkdir(at('폴더'));
	await symlink(join(root, '없는 파일'), at('끊긴 링크'));
	await symlink('x'.repeat(256), at('이름이 너무 긴 곳으로 가는 링크'));
	// 문자열로 읽을 수 없을 만큼 크다. 허브는 이런 사본을 적지 않고 발표로도 열지 않는다.
	await writeFile(at('아주 큰 파일'), '');
	await truncate(at('아주 큰 파일'), 3 * 1024 ** 3);
	execFileSync('mkfifo', [at('파이프')]);
	await symlink(at('파이프'), at('파이프로 가는 링크'));
	await writeFile(join(root, 'd'.repeat(64)), '');
	await symlink(join(root, '없는 폴더'), join(root, 'c'.repeat(64)));
	expect(await titlesOf(copies)).toEqual(['talk 성한 판']);
	const nameOf = (body: string) => createHash('sha256').update(body).digest('hex');
	for (const body of ['아주 큰 파일', '파이프', '폴더', '끊긴 링크']) expect(await copies.read(talk, nameOf(body)), body).toBeUndefined();
	// 데이터 폴더가 콘텐츠로 이어져 있어도 모으면서 지우지 않는다.
	const outside = join(contentRoot, 'f'.repeat(64) + '.json');
	await writeFile(outside, '');
	await utimes(outside, new Date(0), new Date(0));
	await symlink(contentRoot, join(root, 'e'.repeat(64)));
	expect(await titlesOf(copies)).toEqual(['talk 성한 판']);
	expect(await readFile(outside, 'utf8')).toBe('');

	// 같은 칸을 두 번 적은 사본은 발표처럼 뒤의 것으로 읽는다.
	const twice = JSON.stringify(copyOf('{"title":"앞의 판",' + JSON.stringify({ ...book, id: 'talk', title: '뒤의 판' }).slice(1)));
	await writeFile(at(twice), twice);
	expect(await titlesOf(copies)).toEqual(['talk 뒤의 판', 'talk 성한 판']);
	const read = (await copies.decks()).map(({ bytes }) => Buffer.from(bytes).toString()).filter((text) => text.includes('뒤의 판'));
	expect([read.length, read[0].includes('앞의 판')]).toEqual([1, false]);

	// 읽을 권한이 없는 사본은 어느 덱의 것이든 발표로도 열리지 않으므로 나머지를 막지 않는다.
	const paper = await copies.keep({ ...talk, workspace: 'paper' }, deckCopy('talk', '실험의 판'));
	const locked = (await list()).find((file) => file.endsWith(paper + '.json')) ?? '';
	await chmod(join(root, locked), 0);
	expect(await titlesOf(copies)).toEqual(['talk 뒤의 판', 'talk 성한 판']);
	await chmod(join(root, good), 0);
	expect(await titlesOf(copies)).toEqual(['talk 뒤의 판']);
	await expect(copies.read(talk, good.slice(65, -5))).rejects.toThrow('EACCES');
	await expect(another('\0').decks()).rejects.toThrow('null bytes');
	// 들어갈 수 없는 폴더의 사본은 열리지 않는다. 이름만 읽지 못하는 폴더의 사본은 주소로 열리므로 모르는 채 넘어가지 않는다.
	const moved = await copies.keep({ id: 'moved' }, deckCopy('moved', '이름을 읽지 못하는 판'));
	const home = join(root, dirname((await list()).find((file) => file.endsWith(moved + '.json')) ?? ''));
	onTestFinished(() => chmod(home, 0o700));
	await chmod(home, 0);
	await expect(copies.read({ id: 'moved' }, moved)).rejects.toThrow('EACCES');
	expect(await titlesOf(copies)).toEqual(['talk 뒤의 판']);
	await chmod(home, 0o300);
	expect((await copies.read({ id: 'moved' }, moved))?.name).toBe(moved);
	await expect(copies.decks()).rejects.toThrow('EACCES');
});

it('라이브 발표의 사본을 적을 때만 알린다', async () => {
	const { contentRoot, dataDir } = await store();
	const changed = vi.fn();
	const copies = createPresentCopies({ dataDir, contentRoot, folder: (folder) => outsideSources(folder, [contentRoot]), changed });
	const name = await copies.keep(talk, deckCopy('talk', '판'));
	expect(changed).toHaveBeenCalledTimes(1);
	await copies.keep({ ...talk, workspace: 'paper' }, deckCopy('talk', '실험의 판'));
	await copies.read(talk, name);
	expect(changed).toHaveBeenCalledTimes(1);
});

it('데이터 폴더를 함께 쓰는 다른 콘텐츠의 사본은 기한이 지나 보여도 치우지 않는다. 그 콘텐츠의 허브가 치운다', async () => {
	const { copies, age, root, list, contentRoot, dataDir } = await store();
	const other = createPresentCopies({ dataDir, contentRoot: contentRoot + '-other', folder: (folder) => outsideSources(folder, [contentRoot]) });
	const name = await copies.keep(talk, deckCopy('talk', '다시 여는 판'));
	const [file] = await list();
	// 콘텐츠를 적지 않은 앞 판의 사본과, 여기까지만 적은 파일이다.
	const former = JSON.stringify(deckCopy('talk', '앞 판의 허브가 적은 판'));
	const formerFile = join(root, dirname(file), createHash('sha256').update(former).digest('hex') + '.json');
	const halfway = join(root, dirname(file), '01234567-89ab-cdef-0123-456789abcdef.tmp');
	await writeFile(formerFile, former);
	await writeFile(halfway, '{');
	await age(8 * DAY + HOUR);
	await utimes(halfway, new Date(0), new Date(0));

	const theirs = await other.keep(talk, deckCopy('talk', '다른 콘텐츠의 판'));
	expect((await readdir(root, { recursive: true })).filter((path) => path.endsWith('.tmp'))).toEqual([]);
	expect(await list()).toHaveLength(3);
	// 이 허브가 기한 안에 열어 놓고 연 때를 늦게 적었어도 그 발표는 남는다.
	const now = new Date();
	await utimes(join(root, file), now, now);
	expect([await titlesOf(copies), (await copies.read(talk, name))?.name]).toEqual([['talk 다시 여는 판'], name]);

	await age(8 * DAY);
	const next = await copies.keep(talk, deckCopy('talk', '이 콘텐츠의 새 판'));
	expect((await list()).map((path) => path.slice(65)).sort()).toEqual([next, theirs, formerFile.slice(-69, -5)].map((kept) => kept + '.json').sort());
});

it('남의 사본까지 치우는 앞 판의 허브가 지난 사본을 지우는 사이에 같은 덱을 다시 적어도 새 사본은 남는다', async () => {
	const { copies, age, root, list } = await store();
	const copy = deckCopy('talk', '다시 연 판');
	await copies.keep(talk, copy);
	await age(8 * DAY);
	// 앞 판의 허브는 이 자리를 지난 것으로 보고 지우기로 했다.
	const [chosen] = await list();
	const again = await copies.keep(talk, copy);
	await rm(join(root, chosen), { force: true });
	expect((await copies.read(talk, again))?.text).toBe(copy.text);
	expect(await titlesOf(copies)).toEqual(['talk 다시 연 판']);
});

it('지난 사본을 치우려고 보는 사이에 다시 연 사본은, 그 뒤에 기기가 오래 잠들어도 남는다', async () => {
	const { copies, age } = await store();
	const name = await copies.keep(talk, deckCopy('talk', '다시 연 판'));
	await age(6 * DAY + 22 * HOUR);
	const now = Date.now();
	vi.useFakeTimers({ toFake: ['Date'], now });
	const { lstat: original } = fs.promises;
	const restore = () => { vi.restoreAllMocks(); syncBuiltinESMExports(); };
	onTestFinished(() => { vi.useRealTimers(); restore(); });
	const opened = vi.fn();
	vi.spyOn(fs.promises, 'lstat').mockImplementation(async (path, options) => {
		const info = await original(path, options);
		if (String(path).endsWith(name + '.json')) {
			restore();
			opened((await copies.read(talk, name))?.name);
			vi.setSystemTime(now + 27 * HOUR);
		}
		return info;
	});
	syncBuiltinESMExports();
	await copies.keep({ id: 'next' }, deckCopy('next', '다음 발표'));
	expect(opened).toHaveBeenCalledExactlyOnceWith(name);
	expect([await titlesOf(copies), (await copies.read(talk, name))?.name]).toEqual([['next 다음 발표', 'talk 다시 연 판'], name]);
});

it('파일 시스템이 대소문자를 가리지 않아 열리는 사본은 목록의 이름이 달라도 모은다', async () => {
	const { copies, root, list } = await store();
	const name = await copies.keep(talk, deckCopy('talk', '대문자로 바뀐 판'));
	const [file] = await list();
	const home = join(root, dirname(file));
	await rename(join(home, name + '.json'), join(home, name.toUpperCase() + '.JSON'));
	await rename(home, join(root, dirname(file).toUpperCase()));
	// 대소문자를 가리는 파일 시스템에서는 열리지도 않는다.
	const opens = await copies.read(talk, name) !== undefined;
	expect(await titlesOf(copies)).toEqual(opens ? ['talk 대문자로 바뀐 판'] : []);
});

it('여는 사이에 기한이 지나면 되살리지 않는다. 연 때를 적지 못하면 기한이 늘지 않고, 지난 뒤에는 어느 허브에서도 열리지도 세지도 않는다', async () => {
	const { copies, at, dataDir, age, list, root } = await store();
	const name = await copies.keep(talk, deckCopy('talk', '오래된 판'));
	await age(7 * DAY - 2 * HOUR);
	const written = async () => (await stat(join(root, (await list())[0]))).mtimeMs;
	const before = await written();
	const now = Date.now();
	vi.useFakeTimers({ toFake: ['Date'], now });
	/** 가져다 쓰는 쪽도 바꾼 함수를 부르게 한다. */
	const restore = () => { vi.restoreAllMocks(); syncBuiltinESMExports(); };
	onTestFinished(() => { vi.useRealTimers(); restore(); });
	// 파일을 읽는 동안 기기가 잠들어 기한을 넘긴다. 깨어나 세는 쪽이 이 사본을 빼면 그 장면을 지울 수 있다.
	const { readFile: original } = fs.promises;
	let counted: string[] | undefined;
	vi.spyOn(fs.promises, 'readFile').mockImplementation(async (path, options) => {
		restore();
		vi.setSystemTime(now + 3 * HOUR);
		counted = await titlesOf(copies);
		return original(path, options);
	});
	syncBuiltinESMExports();
	const slow = await copies.read(talk, name);
	expect([counted, slow, await written()]).toEqual([[], undefined, before]);

	vi.setSystemTime(now);
	vi.spyOn(fs, 'utimesSync').mockImplementation(() => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); });
	syncBuiltinESMExports();
	// 다시 켠 허브도 이 허브와 똑같이 가린다.
	const again = at(dataDir);
	const seen = () => Promise.all([copies, again].map(async (hub) => [await titlesOf(hub), (await hub.read(talk, name))?.name]));
	vi.setSystemTime(now + HOUR);
	expect(await seen()).toEqual([[['talk 오래된 판'], name], [['talk 오래된 판'], name]]);
	vi.setSystemTime(now + 3 * HOUR);
	expect(await seen()).toEqual([[[], undefined], [[], undefined]]);
});

it('멈춘 동안에는 모은 덱이 늘지 않는다. 새 발표는 이을 때까지 기다리고, 적어 둔 사본은 그대로 열린다', async () => {
	const { copies, age, list } = await store();
	const old = await copies.keep(talk, deckCopy('talk', '오래된 판'));
	await age(7 * DAY - 60_000);
	const near = await copies.keep({ id: 'near' }, deckCopy('near', '새 판'));
	const adding = copies.keep(talk, deckCopy('talk', '멈추기 전에 적기 시작한 판'));
	await copies.pause();
	expect(await titlesOf(copies)).toEqual(['near 새 판', 'talk 멈추기 전에 적기 시작한 판', 'talk 오래된 판']);
	await adding;

	const kept = vi.fn();
	const waiting = copies.keep(talk, deckCopy('talk', '멈춘 동안의 판')).then(kept);
	const opened = Promise.all([copies.read(talk, old), copies.read({ id: 'near' }, near)]).then((found) => found.map((copy) => copy?.name));
	expect(await Promise.race([opened, delay(5_000, '기다린다')])).toEqual([old, near]);
	await delay(100);
	expect([kept.mock.calls.length, (await list()).length]).toEqual([0, 3]);
	copies.resume();
	await waiting;
	expect((await list()).length).toBe(4);
	// 다시 멈추고 이을 수 있다. 멈추지 않았을 때 이어도 탈이 없다.
	await copies.pause();
	copies.resume();
	copies.resume();
	await copies.keep(talk, deckCopy('talk', '이은 뒤의 판'));
	expect(await list()).toHaveLength(5);
});

it('데이터 폴더나 그 안의 폴더가 콘텐츠 리포로 이어지면 적지 않는다', async () => {
	const { at, copies, contentRoot, dataDir } = await store();
	await expect(at(join(contentRoot, 'data')).keep(talk, copyOf('덱'))).rejects.toThrow('쓸 수 없다');
	await mkdir(dataDir);
	await symlink(contentRoot, join(dataDir, 'presents'));
	await expect(copies.keep(talk, copyOf('덱'))).rejects.toThrow('쓸 수 없다');
	expect(await readdir(contentRoot)).toEqual([]);
});

it.each(['', '/w/paper'])('발표 준비에서 확인한 원문으로만 두 창을 열고, 바뀐 판은 거절한다 (%s)', async (base) => {
	const repo = await fixture();
	if (base) await experiment(repo.root);
	const { hub, page, save } = await open(repo, base);
	const deck = base + '/decks/book';
	const address = async () => {
		const response = await fetch(hub.url + '/api' + deck);
		expect(response.status).toBe(200);
		const tag = response.headers.get('etag');
		expect(tag).toBe(tagOf(await response.text()));
		return '?saved=' + tag?.slice(1, -1);
	};
	const condition = await address();
	const latest = '?source=saved';
	const talk = await page('/present' + condition);
	expect(talk).toMatchObject({ title: '책', presenter: deck + '/presenter' + latest });
	const notes = await page(talk.presenter);
	expect(await page('/presenter' + condition)).toEqual(notes);
	expect(notes.frame.split('?')[0]).toBe(deck + '/card');
	expect(notes.frame).not.toContain('copy=');
	expect((await page(notes.frame)).title).toBe('책');
	expect(await repo.head()).toBe(repo.initial);
	expect((await save(titled('다른 곳에서 고친 제목'), original)).status, hub.output()).toBe(204);
	for (const path of ['/present', '/presenter']) {
		for (const [query, status] of [[condition, 409], [condition + '&copy=', 400], [condition + '&' + condition.slice(1), 400], ['?saved=', 400]] as const) {
			const response = await fetch(hub.url + deck + path + query);
			expect(response.status).toBe(status);
			expect(response.headers.get('cache-control')).toBe('no-store');
			const message = await response.text();
			expect(message).toContain('발표 준비');
			expect(message).not.toContain('다른 곳에서 고친 제목');
		}
	}
	const revised = await address();
	expect(revised).not.toBe(condition);
	expect(await page('/present' + revised)).toMatchObject({ title: '다른 곳에서 고친 제목', presenter: deck + '/presenter' + latest });
	expect(await page('/present' + latest)).toEqual(await page('/present' + revised));
	expect(await page(talk.presenter)).toEqual(await page('/presenter' + revised));
	expect(await page('/present')).toMatchObject({ title: '다른 곳에서 고친 제목', presenter: deck + '/presenter' });
	if (base) expect((await page('/decks/book/present' + condition)).title).toBe('책');
});

it.each(['', '/w/manual'])('발표 준비에서 커밋과 작업 파일이 다르면 두 창의 첫 입장과 재개를 모두 보류한다 (%s)', async (base) => {
	const repo = await fixture();
	const root = base ? repo.root + '.workspaces/manual' : repo.root;
	if (base) await repo.git('worktree', 'add', '-q', '-b', 'manual', root);
	const { hub, page } = await open(repo, base);
	const deck = base + '/decks/book';
	const file = join(root, 'decks/book/deck.json');
	const input = format(titled('커밋 전의 문구'));
	const initial = '?saved=' + tagOf(original).slice(1, -1);
	const changed = '?saved=' + tagOf(input).slice(1, -1);
	const latest = '?source=saved';
	const probe = () => fetch(hub.url + deck + '/presenter' + latest, { method: 'HEAD' });
	const before = await probe();
	expect(before.headers.get('x-presenter-tag')).toBe(tagOf(original));
	expect((await page('/present' + initial)).title).toBe('책');
	await writeFile(file, input);
	const api = await fetch(hub.url + '/api' + deck);
	expect(api.headers.get('etag')).toBe(tagOf(original));
	expect(api.headers.get('x-deck-held')).toBe(base ? null : 'live');
	expect(api.headers.get('x-deck-writable')).toBe('0');
	const held = await probe();
	expect(held.status).toBe(409);
	expect(held.headers.has('x-presenter-tag')).toBe(false);
	expect(held.headers.get('cache-control')).toBe('no-store');
	for (const path of ['/present', '/presenter']) {
		for (const query of [initial, changed, latest]) {
			const refused = await fetch(hub.url + deck + path + query);
			expect(refused.status).toBe(409);
			expect(await refused.text()).not.toContain('커밋 전의 문구');
		}
	}
	expect((await page('/present')).title).toBe('커밋 전의 문구');
	expect(await repo.head()).toBe(repo.initial);
	expect(await readFile(file, 'utf8')).toBe(input);
	await writeFile(file, original);
	expect((await probe()).headers.get('x-presenter-tag')).toBe(tagOf(original));
	expect((await page('/present' + latest)).title).toBe('책');
});

it('다른 실험을 반영하는 검사가 끝나기 전에 저장본 발표와 발표자 보기의 재확인이 끝난다', async () => {
	const repo = await fixture();
	const trial = join(repo.dir, 'proposal');
	await repo.git('worktree', 'add', '-q', '-b', 'proposal', trial);
	await writeFile(join(trial, 'decks/book/deck.json'), format(titled('반영할 제목')));
	await gitIn(trial)('commit', '-qam', '제목 바꾸기');
	await experiment(repo.root);
	const { hub, barrier, page } = await open(repo, '/w/paper');
	const base = hub.url + '/w/paper/decks/book/';
	const resumed = '?source=saved';
	const initial = '?saved=' + tagOf(original).slice(1, -1);
	expect((await page('/present' + initial)).title).toBe('책');
	const builds = await barrier.starts();
	await barrier.hold();
	const landing = fetch(hub.url + '/api/hub/land', {
		method: 'POST', body: JSON.stringify({ branch: 'proposal' }),
		headers: { origin: hub.url, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION }
	});
	try {
		await barrier.started(builds + 1);
		// 검사를 풀기 전 응답이 와야 한다. 시간 제한은 회귀 시 시험을 끝내기 위한 것이다.
		const signal = AbortSignal.timeout(15_000);
		const probe = await fetch(base + 'presenter' + resumed, { method: 'HEAD', signal });
		expect(probe.status).toBe(200);
		expect(probe.headers.get('x-presenter-tag')).toBe(tagOf(original));
		for (const route of ['present' + initial, 'present' + resumed, 'presenter' + resumed]) {
			const response = await fetch(base + route, { signal });
			expect(response.status).toBe(200);
			expect(await response.text()).toContain('책');
		}
	} finally {
		await barrier.open();
	}
	expect((await landing).status, hub.output()).toBe(200);
});
