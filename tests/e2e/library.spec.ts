/** 같은 참고를 격자·묶음·주소·복사로 다시 찾고 실제 매체와 장면을 확인한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { setAsideExampleLibrary } from '../helpers/content-repo.ts';
import { editScene } from '../helpers/hub-commands.ts';
import { button, clipboard, DECK, detail, FOURTH, loaded, readOnly, SET, SITE, test, tile, TITLE } from '../helpers/library-e2e.ts';
import { pixelChange } from '../helpers/png.ts';
import { press } from '../helpers/pointer.ts';

const EFFECT = 'effect-life';
const TASTE = 'taste-rule-30';
const ASSET = 'asset-rule-90';
const members = [DECK, SITE, EFFECT, TASTE, ASSET];

/** 순서를 유지한 채 같은 id의 반복도 그대로 센다. */
const entries = (page: Page) => page.locator('button[data-entry]').evaluateAll((nodes) => nodes.map((node) => node.dataset.entry));

test('종류와 태그·즐겨찾기·id 검색은 해당 항목만 남기고 일치하지 않으면 빈 결과를 알린다', async ({ page }) => {
	await page.goto('/library');
	const kind = page.getByRole('group', { name: '종류' });
	const kinds = { 사이트: [SITE], '발표 자료': [DECK], 효과: ['effect-life-board', EFFECT], 취향: [TASTE], 애셋: ['asset-life-board', 'asset-pretendard', ASSET, 'asset-two-rules-colors'] };
	for (const [label, ids] of Object.entries(kinds)) {
		await button(kind, label).click();
		await expect.poll(() => entries(page)).toEqual(ids);
	}
	await button(kind, '전체').click();
	const tag = page.getByRole('combobox', { name: '태그' });
	await tag.selectOption('읽기 순서');
	await expect.poll(() => entries(page)).toEqual([SITE, TASTE]);
	const search = page.getByRole('searchbox', { name: '참고 검색' });
	await search.fill(TASTE);
	await expect.poll(() => entries(page)).toEqual([TASTE]);
	await button(page, '즐겨찾기').click();
	await expect(page.getByText('조건에 맞는 참고가 없습니다.')).toBeVisible();
	await search.fill('');
	await tag.selectOption('');
	await expect.poll(() => entries(page)).toEqual([DECK]);
	await search.fill(TASTE);
	await button(page, '필터 초기화').click();
	await expect(search).toHaveValue('');
	await expect(button(page, '즐겨찾기')).toHaveAttribute('aria-pressed', 'false');
	await expect.poll(() => entries(page)).toContain(SITE);
});

