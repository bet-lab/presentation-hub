/** 공개 참고를 별도 Git으로 연다. 주소와 매체 선택만으로는 덱을 쓰지 않아야 한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { axe, readsOf } from '../helpers/hub-screen.ts';
import { button, DECK, loaded, SITE, test, tile } from '../helpers/library-e2e.ts';
import { setAsideExampleLibrary, type ContentRepo } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';

const saved = 'asset-rule-90';
const title = '규칙 90의 반복무늬';
const SAVE = 90_000;
/** 허브가 목록이나 덱을 다시 읽어 화면이 답할 때까지의 시한. */
const READ = { timeout: 45_000 };
test.use({ actionTimeout: 20_000 });

/** 링크와 미디어를 실제로 그린 화면에서 심각한 접근성 오류를 검사한다. */
async function accessible(page: Page) {
	expect((await axe(page)).filter((item) => item.impact === 'serious' || item.impact === 'critical')).toEqual([]);
}

/** 폼에서 보이는 제목과 이름으로 저장하고 실제 서버의 응답과 주소를 읽는다. */
async function save(page: Page, slug: string, label: string) {
	await page.getByRole('textbox', { name: '애셋 제목' }).fill(label);
	await page.getByText('파일 이름 직접 정하기').click();
	await page.getByRole('textbox', { name: '애셋 파일 이름' }).fill(slug);
	const id = 'asset-' + slug;
	const received = page.waitForResponse((r) => r.url().endsWith('/assets/' + id) && r.request().method() === 'POST', { timeout: SAVE });
	await button(page, '애셋 저장').click();
	const response = await received;
	expect(response.status(), await response.text()).toBe(201);
	await expect(page).toHaveURL((url) => url.searchParams.get('item') === id, READ);
	await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
	return response.json();
}

