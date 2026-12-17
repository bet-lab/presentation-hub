import { request as httpRequest } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';
import { putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 작업 공간(내용 리포의 다른 워크트리)의 화면. 예제 내용을 git 리포로 만든 임시 내용 리포와 그 옆의 워크트리로 허브 하나를 띄운다.
// 라이브(리포의 맨 위)와 워크트리 draft 에는 id 가 같고 첫 정지 자리의 제목이 다른 덱(demo)을 둔다. 장면을 고치는 시험은
// 제 워크트리(edit)만 고친다. 공유 서버는 예제 내용이 허브 리포의 하위 폴더라 작업 공간이 없으므로 쓰지 않는다.

const WIDE = { width: 1440, height: 900 };
const WAIT = 45_000;

/** 라이브 demo 의 첫 정지 자리 제목 */
const LIVE_TITLE = '작은 규칙이 무늬가 되기까지';
/** 워크트리 draft 의 demo 의 첫 정지 자리 제목 */
const DRAFT_TITLE = '워크트리에서 고친 첫 정지 자리';

const workspaceName = (page: Page): Locator => page.getByTestId('workspace-name');
const palette = (page: Page): Locator => page.getByRole('dialog', { name: '명령 팔레트' });
const card = (page: Page, id: string): Locator => page.locator(`[data-testid="deck-card"][data-deck-id="${id}"]`);
const picture = (page: Page, id: string): Locator => page.locator(`[data-deck-picture="${id}"]`);
const sceneItem = (page: Page, id: string): Locator => page.locator(`[data-testid="scene-item"][data-scene-id="${id}"]`);
const scenePlayer = (page: Page) => page.frameLocator('[data-testid="scene-player"]');

/** 페이지를 열고 하이드레이션이 끝날 때까지 기다린다(찾기 단추에 수정자 글자가 붙으면 끝난 것이다) */
async function open(page: Page, url: string): Promise<void> {
	await page.goto(url);
	await expect(page.locator('[data-slot="sidebar"] [data-slot="kbd"]').first()).toBeVisible({ timeout: WAIT });
}

/**
 * 주소를 고치지 않고 그대로 보내 응답 코드와 Location 머리를 받는다. 브라우저와 fetch 는 . 조각을 보내기 전에 지우므로
 * 서버가 받는 꼴을 시험이 정하려면 이렇게 보낸다. 본문은 읽지 않고 버린다(알림 스트림이 열려도 기다리지 않는다)
 */
function rawGet(base: string, path: string): Promise<{ status: number; location: string | null }> {
	const url = new URL(base);
	return new Promise((resolve, reject) => {
		const req = httpRequest({ host: url.hostname, port: url.port, path, method: 'GET' }, (res) => {
			resolve({ status: res.statusCode ?? 0, location: res.headers.location ?? null });
			res.destroy();
		});
		req.on('error', reject);
		req.end();
	});
}

/** EventSource 를 감싸 만든 것과, 그것마다 받은 빌드 알림의 수를 창에 모은다. 페이지를 열기 전에 건다 */
async function recordEventSources(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const made: EventSource[] = [];
		const builds: number[] = [];
		const Original = window.EventSource;
		class Recorded extends Original {
			constructor(url: string | URL, init?: EventSourceInit) {
				super(url, init);
				const index = made.push(this) - 1;
				builds[index] = 0;
				this.addEventListener('build', () => {
					builds[index] = (builds[index] ?? 0) + 1;
				});
			}
		}
		Object.assign(window, { EventSource: Recorded, __eventSources: made, __eventBuilds: builds });
	});
}

/** 만든 EventSource 마다 받은 빌드 알림의 수 */
const eventBuilds = (page: Page): Promise<number[]> =>
	page.evaluate(() => {
		const builds: unknown = Reflect.get(window, '__eventBuilds');
		return Array.isArray(builds) ? builds.map(Number) : [];
	});