test('묶음 차례와 지정한 쪽을 열고 측정 위치 표시·측정값을 보며 항목·쪽·조각·묶음을 각각 복사한다', async ({ page }) => {
	const copies = await clipboard(page);
	await page.goto('/library');
	const group = page.getByRole('region', { name: '규칙을 한눈에 보여 주는 화면' });
	const pick = page.getByRole('group', { name: '묶음' }).getByRole('button', { name: '규칙을 한눈에 보여 주는 화면 ' + members.length });
	await expect(pick).toHaveAttribute('aria-pressed', 'false');
	await expect(group).toHaveCount(0);
	await pick.click();
	await expect(group).toContainText('세포 자동자를 처음 접하는 발표 청중');
	await expect.poll(() => entries(page)).toEqual(members);
	await expect(page).toHaveURL((url) => url.searchParams.get('set') === SET);
	await button(group, '에이전트용 주소 복사').click();
	const deck = tile(page, DECK);
	await deck.focus();
	await page.keyboard.press('ArrowRight');
	await expect(tile(page, SITE)).toBeFocused();
	await page.keyboard.press('ArrowLeft');
	await expect(deck).toBeFocused();
	await page.keyboard.press('Enter');
	const panel = page.getByRole('complementary', { name: TITLE });
	await expect(panel).toBeVisible();
	await expect(group).toBeVisible();
	await expect(page).toHaveURL((url) => url.searchParams.get('piece') === 'page-4');
	await expect(deck).toContainText('4쪽');
	await detail(page).getByText('쪽 본문', { exact: true }).click();
	await expect(detail(page).getByText(/세대마다 켜진 칸을 센다/)).toBeVisible();
	const picture = detail(page).getByRole('img');
	await loaded(picture);
	const original = await picture.getAttribute('src');
	await button(panel, '측정 위치 표시').click();
	await expect(picture).toHaveAccessibleName(TITLE + ' 4쪽 측정 위치 표시');
	if (!original) throw new Error('덱의 쪽 그림 주소가 없습니다.');
	await expect(picture).not.toHaveAttribute('src', original);
	await loaded(picture);
	await panel.getByText('측정값', { exact: true }).click();
	await expect(panel.locator('dl > div').filter({ hasText: '글자 수' })).toContainText(/91\s*PDF/);
	// 대상 고르개 하나가 참조 복사와 요청의 대상을 함께 정한다. 항목 전체를 골라도 보던 쪽은 그대로다.
	const piece = panel.getByRole('combobox', { name: '대상' });
	const copyTarget = button(panel, '에이전트용 주소 복사');
	await expect(piece).toHaveValue('page-4');
	// 묶음이 정한 쪽을 다시 고르지 않게 빈 값을 주소에 남긴다.
	await piece.selectOption('');
	await expect(page).toHaveURL((url) => url.searchParams.get('piece') === '' && url.searchParams.get('sheet') === '4');
	await copyTarget.click();
	await piece.selectOption('page-4');
	await expect(page).toHaveURL((url) => url.searchParams.get('piece') === 'page-4');
	await copyTarget.click();
	await piece.selectOption('chart');
	await expect(page).toHaveURL((url) => url.searchParams.get('piece') === 'chart' && url.searchParams.get('sheet') === '4');
	await expect(button(panel, '4쪽')).toHaveAttribute('aria-pressed', 'true');
	await copyTarget.click();
	await expect.poll(() => copies).toEqual([`set:${SET}`, `item:${DECK}`, `item:${DECK}/page-4`, `item:${DECK}/chart`]);
	await expect(page.getByText('주소를 복사했습니다.')).toBeVisible();
	await page.reload();
	await expect(piece).toHaveValue('chart');
	await expect(button(panel, '4쪽')).toHaveAttribute('aria-pressed', 'true');
	await expect(picture).toHaveAttribute('src', original);
	await loaded(picture);
	await piece.selectOption('page-4');
	await expect(page).toHaveURL((url) => url.searchParams.get('piece') === 'page-4');
	await copyTarget.click();
	await expect.poll(() => copies[4]).toBe(`item:${DECK}/page-4`);
	await button(panel, '2쪽').click();
	await expect(page).toHaveURL((url) => url.searchParams.get('piece') === 'page-2' && !url.searchParams.has('sheet'));
	await expect(picture).not.toHaveAttribute('src', original);
	await piece.selectOption('layout');
	await expect(page).toHaveURL((url) => url.searchParams.get('sheet') === '2');
	await button(panel, '다음 항목').click();
	await expect(page).toHaveURL((url) => !url.searchParams.has('sheet'));
	await expect(tile(page, SITE)).toHaveAttribute('aria-pressed', 'true');
	await button(page, '이전 항목').click();
	await expect(button(panel, '4쪽')).toHaveAttribute('aria-pressed', 'true');
	await readOnly(page);
});

test('서로 다른 조각으로 반복한 묶음 구성원은 새로고침 뒤에도 눌렀던 순번과 초점으로 돌아온다', async ({ page, library }) => {
	const { repo } = library;
	const path = join(repo.root, 'library/sets', SET + '.json');
	const group = JSON.parse(await readFile(path, 'utf8'));
	group.members.push({ item: DECK, piece: 'page-2', note: '이웃 세 칸을 다시 비교한다.' });
	await writeFile(path, JSON.stringify(group));
	await repo.git('commit', '-qam', '같은 덱의 다른 쪽');
	const hub = await library.start();
	await page.goto(hub.url + '/library?set=' + SET);
	await expect.poll(() => entries(page)).toEqual([...members, DECK]);
	const second = tile(page, DECK).nth(1);
	await second.click();
	await expect(page).toHaveURL((url) => url.searchParams.get('member') === '6' && url.searchParams.get('piece') === 'page-2');
	await page.reload();
	await expect(second).toHaveAttribute('aria-pressed', 'true');
	await detail(page).getByText('쪽 본문', { exact: true }).click();
	await expect(detail(page).getByText(/이웃 세 칸이 다음 한 칸을 정한다/)).toBeVisible();
	await button(page, '닫기').click();
	await expect(second).toBeFocused();
});

test('묶음이 지정한 캔버스 조각을 격리된 문서로 열고 다른 조각을 복사한다', async ({ page }) => {
	const copies = await clipboard(page);
	await page.goto(`/library?set=${SET}&item=${TASTE}`);
	const frame = detail(page).locator('iframe');
	await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
	await expect(frame).toHaveAttribute('src', '/api/library/taste/rule-30/index.html');
	await expect(frame.contentFrame().getByRole('heading', { name: '한 칸이 만든 121줄' })).toBeVisible();
	await loaded(frame.contentFrame().getByRole('img'));
	const piece = detail(page).getByRole('combobox', { name: '대상' });
	await expect(piece).toHaveValue('generations');
	await piece.selectOption('neighborhood');
	await button(detail(page), '에이전트용 주소 복사').click();
	await expect.poll(() => copies).toEqual([`item:${TASTE}/neighborhood`]);
	await page.reload();
	await expect(piece).toHaveValue('neighborhood');
});

