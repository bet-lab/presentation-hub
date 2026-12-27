/** 저장이 끝나지 않은 덱의 발표. 빌드한 허브에서 검사를 붙들어 저장이 도는 동안을 만들고, 네 화면이 같은 사본을 읽는지 본다. */
import { createHash } from 'node:crypto';
import { readdir, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createPresentCopies } from '../../src/slices/deck-editing/index.server.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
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
		keep: async (deck: DeckJson, from: string, sent?: DeckJson) => {
			const response = await send('/present', 'POST', format(deck), { 'if-match': tagOf(from), ...(sent && { 'x-deck-sent': tagOf(format(sent)) }) });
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

it('저장이 도는 동안에도 누른 순간의 덱으로 발표를 열고, 네 화면이 같은 덱을 읽다가 그 편집이 저장되면 저장된 덱을 연다', async () => {
	const repo = await fixture();
	const { hub, barrier, page, save, keep } = await open(repo);
	const first = titled('먼저 보낸 제목');
	const shown = titled('누른 순간의 제목');
	const builds = await barrier.starts();
	await barrier.hold();
	const saving = save(first, original);
	await barrier.started(builds + 1);

	const copy = await keep(shown, original, first);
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
	// 저장된 것은 먼저 보낸 덱이라 누른 순간의 편집은 아직 사본에만 있다.
	expect((await page('/present' + copy)).title).toBe('누른 순간의 제목');
	expect((await save(shown, format(first))).status).toBe(204);
	const landed = await page('/present' + copy);
	expect(landed).toMatchObject({ title: '누른 순간의 제목', presenter: '/decks/book/presenter' });
	// 사본의 판은 그 덱이 저장된 판과 같다. 발표자 보기가 이 값으로 덱이 바뀌었는지 가린다.
	const inputOf = (frame: string) => new URL(frame, hub.url).searchParams.get('input');
	expect(inputOf((await page(landed.presenter)).frame)).toBe(inputOf(presenter.frame));
	const last = titled('발표를 연 뒤의 제목');
	expect((await save(last, format(shown))).status).toBe(204);
	expect((await page('/present' + copy)).title).toBe('발표를 연 뒤의 제목');
	// 사본으로 연 발표 화면이 아직 떠 있으면 거기서 여는 발표자 보기와 카드, 그림도 같은 덱이다.
	expect((await page(talk.presenter)).frame).toBe(presenter.frame);
	expect((await page(presenter.frame)).title).toBe('누른 순간의 제목');
	expect((await fetch(hub.url + picture)).status, hub.output()).toBe(200);
	// 되돌려 사본을 적을 때의 판과 바이트가 같아져도, 되돌린 편집이 다시 나오지 않는다.
	expect((await save(first, format(last))).status).toBe(204);
	expect((await page('/present' + copy)).title).toBe('먼저 보낸 제목');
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
	const copy = await keep(shown, original, titled('먼저 보낸 제목'));
	const talk = await page('/present' + copy);
	expect(talk).toMatchObject({ title: '실험의 제목', presenter: '/w/paper/decks/book/presenter' + copy });
	const presenter = await page(talk.presenter);
	expect(presenter.frame).toBe('/w/paper/decks/book/card' + copy);
	expect((await page(presenter.frame)).title).toBe('실험의 제목');
	expect((await page('/decks/book/present' + copy)).title).toBe('책');
	await barrier.open();
	expect((await saving).status, hub.output()).toBe(204);
	expect((await gitIn(tree.root)('show', 'HEAD:decks/book/deck.json'))).toContain('먼저 보낸 제목');
});

it('허브 밖에서 먼저 바뀐 덱을 보던 화면도 그 화면의 덱으로 발표한다', async () => {
	const repo = await fixture();
	const { page, save, keep } = await open(repo);
	expect((await save(titled('다른 탭의 제목'), original)).status).toBe(204);
	const copy = await keep(titled('이 화면의 제목'), original);
	expect((await page('/present' + copy)).title).toBe('이 화면의 제목');
	expect((await save(titled('그다음 제목'), format(titled('다른 탭의 제목')))).status).toBe(204);
	expect((await page('/present' + copy)).title).toBe('그다음 제목');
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
	expect(await status('POST', text, { ...good, 'x-deck-sent': 'abc' })).toBe(400);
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

const [t0, t1, t2] = ['0', '1', '2'].map((digit) => '"' + digit.repeat(64) + '"');
const talk = { id: 'talk' };
const DAY = 24 * 60 * 60 * 1000;

/** 허브 없이 사본의 폴더만 연다. open은 저장된 덱의 태그가 그 값일 때 발표 화면이 열 글이다. */
async function store() {
	const { dir: dataDir, cleanup } = await tempDir('ph-presents-');
	onTestFinished(cleanup);
	const copies = createPresentCopies({ dataDir, contentRoot: '/content' });
	const root = join(dataDir, 'presents');
	const list = async () => (await readdir(root, { recursive: true })).filter((name) => name.endsWith('.json'));
	return {
		copies,
		open: async (place: { id: string; workspace?: string }, name: string, tag: string | null) => (await copies.open(place, name, async () => tag))?.text,
		files: async () => (await list()).length,
		/** 적어 둔 사본을 모두 그만큼 오래전에 연 것으로 바꾼다. */
		age: async (ms: number) => {
			const time = new Date(Date.now() - ms);
			for (const name of await list()) await utimes(join(root, name), time, time);
		}
	};
}

it('편집이 들지 않은 판이 저장돼 있는 동안에만 발표 화면이 사본을 연다', async () => {
	const { copies, open } = await store();
	// 누를 때 t0에서 출발한 앞의 편집 t1을 저장하는 중이었다
	const name = await copies.keep(talk, { before: [t0, t1], text: '누른 덱' });
	expect(await open(talk, name, t0)).toBe('누른 덱');
	expect(await open(talk, name, t1)).toBe('누른 덱');
	expect(await open(talk, name, t2)).toBeUndefined();
	// 다른 곳에서 덱을 지웠다. 이 편집은 저장되지 않았다
	expect(await open(talk, name, null)).toBe('누른 덱');
});

it('이름과 덱, 작업 공간이 모두 맞아야 연다', async () => {
	const { copies, open } = await store();
	const name = await copies.keep(talk, { before: [t0], text: '라이브' });
	expect(await open({ id: 'other' }, name, t0)).toBeUndefined();
	expect(await open({ ...talk, workspace: 'paper' }, name, t0)).toBeUndefined();
	expect(await copies.read({ ...talk, workspace: 'paper' }, name)).toBeUndefined();
	expect(await open(talk, '../' + name, t0)).toBeUndefined();
	expect(await open(talk, 'f'.repeat(64), t0)).toBeUndefined();
	expect(await copies.read(talk, null)).toBeUndefined();
});

it('그 편집이 저장된 뒤에는 앞의 판으로 되돌려도 발표 화면에 다시 열지 않고, 이미 연 발표의 다른 창에만 준다', async () => {
	const { copies, open, files } = await store();
	const name = await copies.keep(talk, { before: [t0, t1], text: '누른 덱' });
	await copies.saved(talk, t1);
	expect(await open(talk, name, t1)).toBe('누른 덱');
	await copies.saved({ id: 'other' }, t2);
	expect(await open(talk, name, t0)).toBe('누른 덱');
	await copies.saved(talk, t2);
	for (const tag of [t0, t2, null]) expect(await open(talk, name, tag)).toBeUndefined();
	expect(await copies.read(talk, name)).toEqual({ name, text: '누른 덱' });
	expect(await files()).toBe(1);
	// 되돌린 덱에서 같은 편집을 다시 하고 누르면 새로 적는다
	expect(await copies.keep(talk, { before: [t0, t1], text: '누른 덱' })).toBe(name);
	expect(await open(talk, name, t0)).toBe('누른 덱');
});

it('마지막으로 연 지 7일이 지난 사본만 다음에 적을 때 지운다', async () => {
	const { copies, open, files, age } = await store();
	const old = await copies.keep(talk, { before: [t0], text: '옛 덱' });
	const used = await copies.keep({ id: 'used' }, { before: [t0], text: '연 덱' });
	await age(8 * DAY);
	expect(await open({ id: 'used' }, used, t0)).toBe('연 덱');
	await copies.keep({ id: 'new' }, { before: [t0], text: '새 덱' });
	expect(await files()).toBe(2);
	expect(await copies.read(talk, old)).toBeUndefined();
	expect(await open({ id: 'used' }, used, t0)).toBe('연 덱');
});