test('공개 예제의 읽기 전용 목록에서 새로고침과 키보드 복귀, 원본과 사용처를 확인한다', async ({ page }) => {
	await page.goto('/assets?item=' + saved);
	const panel = page.getByRole('region', { name: new RegExp(title) });
	await expect(panel).toBeVisible();
	await expect(panel).toContainText('발표 허브에서 직접 만든 공개 자료');
	await expect(panel).toContainText('같은 파일을 쓰는 덱 · 세포 자동자를 알린 세 편의 글');
	await expect(panel.getByRole('combobox', { name: '덱', exact: true }).locator('option[value="pages"]')).toHaveText('세포 자동자를 알린 세 편의 글');
	await expect(button(page, '참고에서 가져오기')).toBeDisabled();
	await expect(button(page, '그림 한 장 추가')).toBeDisabled();
	await page.reload();
	await expect(panel).toBeVisible();
	await expect(panel.getByRole('link', { name: '세포 자동자를 알린 세 편의 글' })).toHaveAttribute('href', '/decks/pages/edit');
	await expect(panel.getByRole('link', { name: '밤의 시야' })).toHaveAttribute('href', '/themes?theme=night-field');
	await button(panel, '닫기').focus();
	await page.keyboard.press('Escape');
	const tile = button(page, title);
	await expect(tile).toBeFocused();
	const search = page.getByRole('searchbox', { name: '애셋 검색' });
	await search.fill('없는 단어');
	await expect(page.getByText('조건에 맞는 애셋이 없습니다.')).toBeVisible();
	await button(page, '필터 초기화').click();
	await expect(search).toHaveValue('');
	await expect(tile).toBeVisible();
	await search.fill('한 칸에서 시작하는 무늬');
	await expect(tile).toBeVisible();
	await tile.focus();
	await page.keyboard.press('Enter');
	await expect(panel).toBeVisible();
	await accessible(page);
	await page.emulateMedia({ colorScheme: 'dark' });
	await accessible(page);
	await panel.getByRole('link', { name: '한 칸에서 시작하는 무늬' }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/library' && url.searchParams.get('item') === DECK);
});

/** 참고와 애셋이 없는 공간을 띄운다. 예제 덱은 남는다. */
async function bare({ repo, start }: { repo: ContentRepo; start: () => Promise<Hub> }) {
	await setAsideExampleLibrary(repo);
	await repo.git('add', '-u');
	await repo.git('commit', '-qm', '참고가 없는 덱');
	return start();
}

test('빈 공간에서 예제를 열어 봐도 내 자료는 그대로이고, 가져온 그림과 영상을 덱에 넣는다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { git } = library.repo;
	const hub = await bare(library);
	const head = await git('rev-parse', 'HEAD');
	await page.goto(hub.url + '/assets');
	await expect(page.getByText('아직 애셋이 없습니다.')).toBeVisible(READ);
	const roles = { '규칙 90의 반복무늬': '그림 한 장 추가', '생명 게임 2초 영상': '애셋 선택', '두 규칙을 나누는 색': '차트의 첫째 계열', '한글과 숫자를 함께 쓰는 서체': '제목은 Bold' };
	const picture = page.getByRole('figure').getByRole('img');
	for (const [name, role] of Object.entries(roles)) {
		await button(page, name).click(READ);
		const example = page.getByRole('region', { name });
		await expect(example).toContainText(role);
		await expect(example).toContainText('출처와 이용 조건');
		await loaded(picture);
		await accessible(page);
		await page.keyboard.press('Escape');
		await expect(button(page, name)).toBeFocused();
		await expect(page).toHaveURL(hub.url + '/assets');
	}
	await button(page, title).click();
	await expect(page.getByRole('region', { name: title })).toBeVisible();
	await page.goBack();
	await expect(button(page, title)).toBeFocused();
	await expect(page.getByText('애셋 0개')).toBeVisible();
	await page.goto(hub.url + '/library');
	await expect(page.locator('[data-entry]')).toHaveCount(0);
	expect(await git('rev-parse', 'HEAD')).toBe(head);

	const adopt = async (name: string) => {
		await page.goto(hub.url + '/assets?guide=1');
		await button(page, name).click(READ);
		await button(page, '내 애셋으로 가져오기').click();
		const panel = page.getByRole('region', { name });
		await expect(button(panel, '참고에서 보기').or(panel.getByRole('link', { name: '참고에서 보기' }))).toBeVisible({ timeout: SAVE });
		await expect(panel).toContainText('발표 허브에서 직접 만든 공개 자료');
		await panel.getByRole('combobox', { name: '덱', exact: true }).selectOption('pages');
	};
	const media = async (id: string) => JSON.parse(await git('show', `HEAD:library/items/${id}.json`)).detail.value;
	const deck = () => git('show', 'HEAD:decks/pages/deck.json');
	await adopt(title);
	await page.getByRole('link', { name: '그림 한 장 추가' }).click();
	const image = await media(saved);
	await expect.poll(async () => (await deck()).split(image).length - 1, { timeout: SAVE }).toBe(2);
	await adopt('생명 게임 2초 영상');
	await page.getByRole('link', { name: '영상 넣을 위치 고르기' }).click();
	await page.locator('[data-segment-id="life"]').click(READ);
	const picker = button(page, '애셋 선택');
	await expect(picker).toBeEnabled({ timeout: 30_000 });
	await picker.click();
	await expect(page.getByRole('dialog').getByRole('button', { name: /생명 게임 2초 영상/ })).toBeEnabled();
});

test('가져오는 동안 다른 예제를 열었으면 저장한 뒤 그 예제에 머물고, 쓰는 법을 거쳐 뒤로 가면 누른 단추로 돌아온다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const hub = await bare(library);
	const release = Promise.withResolvers<void>();
	await page.route('**/api/assets/asset-pretendard/example', async (route) => { await release.promise; await route.continue(); });
	await page.goto(hub.url + '/assets');
	const name = '한글과 숫자를 함께 쓰는 서체';
	await button(page, name).click(READ);
	const saving = page.waitForResponse((response) => response.url().endsWith('/asset-pretendard/example'), { timeout: SAVE });
	await button(page, '내 애셋으로 가져오기').click();
	await button(page, '닫기').click();
	await button(page, title).click();
	const other = page.getByRole('region', { name: title });
	await expect(other).toBeVisible();
	const listed = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/library', { timeout: SAVE });
	release.resolve();
	expect((await saving).status()).toBe(201);
	await listed;
	await expect(other).toBeVisible();
	await expect(page).toHaveURL(hub.url + '/assets?example=' + saved);
	await expect(button(other, '내 애셋으로 가져오기')).toBeEnabled(READ);

	await page.goBack();
	await expect(page.getByText('애셋 1개')).toBeVisible();
	await button(page, '쓰는 법').click();
	await button(page, title).click();
	await expect(other).toBeVisible();
	await page.goBack();
	await expect(button(page, '쓰는 법')).toBeFocused();
});