test('그림 하나가 실패해도 그 자리만 대체하고 나머지 그림과 크게 보기를 유지한다', async ({ page }) => {
	const { media } = await (await page.request.get('/api/library/items/' + SITE)).json();
	const slow = Promise.withResolvers<void>();
	await page.route('**/media/' + media[0].slice(6), async (route) => {
		await slow.promise;
		await route.fulfill({ status: 404 });
	});
	await page.goto(FOURTH);
	const site = tile(page, SITE);
	await loaded(tile(page, DECK).locator('img'));
	await loaded(detail(page).getByRole('img'));
	// 누르고 있는 사이에 그림이 글로 바뀌어도 누른 타일을 고른다.
	await press(page, site.locator('img'));
	slow.resolve();
	await expect(site).toContainText('그림을 불러오지 못했습니다.');
	await loaded(tile(page, DECK).locator('img'));
	await page.mouse.up();
	await expect(detail(page)).toContainText('그림을 불러오지 못했습니다.');
	await tile(page, DECK).click();
	await loaded(detail(page).getByRole('img'));
});

/** 재생 이벤트만으로는 프레임 진행을 보장하지 못한다. */
async function playing(video: Locator) {
	await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.muted && !el.paused && el.currentTime > 0 && el.videoWidth > 0)).toBe(true);
}

test('영상은 상세 한 곳에서만 무음으로 돌고 동작 줄이기에서는 키보드로 시작하고 멈춘다', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await page.goto('/library');
	const video = detail(page).locator('video');
	await expect(tile(page, EFFECT)).toBeVisible();
	// 목록에 그림 대신 놓인 영상 애셋은 돌지 않는다.
	await expect(page.locator('video')).toHaveJSProperty('paused', true);
	await expect(video).toHaveCount(0);
	await tile(page, EFFECT).click();
	await expect(video).toHaveCount(1);
	await playing(video);
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await expect(video).toHaveJSProperty('paused', true);
	await tile(page, SITE).click();
	await expect(video).toHaveCount(0);
	await tile(page, EFFECT).click();
	await expect(video).toHaveJSProperty('paused', true);
	await expect(video).toHaveJSProperty('currentTime', 0);
	await button(detail(page), '캡처 보기').press('Enter');
	await expect(video).toHaveCount(0);
	await loaded(detail(page).getByRole('img'));
	await expect(button(detail(page), '캡처 보기')).toHaveAttribute('aria-pressed', 'true');
	await button(detail(page), '캡처 보기').press('Enter');
	await expect(video).toHaveJSProperty('paused', true);
	await button(detail(page), '재생').press('Enter');
	await playing(video);
	await button(detail(page), '일시 정지').press('Enter');
	await expect(video).toHaveJSProperty('paused', true);
});

