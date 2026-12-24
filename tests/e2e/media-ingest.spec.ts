import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';
import { HUB, isFile } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { linkContent, run } from '../helpers/hub-commands.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { onlyRelation, relationsOf } from '../helpers/media-add.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from '../helpers/media.ts';

// 내용 리포의 워크트리에서 들인 그림과 영상을 가리키는 덱이 그 작업 공간의 주소와 발표 주소에서 그려지는지 본다.
// 예제 내용을 git 리포로 만든 임시 내용 리포(라이브)와 그 옆의 워크트리 draft 로 허브 하나를 띄운다. 들이는 파일은 시험용 내용의
// 그림(64×64 PNG)과 영상(H.264)이다. 예제 내용에는 없는 바이트라, 그려졌다면 기기의 매체 폴더에서 나간 것이다.
// 덱은 두 매체의 원본을 가리킨다. 요소가 받는 주소는 그림의 더 작은 WebP와 영상의 재생용 파생본이다.
// 도착 신호는 캡처 창구(window.__deck)의 ready() 다. 고정 시간을 기다리지 않는다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const WAIT = 45_000;
const DECK = 'ingested';
const IMAGE_HEX = PROBE_IMAGE.slice('media:'.length);
const VIDEO_HEX = PROBE_VIDEO.slice('media:'.length);
const fixtureObject = (hex: string): string => join(HUB, 'tests/fixtures/content/media/objects', hex.slice(0, 2), hex);
const metaPath = (hex: string): string => `media/meta/${hex.slice(0, 2)}/${hex}.json`;

let site: { hub: Hub; repo: ContentRepo; draft: string } | undefined;

test.beforeAll(async () => {
	const repo = await contentRepo();
	try {
		const draft = await repo.addWorktree('draft', 'draft');
		await linkContent(draft);
		// 허브는 매체를 들이기 전에 뜬다
		const hub = await startHub({ content: repo.root });
		site = { hub, repo, draft };
	} catch (error) {
		await repo.cleanup();
		throw error;
	}
});

test.afterAll(() => cleanAll([async () => site?.hub.close(), async () => site?.repo.cleanup()]));

/** 그 주소의 플레이어 문서를 열고 닿아 준비될 때까지 기다린다 */
async function open(page: Page, url: string): Promise<void> {
	await page.goto('about:blank');
	await page.goto(url);
	await page.waitForFunction(() => typeof window.__deck === 'object', undefined, { timeout: WAIT });
	await page.evaluate(() => window.__deck.ready());
}

/** 무대에 올라온 그림의 주소와 응답을 읽고 원본을 같은 브라우저에서 풀어 RGBA를 견준다 */
const imageOf = (page: Page) =>
	page.evaluate(async (originalPath) => {
		const img = document.querySelector('.ph-stage:not([inert]) img');
		if (!(img instanceof HTMLImageElement) || img.currentSrc === '') return null;
		const [source, served] = await Promise.all([fetch(originalPath), fetch(img.currentSrc)]);
		if (!source.ok || !served.ok) throw new Error(`그림 응답 상태: 원본 ${source.status}, 무대 ${served.status}`);
		const [sourceBlob, servedBlob] = await Promise.all([source.blob(), served.blob()]);
		const original = await createImageBitmap(sourceBlob);
		try {
			const canvas = document.createElement('canvas');
			canvas.width = original.width;
			canvas.height = original.height;
			const ctx = canvas.getContext('2d');
			if (ctx === null) throw new Error('그림을 견줄 2D 캔버스가 없다');
			ctx.drawImage(original, 0, 0);
			const originalRgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(img, 0, 0);
			const servedRgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
			return {
				complete: img.complete,
				width: img.naturalWidth,
				height: img.naturalHeight,
				path: new URL(img.currentSrc).pathname,
				source: { width: original.width, height: original.height, type: sourceBlob.type, bytes: sourceBlob.size },
				served: { type: servedBlob.type, bytes: servedBlob.size },
				firstDifferentChannel: originalRgba.findIndex((channel, index) => channel !== servedRgba[index])
			};
		} finally {
			original.close();
		}
	}, `/media/${IMAGE_HEX}`);

/** 보이는 구간의 영상. 지금 프레임을 그릴 수 있는지, 본디 크기, 받은 주소의 경로 */
const videoOf = (page: Page): Promise<{ ready: boolean; width: number; path: string } | null> =>
	page.evaluate(() => {
		const el = document.querySelector('.ph-stage:not([inert]) video');
		if (!(el instanceof HTMLVideoElement)) return null;
		return {
			ready: el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
			width: el.videoWidth,
			path: el.currentSrc === '' ? '' : new URL(el.currentSrc).pathname
		};
	});