test('내용이 비어도 참고를 안내하고, 휴대폰에서 가로로 넘치지 않는다', async ({ page, library }) => {
	const hub = await bare(library);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(hub.url + '/assets');
	await expect(page.getByText('아직 애셋이 없습니다.')).toBeVisible(READ);
	await button(page, '파일 올리기').last().click();
	await expect(button(page, '파일 선택')).toBeVisible();
	await button(page, '닫기').click();
	await button(page, '참고에서 가져오기').click();
	await expect(page.getByText(/그림, 영상, 색이나 글꼴이 있는 참고가 없습니다/)).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
	await page.getByRole('link', { name: '참고 보기' }).click();
	await expect(page).toHaveURL(hub.url + '/library');

	// 읽기 전용이면 글은 첫 줄에, 단추 둘은 다음 줄에 모이고 두 줄 모두 양 끝에 맞는다
	await page.route('**/api/library', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...await response.json(), writable: false } });
	});
	await page.goto(hub.url + '/assets');
	const lock = page.getByRole('status').filter({ hasText: '읽기 전용' }).first();
	await expect(lock).toBeVisible(READ);
	const box = async (at: Locator) => { const found = await at.boundingBox(); if (!found) throw new Error('자리가 없다'); return { ...found, right: found.x + found.width, middle: found.y + found.height / 2 }; };
	const [every, count, locked, upload, take] = await Promise.all([button(page, '전체'), page.getByText('애셋 0개').filter({ visible: true }), lock, button(page, '파일 올리기').first(), button(page, '참고에서 가져오기').first()].map(box));
	for (const one of [count, locked]) expect(one.middle).toBeCloseTo(every.middle, 0);
	expect(take.y).toBe(upload.y);
	expect(upload.y).toBeGreaterThan(every.y);
	expect(upload.x).toBeCloseTo(every.x, 0);
	expect(take.right).toBeCloseTo(locked.right, 0);
});

/** 손가락 화면에서 링크와 단추가 실제로 눌리는 자리. touch-target이 넓힌 만큼을 더한다. */
const touchAreas = (scope: Locator) => scope.evaluate((root) => [...root.querySelectorAll('a')].map((link) => {
	const rect = link.getBoundingClientRect();
	const after = getComputedStyle(link, '::after');
	const [width, height] = after.content === 'none' ? [rect.width, rect.height] : [parseFloat(after.width), parseFloat(after.height)];
	const [x, y] = [rect.x + rect.width / 2, rect.y + rect.height / 2];
	return { name: link.textContent.trim(), left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 };
}));

test('휴대폰에서 누르는 자리는 44px이고 겹치지 않으며, 테마의 설명과 덱은 그 테마에 붙고 다음 항목과는 떨어진다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	try {
		const page = await context.newPage();
		// 예제에는 덱이 쓰는 테마가 없다. 설명이 있는 테마와 없는 테마를 두 덱이 쓰는 목록으로 바꾼다.
		await page.route('**/api/library', async (route) => {
			const response = await route.fetch();
			const json = await response.json();
			const [theme] = json.themes.filter(({ id }: { id: string }) => id === 'night-field');
			json.themes.push({ ...theme, id: 'bare', name: '설명 없는 테마', sources: [] });
			const usage = json.usage.find(({ item }: { item: string }) => item === saved);
			usage.themes.push({ id: 'bare', direct: true, via: [] });
			usage.decks = ['a', 'b', 'c'];
			json.decks = [{ id: 'a', theme: 'night-field' }, { id: 'b', theme: 'night-field' }, { id: 'c', theme: 'bare' }].map((deck) => ({ ...deck, title: '' }));
			await route.fulfill({ response, json });
		});
		await page.goto('/assets?item=' + saved);
		const panel = page.getByRole('region', { name: new RegExp(title) });
		await expect(panel.getByRole('link', { name: '설명 없는 테마' })).toBeVisible(READ);
		expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
		const areas = await touchAreas(panel);
		expect(areas.map(({ name }) => name)).toEqual(expect.arrayContaining(['밤의 시야', '설명 없는 테마', 'a', 'b', 'c']));
		for (const [i, one] of areas.entries()) {
			expect(Math.min(one.right - one.left, one.bottom - one.top), one.name).toBeGreaterThanOrEqual(44);
			for (const other of areas.slice(i + 1)) {
				const apart = Math.max(other.left - one.right, one.left - other.right, other.top - one.bottom, one.top - other.bottom);
				expect(apart, one.name + ' · ' + other.name).toBeGreaterThanOrEqual(-0.01);
			}
		}
		const [first, second] = await panel.locator('[data-theme-use]').evaluateAll((uses) => uses.map((use) => {
			const [name, details] = [...use.children].map((child) => child.getBoundingClientRect());
			const text = use.children[1].firstElementChild?.getBoundingClientRect();
			return { top: name.top, bottom: details.bottom, inside: details.top - name.bottom, indent: (text?.left ?? 0) - name.left };
		}));
		expect(first.inside).toBeLessThan(8);
		expect(first.indent).toBeGreaterThan(8);
		expect(second.top - first.bottom).toBeGreaterThan(first.inside * 3);
		await expect(panel).toContainText('이 테마를 쓰는 덱 · ');
		await page.goto('/assets?guide=1');
		await expect(page.getByRole('link', { name: '덱 목록' })).toBeVisible(READ);
		for (const { name, left, right, top, bottom } of await touchAreas(page.locator('dl'))) {
			expect(Math.min(right - left, bottom - top), name).toBeGreaterThanOrEqual(44);
		}
	} finally { await context.close(); }
});

