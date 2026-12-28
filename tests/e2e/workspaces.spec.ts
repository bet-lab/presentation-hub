import { request as httpRequest } from 'node:http';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { hydrated } from '../helpers/hub-screen.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 작업 공간(내용 리포의 다른 워크트리)의 화면. 예제 내용을 git 리포로 만든 임시 내용 리포와 그 옆의 워크트리로 허브 하나를 띄운다.
// 라이브(리포의 맨 위)와 워크트리 draft 에는 id 가 같고 첫 정지 자리의 제목이 다른 덱(demo)을 둔다. 장면을 고치는 시험은
// 제 워크트리(edit)만 고친다. 공유 서버는 예제 내용이 허브 리포의 하위 폴더라 작업 공간이 없으므로 쓰지 않는다.

const WIDE = { width: 1440, height: 900 };
const WAIT = 45_000;

/** 라이브 demo 의 첫 정지 자리 제목 */
const LIVE_TITLE = '작은 규칙이 무늬가 되기까지';
/** 편집기는 draft의 HEAD를, 발표는 그 뒤에 한 번 더 고친 작업 파일을 읽는다. */
const DRAFT_HEAD_TITLE = '초안에 커밋한 첫 정지 자리';
const DRAFT_TITLE = '워크트리에서 고친 첫 정지 자리';
/** draft 의 HEAD 에만 있고 라이브에는 없는 덱의 id */
const DRAFT_ONLY = 'only-in-draft';

const workspaceName = (page: Page): Locator => page.getByTestId('workspace-name');
const palette = (page: Page): Locator => page.getByRole('dialog', { name: '명령 팔레트' });
const card = (page: Page, id: string): Locator => page.locator(`[data-testid="deck-card"][data-deck-id="${id}"]`);
const picture = (page: Page, id: string): Locator => page.locator(`[data-deck-picture="${id}"]`);
// 브라우저가 실제로 읽은 그림의 주소를 본다.
const thumbnailPath = (item: Locator): Promise<string> =>
	item.locator('[data-picture="drawn"] img').evaluate((el: HTMLImageElement) => new URL(el.currentSrc).pathname);
const sceneItem = (page: Page, id: string): Locator => page.locator(`[data-testid="scene-item"][data-scene-id="${id}"]`);
const scenePlayer = (page: Page) => page.frameLocator('[data-testid="scene-player"]');
const menuButton = (page: Page): Locator => page.getByTestId('workspace-menu');
const menu = (page: Page): Locator => page.getByRole('menu');
const liveItem = (page: Page): Locator => menu(page).getByTestId('workspace-menu-live');
/** 메뉴의 워크트리 줄. 이름은 하나뿐이지 않으므로(이름이 겹친 둘) 여럿일 수 있다 */
const workspaceItem = (page: Page, name: string): Locator => menu(page).locator(`[data-testid="workspace-menu-item"][data-workspace-name="${name}"]`);

/** 감시가 멈췄다는 알림의 문장 */
const STOPPED = '파일 변경이 이 화면에 자동으로 반영되지 않습니다. 화면을 새로고침하세요.';
const stoppedNotice = (page: Page): Locator => page.locator('[data-sonner-toast]').filter({ hasText: STOPPED });

/** 머리줄의 작업 공간 메뉴를 열고, 열 때 받은 목록의 응답을 기다린다 */
async function openMenu(page: Page): Promise<void> {
	const listed = page.waitForResponse((response) => new URL(response.url()).pathname === '/workspaces.json');
	await menuButton(page).click();
	await expect(menu(page)).toBeVisible();
	await listed;
}

/** 페이지를 열고 하이드레이션이 끝날 때까지 기다린다 */
async function open(page: Page, url: string): Promise<void> {
	await page.goto(url);
	await hydrated(page);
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

/** 페이지가 부른 fetch 의 주소 경로를 부른 그때 창에 모은다. 페이지를 열기 전에 건다 */
async function recordFetches(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const asked: string[] = [];
		const original = window.fetch.bind(window);
		Object.assign(window, {
			__fetched: asked,
			fetch: (input: RequestInfo | URL, init?: RequestInit) => {
				asked.push(new URL(input instanceof Request ? input.url : input, location.href).pathname);
				return original(input, init);
			}
		});
	});
}

/** 페이지가 지금까지 부른 fetch 의 주소 경로 */
const fetchedPaths = (page: Page): Promise<string[]> =>
	page.evaluate(() => {
		const asked: unknown = Reflect.get(window, '__fetched');
		return Array.isArray(asked) ? asked.map(String) : [];
	});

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
		await repo.addWorktree('other', 'autumn');
		const edit = await repo.addWorktree('edit', 'edit');
		// 워크트리 broken 은 장면 하나의 문법이 깨져 빌드가 거절된다
		const broken = await repo.addWorktree('broken', 'broken');
		await writeFile(join(broken, 'scenes', 'sample-card', 'Scene.svelte'), '<p>깨짐</p>\n</div>\n');
		// 열 수 없는 워크트리: 이름 꼴이 틀린 것, 폴더 이름이 겹친 둘, 폴더가 없는 것
		await repo.addWorktree('Bad_Name', 'bad-name');
		await repo.addWorktree('one/twin', 'twin-1');
		await repo.addWorktree('two/twin', 'twin-2');
		await rm(await repo.addWorktree('gone', 'gone'), { recursive: true, force: true });
		// 워크트리 draft 의 demo 는 첫 구간의 제목만 다르다. 장면이 같아 세대는 라이브와 같다
		const demo: unknown = JSON.parse(await readFile(join(draft, 'decks', 'demo', 'deck.json'), 'utf8'));
		const segments: unknown = Reflect.get(Object(demo), 'segments');
		if (!Array.isArray(segments)) throw new Error('demo 덱에 구간이 없다');
		const first: unknown = segments[0];
		const props = Object(Reflect.get(Object(first), 'props'));
		Reflect.set(props, 'title', DRAFT_HEAD_TITLE);
		await putDeck(draft, 'demo', `${JSON.stringify(demo, null, 2)}\n`);
		await putDeck(draft, DRAFT_ONLY, deckJson({ id: DRAFT_ONLY, title: '라이브에 없는 덱' }));
		await gitIn(draft)('add', '--', `decks/${DRAFT_ONLY}`);
		await gitIn(draft)('commit', '--quiet', '-m', '초안의 첫 제목', '--', 'decks/demo/deck.json', `decks/${DRAFT_ONLY}`);
		Reflect.set(props, 'title', DRAFT_TITLE);
		await putDeck(draft, 'demo', `${JSON.stringify(demo, null, 2)}\n`);
		const hub = await startHub({ content: repo.root });
		site = { hub, repo, draft, edit };
	} catch (error) {
		await repo.cleanup();
		throw error;
	}
});

test.afterAll(() => cleanAll([async () => site?.hub.close(), async () => site?.repo.cleanup()]));

