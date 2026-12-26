/** 빌드한 허브가 실제로 구운 파일을 보관한다. 배선과 주소, 알림, 저장 도중 꺼진 뒤의 복구를 실제 프로세스와 Git으로 확인한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { HUB } from '../helpers/build.ts';
import type { Hub } from '../helpers/hub.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';
import { fixture, format, interrupt, listen } from './deck-save-fixture.ts';

vi.setConfig({ testTimeout: 300_000 });

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const tagOf = (bytes: Uint8Array | string) => '"' + sha(bytes) + '"';
const deckFile = 'decks/talk/deck.json';
const segment = { sceneVersion: 1, seed: 1, beats: [] };
const talk = {
	v: 1, id: 'talk', title: '발표', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [
		{ ...segment, id: 'cover', scene: 'title', props: { title: '첫 장' }, notes: '쓰는 노트' },
		{ ...segment, id: 'card', scene: 'card', props: { title: '둘째' } }
	]
};

/** 덱 하나와 내용 저장소의 장면 하나가 든 저장소다. 구운 것과 세대는 허브를 다시 켜도 남는 폴더에 둔다. */
async function open(files: Record<string, string> = {}) {
	const repo = await fixture();
	const { root, git } = repo;
	const data = join(repo.dir, 'data');
	const commit = async (changes: Record<string, string>) => {
		for (const [path, text] of Object.entries(changes)) {
			await mkdir(dirname(join(root, path)), { recursive: true });
			await writeFile(join(root, path), text);
		}
		await git('add', '-A');
		await git('commit', '-qm', '내용');
		return repo.head();
	};
	await git('rm', '-rq', 'decks');
	const scenes = await commit({ 'scenes/card/scene.ts': sceneTs('card'), 'scenes/card/Scene.svelte': sceneSvelte('고치기 전') });
	await commit({ [deckFile]: format(talk), ...files });
	const start = (nodeArgs?: string[], env: Record<string, string> = {}) => repo.start(nodeArgs, {
		HUB_DATA_DIR: data, HUB_CACHE_DIR: join(repo.dir, 'cache'), HUB_TEST_SKIP_BAKE: '', ...env
	});
	const send = async (hub: Hub, method: string, url: string, body: object | null, headers: Record<string, string>) => {
		const response = await fetch(hub.url + url, {
			method, body: body && JSON.stringify(body), headers: { origin: hub.url, 'content-type': 'application/json', ...headers }
		});
		const raw = await response.text();
		expect(raw).not.toContain(repo.dir);
		return { status: response.status, body: raw ? JSON.parse(raw) : null };
	};
	/** 화면처럼 굽기가 끝날 때까지 같은 요청을 다시 보낸다. */
	const keep = async (hub: Hub, name = '봄 학회', etag = tagOf(format(talk))) => {
		for (const deadline = Date.now() + 120_000; ;) {
			const answer = await send(hub, 'POST', '/api/finals', { deck: 'talk', etag, name }, {});
			if (answer.status !== 202) return answer;
			expect(answer.body).toEqual({ state: 'checking' });
			if (Date.now() > deadline) throw new Error('굽기가 끝나지 않습니다.\n' + hub.output());
			await pause(300);
		}
	};
	const list = async (hub: Hub) => {
		const response = await fetch(hub.url + '/finals.json');
		expect([response.status, response.headers.get('x-hub-event-revision') !== null], hub.output()).toEqual([200, true]);
		return response.json();
	};
	const get = async (hub: Hub, url: string, headers: Record<string, string> = {}) => {
		const response = await fetch(hub.url + url, { headers });
		return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
	};
	const clean = async () => {
		expect(await git('status', '--porcelain')).toBe('');
		for (const left of ['hub-write.json', 'hub-restore']) expect(existsSync(join(root, '.git', left)), left).toBe(false);
	};
	return { ...repo, data, scenes, commit, start, send, keep, list, get, clean };
}