test('아래쪽 애셋을 골라도 화면이 맨 위로 튀지 않고, 고른 카드와 상세의 머리가 붙은 줄에 가리지 않는다', async ({ page, library }) => {
	const { root, git } = library.repo;
	const item = JSON.parse(await readFile(join(root, 'library/items/' + saved + '.json'), 'utf8'));
	for (let i = 10; i < 34; i++) {
		const color = { ...item, id: 'asset-color-' + i, title: '색 ' + i, media: [], detail: { kind: 'palette', value: ['#0072b2', '#0000' + i] } };
		await writeFile(join(root, `library/items/${color.id}.json`), JSON.stringify(color));
	}
	await git('add', 'library/items');
	await git('commit', '-qm', '여러 색');
	const hub = await library.start();
	/** 한가운데를 눌렀을 때 다른 층이 받지 않고, 네 변이 창 안에 있다. */
	const clear = (target: Locator) => expect.poll(() => target.evaluate((node) => {
		const { left, top, right, bottom } = node.getBoundingClientRect();
		return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight &&
			node.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
	})).toBe(true);
	for (const [width, height] of [[1440, 900], [1280, 720], [1000, 768], [390, 844]]) {
		await page.setViewportSize({ width, height });
		await page.goto(hub.url + '/assets');
		const card = button(page, '색 30');
		await expect(card).toBeVisible(READ);
		await card.scrollIntoViewIfNeeded();
		await card.click();
		const panel = page.getByRole('region', { name: '색 30' });
		await clear(panel.getByRole('heading', { name: '색 30', exact: true }));
		await clear(button(panel, '닫기'));
		if (width >= 1024) await clear(page.getByRole('article').filter({ has: card }));
		// 새로 고쳐도 상세의 머리가 창 안에 있고 초점이 상세에 있다.
		await page.reload();
		await expect(panel).toBeVisible(READ);
		await clear(panel.getByRole('heading', { name: '색 30', exact: true }));
		await expect(page.locator('.asset-detail')).toBeFocused();
		await button(panel, '닫기').click();
		await expect(card).toBeFocused();
	}
});

test('받는 그림, 없는 파일, 받지 못한 그림이 서로 다르게 보이고 나머지 정보와 출처를 연다', async ({ page, library }) => {
	const { root, git } = library.repo;
	const item = JSON.parse(await readFile(join(root, 'library/items/' + saved + '.json'), 'utf8'));
	const missing = 'media:' + 'a'.repeat(64);
	const broken = { ...item, id: 'asset-broken', title: '없는 그림', media: [missing], detail: { kind: 'image', value: missing } };
	await writeFile(join(root, 'library/items/asset-broken.json'), JSON.stringify(broken));
	await git('add', 'library/items/asset-broken.json');
	await git('commit', '-qm', '그림이 없는 항목');
	const hub = await library.start();
	const release = Promise.withResolvers<void>();
	const ref = '**/media/' + item.detail.value.slice('media:'.length);
	await page.route(ref, async (route) => { await release.promise; await route.fulfill({ status: 503, body: '' }); });
	await page.goto(hub.url + '/assets');
	const picture = (label: string) => page.getByRole('article').filter({ hasText: label }).locator('[data-asset-picture]');
	await expect(picture('없는 그림')).toHaveText('저장된 파일이 없습니다.', READ);
	await expect(picture(title)).toHaveText('불러오는 중');
	release.resolve();
	await expect(picture(title)).toHaveText('파일을 불러오지 못했습니다.');
	await button(page, title).click();
	await page.unroute(ref);
	await button(page, '다시 시도').click();
	await expect(page.locator('.asset-detail [data-asset-picture="loaded"]')).toBeVisible();
	await button(page, '없는 그림').click();
	await expect(page.getByRole('heading', { name: '출처와 이용 조건' })).toBeVisible();
	await expect(button(page, '다시 확인')).toBeEnabled();
});