/** 덱의 두 구간이 더 작은 무손실 WebP와 재생용 영상으로 그려졌는지 본다 */
async function expectDrawn(page: Page, url: string, media: { webp: string; play: string; originalBytes: number }): Promise<void> {
	await open(page, url);
	expect(await page.evaluate(() => window.__deck.stops())).toBe(2);
	const image = await imageOf(page);
	expect(image, url).toMatchObject({
		complete: true, width: 64, height: 64, path: `/media/${media.webp}`,
		source: { width: 64, height: 64, type: 'image/png', bytes: media.originalBytes },
		served: { type: 'image/webp' },
		firstDifferentChannel: -1
	});
	expect(image?.served.bytes, url).toBeGreaterThan(0);
	expect(image?.served.bytes, url).toBeLessThan(media.originalBytes);
	await page.evaluate(() => window.__deck.seek(1).then(() => window.__deck.ready()));
	await expect.poll(() => videoOf(page), { timeout: WAIT, message: url }).toMatchObject({ ready: true, path: `/media/${media.play}` });
	expect((await videoOf(page))?.width).toBeGreaterThan(0);
}

test('워크트리에서 들인 그림과 영상을 가리키는 덱이 작업 공간 주소와 발표 주소에서 그려진다', async ({ page }) => {
	test.setTimeout(180_000);
	if (site === undefined) throw new Error('허브를 띄우지 못했다');
	const { hub, repo, draft } = site;

	// 들이기 전에는 허브가 그 매체를 모른다
	for (const hex of [IMAGE_HEX, VIDEO_HEX]) expect((await page.request.get(`${hub.url}/media/${hex}`)).status(), hex).toBe(404);

	// 워크트리에서 명령 하나로 들인다. 받은 참조를 덱에 적는다
	const ran = await run('./.hub/media-add', [fixtureObject(IMAGE_HEX), fixtureObject(VIDEO_HEX)], draft);
	expect(ran.code, ran.output).toBe(0);
	const refs = ran.output.split('\n').flatMap((line) => /^(media:[0-9a-f]{64})\t/.exec(line)?.[1] ?? []);
	expect(refs).toEqual([PROBE_IMAGE, PROBE_VIDEO]);
	const [image = '', clip = ''] = refs;
	// 명령이 커밋에 담으라고 찍은 파일에 그림 파생본과 재생용 영상의 메타와 관계 파일도 있다
	const lines = ran.output.split('\n');
	const listed = lines.slice(lines.findIndex((line) => line.startsWith('커밋에 담을 파일')) + 1).flatMap((line) => (line.trim() === '' ? [] : [line.trim()]));
	expect(listed).toEqual(expect.arrayContaining([metaPath(IMAGE_HEX), metaPath(VIDEO_HEX)]));
	const webp = await onlyRelation(draft, IMAGE_HEX, 'webp');
	const imageRelations = await relationsOf(draft, IMAGE_HEX);
	expect(webp.sha).not.toBe(IMAGE_HEX);
	for (const relation of imageRelations) expect(listed).toEqual(expect.arrayContaining([relation.path, metaPath(relation.sha)]));
	const play = await onlyRelation(draft, VIDEO_HEX, 'play');
	expect(play.sha).not.toBe(VIDEO_HEX);
	expect(listed).toEqual(expect.arrayContaining([play.path, metaPath(play.sha)]));
	const media = { webp: webp.sha, play: play.sha, originalBytes: (await stat(fixtureObject(IMAGE_HEX))).size };
	const preview = async (scene: string): Promise<Record<string, unknown>> =>
		JSON.parse(await readFile(join(HUB, 'src/scenes', scene, 'preview.json'), 'utf8'));
	const segments = [
		{ id: 'picture', scene: 'two-column', sceneVersion: 1, seed: 1, props: { ...(await preview('two-column')), image }, beats: [] },
		{ id: 'film', scene: 'pan-board', sceneVersion: 1, seed: 2, props: { ...(await preview('pan-board')), clip }, beats: [] }
	];
	await putDeck(draft, DECK, deckJson({ id: DECK, title: '들인 매체', segments }));

	// 바이트는 워크트리에도 라이브의 내용 폴더에도 없다. 기기의 매체 폴더에만 있다
	for (const root of [draft, repo.root]) {
		for (const hex of [IMAGE_HEX, VIDEO_HEX, play.sha, ...imageRelations.map((relation) => relation.sha)]) {
			expect(await isFile(join(root, 'media/objects', hex.slice(0, 2), hex)), `${root} ${hex}`).toBe(false);
		}
	}

	// 작업 공간 주소: 커밋하기 전의 워크트리 그대로 그려진다
	await expectDrawn(page, `${hub.url}/w/draft/decks/${DECK}/present`, media);
	// 라이브에는 아직 이 덱이 없다
	expect((await page.request.get(`${hub.url}/decks/${DECK}/present`)).status()).toBe(404);

	// 덱과 명령이 찍은 파일을 한 커밋에 담아 main 에 합친다. 발표 주소가 같은 매체로 그린다
	const git = gitIn(draft);
	await git('add', '--', `decks/${DECK}/deck.json`, ...listed);
	await git('commit', '--quiet', '-m', 'deck with media');
	await repo.git('merge', '--quiet', '--ff-only', 'draft');
	await expectDrawn(page, `${hub.url}/decks/${DECK}/present`, media);
});