test('/w/<이름>/scenes/ 가 열리고 머리줄에 작업 공간 이름이 있다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/scenes/`);
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/scenes`);
	await expect(sceneItem(page, 'sample-card')).toBeVisible({ timeout: WAIT });
	expect(await thumbnailPath(sceneItem(page, 'sample-card'))).toBe('/w/draft/scenes/sample-card/thumbnail');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('컴포넌트');
	await expect(workspaceName(page)).toHaveText('draft');
	await expect(page).toHaveTitle('컴포넌트 · draft · 발표 허브');
	// 사이드바의 지금 페이지도 라이브와 같이 선다
	await expect(page.locator('[data-slot="sidebar"] [aria-current="page"]')).toHaveText('컴포넌트');

	await open(page, `${site.hub.url}/w/draft/decks`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('덱');
	await expect(workspaceName(page)).toHaveText('draft');
	await expect(page).toHaveTitle('덱 · draft · 발표 허브');
});

test('라이브 화면의 머리줄에는 작업 공간 이름이 없다', async ({ page }) => {
	await open(page, `${site.hub.url}/decks`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('덱');
	await expect(workspaceName(page)).toHaveCount(0);
	await open(page, `${site.hub.url}/slides`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('슬라이드');
	await expect(workspaceName(page)).toHaveCount(0);
});

test('장면끼리 견주는 화면은 실험에만 있고, 라이브의 옛 주소는 슬라이드 화면으로 간다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	const menu = page.locator('[data-slot="sidebar"]');
	await open(page, `${site.hub.url}/scenes?scene=sample-card`);
	await expect(page).toHaveURL(`${site.hub.url}/slides`);
	await expect(menu.locator('a[data-shell-item="decks"]')).toHaveAttribute('aria-current', 'page');
	await expect(menu.locator('a[data-shell-item="scenes"]')).toHaveCount(0);

	await open(page, `${site.hub.url}/w/draft/slides`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('슬라이드');
	await expect(page.getByRole('link', { name: '슬라이드 보기', exact: true })).toHaveAttribute('href', '/w/draft/slides');
	await expect(menu.locator('a[data-shell-item="scenes"]')).toHaveAttribute('href', '/w/draft/scenes');
});

/** 요소의 바탕색을 그린 대로 읽는다 */
const backgroundOf = (item: Locator): Promise<string> => item.evaluate((el) => getComputedStyle(el).backgroundColor);

test('실험의 머리줄은 사이드바와 같은 회색이고 단추에 실험이라고 적는다. 라이브의 머리줄은 본문과 같다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	const header = page.locator('[data-slot="sidebar-inset"] > header');
	const sidebar = page.locator('[data-slot="sidebar-inner"]');
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await open(page, `${site.hub.url}/w/draft/decks`);
		await expect(menuButton(page)).toHaveText(/^\s*실험 ·\s*draft\s*$/);
		const views = page.getByRole('navigation', { name: '덱 보기 방식' });
		await expect(views.getByRole('link')).toHaveText(['덱 보기', '슬라이드 보기']);
		const controls = header.getByRole('group', { name: '실험 바로가기' });
		const compare = controls.getByRole('link', { name: '변경 비교' });
		await expect(compare).toBeVisible();
		expect(await menuButton(page).evaluate((node) => node.getBoundingClientRect().height)).toBe(await compare.evaluate((node) => node.getBoundingClientRect().height));
		const side = await backgroundOf(sidebar);
		expect(await backgroundOf(header), scheme).toBe(side);
		await open(page, `${site.hub.url}/decks`);
		await expect(menuButton(page)).toHaveText(/^\s*라이브\s*$/);
		expect(await backgroundOf(header), scheme).not.toBe(side);
	}
});

test('폭이 좁아도 실험의 이름이 잘리지 않고 머리줄이 넘치지 않는다', async ({ page }) => {
	for (const width of [320, 390]) {
		await page.setViewportSize({ width, height: 844 });
		await page.goto(`${site.hub.url}/w/draft/decks/demo/edit`);
		await expect(workspaceName(page)).toHaveText('draft', { timeout: WAIT });
		expect(await workspaceName(page).evaluate((el) => el.scrollWidth - el.clientWidth), String(width)).toBe(0);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), String(width)).toBeLessThanOrEqual(0);
	}
});

test('워크트리의 장면을 고치면 그 화면이 따라오고 다른 실험의 화면은 그대로다', async ({ browser }) => {
	const context = await browser.newContext({ viewport: WIDE });
	try {
		const other = await context.newPage();
		const workspace = await context.newPage();
		await open(other, `${site.hub.url}/w/other/scenes?scene=sample-card`);
		await open(workspace, `${site.hub.url}/w/edit/scenes?scene=sample-card`);
		for (const page of [other, workspace]) {
			await expect(scenePlayer(page).getByRole('heading', { name: '에너지와 공간' })).toBeVisible({ timeout: WAIT });
		}
		const kept = await other.getByTestId('scene-list').getAttribute('data-generation');
		const before = await workspace.getByTestId('scene-list').getAttribute('data-generation');
		expect(before).toBe(kept);

		const scene = join(site.edit, 'scenes', 'sample-card', 'Scene.svelte');
		const text = await readFile(scene, 'utf8');
		await writeFile(scene, text.replace('<h2>{title}</h2>', '<h2>워크트리: {title}</h2>'));
		await expect(scenePlayer(workspace).getByRole('heading', { name: '워크트리: 에너지와 공간' })).toBeVisible({ timeout: WAIT });
		await expect(workspace.getByTestId('scene-list')).not.toHaveAttribute('data-generation', before ?? '');
		// 다른 실험의 화면은 그 세대 그대로다
		await expect(other.getByTestId('scene-list')).toHaveAttribute('data-generation', kept ?? '');
		await expect(scenePlayer(other).getByRole('heading', { name: '에너지와 공간', exact: true })).toBeVisible();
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
	await expect(page).toHaveURL(`${site.hub.url}/w/other/decks`, { timeout: WAIT });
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

test('/w/<이름>/decks/demo/presenter 가 열리고, 지금 화면이 그 작업 공간의 덱 카드를 그린다', async ({ page }) => {
	await page.goto(`${site.hub.url}/w/draft/decks/demo/presenter#presenter&s=0123456789abcdef0123456789abcdef`);
	await expect(page).toHaveTitle(/^발표자 보기 · /);
	const now = page.locator('.ph-presenter-now iframe');
	await expect(now).toHaveAttribute('src', `${site.hub.url}/w/draft/decks/demo/card`);
	await expect(now.contentFrame().getByText(DRAFT_TITLE)).toBeVisible({ timeout: WAIT });
	await expect(now.contentFrame().getByText(LIVE_TITLE)).toHaveCount(0);
});

/** 라이브와 id가 같은 덱이므로 주소뿐 아니라 편집 무대가 그린 첫 제목도 대조한다. */
async function expectDraftEditor(page: Page) {
	// 주소는 서버가 그 작업 공간의 덱을 읽어 답한 뒤에 바뀐다
	await expect(page).toHaveURL((url) => url.origin === site.hub.url && url.pathname === '/w/draft/decks/demo/edit', { timeout: WAIT });
	await expect(workspaceName(page)).toHaveText('draft');
	const scene = page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])');
	await expect(scene.getByRole('heading', { name: DRAFT_HEAD_TITLE })).toBeVisible({ timeout: WAIT });
	await expect(scene.getByRole('heading', { name: LIVE_TITLE })).toHaveCount(0);
	await expect(scene.getByRole('heading', { name: DRAFT_TITLE })).toHaveCount(0);
	expect(page.context().pages()).toHaveLength(1);
}

test('작업 공간의 덱 목록에서 발표는 새 창에, 편집기는 현재 창에 그 워크트리의 덱을 연다', async ({ page, context }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/decks`);
	const present = card(page, 'demo').getByTestId('deck-present');
	await expect(present).toHaveAttribute('href', '/w/draft/decks/demo/present');
	const opened = context.waitForEvent('page');
	await present.click();
	const presenter = await opened;
	await presenter.waitForURL((url) => url.pathname === '/w/draft/decks/demo/present');
	await expect(presenter.getByRole('heading', { name: DRAFT_TITLE })).toBeVisible({ timeout: WAIT });
	await expect(presenter.getByRole('heading', { name: LIVE_TITLE })).toHaveCount(0);
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/decks`, { timeout: WAIT });
	await presenter.close();
	// 고칠 수 없는 사본이라 내보내기와 주소 복사만 쓸 수 있다.
	await card(page, 'demo').locator('[data-deck-menu]').click();
	const items = menu(page).getByRole('menuitem');
	await expect(items).toHaveText(['복제', '내보내기…', '에이전트용 주소 복사', '삭제']);
	await expect(items.and(page.locator(':not([aria-disabled="true"])'))).toHaveText(['내보내기…', '에이전트용 주소 복사']);
	await page.keyboard.press('Escape');
	await expect(menu(page)).toHaveCount(0);
	const title = card(page, 'demo').getByTestId('deck-edit');
	await expect(title).toHaveAttribute('href', '/w/draft/decks/demo/edit');
	await title.click();
	await expectDraftEditor(page);
});