test('외부 변경으로 잠긴 채 연 화면은 변경을 되돌리거나 커밋하면 새로고침 없이 다시 뽑을 수 있다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const outside = join(library.repo.root, 'decks/pages/deck.json');
	const original = await readFile(outside, 'utf8');
	const extract = button(page, '참고에서 가져오기');
	const read = readsOf(page, '/api/library');
	const hub = await library.start();
	await writeFile(outside, original + '\n');
	await page.goto(hub.url + '/assets');
	await expect(button(page, title)).toBeVisible({ timeout: 20_000 });
	await expect(extract).toBeDisabled();
	await writeFile(outside, original);
	await expect(extract).toBeEnabled({ timeout: 20_000 });
	await writeFile(outside, original + '\n');
	await expect(extract).toBeDisabled({ timeout: 20_000 });
	// 커밋은 알림을 보내지 않고, 커밋과 겹친 조회는 실패할 수 있다. 한 번 실패해도 잠금이 풀렸는지 계속 본다.
	await page.route('**/api/library', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
	await read();
	await library.repo.git('commit', '-qam', '밖에서 커밋');
	await expect(page.getByText('애셋 목록을 불러오지 못했습니다.')).toBeVisible({ timeout: 20_000 });
	await expect(extract).toBeEnabled({ timeout: 20_000 });
});

test('그림을 뽑아 기존 덱에 넣고 새 탭과 되돌리기 뒤의 저장 파일을 대조한다', async ({ page, library, context }) => {
	test.setTimeout(180_000);
	const hub = await library.start();
	const { git } = library.repo;
	const path = 'decks/pages/deck.json';
	const image = async () => JSON.parse(await git('show', 'HEAD:' + path)).segments.find((s: { id: string }) => s.id === 'rule-90').props.image;
	const before = await image();
	const other = await context.newPage();
	await other.goto(hub.url + '/assets');
	await expect(button(other, title)).toBeVisible(READ);
	await page.goto(hub.url + '/library?item=' + SITE);
	await page.getByRole('link', { name: '애셋으로 저장' }).click();
	const width = page.getByRole('spinbutton', { name: '너비 (px)' });
	await expect(width).toHaveValue('1280', READ);
	// 끌던 영역만 놓고 폼과 앞의 범위는 그대로 둔다.
	const crop = page.locator('[data-crop]');
	const area = await crop.boundingBox();
	if (!area) throw new Error('자를 그림이 없습니다.');
	await page.mouse.move(area.x + 20, area.y + 20);
	await page.mouse.down();
	await page.mouse.move(area.x + 90, area.y + 70, { steps: 4 });
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await expect(width).toHaveValue('1280');
	const name = page.getByRole('textbox', { name: '애셋 파일 이름' });
	await page.getByText('파일 이름 직접 정하기').click();
	await name.fill('INVALID SLUG!');
	await expect(page.getByText('쓸 수 없는 파일 이름입니다.')).toBeVisible();
	await expect(name).toHaveAttribute('aria-invalid', 'true');
	await width.fill('1281');
	await expect(page.getByText('원본 안에서 영역을 선택하세요.')).toBeVisible();
	await name.fill('');
	await expect(name).toHaveAttribute('aria-invalid', 'false');
	await page.getByText('파일 이름 직접 정하기').click();
	await width.fill('320');
	await page.getByRole('spinbutton', { name: '높이 (px)' }).fill('180');
	await accessible(page);
	const asset = await save(page, 'grid', '셀의 성장');
	expect(asset.from).toBe(SITE);
	await expect(button(other, '셀의 성장')).toBeVisible(READ);
	await page.getByRole('combobox', { name: '덱', exact: true }).selectOption('pages');
	await page.getByRole('link', { name: '그림 한 장 추가' }).click();
	// 편집기가 그림을 담은 구간을 넣고 주소에서 거둔다. 이미 있는 그림을 바꾸는 길을 보려고 되돌린 뒤 그 칸에서 고른다
	const inserted = page.locator('[data-sonner-toast]').filter({ hasText: '‘셀의 성장’ 그림을 10번째 슬라이드로 넣었습니다.' });
	await inserted.getByRole('button', { name: '되돌리기' }).click(READ);
	await expect(page).toHaveURL((url) => url.pathname === '/decks/pages/edit' && !url.searchParams.has('asset'));
	await page.locator('[data-segment-id="rule-90"]').click();
	const picker = button(page, '애셋 선택');
	// 키보드로 열기 직전의 초점이 Escape 뒤에도 같은 칸에 돌아와야 한다.
	await expect(picker).toBeEnabled({ timeout: 30_000 });
	await picker.focus();
	await expect(picker).toBeFocused();
	await page.keyboard.press('Enter');
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('button', { name: /셀의 성장/ })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(picker).toBeFocused();
	expect(await image()).toBe(before);
	await picker.click();
	await dialog.getByRole('button', { name: /셀의 성장/ }).click();
	await button(dialog, '넣기').click();
	await expect.poll(image, { timeout: 60_000 }).toBe(asset.detail.value);
	const editor = hub.url + '/decks/pages/edit?segment=rule-90';
	await other.goto(editor);
	const placed = other.locator('[data-drop-zone] img');
	await expect(placed).toHaveAttribute('src', '/media/' + asset.detail.value.slice(6), READ);
	await page.bringToFront();
	await page.locator('[data-segment-id="rule-90"]').focus();
	await page.keyboard.press('Control+z');
	await expect.poll(image, { timeout: 60_000 }).toBe(before);
	await other.reload();
	await expect(placed).toHaveAttribute('src', '/media/' + before.slice(6), READ);
});

