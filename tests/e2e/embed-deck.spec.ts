import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { copyFixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 시험용 페이지(/test-pages/embed)가 덱의 거절과 덱을 열지 못한 세대를 어떻게 적는지. 시험용 내용의 사본에 덱 셋을 더하고
// 그 사본으로 허브를 띄운다. empty 는 구간이 없어 플레이어가 거절하고, missing-theme 은 세대에 없는 테마를 골라 알림을 받으며,
// 뒤의 시험이 그 덱 파일을 깨뜨린다.

/** 감시가 바뀐 내용으로 새 세대를 빌드해 화면에 알리기까지 기다리는 상한 */
const WATCH_WAIT = 45_000;

const segment = { id: 'card', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title: 'Energy 에너지' }, beats: [] };
const deckJson = (id: string, theme: string, segments: unknown[]): string =>
	`${JSON.stringify({ v: 1, id, title: `${id} 덱`, canvas: { w: 1280, h: 720 }, theme, segments }, null, 2)}\n`;

const DECKS: Record<string, string> = {
	empty: deckJson('empty', 'plain', []),
	'missing-theme': deckJson('missing-theme', 'nowhere', [segment])
};

let hub: Hub;
let root: string;
let cleanup: () => Promise<void>;

test.beforeAll(async () => {
	const content = await copyFixtureContent();
	root = content.root;
	cleanup = content.cleanup;
	for (const [id, json] of Object.entries(DECKS)) {
		await mkdir(join(root, 'decks', id), { recursive: true });
		await writeFile(join(root, 'decks', id, 'deck.json'), json);
	}
	hub = await startHub({ content: root, env: { HUB_TEST_PAGES: '1' } });
});

test.afterAll(async () => {
	await hub?.close();
	await cleanup?.();
});

/** 플레이어 문서가 받은 key 의 수와 마지막 probe 를 적는다 */
async function record(page: Page): Promise<void> {
	await page.addInitScript(() => {
		if (window === window.top) return;
		Object.assign(window, { __keys: 0, __probe: null });
		addEventListener('message', (event) => {
			const data: unknown = event.data;
			if (typeof data !== 'object' || data === null) return;
			if (Reflect.get(data, 'type') === 'key') Object.assign(window, { __keys: Number(Reflect.get(window, '__keys')) + 1 });
			if (Reflect.get(data, 'type') === 'probe') Object.assign(window, { __probe: Reflect.get(data, 'id') });
		});
	});
}

const stage = (page: Page) => page.locator('[data-slot="covered-frame-document"]');

async function playerFrame(page: Page): Promise<Frame> {
	const frame = await (await stage(page).elementHandle())?.contentFrame();
	if (frame === null || frame === undefined) throw new Error('플레이어 iframe 의 문서를 찾지 못했다');
	return frame;
}

/**
 * 플레이어 문서가 지금까지 받은 key 의 수. 허브 문서가 그 문서에 probe 를 보내고 그것이 닿을 때까지 기다린 뒤 읽는다.
 * 같은 창이 보낸 메시지는 보낸 차례로 닿으므로, 그 앞에 허브가 보낸 key 는 모두 닿았다
 */
async function keysAfterProbe(page: Page): Promise<number> {
	const player = await playerFrame(page);
	const probe = `probe-${Math.random()}`;
	const arrived = player.evaluate(
		(id) =>
			new Promise<void>((resolve) => {
				const seen = (): boolean => Reflect.get(window, '__probe') === id;
				if (seen()) return resolve();
				addEventListener('message', () => {
					if (seen()) resolve();
				});
			}),
		probe
	);
	await page.evaluate((id) => {
		document.querySelector<HTMLIFrameElement>('[data-slot="covered-frame-document"]')?.contentWindow?.postMessage({ type: 'probe', id }, location.origin);
	}, probe);
	await arrived;
	return Number(await player.evaluate(() => Reflect.get(window, '__keys')));
}

/** 사람이 무대의 한가운데를 누르듯 그 점을 누른다 */
async function clickStage(page: Page): Promise<void> {
	const box = await stage(page).boundingBox();
	if (box === null) throw new Error('무대의 자리를 얻지 못했다');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test('플레이어가 거절한 덱(구간 없음)은 그리는 중을 보이지 않고 까닭을 적으며, 방향키를 눌러도 보내지 않고 까닭이 남는다', async ({ page }) => {
	await record(page);
	await page.goto(`${hub.url}/test-pages/embed?deck=empty`);
	const failure = page.getByTestId('embed-failure');
	await expect(failure).toContainText('덱을 그리지 못했다');
	await expect(page.getByTestId('embed-stop')).toHaveCount(0);
	await expect(page.getByText('그리는 중')).toHaveCount(0);

	await clickStage(page);
	await page.keyboard.press('ArrowRight');
	expect(await keysAfterProbe(page)).toBe(0);
	await expect(failure).toContainText('덱을 그리지 못했다');
	await expect(page.getByTestId('embed-stop')).toHaveCount(0);
	await expect(page.getByText('그리는 중')).toHaveCount(0);
});

test('새 세대에서 서버가 덱을 열지 못하면 덱 오류를 보이고 앞 덱의 자리·알림을 남기지 않는다', async ({ page }) => {
	await page.goto(`${hub.url}/test-pages/embed?deck=missing-theme`);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
	await expect(page.getByTestId('embed-notice')).toHaveAttribute('data-kind', 'theme-unavailable');
	const first = await page.getByTestId('embed-page').getAttribute('data-generation');
	if (first === null || first === '') throw new Error('지금 세대를 읽지 못했다');

	// 덱 파일을 깨뜨리고 테마 CSS 를 고쳐 새 세대를 빌드하게 한다
	await writeFile(join(root, 'decks', 'missing-theme', 'deck.json'), '{\n');
	await appendFile(join(root, 'themes', 'plain', 'theme.css'), '\n/* 새 세대 */\n');
	await expect(page.getByTestId('embed-page')).not.toHaveAttribute('data-generation', first, { timeout: WATCH_WAIT });

	await expect(page.getByTestId('embed-deck-errors')).toBeVisible();
	await expect(page.getByTestId('embed-stop')).toHaveCount(0);
	await expect(page.getByTestId('embed-notice')).toHaveCount(0);
	await expect(page.getByTestId('embed-failure')).toHaveCount(0);
});