test('작업 공간의 덱 목록에서 카드의 그림이 라이브의 덱이 아니라 그 워크트리의 덱을 그린다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/decks`);
	const shown = picture(page, 'demo');
	expect(await thumbnailPath(shown)).toBe('/w/draft/decks/demo/thumbnails/0');
	const draft = await shown.locator('img').screenshot();
	await addLink(page, '/decks');
	await page.getByTestId('switch-workspace').click();
	await expect(page).toHaveURL(`${site.hub.url}/decks`, { timeout: WAIT });
	expect(await thumbnailPath(shown)).toBe('/decks/demo/thumbnails/0');
	// 첫 자리의 제목만 다르다. 같은 세대·덱 id 로 작업 공간을 옮겨도 앞 그림을 쓰지 않는다.
	expect((await shown.locator('img').screenshot()).equals(draft)).toBe(false);
	await expect(page.locator('iframe')).toHaveCount(0);
});

test('/w/<이름> 은 그 작업 공간의 덱 목록으로 간다', async ({ page }) => {
	expect(await rawGet(site.hub.url, '/w/draft')).toEqual({ status: 307, location: '/w/draft/decks' });
	await open(page, `${site.hub.url}/w/draft`);
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/decks`, { timeout: WAIT });
	await expect(workspaceName(page)).toHaveText('draft');
});

test('없는 이름과 꼴이 틀린 이름의 작업 공간 주소는 404 이고 알림은 204 이다', async () => {
	// a%2Fb 는 주소의 조각 하나로 오고 매개변수로 풀리면 a/b 가 된다. a%20b 는 빈칸이 든 이름, Draft 는 대문자, missing 은 목록에 없다
	for (const name of ['a%2Fb', 'a%20b', 'Draft', 'missing']) {
		for (const rest of ['', '/decks', '/scenes', '/decks.json', '/decks/demo/present', '/decks/demo/card', '/decks/demo/presenter']) {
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

test('작업 공간 화면의 사이드바 링크와 명령 팔레트는 모두 그 작업 공간 안을 가리킨다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/decks`);
	const sidebar = page.locator('[data-slot="sidebar"]');
	await expect(sidebar.locator('[data-shell-item="brand"]')).toHaveAttribute('href', '/w/draft/decks');
	await expect(sidebar.locator('a[data-shell-item="decks"]')).toHaveAttribute('href', '/w/draft/decks');
	await expect(sidebar.locator('a[data-shell-item="scenes"]')).toHaveAttribute('href', '/w/draft/scenes');

	// 페이지 고르기
	await page.keyboard.press('Control+k');
	await expect(palette(page)).toBeVisible();
	await page.keyboard.type('컴포넌트');
	await expect(palette(page).getByRole('option', { name: '컴포넌트', exact: true })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/scenes`);
	await expect(workspaceName(page)).toHaveText('draft');

	// 덱 목록과 현재 창에서 여는 편집기 모두 같은 작업 공간의 것이다.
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
	await page.keyboard.press('Enter');
	await expect(palette(page)).toHaveCount(0);
	await expectDraftEditor(page);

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

test('작업 공간 화면의 명령 팔레트에서 같은 페이지의 라이브로 가고, 새 실험 창을 연다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/slides`);
	const search = palette(page).getByRole('combobox');
	await page.keyboard.press('Control+k');
	await expect(search).toBeFocused();
	await page.keyboard.type('라이브');
	await expect(palette(page).getByRole('option', { name: '라이브로 가기' })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(`${site.hub.url}/slides`, { timeout: WAIT });
	await expect(menuButton(page)).toHaveText('라이브');

	await page.keyboard.press('Control+k');
	await expect(search).toBeFocused();
	await expect(palette(page).getByRole('option', { name: '라이브로 가기' })).toHaveCount(0);
	await page.keyboard.type('실험 새');
	await expect(palette(page).getByRole('option', { name: '새 실험' })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog', { name: '새 실험', exact: true })).toBeVisible();
	await expect(palette(page)).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(menuButton(page)).toBeFocused();
});

/** 페이지가 부른 fetch 가운데 응답이나 실패로 끝난 것의 주소 경로를, 부른 쪽이 그 결과를 받기 전에 창에 모은다. 페이지를 열기 전에 건다 */
async function recordSettledFetches(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const settled: string[] = [];
		const original = window.fetch.bind(window);
		Object.assign(window, {
			__settled: settled,
			fetch: (input: RequestInfo | URL, init?: RequestInit) => {
				const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
				return original(input, init).finally(() => settled.push(path));
			}
		});
	});
}

/** 끝난 fetch 가운데 주소 경로가 이것인 것의 수 */
const settledCount = (page: Page, path: string): Promise<number> =>
	page.evaluate((wanted) => {
		const settled: unknown = Reflect.get(window, '__settled');
		return Array.isArray(settled) ? settled.filter((one) => one === wanted).length : 0;
	}, path);

/** 주소의 응답을 붙잡아 두었다가, 놓아 줄 때 503 으로 답한다 */
async function holdThenFail(page: Page, glob: string): Promise<() => void> {
	let release = (): void => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(glob, async (route) => {
		await held;
		await route.fulfill({ status: 503, contentType: 'text/plain; charset=utf-8', body: '읽지 못했습니다' });
	});
	return release;
}

test('작업 공간을 바꾸면 명령 팔레트에 앞 작업 공간의 덱이 남지 않고, 앞 작업 공간에서 늦게 실패한 받기는 실패로 보이지 않는다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	const decksUnreadable = palette(page).getByRole('option', { name: /^덱 목록을 불러오지 못했습니다\./ });
	const draftOnly = (): Locator => palette(page).getByRole('option', { name: /palette-draft/ });
	// draft 에만 있는 덱을 둔다
	await putDeck(site.draft, 'palette-draft', deckJson({ id: 'palette-draft', title: '초안에만 있는 덱' }));
	try {
		await recordSettledFetches(page);
		await open(page, `${site.hub.url}/w/draft/decks`);
		await page.keyboard.press('Control+k');
		await expect(palette(page)).toBeVisible();
		await expect(draftOnly()).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(palette(page)).toHaveCount(0);

		// draft 에서 시작한 받기를 붙잡아 둔 채 팔레트를 닫고 other 로 옮긴다
		const releaseDraft = await holdThenFail(page, '**/w/draft/decks.json');
		const askedDraft = page.waitForRequest((request) => new URL(request.url()).pathname === '/w/draft/decks.json');
		await page.keyboard.press('Control+k');
		await askedDraft;
		await page.keyboard.press('Escape');
		await expect(palette(page)).toHaveCount(0);
		const releaseOther = await holdThenFail(page, '**/w/other/decks.json');
		await addLink(page, '/w/other/scenes');
		await page.getByTestId('switch-workspace').click();
		await expect(workspaceName(page)).toHaveText('other');

		// other 의 받기가 늦는 동안 앞 작업 공간의 덱 줄이 없다
		const askedOther = page.waitForRequest((request) => new URL(request.url()).pathname === '/w/other/decks.json');
		await page.keyboard.press('Control+k');
		await expect(palette(page)).toBeVisible();
		await askedOther;
		await expect(draftOnly()).toHaveCount(0);

		// 그때 앞 작업 공간의 받기가 늦게 실패해도 이 작업 공간의 목록은 받는 중으로 남는다. 같은 주소의 받기가 앞에서 한 번 끝났으므로,
		// 붙잡아 둔 것이 끝나 하나 더 늘 때까지 기다리고, 줄이 바뀌었다면 그려질 때까지 두 프레임을 넘긴 뒤에 본다
		const settledBefore = await settledCount(page, '/w/draft/decks.json');
		releaseDraft();
		await expect.poll(() => settledCount(page, '/w/draft/decks.json')).toBe(settledBefore + 1);
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await expect(decksUnreadable).toHaveCount(0);
		await expect(palette(page).getByRole('option', { name: '덱 목록을 불러오는 중입니다.' })).toHaveCount(1);

		// other 의 받기가 실패한 뒤에도 없다. 실패한 줄은 이 작업 공간의 것이라 보인다
		releaseOther();
		await expect(decksUnreadable).toHaveCount(1);
		await expect(draftOnly()).toHaveCount(0);
	} finally {
		await rm(join(site.draft, 'decks', 'palette-draft'), { recursive: true, force: true });
	}
});

