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
const dialog = (page: Page, name = '동기화 상태') => page.getByRole('dialog', { name });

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
	// 창의 이름은 누른 단추와 같다. 동기화가 켜지면 단추 하나가 그 자리를 받고, 정리 기록은 그 창의 탭이 된다
	await button(page, '정리 기록').click();
	await expect(dialog(page, '정리 기록').getByText('아직 삭제한 항목이 없습니다.')).toBeVisible();
	await expect(dialog(page, '정리 기록').getByRole('tablist')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(button(page, '정리 기록')).toBeFocused();
	response = snapshot(READY, { entries: [] });
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect(button(page, '동기화됨, 동기화 상태')).toBeFocused();
	await expect(button(page, '정리 기록')).toHaveCount(0);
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
	await expect(dialog(page).getByRole('heading', { name: '동기화 상태' })).toBeFocused();
	await expect(dialog(page).getByRole('region', { name: '라이브 쓰기 제한' })).toBeVisible();
	await expect(dialog(page).getByText('remote-conflict')).toBeVisible();
	// 쓰기가 멈춘 동안에는 충돌을 풀 수 없다. 누를 수 없는 단추 대신 무엇부터 할지 말한다
	await expect(dialog(page).getByText('쓰기부터 다시 여세요.', { exact: false })).toBeVisible();
	await expect(button(page, /지금 동기화|충돌 풀기/)).toHaveCount(0);
	await button(page, '변경 검토 열기').click();
	await expect(dialog(page)).toBeHidden();
	await expect(page.getByRole('heading', { name: '라이브 변경 검토' })).toBeFocused();

	blocked = false;
	await page.reload();
	await trigger.click();
	await expect(dialog(page).getByRole('region', { name: '라이브 쓰기 제한' })).toHaveCount(0);
	await expect(dialog(page).getByText('이 기기에서 라이브 저장과 실험 반영을 계속할 수 있습니다.')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(trigger).toBeFocused();
	expect(writes).toBe(0);
});

test('충돌로 멈추면 그 실험으로 가는 링크와, 그 실험을 고른 관리 창을 여는 「충돌 풀기」를 둔다', async ({ page }) => {
	const experiment = 'remote-conflict-' + 'w'.repeat(48);
	const commit = 'a'.repeat(40);
	const asked: (string | null)[] = [];
	await page.route(ENDPOINT, (route) => route.fulfill({ json: snapshot({ ...STOPPED, experiment }) }));
	await page.route('**/api/experiments*', (route) => {
		asked.push(new URL(route.request().url()).searchParams.get('name'));
		return route.fulfill({ headers: { etag: `"${'c'.repeat(64)}"` }, json: {
			state: 'managed', name: experiment, owner: 'hub', live: commit, commit: 'b'.repeat(40), dirty: false, parent: null, items: [], unlanded: 2, decks: 1
		} });
	});
	await page.goto('/decks');
	await button(page, '동기화 멈춤, 동기화 상태').click();
	await expect(dialog(page).getByRole('link', { name: experiment })).toHaveAttribute('href', '/w/' + experiment + '/decks');
	await expect(button(page, '지금 동기화')).toHaveCount(0);
	await button(page, '충돌 풀기').click();
	await expect(dialog(page)).toBeHidden();
	const manage = dialog(page, '실험 관리');
	await expect(manage).toHaveAccessibleDescription(experiment);
	const selected = manage.getByText(experiment, { exact: true });
	await expect(selected).toBeVisible();
	await expect(selected).toHaveText(experiment);
	await page.setViewportSize({ width: 390, height: 844 });
	await expect.poll(() => selected.evaluate((element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		const box = element.getBoundingClientRect();
		const lines = [...range.getClientRects()];
		return lines.length > 1 && lines.every((line) => line.left >= 0 && line.right <= innerWidth &&
			line.top >= box.top && line.bottom <= box.bottom);
	})).toBe(true);
	await expect(manage.getByRole('button', { name: '라이브 변경 가져오기' })).toBeEnabled();
	expect(asked).toEqual([experiment]);
	await page.keyboard.press('Escape');
	await expect(manage).toBeHidden();
	// 메뉴에서 여는 관리 창은 앞서 고른 실험을 물려받지 않는다
	await expect(page.getByTestId('workspace-menu')).toBeFocused();
	await page.goto('/decks');
	await button(page, '동기화 멈춤, 동기화 상태').click();
	await dialog(page).getByRole('link', { name: experiment }).click();
	await expect(page).toHaveURL(new RegExp('/w/' + experiment + '/decks$'));
	await expect(dialog(page)).toHaveCount(0);
});

