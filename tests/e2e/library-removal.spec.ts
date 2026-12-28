/** 참고를 화면에서 지우고 되돌린다. 실제 Git에 커밋된 결과와 초점, 손가락 화면의 자리를 함께 본다. */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { ContentRepo } from '../helpers/content-repo.ts';
import { axe } from '../helpers/hub-screen.ts';
import { button, DECK, test, tile, TITLE } from '../helpers/library-e2e.ts';

const WAIT = { timeout: 45_000 };
// 지우기와 되돌리기도 저장처럼 후보를 빌드해 검사한다.
const LANDED = { timeout: 90_000 };
const loose = {
	v: 1, id: 'site-loose', kind: 'site', title: '잘못 모은 화면', tags: [], media: [],
	collected: { at: '2026-12-26T00:00:00Z', how: '직접 제작' }, rights: { note: '직접 제작' }
};
/** 그림 없는 참고는 접힌 줄에 따로 모인다. 격자에서 지우고 되돌리는 것을 보려고 예제의 그림을 붙인다. */
const picture = 'media:ef53880b3d2997917b46d56962a4cb310ca823fddfb1e8e97e55eb2122cfb709';
const drawn = { ...loose, media: [picture], detail: { captures: [picture] } };
test.setTimeout(240_000);

/** 아무도 쓰지 않는 자료를 예제에 더해 커밋한다. */
async function add(repo: ContentRepo, files: Record<string, object>) {
	for (const [path, value] of Object.entries(files)) {
		const file = join(repo.root, 'library', path + '.json');
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, JSON.stringify(value, null, '\t') + '\n');
	}
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '지울 자료');
	return (await repo.git('rev-parse', 'HEAD')).trim();
}

/** 쓰기 권한과 항목 파일을 읽기 전에는 메뉴가 꺼져 있다. */
async function menu(page: Page, title: string) {
	const found = button(page, title + ' 메뉴');
	await expect(found).toBeEnabled(WAIT);
	return found;
}
const removal = (page: Page) => page.getByRole('menuitem', { name: '삭제', exact: true });
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });

/** 심각한 접근성 오류가 없는지 본다. */
async function accessible(page: Page) {
	expect((await axe(page)).filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
}

test('키보드로 참고를 지우면 다음 참고로 넘어가고, 되돌리면 같은 파일이 돌아온다', async ({ page, library }) => {
	const { repo } = library;
	const before = await add(repo, { 'items/site-loose': drawn });
	const hub = await library.start();
	await page.goto(hub.url + '/library?item=site-loose');
	await (await menu(page, loose.title)).press('Enter');
	await expect(removal(page)).toBeFocused();
	await accessible(page);
	await page.keyboard.press('Escape');
	await expect(await menu(page, loose.title)).toBeFocused();
	await page.keyboard.press('Enter');
	await removal(page).press('Enter');
	await expect(tile(page, loose.id)).toHaveCount(0);
	const next = await page.locator('#library-detail-title').textContent();
	expect(next).not.toBe(loose.title);
	await expect(button(page, next + ' 메뉴')).toBeFocused();
	const done = toast(page, `「${loose.title}」 참고를 삭제했습니다.`);
	await expect(done).toBeVisible(LANDED);
	expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim()).toBe('D\tlibrary/items/site-loose.json');

	await button(page, '되돌리기').click();
	await expect(toast(page, `「${loose.title}」 참고를 되돌렸습니다.`)).toBeVisible(LANDED);
	await expect(tile(page, loose.id)).toBeVisible();
	expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim()).toBe('');
	expect(await repo.git('status', '--porcelain')).toBe('');
});