test('명령 팔레트를 연 채 뒤로 가기로 다른 작업 공간에 가면 그 작업 공간의 덱을 받아 보인다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	const draftOnly = palette(page).getByRole('option', { name: /palette-draft/ });
	const demo = palette(page).getByRole('option', { name: /작은 규칙이 만드는 무늬/ });
	await putDeck(site.draft, 'palette-draft', deckJson({ id: 'palette-draft', title: '초안에만 있는 덱' }));
	try {
		await open(page, `${site.hub.url}/w/other/scenes`);
		await addLink(page, '/w/draft/scenes');
		await page.getByTestId('switch-workspace').click();
		await expect(workspaceName(page)).toHaveText('draft');
		await page.keyboard.press('Control+k');
		await expect(palette(page)).toBeVisible();
		await expect(draftOnly).toBeVisible();

		// 팔레트를 연 채 뒤로 간다
		const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/w/other/decks.json');
		await page.goBack();
		await expect(workspaceName(page)).toHaveText('other');
		await asked;
		await expect(palette(page)).toBeVisible();
		await expect(demo).toBeVisible();
		await expect(draftOnly).toHaveCount(0);
	} finally {
		await rm(join(site.draft, 'decks', 'palette-draft'), { recursive: true, force: true });
	}
});

test('같은 작업 공간의 세대가 바뀌어 화면을 다시 읽어도 열린 명령 팔레트의 덱 목록은 그대로다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	const scene = join(site.edit, 'scenes', 'sample-card', 'Scene.svelte');
	const original = await readFile(scene, 'utf8');
	try {
		await open(page, `${site.hub.url}/w/edit/scenes?scene=sample-card`);
		const list = page.getByTestId('scene-list');
		await expect(list).toHaveAttribute('data-generation', /^[0-9a-f]{16}$/, { timeout: WAIT });
		const before = await list.getAttribute('data-generation');
		await page.keyboard.press('Control+k');
		await expect(palette(page)).toBeVisible();
		const deck = palette(page).getByRole('option', { name: /작은 규칙이 만드는 무늬/ });
		await expect(deck).toBeVisible();

		// 열어 둔 채 그 워크트리의 장면을 고친다. 새 세대 알림에 화면이 레이아웃을 다시 읽는다
		await writeFile(scene, original.replace('<h2>', '<h2 data-palette-reload>'));
		await expect(list).not.toHaveAttribute('data-generation', before ?? '', { timeout: WAIT });
		await expect(palette(page)).toBeVisible();
		await expect(deck).toBeVisible();
	} finally {
		await writeFile(scene, original);
	}
});

// ---------- 머리줄의 작업 공간 메뉴 ----------

test('머리줄의 작업 공간 메뉴에 워크트리가 나오고, 덱 목록에서 고르면 그 작업 공간의 덱 목록이 열린다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/decks`);
	await expect(menuButton(page)).toHaveText('라이브');
	await openMenu(page);
	await expect(menu(page).getByText('실험', { exact: true })).toBeVisible();
	await expect(liveItem(page)).toHaveAttribute('href', '/decks');
	// 열 수 있는 워크트리는 그 작업 공간으로 가는 링크다. 브랜치는 이름과 다를 때만 둘째 줄에 나온다
	for (const name of ['broken', 'draft', 'edit', 'other']) {
		const item = workspaceItem(page, name);
		await expect(item).toHaveAttribute('href', `/w/${name}/decks`);
		await expect(item.getByTestId('workspace-menu-name')).toHaveText(name);
		await expect(item.getByTestId('workspace-menu-detail')).toHaveText(name === 'other' ? ['autumn'] : []);
	}
	// 차례는 이름 순이다
	const names = await menu(page).getByTestId('workspace-menu-name').allTextContents();
	expect(names).toEqual(['Bad_Name', 'broken', 'draft', 'edit', 'gone', 'other', 'twin', 'twin']);

	await workspaceItem(page, 'draft').click();
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/decks`, { timeout: WAIT });
	await expect(menu(page)).toHaveCount(0);
	await expect(workspaceName(page)).toHaveText('draft');
	await expect(menuButton(page)).toHaveText('실험 · draft');
	await expect(card(page, 'demo')).toBeVisible({ timeout: WAIT });
	await expect(card(page, 'demo').getByTestId('deck-present')).toHaveAttribute('href', '/w/draft/decks/demo/present');
});

test('작업 공간 메뉴에서 열 수 없는 워크트리는 까닭과 함께 흐리게 나오고 고를 수 없다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/decks`);
	await openMenu(page);
	// 이름마다 줄의 수를 먼저 기다린 뒤 줄을 하나씩 본다
	const blocked = [
		['Bad_Name', '이름은 소문자·숫자·하이픈으로 64자까지 쓸 수 있습니다', 1],
		['gone', '폴더가 없습니다', 1],
		['twin', '같은 이름의 폴더가 둘 있습니다', 2]
	] as const;
	for (const [name, reason, count] of blocked) {
		const items = workspaceItem(page, name);
		await expect(items).toHaveCount(count);
		for (const item of await items.all()) {
			await expect(item).toHaveAttribute('aria-disabled', 'true');
			await expect(item).not.toHaveAttribute('href');
			await expect(item.getByTestId('workspace-menu-detail')).toHaveText(reason);
			await expect(item).toHaveCSS('opacity', '0.5');
		}
	}
	// 눌러도 고르지 않는다. 메뉴는 열린 채이고 주소는 그대로다
	await workspaceItem(page, 'Bad_Name').click({ force: true });
	await expect(menu(page)).toBeVisible();
	await expect(page).toHaveURL(`${site.hub.url}/decks`);
	// 화살표로 옮겨도 열 수 없는 줄에는 서지 않는다. 라이브 다음의 열 수 있는 줄은 넷이다
	await liveItem(page).focus();
	for (let i = 0; i < 4; i += 1) {
		await page.keyboard.press('ArrowDown');
		const focused = page.locator('[data-testid="workspace-menu-item"]:focus');
		await expect(focused).toHaveCount(1);
		await expect(focused).not.toHaveAttribute('aria-disabled', 'true');
	}
});

