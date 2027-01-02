/** 편집 탭의 File과 빌드한 서버를 연결해 실제 Git과 기기 매체 폴더에서 한 저장의 범위를 본다. */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { expect, it, onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { formatDeck, type DeckJson } from '../../src/slices/deck-editing/index.ts';
import { createDeckMedia } from '../../src/slices/deck-editing/media.client.ts';
import { contentTransferPlan, openDeviceMediaStore, openFolderMediaStore, uploadMedia, verifyMedia } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { builderBarrier, type BuilderBarrier } from '../helpers/builder-barrier.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';
import { clip, deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';
import { cli, post } from './theme-fixture.ts';

const url = '/api/decks/book';
const path = 'decks/book/deck.json';
const other = 'decks/other/deck.json';
const book: DeckJson = {
	v: 1, id: 'book', title: '책', canvas: { w: 1280, h: 720 }, theme: 'default', segments: []
};
const tag = (text: string) => '"' + sha256(Buffer.from(text)) + '"';
const original = formatDeck(book);
const image = (hash: string) => ({
	id: 'photo', scene: 'full-image', sceneVersion: 3, seed: 1, props: { image: 'media:' + hash, caption: '봄', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }, beats: []
});

/** 첫 GET 전부터 대상 사본을 확정한다. 사용자 홈과 다른 Git 설정을 상속하지 않는다. */
async function fixture(workspace = false, barrier?: BuilderBarrier) {
	const { dir, cleanup } = await tempDir('ph-editor-media-');
	const root = join(dir, 'live');
	const git = gitIn(root);
	const head = async () => (await git('rev-parse', 'HEAD')).trim();
	const close: (() => Promise<void>)[] = [];
	onTestFinished(async () => {
		try { for (const stop of close.reverse()) await stop(); }
		finally { vi.unstubAllEnvs(); await cleanup(); }
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	await mkdir(join(root, 'decks/book'), { recursive: true });
	await mkdir(join(root, 'decks/other'));
	await writeFile(join(root, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n');
	for (const file of ['package.json', 'pnpm-lock.yaml']) await copyFile(join(HUB, 'examples/content', file), join(root, file));
	await writeFile(join(root, path), original);
	await writeFile(join(root, other), formatDeck({ ...book, id: 'other' }));
	await git('init', '-q', '-b', 'main');
	await git('add', '-A');
	await git('commit', '-qm', '편집 전');
	const initial = await head();
	const tree = workspace ? await inWriteQueue(async () => {
		const live = await prepareWriter({ contentRoot: root, hubRoot: HUB }, { readCheckout });
		if ('message' in live) throw new Error(live.message);
		const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
		const exp = await owner.take(live, 'paper', 'hub');
		if ('message' in exp) throw new Error(exp.message);
		return exp;
	}) : null;
	const loader = fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url));
	const hub = await startHub({
		content: root, nodeArgs: barrier && ['--import', loader],
		env: {
			HUB_AUTOSAVE_MS: '120000', pnpm_config_offline: 'true',
			...(barrier && { PH_TEST_BUILDER: barrier.builderJs })
		}
	});
	close.push(hub.close);
	if (barrier) close.push(barrier.open);
	const send: typeof fetch = async (endpoint, init) => {
		const headers = new Headers(init?.headers);
		headers.set('origin', hub.url);
		return fetch(hub.url + endpoint, { ...init, headers });
	};
	const route = workspace ? '/api/w/paper/decks/book' : url;
	const response = await send(route);
	expect(response.status, hub.output()).toBe(200);
	expect(response.headers.get('etag')).toBe(tag(original));
	expect(await response.text()).toBe(original);
	return { root, dir, tree, git, head, initial, hub, send, route };
}

/** 실제 편집기와 같은 저장 원문과 연산 요약이다. */
function put(text: string, current = original, headers: Record<string, string> = {}) {
	return {
		method: 'PUT', body: text,
		headers: { 'content-type': 'application/json', 'if-match': tag(current), 'x-deck-operations': 'setProps', ...headers }
	};
}

/** HTTP 성공과 커밋 전후의 덱 원문, 같은 커밋의 메타·관계를 따로 비교한다. */
it('큰 사진, 같은 사진과 영상의 원본·파생본을 한 번에 저장하고 다른 덱과 재시도를 보존한다', async () => {
	const { root, dir, git, initial, send, hub } = await fixture();
	const photo = await sharp(randomBytes(512 * 512 * 3), { raw: { width: 512, height: 512, channels: 3 } }).png().toBuffer();
	expect(photo.length).toBeGreaterThan(512 * 1024);
	const movie = await clip(dir, ['red', 'blue']);
	const a = sha256(photo);
	const b = sha256(movie);
	const media = createDeckMedia(send);
	const file = new File([new Uint8Array(photo)], '벚꽃.jpg', { type: 'text/plain' });
	const video = new File([new Uint8Array(movie)], '공원.mov');
	expect(await Promise.all([media.select(file), media.select(file), media.select(video)])).toEqual(
		[a, a, b].map((hash) => ({ ok: true, ref: 'media:' + hash }))
	);
	const text = formatDeck({ ...book, segments: [image(a), { ...image(a), id: 'again' }, {
		id: 'movie', scene: 'pan-board', sceneVersion: 1, seed: 2, beats: [],
		props: { title: '길', steps: ['입구'], clip: 'media:' + b, caption: '산책' }
	}] });
	const saved = await media.request(url, put(text));
	expect(saved.status, await saved.text() + hub.output()).toBe(204);
	expect(saved.headers.get('etag')).toBe(tag(text));
	expect((await git('rev-parse', 'HEAD^')).trim()).toBe(initial);
	expect(await git('show', 'HEAD:' + path)).toBe(text);
	expect(await git('show', 'HEAD:' + other)).toBe(await git('show', initial + ':' + other));
	expect(await git('log', '-1', '--format=%B')).toContain('벚꽃.jpg');
	const paths = (await git('ls-tree', '-r', '--name-only', 'HEAD', 'media')).trim().split('\n');
	expect(paths.filter((p) => p === metaPath(a))).toHaveLength(1);
	for (const [hash, roles] of [[a, ['webp', 'avif']], [b, ['play', 'poster']]] as const) {
		for (const role of roles) expect(paths.some((p) => p.startsWith('media/derived/' + hash + '/' + role + '.v'))).toBe(true);
	}
	const files = await Promise.all(paths.map(async (path) => ({
		path, bytes: Buffer.from(await git('show', 'HEAD:' + path)), mode: '100644'
	})));
	const plan = contentTransferPlan(files, { ok: true, value: { hashes: [] }, mediaUses: [] }, [a, b]);
	expect(plan.find((item) => item.sha256 === a)).toEqual({ sha256: a, size: photo.length, type: 'image/png' });
	expect(plan.some((item) => item.type === 'image/jpeg')).toBe(true);
	for (const item of plan) expect(sha256(await readFile(objectAt(deviceMedia(root), item.sha256)))).toBe(item.sha256);
	const store = join(dir, 'store');
	await mkdir(store);
	const remote = await openFolderMediaStore(store);
	await uploadMedia(plan, { device: await openDeviceMediaStore(root, readCheckout), remote });
	await verifyMedia(plan, remote);
	expect(await (await send(url)).text()).toBe(text);
	expect((await send(url, put(text))).status).toBe(412);
	expect((await media.select(file)).ok).toBe(true);
	expect((await media.request(url, put(text, text))).status).toBe(204);
	expect((await git('rev-parse', 'HEAD^')).trim()).toBe(initial);
	const next = formatDeck({ ...JSON.parse(text), title: '새 책' });
	await media.select(file);
	expect((await media.request(url, put(next, text))).status).toBe(204);
	expect((await git('diff', '--name-only', 'HEAD^', 'HEAD')).trim()).toBe(path);
	expect(await git('status', '--porcelain')).toBe('');
	media.dispose();
}, 120_000);

/** 원본 바이트만 올리고 받은 번호를 회수한다. 조건과 이름을 바꾸어 HTTP 경계를 확인한다. */
async function stage(send: typeof fetch, bytes: Buffer, extra: Record<string, string> = {}, route = url) {
	return send(route + '/media', {
		method: 'POST', body: new Uint8Array(bytes),
		headers: {
			'content-type': 'application/octet-stream', 'if-match': tag(original), 'x-file-name': 'sky.png',
			'content-range': 'bytes 0-' + (bytes.length - 1) + '/' + bytes.length, 'x-file-sha256': sha256(bytes), ...extra
		}
	});
}

/** 서버가 발급한 전송 번호를 덱 참조와 분리한다. */
async function ticket(reply: Promise<Response>) {
	const response = await reply;
	expect(response.status, await response.text()).toBe(204);
	const key = response.headers.get('x-deck-media');
	if (!key) throw new Error('전송 번호가 없습니다.');
	return { 'x-deck-media': key };
}

it('저장한 사진 구간의 요청과 답을 발표·캡처에서 빼고, 답한 뒤 그 구간을 바꾸거나 지워도 요청 원문은 남는다', async () => {
	const { root, initial, head, git, send, hub } = await fixture();
	const bytes = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
	const hash = sha256(bytes);
	const photo = image(hash);
	const deck = { ...book, segments: [photo] };
	const text = formatDeck(deck);
	const target = { segment: photo.id, region: { x: 120, y: 90, w: 310, h: 180 } };
	const draft = { deck: book.id, target, text: 'PRIVATE_PHOTO_REQUEST' };
	const submit = () => send('/api/requests', {
		method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(draft)
	});
	const key = await ticket(stage(send, bytes));
	expect((await submit()).status).toBe(422);
	expect(await head()).toBe(initial);
	expect((await send(url, put(text, original, key))).status, hub.output()).toBe(204);
	expect((await git('rev-parse', 'HEAD^')).trim()).toBe(initial);
	const saved = await head();
	const views = async () => Promise.all(['present', 'capture', 'card', 'presenter'].map(async (mode) => {
		const response = await send('/decks/book/' + mode);
		expect(response.status, mode + hub.output()).toBe(200);
		return response.text();
	}));
	const published = await views();
	for (const document of published.slice(0, 2)) expect(document).toContain(hash);
	const created = await submit();
	expect(created.status, hub.output()).toBe(201);
	const pin = await created.json();
	expect(pin).toMatchObject({ target, text: draft.text, status: 'open' });
	const file = 'decks/book/requests/' + pin.id + '.json';
	const pinned = await head();
	expect((await git('diff', '--name-only', saved, pinned)).trim()).toBe(file);
	const opened = await send('/api/requests/decks/book/' + pin.id);
	expect(opened.status).toBe(200);
	expect(opened.headers.get('etag')).toBe(created.headers.get('etag'));
	expect(await opened.json()).toEqual(pin);
	expect(await views()).toEqual(published);
	const reply = 'PRIVATE_PHOTO_REPLY';
	await cli(hub, root, 0, 'request', 'reply', book.id, pin.id, '--revision', created.headers.get('etag')!.slice(1, -1), '--reply', reply);
	const answered = await head();
	const raw = await git('show', 'HEAD:' + file);
	expect(JSON.parse(raw)).toEqual({ ...pin, status: 'done', reply });
	expect((await git('diff', '--name-only', pinned, answered)).trim()).toBe(file);
	expect((await (await send('/api/requests')).json()).requests).toMatchObject([{ file, raw, etag: tag(raw), issues: [] }]);
	const after = await views();
	expect(after).toEqual(published);
	for (const value of [pin.id, draft.text, reply]) expect(after.join('')).not.toContain(value);

	const titles = ['아침', '저녁'].map((title) => formatDeck({ ...deck, title }));
	const results = await Promise.all(titles.map((next) => send(url, put(next, text, { 'x-deck-operations': 'setDeck' }))));
	expect(results.map((r) => r.status).sort()).toEqual([204, 412]);
	const winner = titles[results.findIndex((r) => r.ok)];
	expect(await git('show', 'HEAD:' + path)).toBe(winner);
	expect((await git('diff', '--name-only', answered, 'HEAD')).trim()).toBe(path);
	expect(await git('show', 'HEAD:' + file)).toBe(raw);
	expect(await git('show', 'HEAD:' + other)).toBe(await git('show', initial + ':' + other));
	expect(await git('diff', saved, 'HEAD', '--', 'media')).toBe('');
	expect(await readFile(objectAt(deviceMedia(root), hash))).toEqual(bytes);
	expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('4');

	// 다른 사진으로 바꾸며 구간의 이름을 고치고, 그 구간도 지운다. 요청은 대상을 잃고 목록에 남는다.
	const replacement = await sharp(bytes).resize(5, 5).png().toBuffer();
	const pending = await ticket(stage(send, replacement, { 'if-match': tag(winner) }));
	const replaced = formatDeck({ ...book, segments: [{ ...image(sha256(replacement)), id: 'spring' }] });
	expect((await send(url, put(replaced, winner, pending))).status, hub.output()).toBe(204);
	expect((await send(url, put(original, replaced, { 'x-deck-operations': 'remove' }))).status, hub.output()).toBe(204);
	expect(await git('show', 'HEAD:' + path)).toBe(original);
	expect(await git('show', 'HEAD:' + file)).toBe(raw);
	expect((await (await send('/api/requests')).json()).requests).toMatchObject([
		{ file, raw, etag: tag(raw), issues: [{ file, path: '/target/segment' }] }
	]);
	expect(await git('status', '--porcelain')).toBe('');
}, 120_000);

it('취소·경로·중복 키·잘못된 원본과 후보 실패 뒤에는 덱과 메타 어느 쪽도 커밋하지 않는다', async () => {
	const { root, initial, head, git, send, hub } = await fixture();
	const bytes = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
	const hash = sha256(bytes);
	const text = formatDeck({ ...book, segments: [image(hash)] });
	const unchanged = async () => {
		expect(await head()).toBe(initial);
		expect(await git('show', ':' + path)).toBe(original);
		expect(await readFile(join(root, path), 'utf8')).toBe(original);
		expect(await git('ls-tree', '-r', 'HEAD', 'media')).toBe('');
		expect(existsSync(join(root, 'media'))).toBe(false);
		expect(await git('status', '--porcelain')).toBe('');
	};
	const cancelled = await ticket(stage(send, bytes));
	await unchanged();
	expect((await send(url + '/media', { method: 'DELETE', headers: { ...cancelled, 'content-type': 'application/octet-stream', 'if-match': tag(original) } })).status).toBe(204);
	expect((await send(url, put(text, original, cancelled))).status).toBe(409);
	await unchanged();
	for (const name of ['..%2Foutside', 'test%0Amessage', '%5Cfoo', '.', '%']) {
		expect((await stage(send, bytes, { 'x-file-name': name })).status).toBe(400);
	}
	expect((await stage(send, bytes, { 'if-match': 'W/' + tag(original) })).status).toBe(412);
	const large = await stage(send, bytes, { 'content-range': 'bytes 0-524287/104857601' });
	expect(large.status).toBe(413);
	expect(await large.json()).toMatchObject({ message: expect.stringContaining('파일 하나는 100 MiB까지') });
	expect((await stage(send, bytes, { 'content-type': 'application/json' })).status).toBe(415);
	expect((await fetch(hub.url + url + '/media', { method: 'POST', headers: {
		origin: 'https://other.example', 'content-type': 'application/octet-stream'
	} })).status).toBe(403);
	expect((await send(url + '/media', { method: 'POST', headers: { 'content-type': 'application/octet-stream' } })).status).toBe(428);
	const swapped = await ticket(stage(send, bytes, { 'x-file-sha256': '0'.repeat(64) }));
	expect((await send(url, put(text, original, swapped))).status).toBe(400);
	const extra = await ticket(stage(send, bytes));
	expect((await send(url, put(text.replace('"v": 1', '"v": 1,"v": 1'), original, extra))).status).toBe(400);
	expect((await send(url, put(JSON.stringify({ ...book, files: [{ path: other, text }] }), original, extra))).status).toBe(422);
	expect((await send(url, put(formatDeck({ ...book, title: 'media:' + hash }), original, extra))).status).toBe(400);
	expect(existsSync(objectAt(deviceMedia(root), hash))).toBe(false);
	const bad = Buffer.from('{"type":"image/png"}');
	const key = await ticket(stage(send, bad));
	const unsupported = await send(url, put(formatDeck({ ...book, segments: [image(sha256(bad))] }), original, key));
	expect(unsupported.status).toBe(422);
	expect(await unsupported.text()).not.toContain(root);
	await unchanged();
	const token = await ticket(stage(send, bytes));
	const failed = await send(url, put(text.replace('"default"', '"unknown"'), original, token));
	expect(failed.status, hub.output()).toBe(422);
	expect(await readFile(objectAt(deviceMedia(root), hash))).toEqual(bytes);
	await unchanged();
	const retry = await ticket(stage(send, bytes));
	expect((await send(url, put(text, original, retry))).status, hub.output()).toBe(204);
	expect((await git('rev-parse', 'HEAD^')).trim()).toBe(initial);
	expect(await git('show', 'HEAD:' + path)).toBe(text);
	expect(await git('show', 'HEAD:' + metaPath(hash))).toContain(hash);
}, 120_000);

it('동시에 올린 두 파일 중 낡은 저장만 412로 거절하고 이웃 파일의 변경은 유지한다', async () => {
	const { root, head, git, send, hub } = await fixture();
	const bytes = [Buffer.from('<svg>one</svg>'), Buffer.from('<svg>two</svg>')];
	const keys = await Promise.all(bytes.map((b) => ticket(stage(send, b))));
	const texts = bytes.map((b) => formatDeck({ ...book, segments: [image(sha256(b))] }));
	const neighbor = { ...book, id: 'other' };
	const changed = formatDeck({ ...neighbor, title: '다른 덱' });
	expect((await send('/api/decks/other', put(changed, formatDeck(neighbor)))).status, hub.output()).toBe(204);
	const before = await head();
	const replies = await Promise.all(texts.map((text, i) => send(url, put(text, original, keys[i]))));
	expect(replies.map(({ status }) => status).sort(), hub.output()).toEqual([204, 412]);
	const winner = replies.findIndex((res) => res.status === 204);
	const loser = 1 - winner;
	expect((await git('rev-parse', 'HEAD^')).trim()).toBe(before);
	expect(await git('show', 'HEAD:' + path)).toBe(texts[winner]);
	expect(await git('show', 'HEAD:' + other)).toBe(changed);
	expect(await git('show', ':' + path)).toBe(texts[winner]);
	expect(await git('ls-tree', '-r', '--name-only', 'HEAD', 'media')).toBe(metaPath(sha256(bytes[winner])) + '\n');
	expect(existsSync(join(root, metaPath(sha256(bytes[loser]))))).toBe(false);
	const after = await head();
	expect((await stage(send, bytes[loser])).status).toBe(412);
	expect((await send(url, put(texts[loser], original, keys[loser]))).status).toBe(412);
	expect(await head()).toBe(after);
	expect(await git('status', '--porcelain')).toBe('');
}, 120_000);

it('업로드를 다른 사본으로 옮길 수 없고 실험에만 저장한 뒤 인계하면 늦은 저장을 거절한다', async () => {
	const { tree, root, route, send, hub, initial, head } = await fixture(true);
	if (!tree) throw new Error('실험이 없습니다.');
	const branch = gitIn(tree.root);
	const png = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
	const hash = sha256(png);
	const next = formatDeck({ ...book, segments: [image(hash)] });
	const key = await ticket(stage(send, png, {}, route));
	expect((await send(url, put(next, original, key))).status).toBe(409);
	expect((await send('/w/paper/decks.json')).status).toBe(200);
	const stream = await send('/w/paper/events', { signal: AbortSignal.timeout(45_000) });
	const events = stream.body?.getReader();
	if (!events || !stream.ok) throw new Error('알림이 없습니다.');
	try {
		expect((await send(route, put(next, original, key))).status, hub.output()).toBe(204);
		let received = '';
		while (!received.includes('event: decks\n')) {
			const event = await events.read();
			if (event.done) throw new Error('저장 알림을 받지 못했습니다.');
			received += new TextDecoder().decode(event.value);
		}
	} finally {
		await events.cancel();
	}
	expect(await head()).toBe(initial);
	expect(await (await send(url)).text()).toBe(original);
	expect(await (await send(route)).text()).toBe(next);
	expect(await branch('show', 'HEAD:' + path)).toBe(next);
	expect(existsSync(join(root, metaPath(hash)))).toBe(false);
	expect(await branch('show', 'HEAD:' + metaPath(hash))).toContain(hash);
	const late = await ticket(stage(send, png, { 'if-match': tag(next) }, route));
	const saved = await branch('rev-parse', 'HEAD');
	const handoff = await post(hub, 'experiment', { action: 'try', name: 'paper' });
	expect(await handoff.json()).toMatchObject({ owner: 'files', commit: saved.trim() });
	expect((await send(route, put(original, next, late))).status).toBe(403);
	expect((await stage(send, png, { 'if-match': tag(next) }, route)).status).toBe(403);
	expect(await branch('rev-parse', 'HEAD')).toBe(saved);
	expect(await head()).toBe(initial);
}, 120_000);

it('검사를 붙들어 저장이 도는 동안에도 새로 고른 그림과 영상이 든 덱을 발표하고, 저장된 뒤에도 그 발표는 원본을 쓴다', async () => {
	const barrier = await builderBarrier();
	onTestFinished(barrier.cleanup);
	const { send, root, dir, git, head, initial, hub } = await fixture(false, barrier);
	expect((await send('/decks.json')).status).toBe(200);
	const png = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
	const hash = sha256(png);
	const media = createDeckMedia(send);
	expect((await media.select(new File([new Uint8Array(png)], '점.png'))).ok).toBe(true);
	const movie = await clip(dir, ['red', 'blue']);
	expect((await media.select(new File([new Uint8Array(movie)], '공원.mov'))).ok).toBe(true);
	const early = formatDeck({ ...book, title: '먼저 보낸 덱' });
	const next = formatDeck({ ...book, segments: [image(hash), {
		id: 'movie', scene: 'pan-board', sceneVersion: 1, seed: 2, beats: [],
		props: { title: '길', steps: ['입구'], clip: 'media:' + sha256(movie), caption: '산책' }
	}] });
	/** 문서에 실린 파생본의 수와 발표자 보기의 카드 주소. 카드 주소에 입력 판이 들어 있다. */
	const boot = async (address: string) => {
		const response = await send(address);
		const html = await response.text();
		expect(response.status, address + html.slice(0, 200) + hub.output()).toBe(200);
		const value: { derived?: unknown[]; frame?: string } = JSON.parse(/id="ph-boot">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}');
		return { derived: value.derived?.length, frame: String(value.frame) };
	};
	let copy: string | undefined;
	let shown: Awaited<ReturnType<typeof boot>> | undefined;
	const builds = await barrier.starts();
	await barrier.hold();
	const saving = media.request(url, put(early));
	try {
		await barrier.started(builds + 1);
		const kept = await media.request(url + '/present', { method: 'POST', body: next, headers: { 'content-type': 'application/json', 'if-match': tag(original) } });
		({ copy } = await kept.json());
		expect(kept.status, hub.output()).toBe(201);
		shown = await boot('/decks/book/presenter?copy=' + copy);
		const page = await send('/decks/book/present?copy=' + copy);
		expect(await page.text()).toContain('media:' + hash);
		expect(Buffer.from(await (await send('/media/' + hash)).arrayBuffer())).toEqual(png);
		// 원본은 기기에만 있고 덱의 저장소는 그대로다
		expect(await head()).toBe(initial);
		expect(existsSync(join(root, 'media'))).toBe(false);
	} finally {
		await barrier.open();
	}
	expect((await saving).status, hub.output()).toBe(204);
	expect((await media.request(url, put(next, early))).status, hub.output()).toBe(204);
	expect(await git('ls-tree', '-r', '--name-only', 'HEAD', 'media')).toContain(metaPath(hash));
	// 저장하면서 재생용 영상이 생겼다. 저장된 덱은 그것을 쓰고, 떠 있는 발표에서 이제 여는 창은 발표 화면과 같은 판이다.
	expect((await boot('/decks/book/present')).derived).toBeGreaterThan(0);
	expect((await boot('/decks/book/present?copy=' + copy)).derived).toBe(0);
	expect(await boot('/decks/book/presenter?copy=' + copy)).toEqual(shown);
	expect((await boot(String(shown?.frame))).derived).toBe(0);
	const words = new File([new Uint8Array(Buffer.from('그림이 아니다'))], '글.png');
	const picked = await media.select(words);
	if (!picked.ok) throw new Error(picked.message);
	const wrong = await media.request(url + '/present', {
		method: 'POST', body: formatDeck({ ...book, segments: [image(picked.ref.slice(6))] }), headers: { 'content-type': 'application/json', 'if-match': tag(next) }
	});
	expect(wrong.status).toBe(422);
	expect(await wrong.json()).toEqual({ message: '그림이나 영상을 읽지 못해 발표를 열지 않았습니다. 파일의 형식을 확인해 주세요.' });
}, 240_000);

it('기기에 바이트를 둔 뒤 후보를 검사하는 중에 PUT을 취소해도 HEAD와 인덱스는 그대로다', async () => {
	const barrier = await builderBarrier();
	onTestFinished(barrier.cleanup);
	const { send, root, git, head, initial, hub } = await fixture(false, barrier);
	expect((await send('/decks.json')).status).toBe(200);
	const png = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
	const hash = sha256(png);
	const next = formatDeck({ ...book, segments: [image(hash)] });
	const key = await ticket(stage(send, png));
	const builds = await barrier.starts();
	await barrier.hold();
	const abort = new AbortController();
	const pending = send(url, { ...put(next, original, key), signal: abort.signal });
	try {
		await barrier.started(builds + 1);
		expect(await readFile(objectAt(deviceMedia(root), hash))).toEqual(png);
		expect(await head()).toBe(initial);
		expect(existsSync(join(root, 'media'))).toBe(false);
		abort.abort();
		await expect(pending).rejects.toThrow();
	} finally {
		await barrier.open();
	}
	// 같은 쓰기 큐의 GET이 끝나면 취소된 요청도 검사를 마치고 차례를 놓았다.
	expect(await (await send(url)).text(), hub.output()).toBe(original);
	expect(await head()).toBe(initial);
	expect(await git('show', ':' + path)).toBe(original);
	expect(await git('ls-tree', '-r', 'HEAD', 'media')).toBe('');
	expect(existsSync(join(root, 'media'))).toBe(false);
	expect(await git('status', '--porcelain')).toBe('');
}, 120_000);

/** 붙여 넣기 전에 편집기가 묻는 경계다. */
const asking = (send: typeof fetch, route: string, refs: string[]) =>
	send(route + '/media?' + refs.map((ref) => 'ref=' + ref).join('&'));

it('실험에만 등록한 매체는 라이브에 없다고 답하고 저장도 거절하며, 실험에는 있다고 답하고 저장한다', async () => {
	const { send, hub, git, route, head } = await fixture(true);
	const bytes = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
	const hash = sha256(bytes);
	const media = createDeckMedia(send);
	await media.select(new File([new Uint8Array(bytes)], 'dot.png'));
	const text = formatDeck({ ...book, segments: [image(hash)] });
	expect((await media.request(route, put(text))).status, hub.output()).toBe(204);
	media.dispose();

	const live = await asking(send, url, [hash]);
	expect(live.status, hub.output()).toBe(200);
	expect(live.headers.get('cache-control')).toBe('no-store');
	expect(await live.json()).toEqual({ missing: [hash] });
	const before = await head();
	expect((await send(url, put(text))).status).toBe(422);
	expect(await head()).toBe(before);
	const experiment = await asking(send, route, [hash, 'f'.repeat(64)]);
	expect(await experiment.json(), hub.output()).toEqual({ missing: ['f'.repeat(64)] });
	const again = formatDeck({ ...book, segments: [image(hash), { ...image(hash), id: 'again' }] });
	expect((await send(route, put(again, text))).status, hub.output()).toBe(204);

	for (const refs of [[], Array<string>(65).fill(hash), [hash.toUpperCase()], ['media:' + hash]]) {
		expect((await asking(send, url, refs)).status).toBe(400);
	}
	expect((await asking(send, '/api/decks/none', [hash])).status).toBe(404);
	expect(await git('status', '--porcelain')).toBe('');
}, 120_000);

it('내용 리포가 함께 담은 매체 바이트는 기기에 없어도 있다고 답한다', async () => {
	const { send, hub, git, root } = await fixture();
	const bytes = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
	const picture = await sharp(bytes).resize(7, 7).png().toBuffer();
	const hash = sha256(picture);
	const media = createDeckMedia(send);
	await media.select(new File([new Uint8Array(picture)], 'dot.png'));
	expect((await media.request(url, put(formatDeck({ ...book, segments: [image(hash)] })))).status, hub.output()).toBe(204);
	media.dispose();
	const hashes = (await git('ls-tree', '-r', '--name-only', 'HEAD', 'media/meta')).trim().split('\n')
		.map((file) => file.slice(-69, -5));
	for (const object of hashes) {
		const target = join(root, 'media/objects', object.slice(0, 2), object);
		await mkdir(join(target, '..'), { recursive: true });
		await rename(objectAt(deviceMedia(root), object), target);
	}
	expect(await (await asking(send, url, [hash])).json()).toEqual({ missing: [hash] });
	await git('add', '-A', 'media/objects');
	await git('commit', '-qm', '매체 바이트도 담는다');
	expect(await (await asking(send, url, [hash])).json(), hub.output()).toEqual({ missing: [] });
}, 120_000);
