/** 화면이 버전마다 청하는 그림 주소를 띄운 허브에서 본다. 그린 것은 바이트로 견주고, 거절은 답의 글에 남이 보면 안 되는 내용이 없는지까지 본다. */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DeckJson, KeptTakeJson, SegmentJson } from '../../src/slices/deck-editing/format.wire.ts';
import { lookName, pictureUrl, type PictureWant } from '../../src/slices/deck-editing/picture-look.client.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { pinnedRepo, sceneTs, type PinnedRepo } from '../helpers/pinned.ts';

const file = (id: string) => `decks/${id}/deck.json`;
const format = (deck: DeckJson) => JSON.stringify(deck, null, 2) + '\n';

/** 단계마다 줄이 하나씩 느는 장면. 어느 단계를 찍었는지 그림이 다르다 */
const scene = (word: string) => `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	let { props, progress }: SceneInput = $props();
</script>

<h2>${word} {String(props.title ?? '')}</h2>
{#if progress >= 0.5}<p>첫 줄</p>{/if}
{#if progress >= 1}<p>둘째 줄</p>{/if}

<style>
	h2 { margin: 80px; font-size: 56px; }
	p { margin: 20px 80px; font-size: 40px; }
</style>
`;

/** 쓰지 않는 버전에만 있는 글. 어떤 거절에도 나오면 안 된다 */
const SECRET = '밖에 보이면 안 되는';
const slide = (id: string, title: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'steps', sceneVersion: 1, seed: 1, props: { title }, beats: [], ...more });
const deckOf = (id: string, segments: SegmentJson[]): DeckJson =>
	({ v: 1, id, title: '시험 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments });

let repo: PinnedRepo;
let hub: Hub;
let talk: DeckJson;
let generation = '';
/** 덱을 처음 넣은 커밋 */
let first = '';

/** 본문만 쓰는 덱과, 버전을 본문에 끼워 손으로 쓴 덱의 자리 */
const opening = slide('opening', '여는 글', { beats: [{ at: 0.5 }, { at: 1 }] });
const plain = { title: `${SECRET} 남긴 모습` };
const past = { title: `${SECRET} 옛 장면의 모습` };

beforeAll(async () => {
	repo = await pinnedRepo();
	const before = await repo.commit();
	const old = await repo.commit({ 'scenes/steps/scene.ts': sceneTs('steps'), 'scenes/steps/Scene.svelte': scene('고치기 전') });
	const kept = (id: string, look: Partial<KeptTakeJson>): KeptTakeJson =>
		({ id, name: `${SECRET} 이름 ${id}`, why: `${SECRET} 까닭`, scene: 'steps', sceneVersion: 1, seed: 1, props: plain, beats: [], notes: `${SECRET} 노트`, ...look });
	talk = deckOf('talk', [
		opening,
		slide('choice', '쓰는 모습', { beats: [{ at: 1 }], takes: [
			kept('plain', { beats: [{ at: 0.5 }, { at: 1 }] }), kept('past', { at: old, props: past }), kept('gone', { at: before }),
			{ id: 'now', name: '버전 4', use: true }
		] }),
		slide('ending', '맺는 글')
	]);
	first = await repo.commit({
		'scenes/steps/Scene.svelte': scene('고친 뒤'),
		[file('talk')]: format(talk),
		// 버전을 사람이 본문에 옮겨 적은 덱이다. 남긴 버전의 그림이 이것과 같아야 한다
		[file('by-hand')]: format(deckOf('by-hand', [
			opening, slide('choice', plain.title, { beats: [{ at: 0.5 }, { at: 1 }] }), slide('old', past.title, { scene: `steps@${old}` })
		]))
	});
	hub = await startHub({ content: repo.root, env: { HOME: repo.dir, XDG_CONFIG_HOME: repo.dir, HUB_AUTOSAVE_MS: '600000', pnpm_config_offline: 'true' } });
	const page = await (await fetch(`${hub.url}/decks/talk/present`)).text();
	generation = /<base href="\/g\/([0-9a-f]{16})\/">/.exec(page)?.[1] ?? '';
	expect(generation, hub.output() + page.slice(0, 500)).not.toBe('');
}, 180_000);

afterAll(async () => {
	await hub?.close();
	await repo?.cleanup();
});

/** 화면이 짓는 그대로의 주소. 버전을 주면 그 버전의 모습을 청한다 */
function address(deck: DeckJson, id: string, beat: number, more: Pick<PictureWant, 'take' | 'at'> = {}, drawn = 'steps') {
	const index = deck.segments.findIndex((row) => row.id === id);
	const home = deck.segments[index];
	const take = home?.takes?.find((row) => row.id === more.take);
	if (!home || (more.take !== undefined && !take)) throw new Error('덱에 없는 자리다: ' + id);
	const { scene, sceneVersion, seed, props, beats, notes } = take && !take.use ? take : home;
	const look = lookName({ deck, generation: { id: generation } }, { segment: { id, scene: take ? drawn : scene, sceneVersion, seed, props, beats, notes }, index });
	const url = pictureUrl({ id: deck.id }, { segment: id, beat, look, ...more });
	if (url === null) throw new Error('주소를 짓지 못했다');
	return url;
}

async function get(path: string, headers: Record<string, string> = {}) {
	const response = await fetch(hub.url + path, { headers });
	const bytes = Buffer.from(await response.arrayBuffer());
	return { status: response.status, bytes, etag: response.headers.get('etag') ?? '', cache: response.headers.get('x-thumbnail-cache'), type: response.headers.get('content-type') };
}

async function drawn(path: string) {
	const got = await get(path);
	expect([got.status, got.type], got.bytes.toString('utf8', 0, 300) + hub.output()).toEqual([200, 'image/png']);
	return got;
}

/** 편집기의 저장과 같은 요청 */
async function save(change: (deck: DeckJson) => DeckJson) {
	const url = `${hub.url}/api/decks/talk`;
	const before = await fetch(url);
	const next = change(await before.json());
	const saved = await fetch(url, {
		method: 'PUT', body: format(next), headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': before.headers.get('etag') ?? '' }
	});
	expect(saved.status, await saved.text() + hub.output()).toBe(204);
	return next;
}

describe('그림 주소', { timeout: 120_000 }, () => {
	it('쓰는 모습은 그 단계의 작은 그림과, 남긴 버전은 그 버전으로 바꾼 덱의 그림과 바이트까지 같다', async () => {
		const old = talk.segments[1].takes?.find(({ id }) => id === 'past');
		const pinned = old && !old.use ? `steps@${old.at}` : '';
		// 앞이 화면이 청하는 주소이고 뒤가 그 자리를 달리 그린 주소다. 여는 글이 세 자리를 쓴다
		const same: [string, string][] = [
			[address(talk, 'opening', 0), '/decks/talk/thumbnails/0'],
			[address(talk, 'opening', 2), '/decks/talk/thumbnails/2'],
			[address(talk, 'choice', 1), '/decks/talk/thumbnails/4'],
			[address(talk, 'choice', 1, { take: 'now' }), '/decks/talk/thumbnails/4'],
			[address(talk, 'choice', 1, { take: 'plain' }), '/decks/by-hand/thumbnails/4'],
			[address(talk, 'choice', 2, { take: 'plain' }), '/decks/by-hand/thumbnails/5'],
			[address(talk, 'choice', 0, { take: 'past' }, pinned), '/decks/by-hand/thumbnails/6']
		];
		const pictures: string[] = [];
		for (const [asked, other] of same) {
			const [got, expected] = [await drawn(asked), await drawn(other)];
			expect(got.bytes.equals(expected.bytes), asked + ' ≠ ' + other).toBe(true);
			pictures.push(got.bytes.toString('base64'));
		}
		// 단계와 버전과 장면의 판이 다르면 그림도 다르다. 쓰는 모습을 두 가지로 청한 것만 같다
		expect(new Set(pictures).size).toBe(same.length - 1);
	});

	it('다른 슬라이드를 고쳐 저장해도 새로 찍지 않고 같은 그림을 주며, ETag 로 다시 물으면 304 다', async () => {
		const wants = [address(talk, 'choice', 1), address(talk, 'choice', 2, { take: 'plain' })];
		const before = await Promise.all(wants.map(drawn));
		const now = await save((deck) => ({
			...deck, segments: deck.segments.map((row) => row.id === 'ending' ? { ...row, props: { title: '고친 맺는 글' } } : row)
		}));
		// 고친 덱에서 지어도 같은 주소다
		expect([address(now, 'choice', 1), address(now, 'choice', 2, { take: 'plain' })]).toEqual(wants);
		for (const [at, want] of wants.entries()) {
			const after = await drawn(want);
			expect(after.cache).toBe('hit');
			expect(after.etag).toBe(before[at].etag);
			expect(after.bytes.equals(before[at].bytes)).toBe(true);
			const again = await get(want, { 'if-none-match': after.etag });
			expect([again.status, again.bytes.length]).toEqual([304, 0]);
		}
		// 고친 슬라이드는 앞의 주소로 받을 수 없고, 고치기 전의 판을 적으면 받는다
		const ending = address(talk, 'ending', 0);
		expect((await get(ending)).status).toBe(409);
		const then = await drawn(address(talk, 'ending', 0, { at: first }));
		expect(then.bytes.equals((await drawn(address(now, 'ending', 0))).bytes)).toBe(false);
	});

	it('없는 모습은 409, 그릴 수 없는 버전은 422, 틀린 주소는 400, 없는 덱은 404 로 답하고 쓰지 않는 버전의 내용을 적지 않는다', async () => {
		const good = address(talk, 'choice', 1);
		const kept = address(talk, 'choice', 0, { take: 'plain' });
		const asked: [number, string][] = [
			[409, good.replace(/look=[0-9a-f]{16}/, 'look=' + '0'.repeat(16))], [409, good.replace('beat=1', 'beat=2')],
			[409, good.replace('segment=choice', 'segment=none')], [409, kept.replace('take=plain', 'take=none')],
			// 앞의 버전을 이름만 바꿔 청해도 그 버전의 그림을 주지 않는다
			[409, kept.replace('take=plain', 'take=past')],
			[422, address(talk, 'choice', 0, { take: 'gone' })],
			[400, '/decks/talk/picture'], [400, good + '&beat=1'], [400, good.replace('beat=1', 'beat=-1')], [400, good.replace(/look=[0-9a-f]{16}/, 'look=x')],
			[404, good.replace('/decks/talk/', '/decks/none/')]
		];
		for (const [status, path] of asked) {
			const got = await get(path);
			const text = got.bytes.toString('utf8');
			expect([got.status, path], text).toEqual([status, path]);
			expect(text).not.toBe('');
			expect(text).not.toContain(SECRET);
		}
	});

	it('쓰지 않는 버전이 깨져 덱을 열지 못해도 그 버전의 내용을 적지 않는다', async () => {
		const broken = talk.segments.map((row) => row.takes ? {
			...row, takes: row.takes.map((take) => take.use ? take : { ...take, sceneVersion: 0, [`${SECRET} 칸`]: true })
		} : row);
		await repo.put({ [file('broken')]: JSON.stringify({ ...talk, id: 'broken', segments: broken }) });
		try {
			const got = await get(address(talk, 'choice', 1).replace('/decks/talk/', '/decks/broken/'));
			const text = got.bytes.toString('utf8');
			expect(got.status, text).toBe(422);
			expect(text).not.toBe('');
			expect(text).not.toContain(SECRET);
		} finally {
			await rm(join(repo.root, 'decks/broken'), { recursive: true });
		}
	});
});