test('폭이 320px인 편집 화면에서 동기화가 멈춰도 경로를 가리지 않고 테마 오류 단추가 설 자리를 남긴다', async ({ page }) => {
	await page.route(ENDPOINT, (route) => route.fulfill({ json: snapshot(STOPPED) }));
	await page.setViewportSize({ width: 320, height: 800 });
	await page.goto('/decks/demo/edit');
	const trigger = button(page, '동기화 멈춤, 동기화 상태');
	await expect(trigger).toBeVisible();
	const header = page.locator('[data-slot="sidebar-inset"] > header');
	const path = await header.getByRole('navigation', { name: '현재 경로' }).getByRole('list').evaluate((list) =>
		Math.max(...[...list.children].map((item) => item.getBoundingClientRect().right)));
	const controls = await trigger.boundingBox();
	const gap = async () => {
		const [one, next] = [await trigger.boundingBox(), await button(page, /^라이브/).boundingBox()];
		return (next?.x ?? 0) - (one?.x ?? 0) - (one?.width ?? 0);
	};
	expect(await gap()).toBeCloseTo(8, 1);
	// 테마 오류 단추는 아이콘과 한 자리 수, 앞의 틈까지 47px 이다. 그 단추가 서면 단추 사이가 8px 에서 4px 로 준다
	expect((controls?.x ?? 0) - path).toBeGreaterThanOrEqual(47 - 4);
	for (const width of [360, 375, 390]) {
		await page.setViewportSize({ width, height: 800 });
		await expect(trigger.getByText('동기화 멈춤')).toBeInViewport({ ratio: 1 });
		expect(await gap(), String(width)).toBeCloseTo(8, 1);
		expect(await header.getByRole('heading', { level: 1 }).evaluate((title) => title.scrollWidth - title.clientWidth), String(width)).toBe(0);
	}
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
	await expect(panel.getByText('그림·영상 저장소에 연결할 수 없어', { exact: false })).toBeVisible();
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
	const trigger = button(page, '동기화됨, 동기화 상태');
	await trigger.press('Enter');
	const panel = dialog(page);
	const history = panel.getByRole('tab', { name: '정리 기록' });
	await panel.getByRole('tab', { name: '동기화', exact: true }).press('ArrowRight');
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

test('검사를 끝내지 못한 회차와 덱 검사에 걸린 회차가 서로 다른 재시도 방법을 알린다', async ({ page }) => {
	let report = { ...STOPPED, stage: 'land', problem: 'prepare', retry: 'next', experiment: '' };
	await page.route(ENDPOINT, (route) => route.fulfill({ json: snapshot(report) }));
	await page.goto('/decks');
	await button(page, '동기화 멈춤, 동기화 상태').click();
	const panel = dialog(page);
	await expect(panel.getByText('허브가 원격 변경 검사를 마치지 못했습니다.')).toBeVisible();
	await expect(panel.getByText('다음 자동 동기화에서 다시 시도합니다.')).toBeVisible();
	report = { ...report, problem: 'validation', retry: 'manual' };
	await button(page, '지금 동기화').click();
	await expect(panel.getByText('원격 변경이 덱 검사 또는 빌드를 통과하지 못했습니다.')).toBeVisible();
	await expect(panel.getByText('문제를 해결한 뒤 동기화를 다시 시도하세요.')).toBeVisible();
});

test('이전 성공 뒤 저장, 전송 중 추가 저장, 조회 실패와 재접속을 머리줄에서 구별한다', async ({ page }) => {
	let state: object | null = snapshot();
	await page.route(ENDPOINT, (route) => state ? route.fulfill({ json: state }) : route.fulfill({ status: 503 }));
	await page.goto('/decks');
	const label = (text: string) => button(page, text + ', 동기화 상태');
	await expect(label('동기화됨')).toBeVisible();
	const read = async (next: object | null) => {
		state = next;
		const response = page.waitForResponse(ENDPOINT);
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await response;
	};
	for (const running of [false, true, false]) {
		await read({ ...snapshot(), sync: { ...snapshot().sync, pending: true, running, report: null } });
		await expect(label(running ? '보내는 중' : '전송 대기')).toBeVisible();
	}
	await read(snapshot());
	await expect(label('동기화됨')).toBeVisible();
	await read(null);
	await expect(label('동기화됨')).toHaveCount(0);
	await expect(label('확인 못함')).toBeVisible();
	await read(snapshot());
	await expect(label('동기화됨')).toBeVisible();
});

test.describe('휴대폰의 동기화 상태', () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
	test('상태가 바뀌어도 작업 공간 자리를 지키고 긴 덱과 남은 수를 창 안에 표시한다', async ({ page }) => {
		let report: object | null = READY;
		let pending = false;
		await page.route(ENDPOINT, (route) => route.fulfill({
			json: { ...snapshot(), sync: { ...snapshot(report).sync, pending } }
		}));
		await page.goto('/decks');
		await expect(button(page, '동기화됨, 동기화 상태')).toBeVisible();
		const menu = page.getByTestId('workspace-menu');
		const before = await menu.boundingBox();
		pending = true;
		report = null;
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		const trigger = button(page, '전송 대기, 동기화 상태');
		await expect(trigger).toBeInViewport({ ratio: 1 });
		expect(await trigger.evaluate((node) => parseFloat(getComputedStyle(node, '::after').minHeight))).toBeGreaterThanOrEqual(44);
		expect(await menu.boundingBox()).toEqual(before);
		const decks = ['book', 'article', 'notes'].map((deck, index) => ({
			deck, title: '긴제목'.repeat(30), slide: index + 1, rule: 'prop-field', by: null
		}));
		report = { ...STOPPED, stage: 'land', problem: 'validation', retry: 'manual', experiment: null, checks: { decks, more: 2 } };
		await trigger.click();
		const panel = dialog(page);
		await expect(panel.getByText(/외 2개 덱/)).toBeVisible();
		await expect(panel.getByText(/번 슬라이드/)).toHaveCount(3);
		await expect(panel.getByText(/마지막 편집/)).toHaveCount(0);
		await expect(panel.getByText(/원격에 보내지 않은/)).toBeVisible();
		expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
	});
});

test('라이브를 확인하지 못한 첫 조회에서도 쓰기 제한과 정리 기록을 함께 보여 준다', async ({ page }) => {
	const state = snapshot(null, { writeBlocked: true, entries: [] });
	await page.route(ENDPOINT, (route) => route.fulfill({ json: { ...state, sync: { ...state.sync, pending: null } } }));
	await page.goto('/decks');
	await button(page, '확인 못함, 동기화 상태').click();
	const panel = dialog(page);
	await expect(panel.getByText(/현재 라이브 저장과 실험 반영이 중지/)).toBeVisible();
	await expect(panel.getByText(/변경이 있는지 확인하지 못했습니다/)).toBeVisible();
	await expect(panel.getByRole('button', { name: '상태 다시 확인' })).toBeVisible();
	await panel.getByRole('tab', { name: '정리 기록' }).click();
	await expect(panel.getByText('아직 삭제한 항목이 없습니다.')).toBeVisible();
});