it('구운 그대로 보관하고, 덱을 지우고 장면을 고치고 굽기를 모두 잃어도 그때의 파일을 열며 그때의 모습으로 새 덱을 만든다', async () => {
	const f = await open();
	const hub = await f.start();
	const events = await listen(hub, '/events');
	const made = await f.keep(hub);
	expect(made.status, JSON.stringify(made.body) + hub.output()).toBe(201);
	const { final } = made.body;
	expect(final).toMatchObject({ name: '봄 학회', deck: { id: 'talk', title: '발표', exists: true }, slides: 2, stops: 2, cover: true });
	await expect.poll(() => events.count('finals')).toBe(1);
	const at = '/finals/' + final.id;

	// 자동 굽기가 검사까지 마친 바로 그 바이트이고, 줄이거나 바꾸지 않고 준다.
	const baked = await readFile(join(f.data, 'bakes/talk/latest/deck.html'));
	const html = await f.get(hub, at, { 'accept-encoding': 'gzip' });
	expect(html.bytes.equals(baked)).toBe(true);
	expect(Object.fromEntries(html.headers)).toMatchObject({
		'content-type': 'text/html; charset=utf-8', 'content-length': String(baked.length), etag: tagOf(baked),
		'cache-control': 'no-cache, no-transform'
	});
	expect(html.headers.has('content-encoding')).toBe(false);
	expect((await f.get(hub, at, { 'if-none-match': tagOf(baked) })).status).toBe(304);
	expect(final.size).toBe(baked.length);
	const download = await f.get(hub, at + '?download');
	expect(download.headers.get('content-disposition')).toContain("filename*=UTF-8''" + encodeURIComponent('봄 학회.html'));
	expect(download.bytes.equals(baked)).toBe(true);
	const [cover, card] = [await f.get(hub, '/decks/talk/thumbnails/0'), await f.get(hub, '/decks/talk/thumbnails/1')];
	expect([cover.status, card.status]).toEqual([200, 200]);
	expect((await f.get(hub, at + '/cover')).bytes.equals(cover.bytes)).toBe(true);
	expect(JSON.parse(await f.git('show', 'HEAD:finals/' + final.id + '/deck.json'))).toEqual({
		...talk, segments: [talk.segments[0], { ...talk.segments[1], scene: 'card@' + f.scenes }]
	});
	expect(await f.keep(hub)).toEqual({ status: 200, body: made.body });

	// 고친 뒤에는 앞에서 본 태그로 보관하지 못한다.
	expect((await f.send(hub, 'PUT', '/api/decks/talk', { ...talk, title: '고친 발표' }, { 'if-match': tagOf(format(talk)) })).status).toBe(204);
	expect((await f.keep(hub, '여름 학회')).status).toBe(412);
	expect((await f.send(hub, 'DELETE', '/api/decks/talk', null, { 'if-match': tagOf(await readFile(join(f.root, deckFile))) })).status).toBe(200);
	expect((await f.list(hub)).finals).toEqual([{ ...final, deck: { ...final.deck, exists: false } }]);
	expect(events.count('finals')).toBe(1);
	await events.close();
	await hub.close();

	await f.commit({ 'scenes/card/Scene.svelte': sceneSvelte('고친 뒤') });
	for (const folder of ['data', 'cache']) await rm(join(f.dir, folder), { recursive: true });
	const later = await f.start(undefined, { HUB_TEST_SKIP_BAKE: '1' });
	expect((await f.get(later, at)).bytes.equals(baked)).toBe(true);
	expect((await f.get(later, at + '/cover')).bytes.equals(cover.bytes)).toBe(true);
	const again = await f.send(later, 'POST', '/api/decks/again', { final: final.id, title: '다시 하는 발표' }, { 'if-none-match': '*' });
	expect(again.status, JSON.stringify(again.body) + later.output()).toBe(201);
	expect(JSON.parse(await readFile(join(f.root, 'decks/again/deck.json'), 'utf8'))).toMatchObject({
		id: 'again', title: '다시 하는 발표', derivedFrom: 'talk', segments: [{ scene: 'title' }, { scene: 'card@' + f.scenes }]
	});
	const drawn = async (stop: number) => f.get(later, '/decks/again/thumbnails/' + stop);
	await expect.poll(async () => (await drawn(1)).status, { timeout: 60_000, interval: 500 }).toBe(200);
	expect((await drawn(0)).bytes.equals(cover.bytes)).toBe(true);
	expect((await drawn(1)).bytes.equals(card.bytes)).toBe(true);

	const notices = await listen(later, '/events');
	const change = (method: string, body: object | null, headers: Record<string, string>) => f.send(later, method, '/api' + at, body, headers);
	const renamed = await change('PUT', { name: '봄 학회 마지막' }, { 'if-match': final.etag });
	expect(renamed).toMatchObject({ status: 200, body: { final: { id: final.id, name: '봄 학회 마지막' } } });
	const removed = await change('DELETE', null, { 'if-match': renamed.body.final.etag });
	expect(removed).toEqual({ status: 200, body: { commit: await f.head() } });
	expect((await f.get(later, at)).status).toBe(404);
	expect(await change('POST', { undelete: removed.body.commit }, { 'if-none-match': '*' })).toEqual({ status: 201, body: renamed.body });
	expect((await f.get(later, at)).bytes.equals(baked)).toBe(true);
	await expect.poll(() => notices.count('finals')).toBe(3);
	await notices.close();
	await f.clean();
});