test('작업 공간 메뉴의 열 수 없는 까닭은 메뉴의 줄보다 길어도 잘리지 않고 메뉴 안에서 줄을 바꿔 끝까지 보인다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/decks`);
	await openMenu(page);
	const details = menu(page).locator('[data-testid="workspace-menu-item"][aria-disabled="true"] [data-testid="workspace-menu-detail"]');
	await expect(details).toHaveCount(4);
	const box = await menu(page).boundingBox();
	if (box === null) throw new Error('메뉴의 상자를 읽지 못했다');
	for (const detail of await details.all()) {
		// 글이 제 상자를 넘지 않는다(넘치는 글을 숨긴 한 줄이면 scrollWidth 가 더 크다)
		expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		const own = await detail.boundingBox();
		if (own === null) throw new Error('까닭 글의 상자를 읽지 못했다');
		expect(own.x).toBeGreaterThanOrEqual(box.x);
		expect(own.x + own.width).toBeLessThanOrEqual(box.x + box.width);
	}
	// 가장 긴 까닭은 한 줄에 들어가지 않아 두 줄 이상이다
	const long = workspaceItem(page, 'Bad_Name').getByTestId('workspace-menu-detail');
	const short = workspaceItem(page, 'gone').getByTestId('workspace-menu-detail');
	const [tall, one] = [await long.boundingBox(), await short.boundingBox()];
	if (tall === null || one === null) throw new Error('까닭 글의 상자를 읽지 못했다');
	expect(tall.height).toBeGreaterThan(one.height * 1.5);
});

test('작업 공간 메뉴의 열 수 있는 작업 공간 링크는 모두 미리 읽기를 끈다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/decks`);
	await openMenu(page);
	const links = menu(page).locator('a[data-testid="workspace-menu-item"]');
	await expect(links).toHaveCount(4);
	for (const link of await links.all()) await expect(link).toHaveAttribute('data-sveltekit-preload-data', 'false');
});

test('작업 공간 메뉴는 지금 있는 곳에 표시를 둔다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/decks`);
	await openMenu(page);
	await expect(liveItem(page)).toHaveAttribute('aria-current', 'true');
	await expect(liveItem(page).getByTestId('workspace-menu-check')).toBeVisible();
	await expect(menu(page).locator('[aria-current]')).toHaveCount(1);
	await page.keyboard.press('Escape');

	await open(page, `${site.hub.url}/w/draft/scenes`);
	await openMenu(page);
	await expect(workspaceItem(page, 'draft')).toHaveAttribute('aria-current', 'true');
	await expect(workspaceItem(page, 'draft').getByTestId('workspace-menu-check')).toBeVisible();
	await expect(liveItem(page)).not.toHaveAttribute('aria-current');
	await expect(liveItem(page).getByTestId('workspace-menu-check')).toBeHidden();
	await expect(menu(page).locator('[aria-current]')).toHaveCount(1);
});

test('작업 공간 메뉴에서 라이브를 고르면 보던 페이지와 보기 조건을 지킨 채 라이브로 간다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/slides?q=${encodeURIComponent('무늬')}`);
	await openMenu(page);
	await liveItem(page).click();
	await expect(page).toHaveURL((url) => url.pathname === '/slides' && url.searchParams.get('q') === '무늬', { timeout: WAIT });
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('슬라이드');
	await expect(workspaceName(page)).toHaveCount(0);
	await expect(menuButton(page)).toHaveText('라이브');

	// 라이브에 없는 화면(장면)에서는 라이브의 슬라이드 화면으로 간다
	await open(page, `${site.hub.url}/w/draft/scenes?scene=sample-card`);
	await openMenu(page);
	await liveItem(page).click();
	await expect(page).toHaveURL(`${site.hub.url}/slides`, { timeout: WAIT });

	await open(page, `${site.hub.url}/w/draft/decks?view=table&q=${encodeURIComponent('무늬')}`);
	await openMenu(page);
	await liveItem(page).click();
	await expect(page).toHaveURL((url) => url.pathname === '/decks' && url.searchParams.get('view') === 'table' && url.searchParams.get('q') === '무늬', { timeout: WAIT });
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('덱');
});

test('편집기에서 라이브와 작업 공간을 오가면 보던 슬라이드와 단계를 지키고, 건너편에 없는 덱이면 그쪽 덱 목록으로 간다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	const scene = page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])');
	const position = '?segment=board-rules&beat=2';
	await open(page, `${site.hub.url}/w/draft/decks/demo/edit${position}`);
	await expectDraftEditor(page);
	await openMenu(page);
	await liveItem(page).click();
	await expect(page).toHaveURL(`${site.hub.url}/decks/demo/edit${position}`, { timeout: WAIT });
	await expect(menuButton(page)).toHaveText('라이브');
	await expect(scene.getByRole('heading', { name: LIVE_TITLE })).toBeVisible({ timeout: WAIT });

	await openMenu(page);
	await workspaceItem(page, 'draft').click();
	await expectDraftEditor(page);
	await expect(page).toHaveURL(`${site.hub.url}/w/draft/decks/demo/edit${position}`);

	await open(page, `${site.hub.url}/w/draft/decks/${DRAFT_ONLY}/edit`);
	await openMenu(page);
	await liveItem(page).click();
	await expect(page).toHaveURL(`${site.hub.url}/decks`, { timeout: WAIT });
	await expect(menuButton(page)).toHaveText('라이브');
});

test('첫 화면의 ?deck= 은 있는 덱의 편집기로만 보낸다', async () => {
	const at = (path: string) => rawGet(site.hub.url, path);
	expect(await at('/?deck=demo')).toEqual({ status: 307, location: '/decks/demo/edit' });
	expect(await at('/w/draft?deck=demo')).toEqual({ status: 307, location: '/w/draft/decks/demo/edit' });
	for (const id of [DRAFT_ONLY, '..%2Fscenes', '%2F%2Fexample.com', 'Demo', '']) {
		expect(await at(`/?deck=${id}`), id).toEqual({ status: 307, location: '/decks' });
	}
	expect(await at(`/w/draft?deck=${DRAFT_ONLY}`)).toEqual({ status: 307, location: `/w/draft/decks/${DRAFT_ONLY}/edit` });
	expect(await at('/w/draft?deck=missing')).toEqual({ status: 307, location: '/w/draft/decks' });
});

test('작업 공간 메뉴를 키보드로 열어 화살표로 옮기고 Enter 로 고르면 문서를 다시 읽지 않고 그 작업 공간으로 간다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/decks`);
	await page.evaluate(() => Reflect.set(window, '__sameDocument', true));

	// 열고 Esc 로 닫으면 초점이 단추로 돌아온다
	await menuButton(page).focus();
	const listed = page.waitForResponse((response) => new URL(response.url()).pathname === '/workspaces.json');
	await page.keyboard.press('Enter');
	await expect(menu(page)).toBeVisible();
	await listed;
	await page.keyboard.press('Escape');
	await expect(menu(page)).toHaveCount(0);
	await expect(menuButton(page)).toBeFocused();

	await page.keyboard.press('Enter');
	await expect(workspaceItem(page, 'other')).toBeVisible();
	const other = workspaceItem(page, 'other');
	for (let i = 0; i < 8; i += 1) {
		if (await other.evaluate((el) => el === document.activeElement)) break;
		await page.keyboard.press('ArrowDown');
	}
	await expect(other).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(`${site.hub.url}/w/other/decks`, { timeout: WAIT });
	await expect(workspaceName(page)).toHaveText('other');
	expect(await page.evaluate(() => Reflect.get(window, '__sameDocument'))).toBe(true);
});

test('작업 공간 메뉴에서 다른 작업 공간을 고르면 문서를 다시 읽지 않고 그 작업 공간으로 간다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await recordEventSources(page);
	await open(page, `${site.hub.url}/w/draft/scenes`);
	await expect.poll(() => eventSources(page)).toEqual([{ path: '/w/draft/events', state: 1 }]);
	await page.evaluate(() => Reflect.set(window, '__sameDocument', true));
	await openMenu(page);
	await workspaceItem(page, 'other').click();
	await expect(page).toHaveURL(`${site.hub.url}/w/other/scenes`, { timeout: WAIT });
	await expect(workspaceName(page)).toHaveText('other');
	await expect(sceneItem(page, 'sample-card')).toBeVisible({ timeout: WAIT });
	expect(await page.evaluate(() => Reflect.get(window, '__sameDocument'))).toBe(true);
	await expect
		.poll(() => eventSources(page))
		.toEqual([
			{ path: '/w/draft/events', state: 2 },
			{ path: '/w/other/events', state: 1 }
		]);
});