test('작업 공간의 장면 그림은 같은 입력을 재사용하고 새 세대에서만 바뀌며 고른 타일의 초점이 남는다', async ({ page, library }, info) => {
	info.setTimeout(120_000);
	const { repo } = library;
	const root = await repo.addWorktree('studio', 'studio');
	const path = join(root, 'library/items', DECK + '.json');
	const item = JSON.parse(await readFile(path, 'utf8'));
	item.collected.how = 'scene:sample-card';
	await writeFile(path, JSON.stringify(item));
	// 비슷한 이름의 없는 장면에 그림을 잘못 연결해서는 안 된다.
	const blank = 'site-without-image';
	await writeFile(join(root, 'library/items', blank + '.json'), JSON.stringify({
		v: 1, kind: 'site', id: blank, title: '다음에 볼 화면', media: [], tags: [], rights: item.rights,
		collected: { ...item.collected, how: 'scene:sample-card-other' }
	}));
	const hub = await library.start();
	const endpoint = '/w/studio/scenes/sample-card/thumbnail';
	// 첫 장면 세대를 기다리지 않아도, 없는 작업 공간에 라이브의 참고가 나와서는 안 된다.
	const missing = await page.goto(hub.url + '/w/unknown/library');
	expect(missing?.status()).toBe(404);
	await expect(page.locator('button[data-entry]')).toHaveCount(0);
	const deck = tile(page, DECK);
	const picture = deck.locator('img');
	const shot = (previous?: string) => page.waitForResponse((response) =>
		new URL(response.url()).pathname === endpoint && response.ok() && response.headers().etag !== previous,
		{ timeout: 60_000 });
	const first = shot();
	const studio = await page.goto(hub.url + '/w/studio/library');
	expect(studio?.status()).toBe(200);
	const initial = await first;
	await loaded(picture);
	// 그림이 없는 타일은 제목과 출처로 구별한다.
	await expect(tile(page, blank)).toContainText('다음에 볼 화면');
	await expect(tile(page, blank)).toContainText('scene:sample-card-other');
	await expect(tile(page, blank).locator('img')).toHaveCount(0);
	await expect(picture).toHaveAttribute('src', /\/w\/studio\/scenes\/sample-card\/thumbnail\?/);
	const tag = initial.headers().etag;
	expect(tag).toBeTruthy();
	const image = await initial.body();
	const again = await page.request.get(initial.url());
	expect(again.headers()['x-thumbnail-cache']).toBe('hit');
	expect(again.headers().etag).toBe(tag);
	await deck.focus();
	const next = shot(tag);
	await editScene(root, 'sample-card/Scene.svelte', (text) => text.replace('{title}</h2>', '{title} 두 번째</h2>'));
	const changed = await next;
	expect(changed.headers()['x-thumbnail-cache']).toBe('miss');
	await expect(picture).toHaveJSProperty('currentSrc', changed.url());
	await loaded(picture);
	expect(pixelChange(image, await changed.body()).pixels).toBeGreaterThan(0);
	await expect(deck).toBeFocused();
	// 타일은 새 장면을 유지하고, 크게 보기에서는 직접 고른 쪽 그림이 우선한다.
	await page.keyboard.press('Enter');
	await button(detail(page), '2쪽').click();
	const second = detail(page).getByRole('img');
	await expect(second).toHaveAttribute('src', '/media/' + item.detail.pages[1].image.slice('media:'.length));
	await loaded(second);
	await expect(picture).toHaveJSProperty('currentSrc', changed.url());
	await page.goto(hub.url + '/library');
	await expect(picture).toHaveAttribute('src', /^\/media\//);
});

test('모은 것이 없는 종류는 단추가 없고, 주소로 열면 무엇이 없는지만 적는다', async ({ page, library }) => {
	await setAsideExampleLibrary(library.repo);
	await library.repo.git('commit', '-qam', '참고를 모으기 전');
	const hub = await library.start();
	const list = await page.request.get(hub.url + '/api/library');
	expect(await list.json()).toMatchObject({ items: [], themeIssues: [] });
	await page.goto(hub.url + '/library');
	await expect(page.getByRole('status').filter({ hasText: '아직 모은 참고가 없습니다.' })).toContainText('에이전트에게 참고할 사이트 주소를 주고');
	const kind = page.getByRole('group', { name: '종류' }).getByRole('button');
	await expect(kind).toHaveText(['전체']);
	for (const [tab, label, text] of [['effect', '효과', '아직 모은 효과가 없습니다.'], ['asset', '애셋', '아직 모은 애셋이 없습니다.']]) {
		await page.goto(hub.url + '/library?tab=' + tab);
		await expect(page.getByRole('status').filter({ hasText: text })).toHaveText(text);
		await expect(kind).toHaveText(['전체', label]);
		await expect(page.locator('button[data-entry]')).toHaveCount(0);
	}
});

// Chrome에서 격리된 문서의 내부 너비는 기기 배율에 따라 달라진다.
for (const deviceScaleFactor of [1, 3]) {
	test.describe(`기기 배율 ${deviceScaleFactor}`, () => {
		test.use({ deviceScaleFactor });

		test('캔버스의 확인 그림을 해독한 뒤 1440px와 390px에서 격리 문서 안쪽도 가로로 넘치지 않는다', async ({ page }) => {
			for (const [width, height] of [[1440, 900], [390, 844]]) {
				await page.setViewportSize({ width, height });
				await page.goto(`/library?item=${TASTE}&piece=generations`);
				const frame = detail(page).locator('iframe');
				await expect(frame).toBeVisible();
				const picture = frame.contentFrame().getByRole('img');
				await loaded(picture);
				const measured = await picture.evaluate(async (image: HTMLImageElement) => {
					await image.decode();
					await document.fonts.ready;
					return { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth };
				});
				expect.soft(measured.scrollWidth - measured.innerWidth, `${width}px 안의 캔버스 ${JSON.stringify(measured)}`).toBe(0);
			}
		});
	});
}