/** 본문에 같은 출처의 링크를 하나 넣는다. 누르면 SvelteKit 이 받아 문서를 다시 읽지 않는 이동으로 처리한다 */
const addLink = (page: Page, href: string): Promise<void> =>
	page.evaluate((target) => {
		const link = document.createElement('a');
		link.href = target;
		link.textContent = target;
		link.dataset.testid = 'switch-workspace';
		document.querySelector('main')?.append(link);
	}, href);

/** 만든 EventSource 마다 주소의 경로와 readyState(0 연결 중, 1 열림, 2 닫힘) */
const eventSources = (page: Page): Promise<{ path: string; state: number }[]> =>
	page.evaluate(() => {
		const made: unknown = Reflect.get(window, '__eventSources');
		return (Array.isArray(made) ? made : [])
			.filter((source): source is EventSource => source instanceof EventSource)
			.map((source) => ({ path: new URL(source.url).pathname, state: source.readyState }));
	});

type Site = { hub: Hub; repo: ContentRepo; draft: string; edit: string };
let site: Site;

test.beforeAll(async () => {
	test.setTimeout(120_000);
	const repo = await contentRepo();
	try {
		const draft = await repo.addWorktree('draft', 'draft');
		await repo.addWorktree('other', 'other');
		const edit = await repo.addWorktree('edit', 'edit');
		// 워크트리 broken 은 장면 하나의 문법이 깨져 빌드가 거절된다
		const broken = await repo.addWorktree('broken', 'broken');
		await writeFile(join(broken, 'scenes', 'sample-card', 'Scene.svelte'), '<p>깨짐</p>\n</div>\n');
		// 워크트리 draft 의 demo 는 첫 구간의 제목만 다르다. 장면이 같아 세대는 라이브와 같다
		const demo: unknown = JSON.parse(await readFile(join(draft, 'decks', 'demo', 'deck.json'), 'utf8'));
		const segments: unknown = Reflect.get(Object(demo), 'segments');
		if (!Array.isArray(segments)) throw new Error('demo 덱에 구간이 없다');
		const first: unknown = segments[0];
		Reflect.set(Object(Reflect.get(Object(first), 'props')), 'title', DRAFT_TITLE);
		await putDeck(draft, 'demo', `${JSON.stringify(demo, null, 2)}\n`);
		const hub = await startHub({ content: repo.root });
		site = { hub, repo, draft, edit };
	} catch (error) {
		await repo.cleanup();
		throw error;
	}
});

test.afterAll(async () => {
	await site?.hub.close();
	await site?.repo.cleanup();
});