test('작업 공간 목록이 늦게 와도 메뉴에서 누를 수 있는 줄은 자리가 바뀌지 않는다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/w/draft/decks`);
	const release = Promise.withResolvers<void>();
	await page.route('**/workspaces.json', async (route) => { await release.promise; await route.continue(); });
	const place = (item: Locator) => item.evaluate((el: HTMLElement) => el.offsetTop);
	const items = menu(page).getByRole('menuitem');
	await menuButton(page).click();
	await expect(menu(page).getByText('실험 목록을 불러오는 중입니다.', { exact: true })).toBeVisible();
	// 목록 위에 있는 라이브 줄만 먼저 보인다. 목록 아래의 줄은 목록과 함께 나온다
	await expect(items).toHaveText(['라이브']);
	const live = await place(liveItem(page));
	release.resolve();
	await expect(workspaceItem(page, 'draft')).toBeVisible();
	await expect(menu(page).getByRole('menuitem', { name: '실험 관리', exact: true })).toBeVisible();
	expect(await place(liveItem(page))).toBe(live);
	await menu(page).getByRole('menuitem', { name: '새 실험', exact: true }).click();
	await expect(page.getByRole('dialog', { name: '새 실험', exact: true })).toBeVisible();

	// 실험 창을 닫고 다시 열면 앞의 목록을 쓰지 않는다. 그사이 실험이 늘거나 줄었을 수 있다
	await page.keyboard.press('Escape');
	await expect(menuButton(page)).toBeFocused();
	const again = Promise.withResolvers<void>();
	await page.unrouteAll({ behavior: 'wait' });
	await page.route('**/workspaces.json', async (route) => { await again.promise; await route.continue(); });
	await page.keyboard.press('Enter');
	await expect(items).toHaveText(['라이브']);
	again.resolve();
	await expect(workspaceItem(page, 'other')).toBeVisible();
});

test('작업 공간 목록을 받지 못하면 메뉴가 그 사실과 다시 불러오기를 보이고, 누르면 다시 받는다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, `${site.hub.url}/decks`);
	await page.route('**/workspaces.json', (route) => route.fulfill({ status: 503, contentType: 'text/plain; charset=utf-8', body: '실험 목록을 불러오지 못했습니다.' }));
	await openMenu(page);
	await expect(menu(page).getByText('실험 목록을 불러오지 못했습니다.', { exact: true })).toBeVisible();
	await expect(workspaceItem(page, 'draft')).toHaveCount(0);
	// 라이브로 가는 줄은 그대로 있다
	await expect(liveItem(page)).toBeVisible();

	await page.unrouteAll({ behavior: 'wait' });
	const listed = page.waitForResponse((response) => new URL(response.url()).pathname === '/workspaces.json' && response.status() === 200);
	await menu(page).getByRole('menuitem', { name: '다시 불러오기' }).click();
	await listed;
	// 메뉴는 열린 채로 목록을 보인다
	await expect(workspaceItem(page, 'draft')).toBeVisible();
	await expect(menu(page).getByText('실험 목록을 불러오지 못했습니다.', { exact: true })).toHaveCount(0);
});

test('실험이 없는 허브의 메뉴에는 라이브와 다른 실험이 없다는 줄, 실험을 만들고 되살리는 줄만 있다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	// 공유 서버의 내용은 허브 리포의 하위 폴더라 작업 공간이 없다
	await open(page, '/decks');
	await openMenu(page);
	await expect(liveItem(page)).toHaveAttribute('aria-current', 'true');
	await expect(menu(page).getByText('다른 실험이 없습니다.', { exact: true })).toBeVisible();
	await expect(menu(page).getByTestId('workspace-menu-item')).toHaveCount(0);
	await expect(menu(page).getByRole('menuitem')).toHaveText(['라이브', '새 실험', '버린 실험 복원']);
});

test('/workspaces.json 은 기기의 경로를 싣지 않는다', async ({ request }) => {
	const response = await request.get(`${site.hub.url}/workspaces.json`);
	expect(response.status()).toBe(200);
	const text = await response.text();
	const list: unknown = JSON.parse(text);
	const rows: unknown = Reflect.get(Object(list), 'workspaces');
	if (!Array.isArray(rows)) throw new Error('목록이 아니다');
	expect(rows.length).toBe(8);
	for (const row of rows) expect(Object.keys(Object(row)).toSorted()).toEqual(['blocked', 'branch', 'name', 'openable']);
	expect(text).not.toContain('"path"');
	expect(text).not.toContain(dirname(site.repo.root));
	expect(text).not.toContain(homedir());
});

// ---------- 감시 한도 1 과 미리 읽기 ----------