test('작업 공간에서 녹화·PDF·색·서체를 뽑고 라이브와 분리된 편집기 링크를 만든다', async ({ page, library }) => {
	test.setTimeout(240_000);
	const { repo } = library;
	const initial = await repo.git('rev-parse', 'HEAD');
	// 허브와 같은 격리된 홈을 쓰고 시험의 프로세스 환경은 바로 되돌린다.
	const home = dirname(repo.root);
	const prior = process.env;
	try {
		process.env = { ...prior, HOME: home, XDG_CONFIG_HOME: home };
		await inWriteQueue(async () => {
			const live = await prepareWriter({ contentRoot: repo.root, hubRoot: HUB }, { readCheckout });
			if ('message' in live) throw new Error(live.message);
			const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
			const result = await owner.take(live, 'paper', 'hub');
			if ('message' in result) throw new Error(result.message);
		});
	} finally {
		process.env = prior;
	}
	const hub = await library.start();
	const base = hub.url + '/w/paper';
	await page.goto(base + '/assets');
	await button(page, '참고에서 가져오기').click();
	await loaded(page.getByRole('button', { name: /한 칸에서 시작하는 무늬/ }).locator('img'));
	await page.getByRole('button', { name: /생명 게임의 세대 전환/ }).click();
	await button(page, '녹화 구간').click();
	await page.getByRole('spinbutton', { name: '시작 (초)' }).fill('0.5');
	await page.getByRole('spinbutton', { name: '끝 (초)' }).fill('1.5');
	const video = await save(page, 'motion', '움직임');
	expect(video.detail.kind).toBe('video');
	await page.getByRole('combobox', { name: '덱', exact: true }).selectOption('pages');
	await expect(page.getByRole('link', { name: '영상 넣을 위치 고르기' })).toHaveAttribute('href', '/w/paper/decks/pages/edit?asset=asset-motion');
	await page.goto(base + '/library?item=' + DECK + '&piece=page-2');
	await page.getByRole('link', { name: '애셋으로 저장' }).click();
	await expect(page.getByRole('combobox', { name: 'PDF 쪽 번호' })).toHaveValue('2', { timeout: 30_000 });
	const source = await (await page.request.get(hub.url + '/api/w/paper/library/items/' + DECK)).json();
	const sheet = await save(page, 'sheet', '둘째 쪽');
	expect(sheet.detail.value).toBe(source.detail.pages[1].image);
	await page.goto(base + '/assets?from=' + SITE);
	await button(page, '색').click();
	await page.getByRole('textbox', { name: '애셋 제목' }).fill('색');
	await button(page, '애셋 저장').click();
	await expect(page.getByRole('alert')).toHaveText('저장할 색을 고르세요.');
	await page.getByRole('button', { name: '#0072b2' }).click();
	await page.getByRole('button', { name: '#ffffff' }).click();
	const palette = await save(page, 'ink', '두 가지 색');
	expect(palette.detail.value).toEqual(['#0072b2', '#ffffff']);
	await expect(page.getByRole('link', { name: '그림 한 장 추가' })).toHaveCount(0);
	await page.goto(base + '/assets?from=' + SITE);
	await button(page, '글꼴').click();
	expect((await save(page, 'face', '표제 서체')).detail.value).toBe('Pretendard');
	await button(page.getByRole('group', { name: '애셋 종류' }), '색').click();
	await expect(page.locator('[data-asset]')).toHaveCount(2);
	await expect(button(page, '두 가지 색')).toBeVisible();
	await page.goto(hub.url + '/assets');
	await expect(button(page, title)).toBeVisible(READ);
	await expect(page.locator('[data-asset]')).toHaveCount(4);
	expect(await repo.git('rev-parse', 'HEAD')).toBe(initial);
});

