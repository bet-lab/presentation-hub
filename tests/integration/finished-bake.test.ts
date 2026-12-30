/** 최종본에 넣을 HTML을 자동 굽기의 보관본에서 꺼낸다. 실제 빌더와 보관 폴더를 쓰고 브라우저의 대조 결과만 고정한다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi, type TestContext } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/apps/decks.server.ts';
import { bakeCandidates, objectHomes, openMediaShelf } from '../../src/slices/media/index.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;
const wait = { timeout: 120_000, interval: 200 };
const limit = 64 * 1024 * 1024;
const digest = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex');
const segment = { scene: 'title', sceneVersion: 1, seed: 1, beats: [] };
/** 구간 둘, 정지 자리 셋이다. */
const talk = (title: string) => deckJson({
	id: 'talk', title, segments: [
		{ ...segment, id: 'one', props: { title } },
		{ ...segment, id: 'two', props: { title: '둘째' }, beats: [{ at: 1 }] }
	]
});

type Failure = Awaited<ReturnType<LiveVerifier['compare']>>['failures'][number];

async function start({ onTestFinished }: TestContext, decks: Record<string, string>) {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-finished-');
	onTestFinished(tmp.cleanup);
	const roots = { hubRoot: HUB, contentRoot: content.root };
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	await rename(join(content.root, 'decks'), join(content.root, 'unused'));
	await mkdir(join(content.root, 'decks'));
	for (const [id, text] of Object.entries(decks)) await putDeck(content.root, id, text);
	const shelf = openMediaShelf(roots, { readCheckout });
	const failures: Failure[] = [];
	const compare: LiveVerifier['compare'] = async ({ segmentIds, htmlPath }) => ({
		ok: failures.length === 0, version, failures: [...failures],
		checks: segmentIds.flatMap((segmentId, stop) => {
			const check = { segmentId, stop, pixels: 0, channel: 0 };
			if (htmlPath === null) return [
				{ ...check, format: 'hub', phase: 'repaint' }, { ...check, format: 'folder', phase: 'repaint' },
				{ ...check, format: 'folder', phase: 'compare' }
			];
			return [
				{ ...check, format: 'hub', phase: 'repaint' }, { ...check, format: 'inline', phase: 'repaint' },
				{ ...check, format: 'folder', phase: 'repaint' }, { ...check, format: 'inline', phase: 'compare' },
				{ ...check, format: 'folder', phase: 'compare' }
			];
		})
	});
	const live = createLiveBakes({
		...roots, ...bakePorts, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir, origin: 'http://localhost',
		skipBake: false, watchMode: 'poll', publish() {},
		objectHomes: () => objectHomes(roots, readCheckout),
		list: (scenes) => listDecks({ contentRoot: content.root, scenes }),
		candidates: (uses) => bakeCandidates(content.root, uses),
		select: (uses) => shelf.selectForBake({ contentRoot: content.root, uses }),
		derived: (uses) => shelf.derived({ contentRoot: content.root, uses }),
		verified: shelf.verified,
		verifier: { version: async () => version, compare, close: async () => {} }
	});
	onTestFinished(live.close);
	const finished = (id: string, text: string, max = limit) => live.finished(id, { deck: digest(text), limit: max });
	const until = (id: string, text: string) => expect.poll(async () => (await finished(id, text)).state, wait);
	return { live, finished, until, failures, root: content.root, latest: (id: string) => join(dataDir, 'bakes', id, 'latest/deck.html') };
}

it('지금 저장된 덱으로 구운 판만 주고, 저장한 뒤에는 앞 판을 주지 않는다', { timeout: 400_000 }, async (ctx) => {
	const first = talk('처음');
	const { live, finished, until, failures, root, latest } = await start(ctx, { talk: first });
	// 켠 직후에는 어느 덱의 판정도 없다. 첫 빌드가 끝나기를 기다리지 않고 그렇게 답한다.
	let built = false;
	void live.generations.current().then(() => { built = true; });
	expect(await finished('talk', first)).toEqual({ state: 'checking' });
	expect(built).toBe(false);
	await live.generations.current();
	expect(await finished('none', first)).toEqual({ state: 'checking' });
	await until('talk', first).toBe('ready');
	const html = await readFile(latest('talk'));
	expect(await finished('talk', first)).toEqual({
		state: 'ready', html, sha256: digest(html), stops: 3, slides: 2, different: [], unchecked: [], placeholder: false
	});
	expect(html.toString()).toContain('"title":"처음"');
	expect(await finished('talk', first, html.length - 1)).toEqual({ state: 'too-large', size: html.length });

	// 파일은 이미 새 글이고 감시는 아직 모른다. 앞 판의 태그로 물어도, 새 글로 물어도 앞 판의 HTML은 나오지 않는다.
	const second = talk('둘째 판');
	failures.push(
		{ format: 'inline', phase: 'compare', stop: 1, segmentId: 'two', message: '차이', pixels: 1, channel: 9, evidence: null },
		{ format: 'folder', phase: 'open', stop: 2, segmentId: 'two', message: '열지 못함', pixels: null, channel: null, evidence: null }
	);
	await writeFile(join(root, 'decks/talk/deck.json'), second);
	const seen = [await finished('talk', first), await finished('talk', second)];
	expect(seen).toEqual([{ state: 'checking' }, { state: 'checking' }]);
	await until('talk', second).toBe('differs');
	const changed = await finished('talk', second);
	expect(changed).toMatchObject({
		different: [2], unchecked: [3], placeholder: false, stops: 3, slides: 2,
		places: [{ label: '2번 슬라이드의 1번째 장면' }, { label: '2번 슬라이드의 2번째 장면' }]
	});
	expect(changed).toMatchObject({ html: await readFile(latest('talk')) });
	expect((await readFile(latest('talk'), 'utf8'))).toContain('"title":"둘째 판"');
	expect(await finished('talk', first)).toEqual({ state: 'checking' });
	await rm(join(root, 'decks/talk'), { recursive: true });
	expect(await finished('talk', second)).toEqual({ state: 'checking' });
});

