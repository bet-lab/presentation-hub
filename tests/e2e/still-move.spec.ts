/** 장면 작성 스킬의 예제 still-move 를 발표 화면에서 넘긴다. 이동하는 동안 그림 자리에는 늘 보일 것이 있어야 한다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { copySkillContent, type SkillContent } from '../helpers/skill-content.ts';

let content: SkillContent | undefined;
let hub: Hub | undefined;
let clip: string;

test.beforeAll(async () => {
	test.setTimeout(90_000);
	content = await copySkillContent('authoring-scenes');
	const props: { clip: string } = JSON.parse(await readFile(join(content.root, 'scenes/still-move/preview.json'), 'utf8'));
	clip = props.clip.slice('media:'.length);
	const title = { id: 'opening', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '배치도와 건물' }, beats: [] };
	// 예제 영상은 2초다. 이동을 더 길게 잡아 영상이 먼저 끝나게 한다
	const move = { id: 'closer', scene: 'still-move', sceneVersion: 1, seed: 2, props, beats: [{ at: 1, dur: 2300, ease: 'linear' }] };
	await putDeck(content.root, 'move', deckJson({ id: 'move', title: '배치도에서 건물로', segments: [title, move] }));
	hub = await startHub({ content: content.root });
});

test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

/** 발표 화면의 정지 자리 at 을 연다. 매체가 준비되기를 기다리지 않는다 */
async function open(page: Page, at: number): Promise<void> {
	await page.goto(`${hub?.url}/decks/move/present#s=0123456789abcdef0123456789abcdef&at=${at}`);
	await page.waitForFunction(() => typeof window.__deck === 'object');
}

/** 한 프레임에 보인 층. 영상은 보일 프레임을 가졌고 투명하지 않을 때만 seen 이다 */
type Layers = { time: number; seen: boolean; first: number; last: number };

/** 다음 키를 누르고, 마지막 그림이 그림 자리를 다 덮을 때까지 프레임마다 보인 층을 읽는다 */
async function advance(page: Page): Promise<Layers[]> {
	const frames = page.evaluate(() => new Promise<Layers[]>((resolve) => {
		const rows: Layers[] = [];
		const look = (): void => {
			const stage = document.querySelector('.ph-stage:not([inert])');
			const video = stage?.querySelector('video');
			const [first = 0, last = 0] = [...(stage?.querySelectorAll('img') ?? [])].map((still) => Number(getComputedStyle(still).opacity));
			const seen = video ? video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && getComputedStyle(video).opacity === '1' : false;
			rows.push({ time: video?.currentTime ?? 0, seen, first, last });
			if (last === 1) resolve(rows);
			else requestAnimationFrame(look);
		};
		requestAnimationFrame(look);
	}));
	await page.keyboard.press('ArrowRight');
	return frames;
}

/** 두 그림이 모두 비치는데 영상도 보이지 않는 프레임. 하나라도 있으면 그림 자리가 비어 보인다 */
const emptyFrames = (rows: Layers[]): Layers[] => rows.filter((row) => !row.seen && row.first < 1 && row.last < 1);

test('이동이 영상보다 길어도 영상이 처음으로 되감기지 않고 마지막 프레임에서 기다린다', async ({ page }) => {
	await open(page, 1);
	await page.evaluate(() => window.__deck.ready());
	const rows = await advance(page);
	expect(rows.filter((row, i) => i > 0 && rows[i - 1]!.time - row.time > 1), '1초 넘게 되감긴 프레임').toEqual([]);
	expect(emptyFrames(rows)).toEqual([]);
	expect(Math.max(...rows.map((row) => row.time)), '영상이 재생됐다').toBeGreaterThan(1);
});

test('영상을 받지 못한 채 넘기면 첫 그림이 마지막 그림이 덮을 때까지 남는다', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const arrival = Promise.withResolvers<void>();
	await page.route('**/media/' + clip, async (route) => {
		await arrival.promise;
		await route.continue();
	});
	await open(page, 0);
	const stage = page.locator('.ph-stage:not([inert])');
	await expect(stage.getByText('배치도와 건물')).toBeVisible();
	await page.keyboard.press('ArrowRight');
	// 주소의 자리 번호는 준비가 끝나야 바뀐다. 여기서는 장면이 화면에 오른 것까지만 기다린다
	await expect(stage.locator('video')).toBeAttached();
	const rows = await advance(page);
	expect(rows.some((row) => row.seen), '영상이 아직 오지 않았다').toBe(false);
	expect(emptyFrames(rows)).toEqual([]);
	// 늦게라도 오면 그 자리의 준비가 끝난다
	arrival.resolve();
	await page.evaluate(() => window.__deck.ready());
	expect(errors).toEqual([]);
});