test('입력 중 다른 탭에서 원본이 바뀌어도 이전 태그로 거절하고 확인 없이 초안을 버리지 않는다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const hub = await library.start();
	await page.goto(hub.url + '/assets?from=' + SITE + '&kind=font');
	const field = page.getByRole('textbox', { name: '애셋 제목' });
	await field.fill('글자');
	await field.dispatchEvent('compositionstart');
	await field.press('Enter');
	await field.dispatchEvent('compositionend');
	await expect(field).toHaveValue('글자');
	await page.context().setOffline(true);
	await expect(button(page, '다시 연결')).toBeVisible();
	await expect(button(page, '애셋 저장')).toBeDisabled();
	await page.context().setOffline(false);
	await expect(button(page, '애셋 저장')).toBeEnabled();
	await expect(field).toHaveValue('글자');
	const path = hub.url + '/api/library/items/' + SITE;
	const etag = (await page.request.get(path)).headers().etag;
	// 라이브에 저장하면 모든 장면을 다시 그려 검사한다. 화면 조작의 시한이 아니라 이 파일의 저장 시한을 쓴다.
	const change = await page.request.put(path, {
		headers: { origin: hub.url, 'if-match': etag }, data: { favorite: true }, timeout: SAVE
	});
	expect(change.status()).toBe(204);
	const reply = page.waitForResponse((r) => r.url().includes('/api/assets/'));
	await button(page, '애셋 저장').click();
	expect((await reply).status()).toBe(412);
	// 연결이 끊긴 사이에 라이브 상태를 처음 확인하면 그 알림도 함께 떠 있다.
	await expect(page.getByRole('alert').filter({ hasText: '원본이 바뀌었거나' })).toBeVisible();
	await expect(field).toHaveValue('글자');
	const leaving = page.waitForEvent('dialog');
	const click = page.getByRole('link', { name: '원본 보기' }).click();
	await (await leaving).dismiss();
	await click;
	await expect(field).toHaveValue('글자');
	page.once('dialog', (dialog) => dialog.accept());
	await button(page, '원본 다시 불러오기').click();
	await expect(field).toHaveValue('');
});

