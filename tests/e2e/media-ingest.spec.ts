import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { HUB, isFile } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { linkContent, run } from '../helpers/hub-commands.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { onlyRelation } from '../helpers/media-add.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from '../helpers/media.ts';

// 내용 리포의 워크트리에서 들인 그림과 영상을 가리키는 덱이 그 작업 공간의 주소와 발표 주소에서 그려지는지 본다.
// 예제 내용을 git 리포로 만든 임시 내용 리포(라이브)와 그 옆의 워크트리 draft 로 허브 하나를 띄운다. 들이는 파일은 시험용 내용의
// 그림(64×64 PNG)과 영상(H.264)이다. 예제 내용에는 없는 바이트라, 그려졌다면 기기의 매체 폴더에서 나간 것이다.
// 덱은 영상의 원본을 가리키고, 영상 요소가 받는 주소는 들일 때 만든 재생용 파생본이다.
// 도착 신호는 캡처 창구(window.__deck)의 ready() 다. 고정 시간을 기다리지 않는다.

declare global {
	interface Window {
		__deck: { ready(): Promise<void>; seek(at: number): Promise<void>; stops(): number };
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

/** 보이는 구간의 그림. 다 풀렸는지, 본디 크기, 받은 주소의 경로 */
const imageOf = (page: Page): Promise<{ complete: boolean; width: number; height: number; path: string } | null> =>
	page.evaluate(() => {
		const img = document.querySelector('.ph-stage:not([inert]) img');
		if (!(img instanceof HTMLImageElement)) return null;
		return { complete: img.complete, width: img.naturalWidth, height: img.naturalHeight, path: new URL(img.currentSrc).pathname };
	});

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

/** 덱의 두 구간(그림, 영상)이 들인 매체로 그려졌는지 본다. 그림은 원본, 영상은 재생용 파생본(play)의 주소를 받는다 */
async function expectDrawn(page: Page, url: string, play: string): Promise<void> {
	await open(page, url);
	expect(await page.evaluate(() => window.__deck.stops())).toBe(2);
	expect(await imageOf(page), url).toEqual({ complete: true, width: 64, height: 64, path: `/media/${IMAGE_HEX}` });
	await page.evaluate(() => window.__deck.seek(1).then(() => window.__deck.ready()));
	await expect.poll(() => videoOf(page), { timeout: WAIT, message: url }).toMatchObject({ ready: true, path: `/media/${play}` });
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
	// 명령이 커밋에 담으라고 찍은 파일: 메타 파일과, 영상의 파생본마다 메타 파일과 관계 파일
	const lines = ran.output.split('\n');
	const listed = lines.slice(lines.findIndex((line) => line.startsWith('커밋에 담을 파일')) + 1).flatMap((line) => (line.trim() === '' ? [] : [line.trim()]));
	expect(listed).toEqual(expect.arrayContaining([metaPath(IMAGE_HEX), metaPath(VIDEO_HEX)]));
	// 영상의 재생용 파생본. 원본과 다른 매체다
	const play = await onlyRelation(draft, VIDEO_HEX, 'play');
	expect(play.sha).not.toBe(VIDEO_HEX);
	expect(listed).toEqual(expect.arrayContaining([play.path, metaPath(play.sha)]));
	const preview = async (scene: string): Promise<Record<string, unknown>> =>
		JSON.parse(await readFile(join(HUB, 'src/scenes', scene, 'preview.json'), 'utf8'));
	const segments = [
		{ id: 'picture', scene: 'two-column', sceneVersion: 1, seed: 1, props: { ...(await preview('two-column')), image }, beats: [] },
		{ id: 'film', scene: 'pan-board', sceneVersion: 1, seed: 2, props: { ...(await preview('pan-board')), clip }, beats: [] }
	];
	await putDeck(draft, DECK, deckJson({ id: DECK, title: '들인 매체', segments }));

	// 바이트는 워크트리에도 라이브의 내용 폴더에도 없다. 기기의 매체 폴더에만 있다
	for (const root of [draft, repo.root]) {
		for (const hex of [IMAGE_HEX, VIDEO_HEX, play.sha]) {
			expect(await isFile(join(root, 'media/objects', hex.slice(0, 2), hex)), `${root} ${hex}`).toBe(false);
		}
	}

	// 작업 공간 주소: 커밋하기 전의 워크트리 그대로 그려진다
	await expectDrawn(page, `${hub.url}/w/draft/decks/${DECK}/present`, play.sha);
	// 라이브에는 아직 이 덱이 없다
	expect((await page.request.get(`${hub.url}/decks/${DECK}/present`)).status()).toBe(404);

	// 덱과 명령이 찍은 파일을 한 커밋에 담아 main 에 합친다. 발표 주소가 같은 매체로 그린다
	const git = gitIn(draft);
	await git('add', '--', `decks/${DECK}/deck.json`, ...listed);
	await git('commit', '--quiet', '-m', 'deck with media');
	await repo.git('merge', '--quiet', '--ff-only', 'draft');
	await expectDrawn(page, `${hub.url}/decks/${DECK}/present`, play.sha);
});