it('구간이 없거나 굽지 못한 덱과 자리 표시가 남은 덱을 가려 알린다', { timeout: 400_000 }, async (ctx) => {
	const decks = {
		blank: deckJson({ id: 'blank', title: '빈 덱' }),
		lost: deckJson({
			id: 'lost', title: '그림 없음',
			segments: [{ ...segment, id: 'one', scene: 'full-image', props: { image: 'media:' + 'a'.repeat(64), caption: '' } }]
		}),
		broken: deckJson({ id: 'broken', title: '칸 없음', segments: [{ ...segment, id: 'one', props: {} }] }),
		draft: deckJson({
			id: 'draft', title: '자리 표시',
			segments: [{ ...segment, id: 'one', scene: 'placeholder', props: { name: '그래프', note: '' } }]
		})
	};
	const { finished, until, live, failures, root } = await start(ctx, decks);
	await until('blank', decks.blank).toBe('empty');
	await until('lost', decks.lost).toBe('failed');
	await until('broken', decks.broken).toBe('failed');
	expect(await finished('lost', decks.lost)).toEqual({ state: 'failed', message: expect.stringContaining('찾지 못해') });
	expect(await finished('broken', decks.broken)).toEqual({ state: 'failed', message: expect.stringContaining('열 수 없어') });
	expect((await live.decks()).decks.find(({ id }) => id === 'draft')?.warnings).toEqual([]);
	await until('draft', decks.draft).toBe('placeholder');
	expect(await finished('draft', decks.draft)).toMatchObject({ state: 'placeholder', placeholder: true, stops: 1, slides: 1 });

	// 대조에도 걸리면 두 까닭을 함께 알린다.
	failures.push({ format: 'inline', phase: 'compare', stop: 0, segmentId: 'one', message: '차이', pixels: 1, channel: 9, evidence: null });
	const again = decks.draft.replace('자리 표시', '다른 자리 표시');
	await writeFile(join(root, 'decks/draft/deck.json'), again);
	await until('draft', again).toBe('differs');
	expect(await finished('draft', again)).toMatchObject({ different: [1], unchecked: [], placeholder: true });
});

it('ZIP만 있는 덱은 최종본 보관을 기다리지 않고 거절하고, ZIP도 대조에 실패하면 내주지 않는다', { timeout: 300_000 }, async (ctx) => {
	vi.stubEnv('HUB_TEST_INLINE_LIMIT', '1');
	ctx.onTestFinished(() => { vi.unstubAllEnvs(); });
	const demo = await readFile(join(HUB, 'examples/content/decks/demo/deck.json'), 'utf8');
	const { until, live, finished, failures, root } = await start(ctx, { demo });
	await until('demo', demo).toBe('failed');
	expect(await finished('demo', demo)).toMatchObject({ message: expect.stringContaining('HTML 크기 한도') });
	const zip = await live.offline('demo', { zip: true });
	expect(zip.status).toBe(200);
	await zip.arrayBuffer();
	failures.push({ format: 'folder', phase: 'compare', stop: 0, segmentId: 'board-rules', message: '차이', pixels: 1, channel: 9, evidence: null });
	const edited = demo.replace('작은 규칙이 만드는 무늬', '다른 무늬');
	await writeFile(join(root, 'decks/demo/deck.json'), edited);
	await until('demo', edited).toBe('failed');
	expect((await live.decks()).decks[0]?.bake).toMatchObject({ state: 'failed', different: [1], html: 'too-large' });
	expect((await live.offline('demo', { zip: true })).status).toBe(409);
});
