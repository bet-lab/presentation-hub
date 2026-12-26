import { expect, test, type Page } from '@playwright/test';
import { axe } from '../helpers/hub-screen.ts';

const ENDPOINT = '**/api/hub/sync';
const WRITE_REVIEW = '**/api/hub/write-review';
const LAST_SYNC = '2026-12-21T18:39:00Z';
const READY = { state: 'synced', stage: 'done', problem: null, retry: 'none', experiment: null };
const STOPPED = { state: 'stopped', stage: 'conflict', problem: 'conflict', retry: 'land', experiment: 'remote-conflict' };
const snapshot = (report: object | null = READY, options: { running?: boolean; writeBlocked?: boolean; entries?: object[] } = {}) => ({
	sync: { report, lastSyncedAt: LAST_SYNC, running: options.running ?? false },
	writeBlocked: options.writeBlocked ?? false,
	cleanup: options.entries ? { entries: options.entries } : null
});
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: '라이브 상태' });

test('미설정 시 머리줄에 여분이 없고 기록이 오면 별도로 열린다', async ({ page }) => {
	let response: object | null = null;
	await page.route(ENDPOINT, (route) => response ? route.fulfill({ json: response }) : route.fulfill({ status: 404 }));
	const first = page.waitForResponse(ENDPOINT);
	await page.goto('/decks');
	await first;
	await expect(page.getByTestId('sync-controls')).toHaveCount(0);
	const before = await page.getByTestId('workspace-menu').boundingBox();

	response = { sync: null, writeBlocked: false };
	const read = page.waitForResponse(ENDPOINT);
	await page.reload();
	await read;
	await expect(page.getByTestId('sync-controls')).toHaveCount(0);
	expect(await page.getByTestId('workspace-menu').boundingBox()).toEqual(before);

	response = { ...response, cleanup: { entries: [] } };
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await button(page, '정리 기록').click();
	await expect(dialog(page).getByText('아직 지운 항목이 없습니다.')).toBeVisible();
	await expect(dialog(page).getByRole('tablist')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(button(page, '정리 기록')).toBeFocused();
});

test('쓰기 중지와 충돌을 함께 보고 기존 변경 검토로 이동한다', async ({ page }) => {
	let blocked = true;
	let writes = 0;
	await page.route(WRITE_REVIEW, (route) => route.fulfill({
		json: blocked ? {
			state: 'changed', message: '파일이 바뀌었습니다.', changes: [{ path: 'decks/demo/deck.json', kind: 'modified', before: '전', after: '후' }]
		} : { state: 'clean', message: '', changes: [] },
		headers: { etag: '"write:1"' }
	}));
	await page.route(ENDPOINT, (route) => {
		if (route.request().method() === 'POST') writes += 1;
		return route.fulfill({ json: snapshot(STOPPED, { writeBlocked: blocked }) });
	});
	await page.goto('/decks');
	await expect(page.getByTestId('write-review-status')).toBeVisible();
	const trigger = button(page, '동기화 멈춤, 동기화 상태');
	await trigger.press('Enter');
	await expect(dialog(page).getByRole('heading', { name: '라이브 상태' })).toBeFocused();
	await expect(dialog(page).getByRole('region', { name: '라이브 쓰기 제한' })).toBeVisible();
	await expect(dialog(page).getByText('remote-conflict')).toBeVisible();
	await expect(button(page, '지금 동기화')).toBeDisabled();
	await button(page, '지금 동기화').press('Enter');
	expect(writes).toBe(0);
	await button(page, '변경 검토 열기').click();
	await expect(dialog(page)).toBeHidden();
	await expect(page.getByRole('heading', { name: '라이브 변경 검토' })).toBeFocused();

	blocked = false;
	await page.reload();
	await trigger.click();
	await expect(dialog(page).getByRole('region', { name: '라이브 쓰기 제한' })).toHaveCount(0);
	await expect(dialog(page).getByText('이 기기에서 라이브 저장과 실험 반영을 계속할 수 있습니다.')).toBeVisible();
	await expect(button(page, '지금 동기화')).toBeDisabled();
	await page.keyboard.press('Escape');
	await expect(trigger).toBeFocused();
});

test('실패 단계, 최근 상태와 응답 분실을 표시하고 POST를 중복 전송하지 않는다', async ({ page }) => {
	let report: object = { ...STOPPED, stage: 'download', problem: 'offline', retry: 'next', experiment: '' };
	let writes = 0;
	let allowReply = () => {};
	const gate = new Promise<void>((resolve) => { allowReply = resolve; });
	await page.route(ENDPOINT, async (route) => {
		if (route.request().method() === 'GET') return route.fulfill({ json: snapshot(report) });
		writes += 1;
		expect(route.request().postData()).toBeNull();
		if (writes === 1) {
			await gate;
			report = { ...report, state: 'unpublished', stage: 'push', problem: 'unknown', retry: 'next' };
			return route.abort('failed');
		}
		report = { ...report, ...READY, experiment: '' };
		return route.fulfill({ json: snapshot(report) });
	});
	await page.goto('/decks');
	await button(page, '동기화 멈춤, 동기화 상태').click();
	const panel = dialog(page);
	await expect(panel.getByText('매체 저장소에 연결할 수 없어', { exact: false })).toBeVisible();
	await expect(panel.getByText('다음 자동 동기화에서 다시 시도합니다.')).toBeVisible();
	await expect(panel.locator('time')).toHaveAttribute('datetime', LAST_SYNC);
	await button(page, '지금 동기화').click();
	await expect(button(page, '동기화 중')).toBeDisabled();
	await button(page, '동기화 중').press('Enter');
	expect(writes).toBe(1);
	allowReply();
	await expect(panel.getByText('동기화 요청의 응답을 받지 못했습니다.', { exact: false })).toBeVisible();
	await expect(panel.getByText('올리기 결과를 확인하지 못했습니다.', { exact: false })).toBeVisible();
	await expect(panel.getByText('다음 자동 동기화에서 다시 시도합니다.')).toBeVisible();
	expect(writes).toBe(1);
	await button(page, '지금 동기화').click();
	await expect(panel.getByRole('heading', { name: '동기화됨' })).toBeVisible();
	await expect(panel.getByText('동기화 요청의 응답을 받지 못했습니다.', { exact: false })).toHaveCount(0);
	expect(writes).toBe(2);
});

/** 화면이 답 하나를 기다리는 시한을 줄인다. */
const shortenLimit = (page: Page) => page.addInitScript(() => {
	const timeout = AbortSignal.timeout.bind(AbortSignal);
	AbortSignal.timeout = (ms) => timeout(Math.min(ms, 1_000));
});

test('첫 동기화처럼 답이 늦으면 도는 중으로 두고, 잃은 응답의 알림은 그 뒤에 동기화되면 거둔다', async ({ page }) => {
	const lost = '동기화 요청의 응답을 받지 못했습니다.';
	const waiting = (running: boolean) => ({ ...snapshot(null), sync: { report: null, lastSyncedAt: null, running } });
	let reply: object = waiting(false);
	let answer: 'hang' | 'fail' = 'hang';
	let reads = 0;
	await shortenLimit(page);
	await page.route(ENDPOINT, (route) => {
		if (route.request().method() === 'GET') {
			reads += 1;
			return route.fulfill({ json: reply });
		}
		reply = waiting(answer === 'hang');
		return answer === 'fail' ? route.abort('failed') : undefined;
	});
	await page.goto('/decks');
	await button(page, '동기화 대기, 동기화 상태').click();
	const panel = dialog(page);
	const before = reads;
	await button(page, '지금 동기화').click();
	await expect.poll(() => reads).toBeGreaterThan(before);
	await expect(button(page, '동기화 중')).toBeDisabled();
	await expect(panel.getByText(lost, { exact: false })).toHaveCount(0);

	reply = waiting(false);
	await expect(button(page, '지금 동기화')).toBeEnabled();
	answer = 'fail';
	await button(page, '지금 동기화').click();
	await expect(panel.getByText(lost, { exact: false })).toBeVisible();
	reply = snapshot();
	await expect(panel.getByRole('heading', { name: '동기화됨' })).toBeVisible();
	await expect(panel.getByText(lost, { exact: false })).toHaveCount(0);
});

test('서버에 닿지 않은 채 시한이 지난 요청은 도는 중으로 남기지 않고 응답을 잃었다고 알린다', async ({ page }) => {
	const lost = '동기화 요청의 응답을 받지 못했습니다.';
	let down = false;
	let writes = 0;
	await shortenLimit(page);
	await page.route(ENDPOINT, (route) => {
		if (route.request().method() === 'POST') writes += 1;
		else if (!down) return route.fulfill({ json: snapshot() });
	});
	await page.goto('/decks');
	await button(page, '동기화됨, 동기화 상태').click();
	const panel = dialog(page);
	await button(page, '지금 동기화').click();
	await expect(panel.getByText(lost, { exact: false })).toBeVisible();
	await expect(button(page, '지금 동기화')).toBeEnabled();

	// 조회도 끊기면 확인한 적 없는 상태를 보이지 않고, 돌아온 뒤에 가려 알린다
	down = true;
	await button(page, '지금 동기화').click();
	await expect(panel.getByText('최신 상태를 확인하지 못했습니다.', { exact: false })).toBeVisible();
	await expect(panel.getByRole('heading', { name: '동기화됨' })).toBeVisible();
	down = false;
	await expect(panel.getByText(lost, { exact: false })).toBeVisible();
	expect(writes).toBe(2);
});

test('기록 탭을 키보드로 옮겨 다니고 긴 상대 이름을 폭 안에서 읽는다', async ({ page }) => {
	const name = 'cache/bake/pages/' + 'a'.repeat(190);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.route(ENDPOINT, (route) => route.fulfill({ json: snapshot(READY, { entries: [
		{ category: 'trash-ref', name: 'refs/hub/trash/experiment', deletedAt: LAST_SYNC },
		{ category: 'generation', name: 'generations/1024', deletedAt: LAST_SYNC },
		{ category: 'cache', name, deletedAt: LAST_SYNC },
		{ category: 'media', name: 'media/abcd', deletedAt: LAST_SYNC },
		{ category: 'media', name: '/Volumes/private/token', deletedAt: LAST_SYNC }
	] }) }));
	await page.goto('/decks');
	const trigger = button(page, '정리 기록');
	await trigger.press('Enter');
	const panel = dialog(page);
	const history = panel.getByRole('tab', { name: '정리 기록' });
	const table = panel.getByRole('table', { name: '자동 정리 기록' });
	await expect(history).toHaveAttribute('aria-selected', 'true');
	await expect(table.getByRole('row')).toHaveCount(5);
	await expect(table.getByText(name)).toBeVisible();
	await expect(panel.getByText('/Volumes/private/token')).toHaveCount(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
	expect(await table.getByText(name).evaluate((node) => {
		const cell = node.closest('td');
		return cell ? cell.scrollWidth - cell.clientWidth : -1;
	})).toBe(0);
	expect((await axe(page)).filter(({ impact }) => impact === 'critical' || impact === 'serious')).toEqual([]);

	await history.focus();
	await history.press('ArrowLeft');
	await expect(panel.getByRole('tab', { name: '동기화' })).toBeFocused();
	await expect(panel.getByRole('heading', { name: '동기화됨' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(trigger).toBeFocused();
});