// 감시 한도가 1 인 허브에 작업 공간 둘을 둔다. 한 탭이 다른 작업 공간을 열면 앞 탭의 감시가 멈춘다
test.describe('감시 한도 1', () => {
	let pair: { hub: Hub; repo: ContentRepo };

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		const repo = await contentRepo();
		try {
			for (const name of ['left', 'right']) await repo.addWorktree(name, name);
			const hub = await startHub({ content: repo.root, env: { HUB_WATCH_LIMIT: '1' } });
			pair = { hub, repo };
		} catch (error) {
			await repo.cleanup();
			throw error;
		}
	});

	test.afterAll(() => cleanAll([async () => pair?.hub.close(), async () => pair?.repo.cleanup()]));

	/** 그 탭의 path 알림 구독이 닫힐 때까지 기다린다(서버가 다시 붙는 요청을 204 로 받아 주지 않았다) */
	const closedEvents = (page: Page, path: string): Promise<void> =>
		expect
			.poll(async () => (await eventSources(page)).filter((source) => source.path === path).map((source) => source.state), { timeout: 30_000 })
			.toEqual([2]);

	test('밀려난 탭의 틀의 링크와 장면 목록의 줄에 포인터를 올려도 그 작업 공간을 다시 열지 않고, 틀의 링크를 누르면 그 작업 공간으로 옮겨 간다', async ({ browser }) => {
		test.setTimeout(120_000);
		const contexts: BrowserContext[] = [];
		try {
			const tab = async (path: string, prepare?: (page: Page) => Promise<void>): Promise<Page> => {
				const context = await browser.newContext({ viewport: WIDE });
				contexts.push(context);
				const page = await context.newPage();
				await recordEventSources(page);
				await prepare?.(page);
				await open(page, `${pair.hub.url}${path}`);
				return page;
			};
			// 왼쪽 탭은 시계를 시험이 돌릴 수 있게 하고, 그 탭이 부르는 fetch 를 모은다
			const left = await tab('/w/left/scenes', async (page) => {
				await page.clock.install();
				await recordFetches(page);
			});
			await expect(sceneItem(left, 'sample-card')).toBeVisible({ timeout: WAIT });
			await expect.poll(() => eventSources(left)).toEqual([{ path: '/w/left/events', state: 1 }]);
			const right = await tab('/w/right/scenes');
			await expect.poll(() => eventSources(right)).toEqual([{ path: '/w/right/events', state: 1 }]);
			await closedEvents(left, '/w/left/events');

			const before = (await fetchedPaths(left)).length;
			const sidebar = left.locator('[data-slot="sidebar"]');
			for (const link of [
				sidebar.locator('[data-shell-item="brand"]'),
				sidebar.locator('a[data-shell-item="decks"]'),
				sidebar.locator('a[data-shell-item="library"]'),
				sidebar.locator('a[data-shell-item="scenes"]'),
				sceneItem(left, 'sample-card')
			]) {
				await link.hover();
				// 링크 위에 포인터가 머물면 미리 읽기는 짧은 타이머 뒤에 시작하고, 그 타이머에서 서버 데이터를 부르는 fetch 까지 네트워크를
				// 기다리지 않는다. 시계를 그 타이머 너머로 돌리고 나면, 미리 읽었다면 fetch 는 이미 불렸다
				await left.clock.runFor(1_000);
			}
			expect((await fetchedPaths(left)).slice(before).filter((path) => path.startsWith('/w/'))).toEqual([]);
			// 왼쪽을 다시 열지 않았다: 오른쪽의 구독은 열려 있고 왼쪽의 알림 주소는 204 다
			expect(await eventSources(right)).toEqual([{ path: '/w/right/events', state: 1 }]);
			expect((await rawGet(pair.hub.url, '/w/left/events')).status).toBe(204);

			// 누르면 왼쪽으로 옮겨 가 왼쪽을 다시 열고, 오른쪽의 감시가 멈춘다
			await sidebar.locator('a[data-shell-item="decks"]').click();
			await expect(left).toHaveURL(`${pair.hub.url}/w/left/decks`, { timeout: WAIT });
			await closedEvents(right, '/w/right/events');
		} finally {
			for (const context of contexts) await context.close();
		}
	});

	for (const view of ['scenes', 'decks']) {
		test(`${view} 목록에서 늦게 온 그림은 감시를 되살리지 않고 직접 연 그림 주소만 감시를 시작한다`, async ({ page }) => {
			test.setTimeout(60_000);
			const base = pair.hub.url;
			await open(page, `${base}/w/left/${view}`);
			const item = view === 'scenes' ? sceneItem(page, 'sample-card') : picture(page, 'demo');
			const url = await item.locator('[data-picture="drawn"] img').evaluate((img: HTMLImageElement) => img.currentSrc, undefined, { timeout: WAIT });
			await page.close();
			expect((await rawGet(base, '/w/right/scenes')).status).toBe(200);
			// 브라우저가 받은 주소를 그대로 다시 보낸다. 이미 저장된 그림도 작업 공간을 열어서는 안 된다.
			const late = await fetch(url, { headers: { 'if-none-match': '*' } });
			expect(late.status).toBe(503);
			expect(late.headers.get('cache-control')).toBe('no-store');
			await late.body?.cancel();
			expect((await rawGet(base, '/w/left/events')).status).toBe(204);
			expect((await rawGet(base, '/w/right/events')).status).toBe(200);
			const direct = new URL(url);
			direct.searchParams.delete('revision');
			const opened = await fetch(direct);
			expect(opened.status).toBe(200);
			// 폭을 적은 주소에는 작은 WebP 그림을 준다.
			expect(opened.headers.get('content-type')).toBe(direct.searchParams.has('width') ? 'image/webp' : 'image/png');
			await opened.body?.cancel();
			expect((await rawGet(base, '/w/left/events')).status).toBe(200);
			expect((await rawGet(base, '/w/right/events')).status).toBe(204);
		});
	}

	test('라이브 화면의 링크는 포인터를 올리면 미리 읽고, 작업 공간 화면에 갔다 와도 그대로다', async ({ page }) => {
		await page.setViewportSize(WIDE);
		await open(page, `${pair.hub.url}/w/left/decks`);
		await expect(page.locator('body')).toHaveAttribute('data-sveltekit-preload-data', 'false');
		await addLink(page, '/decks');
		await page.getByTestId('switch-workspace').click();
		await expect(page).toHaveURL(`${pair.hub.url}/decks`, { timeout: WAIT });
		await expect(page.locator('body')).toHaveAttribute('data-sveltekit-preload-data', 'hover');
		const slides = page.getByRole('link', { name: '슬라이드 보기', exact: true });
		const preloaded = page.waitForRequest((request) => new URL(request.url()).pathname === '/slides/__data.json');
		await slides.hover();
		await preloaded;
	});
});

// ---------- 감시 한도와 감시가 멈춘 탭 ----------

