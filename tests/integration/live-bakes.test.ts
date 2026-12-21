import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { liveBakeSettings, readHubSettings } from '../../src/platform/settings.server.ts';
import { readDeckList } from '../../src/slices/deck-catalog/list.wire.ts';
import type { LiveListJson } from '../../src/slices/stage-build/index.server.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { themeCss } from '../helpers/theme.ts';

async function list(hub: Hub): Promise<LiveListJson> {
	const res = await fetch(hub.url + '/decks.json');
	expect(res.headers.get('cache-control')).toContain('no-store');
	const result: LiveListJson = await res.json();
	expect(readDeckList(result)).toEqual(result);
	return result;
}

/** SSE가 통지한 판은 무순서 문자열이다. 내부 메타나 다른 덱의 상태는 보내지 않는다. */
async function nextRevision(hub: Hub, before?: string) {
	const res = await fetch(hub.url + '/events', { signal: AbortSignal.timeout(20_000) });
	const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader();
	if (!reader) throw new Error('알림 연결이 없다');
	let text = '';
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) throw new Error('덱 알림 연결이 끊겼다');
			text += value;
			for (const event of text.split('\n\n').slice(0, -1)) {
				const data = /^event: decks\ndata: (.+)$/m.exec(event)?.[1];
				if (!data) continue;
				const message = JSON.parse(data);
				expect(message).toEqual({ revision: expect.any(String) });
				if (message.revision !== before) return message.revision;
			}
		}
	} finally {
		await reader.cancel();
	}
}

const find = (body: LiveListJson, id: string) => body.decks.find((d) => d.id === id)?.bake;
const status = async (hub: Hub, id: string) => find(await list(hub), id);
const wait = { timeout: 25_000 };

it('공유 서비스는 생략할 수 없고 캐시와 데이터는 지정한 링크부터 검사한다', () => {
	const env = { HUB_TEST_SKIP_BAKE: '1', PORT: '8765', HOST: '::', HUB_CACHE_DIR: './cache', HUB_DATA_DIR: './data' };
	const settings = readHubSettings(env);
	expect(liveBakeSettings(env, settings, '/run')).toEqual({
		origin: 'http://[::1]:8765', skipBake: false, cachePath: '/run/cache', dataDir: '/run/data'
	});
	expect(liveBakeSettings({ ...env, NODE_ENV: 'test' }, settings).skipBake).toBe(true);
});

it('같은 세대의 저장·생성·이름 변경·삭제를 알리고 빠진 매체와 같은 이름으로 바뀐 바이트도 다시 읽는다', async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const hub = await startHub({ content: content.root });
	onTestFinished(hub.close);
	const first = await list(hub);
	expect(first.generation).toMatch(/^[0-9a-f]{16}$/);
	expect(await nextRevision(hub)).toBe(first.revision);
	expect(JSON.stringify(first)).not.toContain(content.root);
	const pages = find(first, 'pages');
	const demo = find(first, 'demo');
	expect(demo).toEqual({ input: expect.stringMatching(/^[0-9a-f]{64}$/), state: 'checking', different: [] });

	const frame = async () => {
		const html = await (await fetch(hub.url + '/decks/demo/presenter')).text();
		return /"frame":"([^"]+)"/.exec(html)?.[1];
	};
	expect(await frame()).toBe('/decks/demo/card?input=' + demo?.input);
	const deck = join(content.root, 'decks/demo/deck.json');
	const text = await readFile(deck, 'utf8');
	const update = nextRevision(hub, first.revision);
	await writeFile(deck, text.replace('격자의 칸 하나', '격자의 첫 칸'));
	expect(await update).not.toBe(first.revision);
	await expect.poll(async () => (await status(hub, 'demo'))?.input, wait).not.toBe(demo?.input);
	expect(await status(hub, 'pages')).toEqual(pages);
	expect(await frame()).toBe('/decks/demo/card?input=' + (await status(hub, 'demo'))?.input);
	await writeFile(deck, text);
	await expect.poll(() => status(hub, 'demo'), wait).toEqual(demo);

	const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>');
	const sha = createHash('sha256').update(bytes).digest('hex');
	const file = join(content.root, 'media/objects', sha.slice(0, 2), sha);
	const segment = { id: 'one', scene: 'full-image', sceneVersion: 1, seed: 1, props: { image: 'media:' + sha, caption: '' }, beats: [] };
	await putDeck(content.root, 'new', deckJson({ id: 'new', title: '그림', segments: [segment] }));
	await expect.poll(async () => (await status(hub, 'new'))?.state, wait).toBe('failed');
	await mkdir(dirname(file), { recursive: true });
	const invalid = await status(hub, 'new');
	await writeFile(file, bytes);
	await expect.poll(async () => (await status(hub, 'new'))?.input, wait).not.toBe(invalid?.input);
	await expect.poll(async () => (await status(hub, 'new'))?.state, wait).toBe('checking');
	const valid = await status(hub, 'new');
	await writeFile(file, bytes.toString().replace('width="1"', 'width="2"'));
	await expect.poll(async () => (await status(hub, 'new'))?.state, wait).toBe('failed');
	expect((await status(hub, 'new'))?.input).not.toBe(valid?.input);
	await writeFile(file, bytes);
	await expect.poll(() => status(hub, 'new'), wait).toEqual(valid);

	const folder = (name: string) => join(content.root, 'decks', name);
	await rename(folder('new'), folder('renamed'));
	await putDeck(content.root, 'renamed', deckJson({ id: 'renamed', title: '빈 덱' }));
	await expect.poll(async () => (await status(hub, 'renamed'))?.state, wait).toBe('empty');
	expect(await status(hub, 'new')).toBeUndefined();
	const before = await list(hub);
	await rename(folder('renamed'), join(content.root, 'removed'));
	await expect.poll(async () => (await list(hub)).revision, wait).not.toBe(before.revision);
	const final = await list(hub);
	expect(final.generation).toBe(first.generation);
	expect(final.decks).toEqual(first.decks);
});