test('올린 애셋을 지우면 함께 생긴 원본까지 사라지고, 초점은 그 자리에 온 애셋으로 간다', async ({ page, library }) => {
	const { repo } = library;
	const made = { ...loose, title: '잘못 올린 색', collected: { at: '2026-12-26T01:02:03.000Z', how: '파일 올리기' } };
	const before = await add(repo, {
		'items/site-0123456789abcdef01234567': { ...made, id: 'site-0123456789abcdef01234567' },
		'items/asset-0-first': { ...made, id: 'asset-0-first', kind: 'asset', from: 'site-0123456789abcdef01234567', detail: { kind: 'palette', value: ['#0072b2'] } }
	});
	const hub = await library.start();
	await page.goto(hub.url + '/assets?item=asset-0-first');
	await (await menu(page, made.title)).click();
	await removal(page).click();
	const asset = page.locator('[data-asset="asset-0-first"]');
	await expect(asset).toHaveCount(0);
	await expect(page).toHaveURL((url) => url.search === '');
	await expect(page.locator('[data-asset]').first()).toBeFocused();
	await expect(toast(page, `「${made.title}」 애셋을 삭제했습니다.`)).toBeVisible(LANDED);
	expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim().split('\n')).toEqual([
		'D\tlibrary/items/asset-0-first.json', 'D\tlibrary/items/site-0123456789abcdef01234567.json'
	]);
	await button(page, '되돌리기').click();
	await expect(toast(page, `「${made.title}」 애셋을 되돌렸습니다.`)).toBeVisible(LANDED);
	await expect(asset).toBeVisible();
	expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim()).toBe('');

	// 덱이 쓰는 애셋은 덱 제목을 알리고 그대로 둔다.
	await page.goto(hub.url + '/assets?item=asset-rule-90');
	await (await menu(page, '규칙 90의 반복무늬')).click();
	await expect(removal(page)).toBeDisabled();
	await expect(page.getByRole('menu')).toHaveAccessibleDescription(/덱 「세포 자동자를 알린 세 편의 글」/);
	await accessible(page);
});

/** 이미 있던 참고에서 뽑아 아무도 쓰지 않는 색 애셋 둘. 이름순으로 맨 앞에 온다. */
const spare = Object.fromEntries(['검정', '노랑'].map((title, index) => {
	const id = 'asset-0-' + index;
	const made = { ...loose, id, title, kind: 'asset', from: DECK, detail: { kind: 'palette', value: [index ? '#f0e442' : '#000000'] } };
	return ['items/' + id, made];
}));
const bar = (page: Page) => page.getByRole('region', { name: '고른 애셋' });

test('쓰지 않는 애셋을 여럿 골라 한 커밋으로 삭제하고 되돌린다. 덱이 쓰는 애셋은 쓰는 곳을 적고 고를 수 없다', async ({ page, library }) => {
	const { repo } = library;
	const before = await add(repo, spare);
	const hub = await library.start();
	await page.goto(hub.url + '/assets');
	const card = (id: string) => page.getByRole('article').filter({ has: page.locator(`[data-asset="${id}"]`) });
	await expect(card('asset-rule-90').getByText('덱 「세포 자동자를 알린 세 편의 글」에서 사용')).toBeVisible(WAIT);
	await expect(card('asset-rule-90').getByRole('button', { name: /고르기$/ })).toHaveCount(0);

	await card('asset-0-0').hover();
	await button(page, '「검정」 고르기').click();
	await expect(bar(page)).toContainText('1개 고름');
	await button(page, '「노랑」 고르기').press('Space');
	await expect(button(page, '「노랑」 고르기')).toHaveAttribute('aria-pressed', 'true');
	await expect(bar(page)).toContainText('2개 고름');
	// 고른 애셋의 상세를 열어 두고 지운다. 상세가 닫히고 없는 애셋을 찾는 주소가 남지 않아야 한다.
	await page.locator('[data-asset="asset-0-0"]').click();
	await expect(page).toHaveURL((url) => url.searchParams.get('item') === 'asset-0-0');
	await expect(bar(page)).toContainText('2개 고름');
	await accessible(page);

	// 서버는 삭제했는데 답이 오지 않으면 화면이 삭제했는지 물어 그 커밋을 받는다. 되돌리기도 그대로 할 수 있다.
	await page.route('**/api/library/removals', async (route) => {
		await route.fetch();
		await route.abort('connectionreset');
	}, { times: 1 });
	await button(bar(page), '삭제').click();
	for (const id of ['asset-0-0', 'asset-0-1']) await expect(card(id)).toHaveCount(0);
	await expect(bar(page)).toHaveCount(0);
	await expect(page).toHaveURL((url) => url.search === '');
	await expect(page.getByText('이 애셋을 찾을 수 없습니다.')).toHaveCount(0);
	// 고른 카드와 막대가 없어져도 초점은 목록에 남는다.
	await expect(page.locator('[tabindex="-1"]:focus').filter({ has: page.locator('[data-asset]') })).toHaveCount(1);
	await expect(toast(page, '애셋 2개를 삭제했습니다.')).toBeVisible(LANDED);
	expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim().split('\n')).toEqual(
		[0, 1].map((index) => `D\tlibrary/items/asset-0-${index}.json`));
	expect((await repo.git('rev-list', '--count', before + '..HEAD')).trim()).toBe('1');

	await button(page, '되돌리기').click();
	await expect(toast(page, '애셋 2개를 되돌렸습니다.')).toBeVisible(LANDED);
	for (const id of ['asset-0-0', 'asset-0-1']) await expect(card(id)).toBeVisible();
	expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim()).toBe('');
	expect(await repo.git('status', '--porcelain')).toBe('');
});