test('파일을 출처와 함께 올리고, 거절되면 고른 파일과 쓰던 글을 둔 채 이름만 바꿔 다시 저장한다', async ({ page, library, context }) => {
	test.setTimeout(240_000);
	const outside: string[] = [];
	context.on('request', (request) => { if (new URL(request.url()).hostname === 'outside.example') outside.push(request.url()); });
	const hub = await library.start();
	const other = await context.newPage();
	await other.goto(hub.url + '/assets');
	await expect(button(other, title)).toBeVisible(READ);
	await page.goto(hub.url + '/assets');
	await button(page, '파일 올리기').click();
	const submit = button(page, '애셋 저장');
	await submit.click();
	await expect(page.getByRole('alert')).toHaveText('올릴 파일을 먼저 고르세요.');
	const chooser = page.waitForEvent('filechooser');
	await button(page, '파일 선택').click();
	const picked = await chooser;
	await picked.setFiles({ name: '발표.mp4', mimeType: 'video/mp4', buffer: Buffer.from('영상') });
	await expect(page.getByRole('alert')).toHaveText('그림이나 SVG 파일을 고르세요.');
	// 스크립트와 바깥 그림이 든 SVG도 그림으로만 보인다.
	const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><script>window.opened = 1; window.parent.opened = 1</script>' +
		'<image href="https://outside.example/a.png" width="10" height="10"/><circle cx="80" cy="45" r="30" fill="#0072b2"/></svg>';
	await picked.setFiles({ name: '원.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
	await expect(page.getByRole('alert')).toHaveCount(0);
	const preview = page.getByRole('img', { name: '고른 파일 미리보기' });
	await expect(preview).toBeVisible();
	const name = page.getByRole('textbox', { name: '애셋 제목' });
	await expect(name).toHaveValue('원');
	await name.fill('파란 원');
	const origin = page.getByRole('textbox', { name: '출처' });
	await submit.click();
	await expect(origin).toBeFocused();
	await origin.fill('https://example.org/circle');
	const rights = page.getByRole('textbox', { name: '이용 조건' });
	await rights.fill('직접 제작');
	await page.getByText('파일 이름 직접 정하기').click();
	const slug = page.getByRole('textbox', { name: '애셋 파일 이름' });
	const prefix = page.getByText('asset-', { exact: true });
	await expect(prefix).toBeVisible();
	expect(await prefix.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(20);
	await slug.fill(saved.slice('asset-'.length));
	await accessible(page);
	await submit.click();
	await expect(page.getByRole('alert')).toContainText('같은 이름의 애셋이 이미 있습니다', READ);
	await expect(name).toHaveValue('파란 원');
	await expect(rights).toHaveValue('직접 제작');
	await expect(preview).toBeVisible();
	const leaving = page.waitForEvent('dialog');
	const click = button(page, '닫기').click();
	await (await leaving).dismiss();
	await click;
	await slug.fill('circle');
	const received = page.waitForResponse((r) => r.url().endsWith('/assets/asset-circle') && r.request().method() === 'POST', { timeout: SAVE });
	await submit.click();
	const response = await received;
	expect(response.status(), await response.text()).toBe(201);
	const asset = await response.json();
	expect(asset.detail.kind).toBe('svg');
	await expect(page).toHaveURL((url) => url.searchParams.get('item') === 'asset-circle', READ);
	const panel = page.getByRole('region', { name: /파란 원/ });
	await expect(panel.locator('[data-asset-picture="loaded"] img')).toBeVisible(READ);
	await expect(panel).toContainText('직접 제작');
	await expect(panel.getByRole('link', { name: 'https://example.org/circle' })).toBeVisible();
	await expect(button(other, '파란 원')).toBeVisible(READ);
	expect(await page.evaluate(() => Reflect.get(window, 'opened'))).toBeUndefined();
	expect(outside).toEqual([]);
	// 올릴 때 함께 생긴 원본은 애셋과 같은 그림이므로 상세에서 잇지 않고 참고 목록에도 따로 나오지 않는다.
	await expect(panel.getByRole('link', { name: '파란 원', exact: true })).toHaveCount(0);
	// 저장해 연 상세에서 뒤로 가면 다 쓴 양식이 아니라 목록이다.
	await page.goBack();
	await expect(page).toHaveURL(hub.url + '/assets');
	await expect(panel).toHaveCount(0);
	await expect(button(page, '파란 원')).toBeVisible();
	await page.goto(hub.url + '/library?q=' + encodeURIComponent('파란 원'));
	await expect(tile(page, 'asset-circle')).toBeVisible(READ);
	await expect(page.locator('button[data-entry]')).toHaveCount(1);
	await page.goto(hub.url + '/library?item=' + asset.from);
	await expect(page.locator('#library-detail-title')).toHaveText('파란 원', READ);
	// 휴대폰에서도 넘치지 않고, 취소하면 눌렀던 단추로 돌아온다.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(hub.url + '/assets');
	await button(page, '파일 올리기').click();
	await expect(button(page, '파일 선택')).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
	await button(page, '닫기').click();
	await expect(button(page, '파일 올리기')).toBeFocused();
});