it.each([['옮기기 직전', 'before'], ['옮긴 직후', 'after']] as const)(
	'보관하면서 브랜치를 %s 허브가 꺼져도, 다시 켜면 최종본이 온전히 있거나 온전히 없다', async (_, step) => {
		const f = await open();
		const start = await f.head();
		const hub = await f.start(interrupt(step, 'main'));
		await expect(f.keep(hub), hub.output()).rejects.toThrow('fetch failed');
		const { from, to } = JSON.parse(await readFile(join(f.root, '.git/hub-write.json'), 'utf8'));
		expect([from, await f.head()]).toEqual([start, step === 'before' ? start : to]);
		expect(existsSync(join(f.root, 'finals'))).toBe(false);

		const again = await f.start();
		const { writable, finals, unreadable } = await f.list(again);
		expect([writable, finals.length, unreadable]).toEqual([true, step === 'before' ? 0 : 1, []]);
		await f.clean();
		const made = await f.keep(again);
		expect(made.status, JSON.stringify(made.body) + again.output()).toBe(step === 'before' ? 201 : 200);
		const { final } = made.body;
		if (step === 'after') expect(finals).toEqual([final]);
		expect(await readdir(join(f.root, 'finals'))).toEqual([final.id]);
		expect(await readdir(join(f.root, 'finals', final.id))).toEqual([expect.stringMatching(/^cover\./), 'deck.html', 'deck.json', 'final.json']);
		expect((await f.get(again, '/finals/' + final.id)).bytes.equals(await readFile(join(f.data, 'bakes/talk/latest/deck.html')))).toBe(true);
		await f.clean();
	}
);

const id = '2026-12-28-1a2b3c4d';
const folder = 'finals/' + id;
const html = '<!doctype html><title>구운 덱</title>';
const record = JSON.stringify({
	v: 1, id, name: '봄 학회', made: '2026-12-28T05:12:33.000Z', deck: { id: 'talk', title: '발표' }, commit: 'a'.repeat(40),
	html: { sha256: sha(html), size: Buffer.byteLength(html) }, slides: 2, stops: 2
}, null, '\t') + '\n';
/** 굽지 않고 커밋해 둔 최종본이다. */
const stored = (deck: object) => ({
	[folder + '/final.json']: record, [folder + '/deck.html']: html, [folder + '/deck.json']: format(deck), [folder + '/cover.webp']: '그림'
});

it('최종본이 쓰던 테마와 매체가 이제 없으면 저장 검사가 막고, 무엇이 없는지 알린다', async () => {
	const image = { ...segment, id: 'photo', scene: 'full-image', props: { image: 'media:' + 'a'.repeat(64), caption: '' } };
	const f = await open(stored({ ...talk, theme: 'gone', segments: [talk.segments[0], image] }));
	const before = await f.head();
	const hub = await f.start(undefined, { HUB_TEST_SKIP_BAKE: '1' });
	const answer = await f.send(hub, 'POST', '/api/decks/again', { final: id, title: '다시 하는 발표' }, { 'if-none-match': '*' });
	expect(answer, hub.output()).toEqual({ status: 422, body: {
		message: '최종본으로 덱을 만들지 못했습니다. 테마 「gone」: 없거나 테마 검사에 걸려 쓸 수 없습니다. 2번 슬라이드의 「그림」 칸: 그림·영상의 등록 기록이나 파일이 없습니다.'
	} });
	expect(await f.head()).toBe(before);
	await f.clean();
});

it('최종본의 파일을 절반만 치운 채 꺼져도, 다시 켜면 폴더까지 없고 그 커밋으로 되돌린다', async () => {
	const f = await open(stored(talk));
	const tree = await f.git('ls-tree', '-r', 'HEAD', folder);
	const hub = await f.start(['--import', join(HUB, 'tests/helpers/write-interrupt.ts')], {
		HUB_TEST_SKIP_BAKE: '1', PH_INTERRUPT_AFTER_RENAME: join(f.root, '.git/hub-restore/old-1')
	});
	await expect(f.send(hub, 'DELETE', '/api/' + folder, null, { 'if-match': tagOf(record) }), hub.output()).rejects.toThrow('fetch failed');
	const { to } = JSON.parse(await readFile(join(f.root, '.git/hub-write.json'), 'utf8'));
	expect([await f.head(), (await readdir(join(f.root, folder))).length]).toEqual([to, 2]);

	const again = await f.start(undefined, { HUB_TEST_SKIP_BAKE: '1' });
	expect(await f.list(again)).toEqual({ writable: true, finals: [], unreadable: [] });
	expect(existsSync(join(f.root, folder))).toBe(false);
	await f.clean();
	const back = await f.send(again, 'POST', '/api/' + folder, { undelete: to }, { 'if-none-match': '*' });
	expect(back, again.output()).toMatchObject({ status: 201, body: { final: { id, name: '봄 학회', etag: tagOf(record) } } });
	expect(await f.git('ls-tree', '-r', 'HEAD', folder)).toBe(tree);
	expect((await f.get(again, '/' + folder)).bytes.toString()).toBe(html);
	await f.clean();
});