test('/w/<이름>/scenes/ 가 열리고 머리줄에 작업 공간 이름이 있다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/scenes/`);
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/scenes`);
	await expect(sceneItem(page, 'sample-card')).toBeVisible({ timeout: WAIT });
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('장면');
	await expect(workspaceName(page)).toHaveText('draft');
	await expect(page).toHaveTitle('장면 · draft · 발표 허브');
	// 사이드바의 지금 페이지도 라이브와 같이 선다
	await expect(page.locator('[data-slot="sidebar"] [aria-current="page"]')).toHaveText('장면');

	await open(page, `${site.hub.url}/w/draft/decks`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('덱');
	await expect(workspaceName(page)).toHaveText('draft');
	await expect(page).toHaveTitle('덱 · draft · 발표 허브');
});

test('라이브 화면의 머리줄에는 작업 공간 이름이 없다', async ({ page }) => {
	await open(page, `${site.hub.url}/decks`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('덱');
	await expect(workspaceName(page)).toHaveCount(0);
	await open(page, `${site.hub.url}/scenes`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('장면');
	await expect(workspaceName(page)).toHaveCount(0);
});

test('워크트리의 장면을 고치면 그 화면이 따라오고 라이브의 화면은 그대로다', async ({ browser }) => {
	const context = await browser.newContext({ viewport: WIDE });
	try {
		const live = await context.newPage();
		const workspace = await context.newPage();
		await open(live, `${site.hub.url}/scenes?scene=sample-card`);
		await open(workspace, `${site.hub.url}/w/edit/scenes?scene=sample-card`);
		for (const page of [live, workspace]) {
			await expect(scenePlayer(page).getByRole('heading', { name: '에너지와 공간' })).toBeVisible({ timeout: WAIT });
		}
		const liveGeneration = await live.getByTestId('scene-list').getAttribute('data-generation');
		const before = await workspace.getByTestId('scene-list').getAttribute('data-generation');
		expect(before).toBe(liveGeneration);

		const scene = join(site.edit, 'scenes', 'sample-card', 'Scene.svelte');
		const text = await readFile(scene, 'utf8');
		await writeFile(scene, text.replace('<h2>{title}</h2>', '<h2>워크트리: {title}</h2>'));
		await expect(scenePlayer(workspace).getByRole('heading', { name: '워크트리: 에너지와 공간' })).toBeVisible({ timeout: WAIT });
		await expect(workspace.getByTestId('scene-list')).not.toHaveAttribute('data-generation', before ?? '');
		// 라이브 화면은 그 세대 그대로다
		await expect(live.getByTestId('scene-list')).toHaveAttribute('data-generation', liveGeneration ?? '');
		await expect(scenePlayer(live).getByRole('heading', { name: '에너지와 공간', exact: true })).toBeVisible();
	} finally {
		await context.close();
	}
});

test('작업 공간을 바꿔 열면 앞 작업 공간의 알림 구독이 닫힌다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await recordEventSources(page);
	await open(page, `${site.hub.url}/w/draft/decks`);
	await expect(card(page, 'demo')).toBeVisible({ timeout: WAIT });
	await expect.poll(() => eventSources(page)).toEqual([{ path: '/w/draft/events', state: 1 }]);
	// 문서를 다시 읽지 않는 이동인지 보는 표식
	await page.evaluate(() => Reflect.set(window, '__sameDocument', true));

	// 같은 탭에서 다른 작업 공간의 링크를 누른다. SvelteKit 이 같은 출처의 링크를 받아 페이지 이동으로 처리한다
	await page.evaluate(() => {
		const link = document.createElement('a');
		link.href = '/w/other/decks';
		link.textContent = 'other';
		link.dataset.testid = 'switch-workspace';
		document.querySelector('main')?.append(link);
	});
	await page.getByTestId('switch-workspace').click();
	await expect(page).toHaveURL(`${site.hub.url}/w/other/decks`);
	await expect(workspaceName(page)).toHaveText('other');
	expect(await page.evaluate(() => Reflect.get(window, '__sameDocument'))).toBe(true);
	await expect
		.poll(() => eventSources(page))
		.toEqual([
			{ path: '/w/draft/events', state: 2 },
			{ path: '/w/other/events', state: 1 }
		]);
});

test('장면 화면에서 작업 공간을 바꿔 열면 앞 작업 공간의 빌드 알림이 새 화면에 남지 않고 앞 구독이 닫힌다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await recordEventSources(page);
	await open(page, `${site.hub.url}/w/broken/scenes`);
	await expect(page.getByTestId('build-error')).toBeVisible({ timeout: WAIT });
	// 앞 작업 공간의 구독이 열려 거절된 빌드의 알림을 받았다
	await expect.poll(() => eventSources(page)).toEqual([{ path: '/w/broken/events', state: 1 }]);
	await expect.poll(() => eventBuilds(page)).toEqual([1]);
	await page.evaluate(() => Reflect.set(window, '__sameDocument', true));

	// 다음 작업 공간의 알림 연결을 붙잡아 둔다. 그 작업 공간의 첫 알림이 오기 전의 화면을 본다
	let release = (): void => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/w/other/events');
	await page.route('**/w/other/events', async (route) => {
		await held;
		await route.continue();
	});
	await addLink(page, '/w/other/scenes');
	await page.getByTestId('switch-workspace').click();
	await expect(workspaceName(page)).toHaveText('other');
	await asked;
	await expect(page.getByTestId('build-error')).toHaveCount(0);
	expect(await page.evaluate(() => Reflect.get(window, '__sameDocument'))).toBe(true);

	release();
	await expect
		.poll(() => eventSources(page))
		.toEqual([
			{ path: '/w/broken/events', state: 2 },
			{ path: '/w/other/events', state: 1 }
		]);
	await expect(sceneItem(page, 'sample-card')).toBeVisible({ timeout: WAIT });
	await expect(page.getByTestId('build-error')).toHaveCount(0);
});

test('작업 공간을 바꿔 열면 새 목록을 받기 전에도 앞 작업 공간의 덱이 남지 않는다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/decks`);
	await expect(card(page, 'demo')).toBeVisible({ timeout: WAIT });

	// 다음 작업 공간의 목록 응답을 붙잡아 둔다
	let release = (): void => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/w/other/decks.json');
	await page.route('**/w/other/decks.json', async (route) => {
		await held;
		await route.continue();
	});
	await page.evaluate(() => {
		const link = document.createElement('a');
		link.href = '/w/other/decks';
		link.textContent = 'other';
		link.dataset.testid = 'switch-workspace';
		document.querySelector('main')?.append(link);
	});
	await page.getByTestId('switch-workspace').click();
	await expect(workspaceName(page)).toHaveText('other');
	await asked;
	await expect(card(page, 'demo')).toHaveCount(0);

	release();
	await expect(card(page, 'demo')).toBeVisible({ timeout: WAIT });
	await expect(card(page, 'demo').getByTestId('deck-present')).toHaveAttribute('href', '/w/other/decks/demo/present');
});