// 감시 한도가 4 인 허브에 작업 공간 다섯을 둔다. 탭마다 제 브라우저 문맥을 쓴다. 한 문맥이 한 출처에 여는 연결 수에는 상한
// (HTTP/1.1 은 여섯)이 있어, 탭 다섯의 알림 구독이 한 문맥에 모이면 다른 요청이 굶을 수 있다.
test.describe('감시 한도', () => {
	const NAMES = ['one', 'two', 'three', 'four', 'five'] as const;
	/** 연결이 끊긴 구독이 다시 붙을 때까지의 브라우저 기본 간격을 넉넉히 덮는 기다림 */
	const RECONNECT = 30_000;
	let crowd: { hub: Hub; repo: ContentRepo };

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		const repo = await contentRepo();
		try {
			for (const name of NAMES) await repo.addWorktree(name, name);
			const hub = await startHub({ content: repo.root, env: { HUB_WATCH_LIMIT: '4' } });
			crowd = { hub, repo };
		} catch (error) {
			await repo.cleanup();
			throw error;
		}
	});

	test.afterAll(() => cleanAll([async () => crowd?.hub.close(), async () => crowd?.repo.cleanup()]));

	/**
	 * 제 브라우저 문맥에 탭 하나를 열고 그 작업 공간의 화면을 띄운다. 알림 구독이 열릴 때까지 기다린다. prepare 는 화면을 띄우기 전에
	 * 그 탭에 건다
	 */
	async function tab(browser: Browser, contexts: BrowserContext[], path: string, prepare?: (page: Page) => Promise<void>): Promise<Page> {
		const context = await browser.newContext({ viewport: WIDE });
		contexts.push(context);
		const page = await context.newPage();
		await recordEventSources(page);
		await prepare?.(page);
		await open(page, `${crowd.hub.url}${path}`);
		const events = `/${path.split('/').slice(1, 3).join('/')}/events`;
		await expect.poll(() => eventSources(page)).toEqual([{ path: events, state: 1 }]);
		return page;
	}

	/** keep 을 뺀 넷을 연다. 화면이 keep 을 마지막에 열었으면 keep 이 가장 오래 열지 않은 것이 되어 감시가 멈춘다 */
	async function crowdOut(keep: string): Promise<void> {
		for (const name of NAMES.filter((n) => n !== keep)) {
			expect((await rawGet(crowd.hub.url, `/w/${name}`)).status, name).toBe(307);
		}
	}

	/**
	 * 그 탭의 name 알림 구독이 다시 붙으려는 요청을 보내고, 서버가 그 요청을 204 로 받아 주지 않아 구독이 닫히기를 기다린다. 일을 하기
	 * 전에 건다. 204 를 받은 구독의 요청을 WebKit 은 취소된 요청으로 내놓아 응답으로는 볼 수 없다. 그래서 다시 붙는 요청이 나간 뒤 구독이
	 * 닫힌(CLOSED) 것으로 본다. 연결이 끊기기만 했다면 구독은 다시 붙는 중(CONNECTING)으로 남고, 닫히는 것은 서버가 받아 주지 않을 때다
	 */
	const refusedEvents = async (page: Page, name: string): Promise<void> => {
		const path = `/w/${name}/events`;
		await page.waitForRequest((request) => new URL(request.url()).pathname === path, { timeout: RECONNECT });
		await expect
			.poll(async () => (await eventSources(page)).filter((source) => source.path === path).map((source) => source.state))
			.toEqual([2]);
	};

	test('작업 공간 다섯을 탭 다섯에 열어 두면 첫째의 감시가 멈추고, 그 탭의 알림 재연결이 204 를 받아 감시를 되살리지 않으며, 그 탭에 감시가 멈췄다는 알림이 보인다', async ({
		browser
	}) => {
		test.setTimeout(150_000);
		const contexts: BrowserContext[] = [];
		try {
			const pages: Page[] = [];
			for (const name of NAMES.slice(0, 4)) pages.push(await tab(browser, contexts, `/w/${name}/scenes`));
			const [first] = pages;
			if (first === undefined) throw new Error('첫째 탭이 없다');
			// 첫째 탭이 그 알림 주소로 다시 붙는 요청을 붙잡아 시험이 서버에 보내고, 받은 응답을 그 코드와 함께 쥔 채 그대로 돌려준다.
			// 두 엔진에서 다시 붙는 요청 자체의 응답 코드를 본다. 다섯째 탭을 열기 전에 건다. 연 뒤에 걸면 놓친다
			let answered: (status: number) => void = () => {};
			const answer = new Promise<number>((resolve) => {
				answered = resolve;
			});
			await first.route(
				'**/w/one/events',
				async (route) => {
					const response = await route.fetch();
					answered(response.status());
					await route.fulfill({ response });
				},
				{ times: 1 }
			);
			const refused = refusedEvents(first, 'one');
			pages.push(await tab(browser, contexts, '/w/five/scenes'));
			await refused;
			// 구독이 닫힌 것은 붙잡은 요청에 응답을 돌려준 뒤이므로 그 코드는 이미 쥐었다
			expect(await answer).toBe(204);

			// 재연결은 감시를 되살리지 않는다: 구독은 닫힌 채이고, 그 작업 공간의 알림 주소는 여전히 204 다
			await expect.poll(() => eventSources(first)).toEqual([{ path: '/w/one/events', state: 2 }]);
			expect((await rawGet(crowd.hub.url, '/w/one/events')).status).toBe(204);
			await expect(stoppedNotice(first)).toBeVisible();
			await expect(stoppedNotice(first).getByRole('button', { name: '새로고침' })).toBeVisible();
			// 나머지 넷의 구독은 열려 있고 알림이 없다
			for (const [i, page] of pages.slice(1).entries()) {
				const name = NAMES[i + 1];
				await expect.poll(() => eventSources(page)).toEqual([{ path: `/w/${name}/events`, state: 1 }]);
				await expect(stoppedNotice(page)).toHaveCount(0);
			}
		} finally {
			for (const context of contexts) await context.close();
		}
	});

	test('작업 공간 넷을 열어 둔 채 메뉴의 다섯째 작업 공간에 포인터를 올렸다가 고르지 않고 닫으면 다섯째를 열지 않고, 고른 뒤에야 첫째의 감시가 멈춘다', async ({
		browser
	}) => {
		test.setTimeout(150_000);
		const contexts: BrowserContext[] = [];
		try {
			const pages: Page[] = [];
			for (const name of NAMES.slice(0, 3)) pages.push(await tab(browser, contexts, `/w/${name}/scenes`));
			// 넷째 탭은 시계를 시험이 돌릴 수 있게 하고, 그 탭이 부르는 fetch 를 모은다
			const fourth = await tab(browser, contexts, '/w/four/scenes', async (page) => {
				await page.clock.install();
				await recordFetches(page);
			});
			const [first] = pages;
			if (first === undefined) throw new Error('첫째 탭이 없다');

			await openMenu(fourth);
			await workspaceItem(fourth, 'five').hover();
			// 링크 위에 포인터가 머물면 미리 읽기는 짧은 타이머 뒤에 시작하고, 그 타이머에서 서버 데이터를 부르는 fetch 까지 네트워크를
			// 기다리지 않는다. 시계를 그 타이머 너머로 돌리고 나면, 미리 읽었다면 fetch 는 이미 불렸다
			await fourth.clock.runFor(1_000);
			await fourth.keyboard.press('Escape');
			await expect(menu(fourth)).toHaveCount(0);
			expect((await fetchedPaths(fourth)).filter((path) => path.startsWith('/w/five'))).toEqual([]);
			// 다섯째를 열지 않았다: 첫째의 구독은 열려 있고 다섯째의 알림 주소는 204 다
			expect(await eventSources(first)).toEqual([{ path: '/w/one/events', state: 1 }]);
			expect((await rawGet(crowd.hub.url, '/w/five/events')).status).toBe(204);

			// 고르면 다섯째를 열어 가장 오래 열지 않은 첫째의 감시가 멈춘다
			const refused = refusedEvents(first, 'one');
			await openMenu(fourth);
			await workspaceItem(fourth, 'five').click();
			await expect(fourth).toHaveURL(`${crowd.hub.url}/w/five/scenes`, { timeout: WAIT });
			await refused;
		} finally {
			for (const context of contexts) await context.close();
		}
	});

	test('감시가 멈추면 덱, 슬라이드, 장면 화면에 같은 문구의 알림이 화면마다 하나만 뜬다', async ({ browser }) => {
		test.setTimeout(120_000);
		const contexts: BrowserContext[] = [];
		try {
			const decks = await tab(browser, contexts, '/w/one/decks');
			await expect(picture(decks, 'demo').locator('[data-picture]')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
			const scenes = await tab(browser, contexts, '/w/one/scenes');
			const slides = await tab(browser, contexts, '/w/one/slides');
			await expect(slides.locator('[data-slide]').first()).toBeVisible({ timeout: WAIT });
			const refused = [decks, scenes, slides].map((page) => refusedEvents(page, 'one'));
			await crowdOut('one');
			await Promise.all(refused);

			const texts: string[] = [];
			for (const page of [decks, scenes, slides]) {
				await expect(stoppedNotice(page)).toHaveCount(1);
				await expect(page.locator('[data-sonner-toast]')).toHaveCount(1);
				texts.push(await stoppedNotice(page).innerText());
			}
			expect(new Set(texts).size).toBe(1);
			expect(texts[0]).toContain(STOPPED);
		} finally {
			for (const context of contexts) await context.close();
		}
	});

	test('감시가 멈춘 알림의 새로고침을 누르면 화면을 다시 읽어 알림이 걷히고 구독이 다시 붙는다', async ({ browser }) => {
		test.setTimeout(120_000);
		const contexts: BrowserContext[] = [];
		try {
			const page = await tab(browser, contexts, '/w/one/scenes');
			await page.evaluate(() => Reflect.set(window, '__sameDocument', true));
			const refused = refusedEvents(page, 'one');
			await crowdOut('one');
			await refused;
			await expect(stoppedNotice(page)).toBeVisible();

			const reloaded = page.waitForEvent('load');
			await stoppedNotice(page).getByRole('button', { name: '새로고침' }).click();
			await reloaded;
			// 문서를 다시 읽었다. 서버가 그 작업 공간을 다시 열어 새 구독이 열린다
			expect(await page.evaluate(() => Reflect.get(window, '__sameDocument'))).toBeUndefined();
			await expect.poll(() => eventSources(page)).toEqual([{ path: '/w/one/events', state: 1 }]);
			await expect(stoppedNotice(page)).toHaveCount(0);
			await expect(workspaceName(page)).toHaveText('one');
		} finally {
			for (const context of contexts) await context.close();
		}
	});

	test('감시가 멈춘 뒤 틀의 링크로 같은 작업 공간의 다른 화면에 가면 감시가 다시 열리고 알림이 남지 않는다', async ({ browser }) => {
		test.setTimeout(120_000);
		const contexts: BrowserContext[] = [];
		try {
			const page = await tab(browser, contexts, '/w/one/decks');
			await expect(picture(page, 'demo').locator('[data-picture]')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
			const refused = refusedEvents(page, 'one');
			await crowdOut('one');
			await refused;
			await expect(stoppedNotice(page)).toBeVisible();

			await page.locator('[data-slot="sidebar"] a[data-shell-item="scenes"]').click();
			await expect(page).toHaveURL(`${crowd.hub.url}/w/one/scenes`, { timeout: WAIT });
			await expect
				.poll(() => eventSources(page))
				.toEqual([
					{ path: '/w/one/events', state: 2 },
					{ path: '/w/one/events', state: 1 }
				]);
			await expect(stoppedNotice(page)).toHaveCount(0);
		} finally {
			for (const context of contexts) await context.close();
		}
	});
});