test('보던 묶음을 지우면 전체 목록으로 돌아가고 든 참고는 남으며, 테마가 재료로 쓰는 묶음은 지우지 않는다', async ({ page, library }) => {
	const { repo } = library;
	const name = '비어 버린 묶음';
	const before = await add(repo, {
		'items/site-loose': drawn,
		'sets/loose': { v: 1, id: 'loose', name, about: [], members: [{ item: 'site-loose' }], created: { at: '2026-12-26T00:00:00Z', how: '직접 엮음' } }
	});
	const hub = await library.start();
	await page.goto(hub.url + '/library');
	// 테마가 재료로 쓰는 묶음은 테마 이름을 알리고 그대로 둔다.
	const chip = (set: string) => page.getByRole('group', { name: '묶음', exact: true }).getByRole('button', { name: new RegExp('^' + set) });
	await chip('규칙을 한눈에 보여 주는 화면').click();
	await (await menu(page, '규칙을 한눈에 보여 주는 화면')).click();
	await expect(removal(page)).toBeDisabled();
	await expect(page.getByRole('menu')).toHaveAccessibleDescription(/^테마 「.+」에서 쓰고 있어 삭제할 수 없습니다\.$/);
	await page.keyboard.press('Escape');

	const group = chip(name);
	await group.click();
	await expect(page.locator('button[data-entry]')).toHaveCount(1);
	await (await menu(page, name)).press('Enter');
	await removal(page).press('Enter');
	await expect(group).toHaveCount(0);
	await expect(page).toHaveURL((url) => !url.searchParams.has('set'));
	await expect(page.locator('button[data-entry]:focus')).toHaveCount(1);
	await expect(toast(page, `「${name}」 묶음을 삭제했습니다. 안에 든 참고는 그대로 있습니다.`)).toBeVisible(LANDED);
	await expect(tile(page, loose.id)).toBeVisible();
	expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim()).toBe('D\tlibrary/sets/loose.json');

	await button(page, '되돌리기').click();
	await expect(toast(page, `「${name}」 묶음을 되돌렸습니다.`)).toBeVisible(LANDED);
	await expect(group).toBeVisible();
	expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim()).toBe('');
});

test.describe('휴대폰', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('쓰는 곳이 있는 참고는 메뉴에서 어디서 쓰는지 알리고 지우지 않는다', async ({ page, library }) => {
		const hub = await library.start();
		await page.goto(hub.url + '/library?item=' + DECK);
		const open = await menu(page, TITLE);
		const { width, height } = await open.boundingBox() ?? { width: 0, height: 0 };
		expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
		await open.tap();
		await expect(removal(page)).toBeDisabled();
		const shown = page.getByRole('menu');
		await expect(shown).toHaveAccessibleDescription(/^테마 「.+」.* · 묶음 「.+」 · 애셋 「규칙 90의 반복무늬」.*에서 쓰고 있어 삭제할 수 없습니다\.$/);
		await expect.poll(async () => {
			const box = await shown.boundingBox();
			return !!box && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844;
		}).toBe(true);
		await accessible(page);
	});

	test('손가락 화면에서는 고르는 단추가 늘 보이고, 고른 뒤의 줄이 화면 안에 붙는다', async ({ page, library }) => {
		await add(library.repo, spare);
		const hub = await library.start();
		await page.goto(hub.url + '/assets');
		const first = button(page, '「검정」 고르기');
		await expect(first).toHaveCSS('opacity', '1', WAIT);
		await first.tap();
		await button(bar(page), '모두 고르기').tap();
		await expect(bar(page)).toContainText('2개 고름');
		await expect(button(bar(page), '모두 고르기')).toHaveCount(0);
		for (const target of [first, button(bar(page), '모두 해제'), button(bar(page), '삭제')]) {
			const { x = -1, y = -1, width = 0, height = 0 } = await target.boundingBox() ?? {};
			expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
			expect(x >= 0 && x + width <= 390 && y >= 0 && y + height <= 844).toBe(true);
		}
		await accessible(page);
		await button(bar(page), '모두 해제').tap();
		await expect(bar(page)).toHaveCount(0);
	});
});
