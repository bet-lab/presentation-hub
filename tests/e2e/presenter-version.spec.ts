/** 실제 저장과 문서 재연결을 겹쳐도 목록의 최신 판이 열린 두 문서의 차이를 가리지 않아야 한다. */
import { cp, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { LiveListJson } from '../../src/slices/stage-build/index.server.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub } from '../helpers/hub.ts';
import { themeCss } from '../helpers/theme.ts';

const token = '0123456789abcdef0123456789abcdef';
const mismatch = '발표 화면과 이 창이 서로 다른 버전입니다. 두 창을 다시 열어 주세요.';

/** 첫 자리의 노트·화면·전체 자리 수를 독립적으로 바꿀 수 있는 덱이다. */
function deck(notes: string, title = '첫 화면', count = 3, next = '2') {
	return deckJson({
		id: 'versions', title: '저장과 발표',
		segments: Array.from({ length: count }, (_, i) => ({
			id: 'page-' + i, scene: 'title', sceneVersion: 1, seed: 1, beats: [], notes,
			props: { title: [title, next][i] ?? String(i + 1) }
		}))
	});
}

test('카드 요청 사이에 저장하고 되돌려도 지금·다음 화면과 노트는 처음 연 세대와 판을 쓴다', async ({ page, context }) => {
	test.setTimeout(90_000);
	const content = await copyExampleContent();
	const original = deck('처음');
	const release = Promise.withResolvers<void>();
	try {
		await putDeck(content.root, 'versions', original);
		const hub = await startHub({ content: content.root });
		try {
			const base = hub.url + '/decks/versions/';
			const list = async (): Promise<LiveListJson> => (await fetch(hub.url + '/decks.json')).json();
			await page.goto(base + 'present#s=' + token + '&at=0');
			await page.evaluate(() => window.__deck.ready());
			const generation = (await list()).generation;
			const view = await context.newPage();
			const requested = Promise.withResolvers<void>();
			await view.route('**/decks/versions/card?input=*', async (route) => {
				requested.resolve();
				await release.promise;
				await route.continue();
			});
			const address = base + 'presenter#presenter&s=' + token;
			await view.goto(address, { waitUntil: 'domcontentloaded' });
			await requested.promise;
			const status = view.getByRole('status');
			const notes = view.locator('.ph-presenter-notes-body');
			await expect(notes).toHaveText('처음');
			await putDeck(content.root, 'versions', deck('고침', '새 화면', 3, '새 다음'));
			await expect(status).toContainText('다시 열면');
			// 덱뿐 아니라 빌드 세대도 갈아 끼우고 새 판의 발표자 문서를 따로 연다.
			const theme = join(content.root, 'themes/unused');
			await mkdir(theme, { recursive: true });
			await writeFile(join(theme, 'theme.css'), themeCss('unused'));
			await expect.poll(async () => (await list()).generation, { timeout: 30_000 }).not.toBe(generation);
			expect(await (await fetch(base + 'presenter')).text()).toContain('고침');
			expect(await (await fetch(base + 'card')).text()).toContain('새 화면');
			release.resolve();
			await expect(view.locator('.ph-presenter-frame[data-state=shown]')).toHaveCount(2);
			await putDeck(content.root, 'versions', original);
			await expect(status).toBeEmpty();
			await expect(notes).toHaveText('처음');
			const heading = '.ph-stage:not([inert]) h1';
			const current = view.frameLocator('.ph-presenter-now iframe');
			const next = view.frameLocator('.ph-presenter-next iframe');
			await expect(current.locator(heading)).toHaveText('첫 화면');
			await expect(next.locator(heading)).toHaveText('2');
			for (const card of [current, next]) {
				await expect(card.locator('base')).toHaveAttribute('href', '/g/' + generation + '/');
			}
			await view.keyboard.press('ArrowRight');
			await expect(page.locator(heading)).toHaveText('2');
			await expect(current.locator(heading)).toHaveText('2');

			// 허브에 남아 있지 않은 판은 최신 카드로 채우지 않는다. 정상 주소로 다시 열면 풀린다.
			await view.unrouteAll();
			await view.route('**/decks/versions/card?input=*', (route) =>
				route.continue({ url: base + 'card?input=' + 'f'.repeat(64) }), { times: 1 });
			await view.reload();
			await expect(view.locator('main')).toHaveAttribute('data-link', 'stale');
			await expect(status).toContainText('이 버전의 화면을 불러올 수 없습니다');
			await expect(view.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
			await view.keyboard.press('ArrowRight');
			// 두 창을 다시 열기 전에는 넘기지 못한다. 작은 창에서도 할 일까지 다 보인다
			await view.setViewportSize({ width: 500, height: 760 });
			await expect(status).toBeInViewport({ ratio: 1 });
			expect(await status.evaluate((note) => [note.scrollWidth - note.clientWidth, note.scrollHeight - note.clientHeight])).toEqual([0, 0]);
			await view.reload();
			await expect(view.locator('main')).toHaveAttribute('data-link', 'linked');
			await expect(status).toBeEmpty();
			await expect(page).toHaveURL(/&at=1$/);
			await expect(current.locator(heading)).toHaveText('2');
			await view.close();
		} finally {
			release.resolve();
			await hub.close();
		}
	} finally {
		await content.cleanup();
	}
});

/** 자리 수가 같아도 다른 판이면 이 창의 번호로 발표를 조작할 수 없다. */
async function expectMismatch(view: Page) {
	await expect(view.getByRole('status')).toHaveText(mismatch);
	await expect(view.locator('main')).toHaveAttribute('data-link', 'stale');
	await expect(view.getByRole('button', { name: '타이머 초기화' })).toBeDisabled();
	await expect(view.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
}

test('뒤 장면이 없어도 첫 장면을 고치면 목록 그림과 안내가 바뀌고 같은 판끼리만 조작한다', async ({ page, context }) => {
	test.setTimeout(120_000);
	const content = await copyExampleContent();
	const { root } = content;
	try {
		await rename(join(root, 'decks'), join(root, 'unused'));
		const scenes = join(root, 'scenes');
		const card = join(scenes, 'sample-card');
		const component = join(card, 'Scene.svelte');
		const original = await readFile(component, 'utf8');
		const later = join(root, 'later');
		await cp(card, later, { recursive: true });
		const declaration = join(later, 'scene.ts');
		await writeFile(declaration, (await readFile(declaration, 'utf8')).replace('sample-card', 'later'));
		const segments = ['sample-card', 'title', 'later'].map((scene, i) => ({
			id: 'page-' + i, scene, sceneVersion: 1, seed: 1, beats: [], props: { title: String(i + 1) }
		}));
		await putDeck(root, 'versions', deckJson({ id: 'versions', title: '연결', segments }));
		const hub = await startHub({ content: root, env: { HUB_TEST_SKIP_BAKE: '0' } });
		try {
			const list = async (): Promise<LiveListJson> => (await fetch(hub.url + '/decks.json')).json();
			const bake = async () => (await list()).decks[0].bake;
			const first = await list();
			const initial = first.decks[0].bake;
			expect(initial.state).toBe('failed');
			const catalog = await context.newPage();
			await catalog.goto(hub.url + '/decks');
			const picture = catalog.locator('[data-deck-picture="versions"] [data-picture="drawn"] img');
			await expect(picture).toHaveAttribute('src', new RegExp('input=' + initial.input + '$'), { timeout: 30_000 });
			const pixels = await picture.screenshot();
			const base = hub.url + '/decks/versions/';
			await page.goto(base + 'present#s=' + token + '&at=0');
			await page.evaluate(() => window.__deck.ready());
			const view = await context.newPage();
			await view.goto(base + 'presenter#presenter&s=' + token);
			const status = view.getByRole('status');
			const heading = page.locator('.ph-stage:not([inert]) h2');
			await expect(view.locator('main')).toHaveAttribute('data-link', 'linked');

			// 쓰지 않는 테마가 새 세대를 만들어도 두 창과 이미 받은 그림은 그대로다.
			const unused = join(root, 'themes/unused');
			await mkdir(unused, { recursive: true });
			await writeFile(join(unused, 'theme.css'), themeCss('unused'));
			await expect.poll(async () => (await list()).generation, { timeout: 30_000 }).not.toBe(first.generation);
			expect(await bake()).toEqual(initial);
			await expect(status).toBeEmpty();
			await expect(picture).toHaveAttribute('src', new RegExp('input=' + initial.input + '$'));

			await writeFile(component, original.replace('{title}</h2>', '{title} 수정</h2>'));
			await expect(status).toContainText('다시 열면', { timeout: 30_000 });
			const changed = await bake();
			expect(changed.state).toBe('failed');
			expect(changed.input).not.toBe(initial.input);
			await expect(picture).toHaveAttribute('src', new RegExp('input=' + changed.input + '$'), { timeout: 30_000 });
			expect((await picture.screenshot()).equals(pixels)).toBe(false);
			await expect(heading).toHaveText('1');
			await view.keyboard.press('ArrowRight');
			await expect(page).toHaveURL(/&at=1$/);
			await view.keyboard.press('Home');
			await expect(page).toHaveURL(/&at=0$/);
			await view.reload();
			await expectMismatch(view);
			await view.keyboard.press('ArrowRight');
			await page.reload();
			await expect(heading).toHaveText('1 수정');
			await expect(page).toHaveURL(/&at=0$/);
			await expect(view.locator('main')).toHaveAttribute('data-link', 'linked');
			await expect(status).toBeEmpty();

			const installed = join(scenes, 'later');
			const wait = { timeout: 45_000 };
			await rename(later, installed);
			await expect.poll(async () => (await bake()).state, wait).toBe('ready');
			const complete = await bake();
			expect(complete.input).not.toBe(changed.input);
			await expect(status).toContainText('다시 열면');
			await rename(installed, later);
			await expect.poll(bake, wait).toEqual(changed);
			await expect(status).toBeEmpty();
			await rename(later, installed);
			await expect.poll(bake, wait).toEqual(complete);
			await view.close();
			await catalog.close();
		} finally {
			await hub.close();
		}
	} finally {
		await content.cleanup();
	}
});

test('저장 후 어느 창부터 갱신해도 판이 다르면 알리고 두 창이 맞으면 조작을 되살린다', async ({ page, context }) => {
	test.setTimeout(90_000);
	const content = await copyExampleContent();
	const save = (text: string) => putDeck(content.root, 'versions', text);
	try {
		await save(deck('처음'));
		const hub = await startHub({ content: content.root });
		try {
			const base = hub.url + '/decks/versions/';
			await page.goto(base + 'present#s=' + token + '&at=0');
			await page.evaluate(() => window.__deck.ready());
			const view = await context.newPage();
			const address = base + 'presenter#presenter&s=' + token;
			const status = view.getByRole('status');
			const notes = view.locator('.ph-presenter-notes-body');
			const heading = '.ph-stage:not([inert]) h1';
			const current = view.frameLocator('.ph-presenter-now iframe').locator(heading);
			const matched = async () => {
				await expect(view.locator('main')).toHaveAttribute('data-link', 'linked');
				await expect(status).toBeEmpty();
				await expect(view.getByRole('button', { name: '타이머 초기화' })).toBeEnabled();
			};
			await view.goto(address);
			await matched();
			await save(deck('고침'));
			await expect(status).toContainText('발표 화면과 이 창을 다시 열면');
			await expect(notes).toHaveText('처음');
			// 이 창의 판이 지나갔으므로 새 판의 그림 대신 번호로 보인다
			const refused = view.waitForResponse('**/thumbnails/*');
			await view.keyboard.press('o');
			expect((await refused).status()).toBe(409);
			await expect(status).toBeVisible();
			await expect(view.locator('.ph-overview-tile .ph-overview-large')).toHaveText(['1', '2', '3']);
			await expect(view.locator('.ph-overview img')).toHaveCount(0);
			await view.keyboard.press('Escape');
			// 옛 판이 같은 동안에는 양쪽의 입력을 한 번씩 처리한다.
			await Promise.all([page.keyboard.press('ArrowRight'), view.keyboard.press('ArrowRight')]);
			await expect(page).toHaveURL(/&at=2$/);
			await expect(view.locator('.ph-presenter-place-now')).toHaveText('3');
			await view.keyboard.press('Home');
			await expect(page).toHaveURL(/&at=0$/);

			// 발표자만 새 판이다. 첫 목록도 새 판이지만 청중은 옛 판이다.
			await Promise.all([view.waitForResponse('**/decks.json').then((r) => r.finished()), view.reload()]);
			await expect(notes).toHaveText('고침');
			await expectMismatch(view);
			await view.keyboard.press('ArrowRight');
			// 전체 보기에서도 고르지 못한다. 까닭은 그 위에 그대로 보인다
			await view.keyboard.press('o');
			await expect(status).toBeVisible();
			await expect(status).toHaveText(mismatch);
			// aria-disabled 인 단추는 Playwright 가 켜질 때까지 기다린다. 그대로 누른다
			await view.locator('.ph-overview-tile[data-at="2"]').click({ force: true });
			await expect(view.locator('.ph-overview')).toBeVisible();
			await page.reload();
			await matched();
			await expect(page).toHaveURL(/&at=0$/);
			await view.locator('.ph-overview-tile[data-at="1"]').click();
			await expect(page).toHaveURL(/&at=1$/);
			await view.keyboard.press('Home');
			await expect(page).toHaveURL(/&at=0$/);

			// 이번에는 그림만 고치고 발표 화면을 먼저 갱신한다.
			await save(deck('고침', '새 화면'));
			await expect(status).toContainText('다시 열면');
			await page.reload();
			await expect(page.locator(heading)).toHaveText('새 화면');
			await expect(current).toHaveText('첫 화면');
			await expectMismatch(view);
			await view.reload();
			await matched();
			await expect(current).toHaveText('새 화면');

			// 저장 당시 닫혀 있던 발표자 보기를 늦게 열어도 판을 비교한다.
			await view.close();
			await save(deck('추가', '새 화면'));
			const late = await context.newPage();
			await late.goto(address);
			await expect(late.locator('.ph-presenter-notes-body')).toHaveText('추가');
			await expectMismatch(late);
			await save(deck('추가', '새 화면', 4));
			await late.reload();
			await expect(late.locator('.ph-presenter-stop')).toHaveCount(4);
			await expectMismatch(late);
			await page.reload();
			await expect(late.locator('main')).toHaveAttribute('data-link', 'linked');
			await expect(late.getByRole('status')).toBeEmpty();
			await late.keyboard.press('End');
			await expect(page).toHaveURL(/&at=3$/);
			await late.close();
		} finally {
			await hub.close();
		}
	} finally {
		await content.cleanup();
	}
});