test('/w/<이름>/decks/demo/present 가 그 작업 공간의 덱으로 열린다', async ({ page }) => {
	await page.goto(`${site.hub.url}/w/draft/decks/demo/present`);
	await expect(page.getByRole('heading', { name: DRAFT_TITLE })).toBeVisible({ timeout: WAIT });
	await expect(page.getByRole('heading', { name: LIVE_TITLE })).toHaveCount(0);
	// 라이브의 발표 주소는 라이브의 덱이다
	await page.goto(`${site.hub.url}/decks/demo/present`);
	await expect(page.getByRole('heading', { name: LIVE_TITLE })).toBeVisible({ timeout: WAIT });
});

test('작업 공간의 덱 목록에서 덱을 고르면 새 창이 그 워크트리의 덱을 연다', async ({ page, context }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/decks`);
	const title = card(page, 'demo').getByRole('link');
	await expect(title).toHaveAttribute('href', '/w/draft/decks/demo/present');
	const opened = context.waitForEvent('page');
	await title.click();
	const presenter = await opened;
	await presenter.waitForURL((url) => url.pathname === '/w/draft/decks/demo/present');
	await expect(presenter.getByRole('heading', { name: DRAFT_TITLE })).toBeVisible({ timeout: WAIT });
	await presenter.close();
});

test('작업 공간의 덱 목록에서 카드의 그림이 라이브의 덱이 아니라 그 워크트리의 덱을 그린다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/decks`);
	const frame = picture(page, 'demo').locator('iframe');
	await expect(frame).toHaveAttribute('src', '/w/draft/decks/demo/card');
	const player = frame.contentFrame();
	await expect(player.getByRole('heading', { name: DRAFT_TITLE })).toBeVisible({ timeout: WAIT });
	await expect(player.getByRole('heading', { name: LIVE_TITLE })).toHaveCount(0);
	await expect(picture(page, 'demo').locator('[data-picture]')).toHaveAttribute('data-picture', 'drawn');
});