it('관계가 먼저 생긴 파생본을 뒤에 찾아 선택하고 무관한 덱의 입력은 바꾸지 않는다', async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	await putDeck(content.root, 'other', deckJson({
		id: 'other', title: '독립', segments: [{ id: 'text', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '제목' }, beats: [] }]
	}));
	const hub = await startHub({ content: content.root });
	onTestFinished(hub.close);
	const first = await list(hub);
	const original = JSON.parse(await readFile(join(content.root, 'decks/demo/deck.json'), 'utf8')).segments[0].props.clip.slice(6);
	const object = (sha: string) => join(content.root, 'media/objects', sha.slice(0, 2), sha);
	const bytes = Buffer.concat([await readFile(object(original)), Buffer.from([0, 0, 0, 8, 102, 114, 101, 101])]);
	const play = createHash('sha256').update(bytes).digest('hex');
	const dir = join(content.root, 'media/derived', original);
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, 'play.v2.' + play + '.json'), '{}\n');
	await expect.poll(async () => (await list(hub)).revision, wait).not.toBe(first.revision);
	await mkdir(dirname(object(play)), { recursive: true });
	await writeFile(object(play), bytes);
	await expect.poll(async () => (await status(hub, 'demo'))?.input, wait).not.toBe(find(first, 'demo')?.input);
	await expect.poll(async () => (await status(hub, 'pages'))?.input, wait).not.toBe(find(first, 'pages')?.input);
	expect(await status(hub, 'other')).toEqual(find(first, 'other'));
	await rename(object(play), join(content.root, 'away'));
	await expect.poll(() => status(hub, 'demo'), wait).toEqual(find(first, 'demo'));
});

it('빌드가 실패해 앞 세대가 남아도 그 장면이나 거절된 테마의 덱은 실패한다', { timeout: 100_000 }, async ({ onTestFinished }) => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const dir = join(content.root, 'themes/ink');
	await mkdir(dir, { recursive: true });
	const css = join(dir, 'theme.css');
	await writeFile(css, themeCss('ink'));
	const scene = join(content.root, 'scenes/sample-card/Scene.svelte');
	const source = await readFile(scene, 'utf8');
	const segments = [{ id: 'card', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title: '제목' }, beats: [] }];
	await putDeck(content.root, 'sample', deckJson({ id: 'sample', title: '판정', segments }).replace('"default"', '"ink"'));
	const hub = await startHub({ content: content.root });
	onTestFinished(hub.close);
	const first = await list(hub);
	const sample = () => status(hub, 'sample');
	const state = async () => (await sample())?.state;
	expect(await state()).toBe('checking');
	await writeFile(scene, '<p></div>');
	await expect.poll(state, wait).toBe('failed');
	expect((await list(hub)).generation).toBe(first.generation);
	await writeFile(scene, source + '\n<!-- 수정 -->\n');
	await expect.poll(async () => (await sample())?.input, wait).not.toBe(find(first, 'sample')?.input);
	expect(await state()).toBe('checking');
	expect(await status(hub, 'demo')).toEqual(find(first, 'demo'));
	await writeFile(css, 'body { color: red; }');
	await expect.poll(state, wait).toBe('failed');
	await writeFile(css, themeCss('ink'));
	await expect.poll(state, wait).toBe('checking');
});
