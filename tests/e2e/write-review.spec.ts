import { expect, test, type Page, type Route } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { contentRepo } from '../helpers/content-repo.ts';
import { freePort, startHub, type Hub } from '../helpers/hub.ts';
import { axe } from '../helpers/hub-screen.ts';

const ENDPOINT = '**/api/hub/write-review';
const CLEAN = { state: 'clean', message: '', changes: [] };
const EXAMPLE = { state: 'disabled', message: '예제에서는 덱을 바꿀 수 없습니다.', changes: [], example: true };
const ADMIN = {
	state: 'disabled', changes: [],
	message: '전역 core.hooksPath의 pre-commit 전달을 확인하지 못했습니다. 관리자가 훅과 의존 파일을 검토하고 전달 진단 후 서버를 다시 시작해 주세요.'
};
const changed = (after = '연구 발표') => ({
	state: 'changed',
	message: '바뀐 파일을 검토한 뒤 라이브 쓰기를 재개할 수 있습니다.',
	changes: [{ path: 'decks/demo/deck.json', kind: 'modified', before: '기존 발표', after }]
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const status = (page: Page) => page.getByTestId('write-review-status');
const dialog = (page: Page) => page.getByRole('dialog');
const fulfill = (route: Route, json: typeof CLEAN | ReturnType<typeof changed>, tag = '"version:1"') =>
	route.fulfill({ json, headers: { etag: tag } });

async function confirm(page: Page, action = '받아들이기') {
	await button(page, action).click();
	await dialog(page).getByRole('button', { name: `변경 ${action}`, exact: true }).click();
}

test('변경을 열고 키보드로 확인을 취소한 뒤 같은 태그로만 버린다', async ({ page }) => {
	const sent: unknown[] = [];
	await page.route(ENDPOINT, async (route) => {
		if (route.request().method() === 'GET') return fulfill(route, sent.length === 0 ? changed() : CLEAN);
		sent.push([route.request().postDataJSON(), route.request().headers()['if-match']]);
		await route.fulfill({ status: 204 });
	});
	await page.goto('/decks');
	const trigger = button(page, '변경 검토');
	await expect(trigger).toBeVisible();
	await trigger.focus();
	await trigger.press('Enter');
	await expect(page.getByRole('heading', { name: '라이브 변경 검토' })).toBeFocused();
	await expect(page.getByText('기존 발표')).toBeVisible();
	await expect(page.getByText('연구 발표')).toBeVisible();

	const discard = button(page, '버리기');
	await discard.focus();
	await discard.press('Enter');
	await expect(button(page, '취소')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toBeHidden();
	await expect(discard).toBeFocused();
	expect(sent).toEqual([]);

	await button(page, '변경 검토 닫기').click();
	await expect(trigger).toBeFocused();
	await trigger.click();
	await confirm(page, '버리기');
	await expect(status(page)).toHaveCount(0);
	expect(sent).toEqual([[{ action: 'discard' }, '"version:1"']]);
	await expect(page.locator('[data-slot="sidebar-inset"]')).toBeFocused();
});

test('412 뒤 새 내용을 보여 주고 새 확인을 받으며 422는 파일 비교를 보존한다', async ({ page }) => {
	const tags: (string | undefined)[] = [];
	await page.route(ENDPOINT, async (route) => {
		if (route.request().method() === 'GET') {
			return tags.length === 0 ? fulfill(route, changed()) : fulfill(route, changed('수정된 두 번째 값'), '"version:2"');
		}
		tags.push(route.request().headers()['if-match']);
		if (tags.length === 1) return route.fulfill({ status: 412 });
		await route.fulfill({ status: 422, json: { message: '덱 제목을 확인하세요.' } });
	});
	await page.goto('/decks');
	await button(page, '변경 검토').click();
	await confirm(page);
	await expect(page.getByText('수정된 두 번째 값')).toBeVisible();
	await expect(page.getByText(/최신 변경을 확인한 뒤/)).toBeVisible();
	await expect(dialog(page)).toBeHidden();
	expect(tags).toEqual(['"version:1"']);

	await confirm(page);
	await expect(page.getByRole('alert').filter({ hasText: '덱 제목을 확인하세요.' })).toBeVisible();
	await expect(page.getByText('수정된 두 번째 값')).toBeVisible();
	expect(tags).toEqual(['"version:1"', '"version:2"']);
});

test('응답 유실 후에는 명시적인 상태 확인만 하며 쓰기를 다시 보내지 않는다', async ({ page }) => {
	let reads = 0;
	let writes = 0;
	await page.clock.install();
	await page.route(ENDPOINT, async (route) => {
		if (route.request().method() === 'GET') {
			reads++;
			return fulfill(route, writes ? CLEAN : changed());
		}
		writes++;
		await route.abort('failed');
	});
	await page.goto('/decks');
	await button(page, '변경 검토').click();
	await confirm(page);
	await expect(page.getByRole('alert').filter({ hasText: '처리 결과를 확인하지 못했습니다.' })).toBeVisible();
	await expect(button(page, '받아들이기')).toBeDisabled();
	const readsAfterFailure = reads;
	await page.clock.runFor(16_000);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	expect(reads).toBe(readsAfterFailure);
	await button(page, '상태 다시 확인').click();
	await expect(status(page)).toHaveCount(0);
	expect(reads).toBe(readsAfterFailure + 1);
	expect(writes).toBe(1);
});

test('자동 조회의 실패는 다음 주기에 스스로 회복하고, 처리한 뒤의 상태를 읽지 못했으면 사람이 확인할 때까지 멈춘다', async ({ page }) => {
	let reads = 0;
	let writes = 0;
	let answer: 'clean' | 'changed' | 'lost' = 'changed';
	await page.clock.install();
	await page.route(ENDPOINT, async (route) => {
		if (route.request().method() === 'GET') {
			reads++;
			return answer === 'lost' ? route.abort('failed') : fulfill(route, answer === 'clean' ? CLEAN : changed());
		}
		writes++;
		answer = 'lost';
		await route.fulfill({ status: 204 });
	});
	await page.goto('/decks');
	await button(page, '변경 검토').click();

	answer = 'lost';
	await page.clock.runFor(15_000);
	await expect(page.getByRole('alert').filter({ hasText: '허브 서버에 닿지 못했습니다.' })).toBeVisible();
	await expect(button(page, '받아들이기')).toBeDisabled();
	await button(page, '상태 다시 확인').focus();

	// 서버가 다시 답하면 누르지 않아도 다음 주기에 경고를 걷고, 사라진 단추의 초점을 옮긴다.
	answer = 'changed';
	await page.clock.runFor(15_000);
	await expect(button(page, '상태 다시 확인')).toHaveCount(0);
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(button(page, '받아들이기')).toBeEnabled();
	await expect(page.getByRole('heading', { name: '라이브 변경 검토' })).toBeFocused();

	answer = 'lost';
	await page.clock.runFor(15_000);
	await expect(button(page, '상태 다시 확인')).toBeVisible();
	answer = 'clean';
	await page.clock.runFor(15_000);
	await expect(status(page)).toHaveCount(0);
	await expect(page.getByText('현재 검토할 변경이 없습니다.')).toHaveCount(0);

	answer = 'changed';
	await page.clock.runFor(15_000);
	await button(page, '변경 검토').click();
	await confirm(page);
	await expect(button(page, '상태 다시 확인')).toBeEnabled();
	answer = 'clean';
	const before = reads;
	await page.clock.runFor(31_000);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	expect(reads).toBe(before);
	await button(page, '상태 다시 확인').click();
	await expect(status(page)).toHaveCount(0);
	expect(writes).toBe(1);
});

test('포커스와 같은 탭의 주기 확인이 변경을 발견하고 열린 확인은 새 변경에 적용되지 않는다', async ({ page }) => {
	let snapshot: typeof CLEAN | ReturnType<typeof changed> = CLEAN;
	let tag = '"version:1"';
	let writes = 0;
	await page.clock.install();
	await page.route(ENDPOINT, async (route) => {
		if (route.request().method() === 'GET') return fulfill(route, snapshot, tag);
		writes++;
		await route.fulfill({ status: 500 });
	});
	const first = page.waitForResponse(ENDPOINT);
	await page.goto('/decks');
	await first;
	await expect(status(page)).toHaveCount(0);
	await page.clock.runFor(1_100);
	snapshot = changed();
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await button(page, '변경 검토').click();
	await button(page, '받아들이기').click();
	await expect(dialog(page)).toBeVisible();

	snapshot = changed('같은 탭에서 감지한 변경');
	tag = '"version:2"';
	await page.clock.runFor(15_000);
	await expect(dialog(page)).toBeHidden();
	await expect(page.getByText('같은 탭에서 감지한 변경')).toBeVisible();
	expect(writes).toBe(0);
});

test('외부 변경을 처리하거나 새로 찾으면 열어 둔 덱 목록의 새 덱도 새로고침 없이 따라 바뀐다', async ({ page }) => {
	let stopped = true;
	await page.clock.install();
	await page.route(ENDPOINT, async (route) => {
		if (route.request().method() === 'GET') return fulfill(route, stopped ? changed() : CLEAN);
		stopped = false;
		await route.fulfill({ status: 204 });
	});
	let reads = 0;
	await page.route('**/api/access', (route) => {
		reads++;
		return route.fulfill({ json: { writable: !stopped, held: stopped } });
	});
	await page.goto('/decks');
	const create = page.locator('[data-new-deck]');
	// 메뉴는 파일을 받을 수 있어 늘 열린다. 덱을 늘리는 줄이 새 덱을 따라간다
	const copies = async (disabled: boolean) => {
		const copy = page.getByRole('menuitem', { name: '복제', exact: true });
		await page.locator('[data-deck-menu]').first().click();
		if (disabled) await expect(copy).toHaveAttribute('aria-disabled', 'true');
		else await expect(copy).not.toHaveAttribute('aria-disabled', 'true');
		await page.keyboard.press('Escape');
		await expect(copy).toHaveCount(0);
	};
	await copies(true);
	await button(page, '변경 검토').click();
	await expect(create).toBeDisabled();
	await confirm(page);
	await expect(create).toBeEnabled();
	await copies(false);

	// 바뀐 것이 없는 동안의 주기 조회는 권한을 다시 묻지 않는다.
	const before = reads;
	await page.clock.runFor(15_000);
	stopped = true;
	await page.clock.runFor(15_000);
	await expect(status(page)).toBeVisible();
	await expect(create).toBeDisabled();
	await copies(true);
	expect(reads).toBe(before + 1);
});

test('화면을 열 때 라이브 상태의 조회는 본문 조회보다 늦게 나간다', async ({ page }) => {
	const sent: string[] = [];
	page.on('request', (request) => {
		const { pathname } = new URL(request.url());
		if (['/api/library', '/api/hub/write-review', '/api/hub/sync'].includes(pathname)) sent.push(pathname);
	});
	await page.goto('/library');
	await expect.poll(() => new Set(sent).size).toBe(3);
	expect(sent[0]).toBe('/api/library');
});

test('복구 중지와 예제 쓰기 비활성을 구분하고 좁은 화면에서도 검토할 수 있다', async ({ page }) => {
	let snapshot: typeof CLEAN | ReturnType<typeof changed> = EXAMPLE;
	await page.setViewportSize({ width: 390, height: 844 });
	await page.route(ENDPOINT, (route) => fulfill(route, snapshot));
	const first = page.waitForResponse(ENDPOINT);
	await page.goto('/decks');
	await first;
	await expect(status(page)).toHaveCount(0);

	snapshot = { state: 'blocked', message: '복구 기록을 해석할 수 없습니다. 파일과 기록을 보존했습니다.', changes: [] };
	await page.reload();
	await expect(status(page)).toContainText(snapshot.message);
	await expect(button(page, '변경 검토')).toHaveCount(0);

	snapshot = changed('아주 긴 내용 '.repeat(150));
	await button(page, '상태 다시 확인').click();
	await button(page, '변경 검토').click();
	await expect(page.getByRole('heading', { name: '라이브 변경 검토' })).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBe(0);
	expect((await axe(page)).filter(({ impact }) => impact === 'critical' || impact === 'serious')).toEqual([]);
});

/** 관리자 중지는 이유와 복구 조치를 알리고, 새 서버를 다시 읽어야 쓰기 단추를 되살린다. */
test('관리자 확인이 필요한 덱 목록은 이유와 다시 확인을 제공한다', async ({ browser, baseURL }) => {
	for (const [width, height] of [[320, 640], [390, 844], [1440, 900]]) {
		const mobile = width < 600;
		const context = await browser.newContext({ baseURL, viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
		try {
			const page = await context.newPage();
			let snapshot = ADMIN;
			await page.route(ENDPOINT, (route) => fulfill(route, snapshot));
			await page.route('**/api/access', (route) => route.fulfill({ json: { writable: snapshot === CLEAN, held: false } }));
			await page.goto('/decks');
			const notice = status(page);
			await expect(notice.getByRole('heading')).toHaveText(/관리자 확인/);
			await expect(notice.getByText(ADMIN.message, { exact: true })).toBeVisible();
			await expect(notice).toContainText('서버가 다시 시작되면');
			await expect(notice).toMatchAriaSnapshot(`- paragraph: ${ADMIN.message}`);
			await expect(button(page, '새 덱')).toBeDisabled();
			await expect(button(page, '변경 검토')).toHaveCount(0);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			if (width === 320) {
				expect((await axe(page)).filter(({ impact }) => impact === 'critical' || impact === 'serious')).toEqual([]);
				await page.locator('[data-deck-menu]').first().tap();
				await expect(page.getByRole('menuitem', { name: '복제', exact: true })).toHaveAttribute('aria-disabled', 'true');
				await page.keyboard.press('Escape');
			}
			snapshot = CLEAN;
			const recheck = button(page, '상태 다시 확인');
			if (mobile) await recheck.tap();
			else {
				await recheck.focus();
				await recheck.press('Enter');
				await expect(page.locator('[data-slot="sidebar-inset"]')).toBeFocused();
			}
			await expect(notice).toHaveCount(0);
			await expect(button(page, '새 덱')).toBeEnabled();
		} finally {
			await context.close();
		}
	}
});

/** 같은 주소의 실제 SSE 재접속이 관리자 중지와 덱 만들기 권한을 함께 해제해야 한다. */
test('관리자가 서버를 다시 시작하면 열린 덱 목록의 안내와 권한이 함께 회복된다', async ({ page }) => {
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		const home = dirname(repo.root);
		const hooks = join(home, 'empty-hooks');
		await mkdir(hooks);
		const config = join(home, '.gitconfig');
		const identity = '[user]\nname = hub-test\nemail = hub-test@example.invalid\n';
		await writeFile(config, identity + `[core]\nhooksPath = ${hooks}\n`);
		const options = { port: await freePort(), content: repo.root, env: { HOME: home, XDG_CONFIG_HOME: home } };
		hub = await startHub(options);
		const { url } = hub;
		const connected = page.waitForResponse((response) => response.url() === url + '/events' && response.ok());
		await page.goto(url + '/decks');
		await connected;
		await expect(status(page)).toContainText(ADMIN.message);
		await expect(button(page, '새 덱')).toBeDisabled();
		await page.evaluate(() => {
			new MutationObserver(() => {
				const create = document.querySelector<HTMLButtonElement>('[data-new-deck]');
				if (create && !create.disabled && document.querySelector('[data-testid="write-review-status"]')) {
					document.body.dataset.writeMismatch = 'true';
				}
			}).observe(document.body, { subtree: true, attributes: true, childList: true });
		});
		const reconnected = page.waitForResponse((response) => response.url() === url + '/events' && response.ok());
		await hub.close();
		await writeFile(config, identity);
		hub = await startHub(options);
		await reconnected;
		await expect(status(page)).toHaveCount(0, { timeout: 8_000 });
		await expect(button(page, '새 덱')).toBeEnabled();
		await expect(page.locator('body')).not.toHaveAttribute('data-write-mismatch', 'true');
	} finally {
		await hub?.close();
		await repo.cleanup();
	}
});

/** 확인 단추가 새 상태를 받는 동안 전에 시작한 자동 조회는 취소된다. */
test('늦게 도착한 관리자 중지 응답이 새로 읽은 권한을 되돌리지 않는다', async ({ page }) => {
	await page.clock.install();
	let reads = 0;
	let finish: () => void = () => {};
	const held = new Promise<void>((resolve) => { finish = resolve; });
	await page.route(ENDPOINT, async (route) => {
		reads++;
		if (reads === 2) {
			await held;
			await fulfill(route, ADMIN).catch(() => {});
		} else await fulfill(route, reads === 1 ? ADMIN : CLEAN);
	});
	await page.route('**/api/access', (route) => route.fulfill({ json: { writable: reads >= 3, held: false } }));
	try {
		await page.goto('/decks');
		await expect(status(page)).toContainText(ADMIN.message);
		await page.clock.runFor(15_000);
		await expect.poll(() => reads).toBe(2);
		const canceled = page.waitForEvent('requestfailed', (request) => new URL(request.url()).pathname === '/api/hub/write-review');
		await button(page, '상태 다시 확인').click();
		finish();
		await canceled;
		await expect(status(page)).toHaveCount(0);
		await expect(button(page, '새 덱')).toBeEnabled();
		expect(reads).toBe(3);
	} finally {
		finish();
	}
});