test('/w/<이름> 은 그 작업 공간의 덱 목록으로 간다', async ({ page }) => {
	expect(await rawGet(site.hub.url, '/w/draft')).toEqual({ status: 307, location: '/w/draft/decks' });
	await open(page, `${site.hub.url}/w/draft`);
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/decks`);
	await expect(workspaceName(page)).toHaveText('draft');
});

test('없는 이름과 꼴이 틀린 이름의 작업 공간 주소는 404 이고 알림은 204 이다', async () => {
	// a%2Fb 는 주소의 조각 하나로 오고 매개변수로 풀리면 a/b 가 된다. a%20b 는 빈칸이 든 이름, Draft 는 대문자, missing 은 목록에 없다
	for (const name of ['a%2Fb', 'a%20b', 'Draft', 'missing']) {
		for (const rest of ['', '/decks', '/scenes', '/decks.json', '/decks/demo/present', '/decks/demo/card']) {
			const path = `/w/${name}${rest}`;
			expect(await rawGet(site.hub.url, path), path).toEqual({ status: 404, location: null });
		}
		expect((await rawGet(site.hub.url, `/w/${name}/events`)).status, name).toBe(204);
	}
	// .. 조각은 %2E 로 적어도 서버가 주소를 풀 때 앞 조각과 함께 지워진다. 작업 공간 주소가 아니라 라이브의 주소다
	expect(await rawGet(site.hub.url, '/w/..')).toEqual({ status: 307, location: '/decks' });
	expect(await rawGet(site.hub.url, '/w/%2E%2E')).toEqual({ status: 307, location: '/decks' });
	expect((await rawGet(site.hub.url, '/w/%2E%2E/decks.json')).status).toBe(200);
});

test('작업 공간 화면의 사이드바 링크와 명령 팔레트는 모두 그 작업 공간 안을 가리킨다', async ({ page, context }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/decks`);
	const sidebar = page.locator('[data-slot="sidebar"]');
	await expect(sidebar.locator('[data-shell-item="brand"]')).toHaveAttribute('href', '/w/draft/decks');
	await expect(sidebar.locator('a[data-shell-item="decks"]')).toHaveAttribute('href', '/w/draft/decks');
	await expect(sidebar.locator('a[data-shell-item="scenes"]')).toHaveAttribute('href', '/w/draft/scenes');

	// 페이지 고르기
	await page.keyboard.press('Control+k');
	await expect(palette(page)).toBeVisible();
	await page.keyboard.type('장면');
	await expect(palette(page).getByRole('option', { name: '장면' })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/scenes`);
	await expect(workspaceName(page)).toHaveText('draft');

	// 덱 고르기: 덱 목록은 그 작업 공간의 것을 받고, 발표 주소도 그 작업 공간의 것이다
	const listed = page.waitForRequest((request) => new URL(request.url()).pathname === '/w/draft/decks.json');
	await page.keyboard.press('Control+k');
	await expect(palette(page)).toBeVisible();
	await listed;
	// 팔레트는 앞서 친 찾는 말을 지니고 다시 열린다
	await palette(page).getByRole('combobox').fill('');
	const deck = palette(page).getByRole('option', { name: /작은 규칙이 만드는 무늬/ });
	await expect(deck).toBeVisible();
	await page.keyboard.type('무늬');
	await expect(deck).toHaveAttribute('aria-selected', 'true');
	const opened = context.waitForEvent('page');
	await page.keyboard.press('Enter');
	const presenter = await opened;
	await presenter.waitForURL((url) => url.pathname === '/w/draft/decks/demo/present');
	await presenter.close();

	// 장면 고르기
	await page.keyboard.press('Control+k');
	await expect(palette(page)).toBeVisible();
	await palette(page).getByRole('combobox').fill('');
	await page.keyboard.type('sample-card');
	const scene = palette(page).getByRole('option', { name: 'sample-card' });
	await expect(scene).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/scenes?scene=sample-card`);
	await expect(workspaceName(page)).toHaveText('draft');
});
