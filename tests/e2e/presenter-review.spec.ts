import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { test, tag } from '../helpers/editor-save.ts';
import { axe } from '../helpers/hub-screen.ts';

test.describe.configure({ timeout: 100_000 });
const token = '0123456789abcdef0123456789abcdef';
const button = (view: Page, name: string) => view.getByRole('button', { name, exact: true });
const linked = (view: Page) => expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked');
const at = (view: Page, n: number) => expect(view.locator('.ph-presenter-stop[aria-current]')).toHaveAttribute('data-at', String(n));

async function open(stage: Page, url = '', position = 1) {
	await stage.goto(url + '/decks/demo/present#s=' + token + '&at=' + position);
	await stage.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await view.setViewportSize({ width: 1100, height: 760 });
	await at(view, position);
	await linked(view);
	return view;
}
async function memo(view: Page, text: string) {
	await view.keyboard.press('m');
	await view.keyboard.press('r');
	const input = view.getByRole('textbox', { name: '개인 메모' });
	await input.fill(text);
	await input.press('Control+Enter');
	await expect(input).toHaveCount(0);
}
async function review(view: Page) {
	await view.keyboard.press('o');
	await button(view, '표시한 장면만').click();
	await expect(view.locator('.ph-review')).toBeVisible();
}
async function accessible(view: Page) {
	const problems = (await axe(view)).filter((issue) => issue.impact === 'critical' || issue.impact === 'serious');
	expect(problems.map((issue) => [issue.id, ...issue.nodes.map((node) => node.target)])).toEqual([]);
}

/** 모아 보기에서 대상 전체가 보이고 하단 흐림과 겹치지 않는지 확인한다. */
async function aboveReviewFade(target: Locator, minGap = 0) {
	await expect(target).toBeInViewport({ ratio: 1 });
	await expect.poll(() => target.evaluate((item, gap) => {
		const detail = item.closest('.ph-review-detail');
		if (!detail) throw new Error('모아 보기의 스크롤 영역이 없습니다.');
		const after = getComputedStyle(detail, '::after');
		const fade = after.content === 'none' ? 0 : Number.parseFloat(after.height) || 0;
		return detail.getBoundingClientRect().bottom - item.getBoundingClientRect().bottom - Math.max(gap, fade);
	}, minGap)).toBeGreaterThanOrEqual(0);
}

test('같은 슬라이드의 각 장면과 반복 표시를 따로 살펴본다. 편집기는 새 탭, 다시 연습만 두 창을 옮긴다', async ({ page }) => {
	const view = await open(page);
	const size = await view.locator('.ph-presenter-notes-body').boundingBox();
	// 기본 창에서 다음 대사와 요청 단추를 함께 둬도 대본을 읽을 공간을 확보한다.
	expect(size?.width).toBeGreaterThanOrEqual(340);
	expect(size?.height).toBeGreaterThanOrEqual(240);
	await expect(view.locator('.desk-reel')).toBeVisible();
	await memo(view, '속도를 조금 늦추기');
	await memo(view, '마지막 문장을 나누기');
	await page.keyboard.press('ArrowRight');
	await at(view, 2);
	await view.keyboard.press('m');
	await review(view);
	const groups = view.locator('.ph-review-group');
	await expect(groups).toHaveCount(2);
	await expect(groups.first()).toHaveText(/장면 3.*표시 1개/);
	await expect(groups.last()).toHaveText(/장면 2.*표시 2개/);
	await view.keyboard.press('ArrowDown');
	await expect(groups.last()).toBeFocused();
	await expect(view.locator('.ph-review-entry')).toHaveCount(2);
	await expect(view.locator('.ph-review-records')).toContainText('1회차');
	await expect(view.locator('.ph-review-records')).toContainText('속도를 조금 늦추기');
	await expect(page).toHaveURL(/&at=2$/);
	await expect(view.locator('.ph-review-preview img')).toBeVisible({ timeout: 30_000 });
	await accessible(view);
	const [editor] = await Promise.all([view.waitForEvent('popup', { timeout: 10_000 }), button(view, '편집기 열기').click()]);
	await expect(editor).toHaveURL(/\/decks\/demo\/edit\?segment=board-rules&beat=1$/);
	expect(await editor.evaluate(() => !!window.opener)).toBe(false);
	await editor.close();
	await expect(page).toHaveURL(/&at=2$/);
	await button(view, '여기서 다시 연습').click();
	await at(view, 1);
	await expect(page).toHaveURL(/&at=1$/);
	await expect(button(view, '다음')).toBeFocused();
	await expect(view.locator('.ph-presenter-notes-body')).toBeVisible();
	expect(await view.locator('.ph-presenter-notes-body').boundingBox()).toEqual(size);
	await review(view);
	await view.keyboard.press('2');
	await view.keyboard.press('Enter');
	await at(view, 4);
	await expect(view.locator('.ph-overview')).toBeHidden();
});

test('휴대폰에서 시계와 소리, 청중 화면을 그대로 두고 초안을 취소한다. 끊기면 안내를 보고 돌아간다', async ({ page }) => {
	const view = await open(page, '', 7);
	await view.setViewportSize({ width: 390, height: 844 });
	const video = page.locator('.ph-stage:not([inert]) video').first();
	const media = () => video.evaluate((v: HTMLVideoElement) => [v.currentTime, v.muted, v.paused, v.volume, v.currentSrc]);
	const before = await media();
	await memo(view, '그림의 시작점');
	await review(view);
	await button(view, '수정 요청').click();
	await expect(view.locator('.ph-review-text')).toHaveText('그림의 시작점');
	await view.keyboard.press('Escape');
	await expect(button(view, '수정 요청')).toBeFocused();
	expect(await media()).toEqual(before);
	await expect(button(view, '재기 시작')).toBeVisible();
	await expect(page).toHaveURL(/&at=7$/);
	await accessible(view);
	await page.close();
	await expect(view.locator('.ph-presenter-status')).toContainText('끊겼습니다', { timeout: 15_000 });
	await expect(view.locator('.ph-presenter-status')).toBeInViewport({ ratio: 1 });
	await expect(button(view, '여기서 다시 연습')).toBeDisabled();
	await expect(button(view, '전체 보기 닫기')).toBeInViewport({ ratio: 1 });
	await button(view, '전체 보기 닫기').click();
	await expect(button(view, '발표 화면 다시 열기')).toBeVisible({ timeout: 10_000 });
});

test('휴대폰에서 다음 기록과 전송 단추가 보이고 노트 추가와 수정 요청의 제목 단계를 건너뛰지 않는다', async ({ page, site }) => {
	const view = await open(page, site.url, 0);
	const phone = { width: 390, height: 844 };
	const smallPhone = { width: 360, height: 740 };
	await view.setViewportSize(smallPhone);
	await review(view);
	await aboveReviewFade(view.locator('.ph-review[data-empty]').getByText('아직 표시한 장면이 없습니다.', { exact: false }));
	await view.keyboard.press('Escape');
	await expect(view.locator('.ph-overview')).toBeHidden();

	await view.setViewportSize(phone);
	await memo(view, '전환 뒤 첫 문장을 천천히 읽기');
	await memo(view, '첫 문장 뒤에 잠시 쉰다.');
	await review(view);
	await expect(view.locator('.ph-review-preview img')).toBeVisible({ timeout: 30_000 });
	const records = view.locator('.ph-review-entry');
	const confirmed = records.first().getByRole('button', { name: '다시 발표해 확인함' });
	const nextMeta = records.nth(1).locator('.ph-mark-meta').first();
	const nextMemo = records.nth(1).locator('.ph-mark-memo');
	await expect(nextMemo).toHaveText('전환 뒤 첫 문장을 천천히 읽기');
	/** 같은 두 메모가 캔버스 비율과 창 높이가 달라져도 하단 흐림 위에 놓인다. */
	const checkRecords = (ratio: string, size: { width: number; height: number }) =>
		test.step(`${ratio} 덱의 ${size.width}×${size.height} 목록`, async () => {
			await view.setViewportSize(size);
			for (const target of [confirmed, nextMeta, nextMemo]) await aboveReviewFade(target);
		});
	for (const size of [phone, smallPhone, { width: 360, height: 775 }, { width: 360, height: 780 }]) {
		await checkRecords('16:9', size);
	}
	/** 표시와 그림을 유지한 채 발표자 문서가 배치에 쓰는 캔버스 비율만 바꾼다. */
	const setCanvasHeight = (height: number) => view.locator('main.ph-presenter').evaluate((main, height) => {
		main.style.setProperty('--ph-canvas', `1280 / ${height}`);
		main.style.setProperty('--ph-ratio', String(1280 / height));
	}, height);
	await setCanvasHeight(800);
	try {
		for (const size of [smallPhone, { width: 390, height: 780 }]) await checkRecords('16:10', size);
	} finally {
		await setCanvasHeight(720);
	}
	for (const size of [phone, smallPhone]) {
		await view.setViewportSize(size);
		for (const [name, submit] of [['노트에 추가', '추가 저장'], ['수정 요청', '요청 보내기']]) {
			await test.step(`${size.width}×${size.height}에서 ${name}`, async () => {
				await records.first().getByRole('button', { name, exact: true }).click();
				const submitButton = button(view, submit);
				await expect(submitButton).toBeVisible();
				await aboveReviewFade(submitButton);
				if (name === '수정 요청') {
					const surface = button(view, '수정할 영역 표시');
					await expect(surface).toBeInViewport({ ratio: 1, timeout: 30_000 });
					await surface.click();
					const region = view.locator('.ph-review-region');
					await expect(region).toHaveText('①');
					await aboveReviewFade(region);
					await aboveReviewFade(view.getByText('선택한 영역 ①', { exact: true }));
					await aboveReviewFade(submitButton, 12);
				}
				if (size === phone) {
					const problems = (await axe(view)).filter((issue) => issue.id === 'heading-order');
					expect.soft(problems, name).toEqual([]);
				}
				await button(view, '취소').click();
			});
		}
	}
});

test('다른 창에서 넘겨도 고른 한 메모만 노트에 추가한다. 저장과 새로고침 뒤 남은 표시를 잇고 내용이 바뀌면 막는다', async ({ page, site, context }) => {
	const { sent } = await fakeRequests(context);
	const view = await open(page, site.url, 0);
	const first = '첫 문장 직후 잠시 기다린다.';
	const second = '개인 메모로만 둘 글';
	const request = '첫 화면의 글자를 키워 주세요.';
	const more = '첫째 줄을 천천히 읽는다.';
	await memo(view, first);
	await memo(view, second);
	await memo(view, request);
	await memo(view, more);
	await button(view, '노트 편집').click();
	const slide = view.getByRole('textbox', { name: '슬라이드 노트' });
	await slide.fill('편집 중인 초안');
	await button(view, '전체 보기').click();
	await button(view, '표시한 장면만').click();
	const row = view.locator('.ph-review-entry').filter({ hasText: first });
	await row.getByRole('button', { name: '노트에 추가' }).click();
	await expect(view.locator('.ph-review-notice')).toContainText('작성 중인 노트');
	await view.keyboard.press('Escape');
	await expect(slide).toHaveValue('편집 중인 초안');
	await button(view, '취소').click();
	await review(view);
	await row.getByRole('button', { name: '노트에 추가' }).click();
	const expected = site.original.segments[0].notes + '\n\n' + first;
	expect(await view.locator('.ph-review-text').textContent()).toBe(expected);
	await accessible(view);
	await button(view, '취소').click();
	await site.check(site.original);
	await row.getByRole('button', { name: '노트에 추가' }).click();
	await page.keyboard.press('ArrowRight');
	await at(view, 1);
	const [response] = await Promise.all([
		view.waitForResponse((r) => r.request().method() === 'PUT', { timeout: 40_000 }),
		button(view, '추가 저장').dblclick()
	]);
	expect(response.status()).toBe(204);
	expect(response.request().headers()['if-match']).toBe(tag(site.original));
	await expect(row).toContainText('노트에 추가함', { timeout: 20_000 });
	await expect(row.getByRole('button', { name: /수정 요청|노트에 추가/ })).toHaveCount(0);
	const asked = view.locator('.ph-review-entry').filter({ hasText: request });
	await asked.getByRole('button', { name: '수정 요청' }).click();
	await button(view, '요청 보내기').click();
	await expect(asked).toContainText('접수됨', { timeout: 15_000 });
	expect(sent).toEqual([{ deck: 'demo', target: { segment: 'board-rules' }, text: request }]);
	await view.keyboard.press('Escape');
	await expect(view.locator('.ph-presenter-notes-body')).toContainText(first);
	await expect(view.locator('.ph-presenter-notes-body')).not.toContainText(second);
	const written = structuredClone(site.original);
	written.segments[0].notes = expected;
	await site.check(written, 'setNotes');
	// 새 문서가 발표 화면과 먼저 연결돼도 원문 쓰기를 확인하기 전에는 노트 추가만 기다린다.
	const permission = Promise.withResolvers<void>();
	await view.route(site.url + '/api/decks/demo', async (route) => {
		if (route.request().method() === 'HEAD') await permission.promise;
		await route.continue();
	}, { times: 1 });
	const another = view.locator('.ph-review-entry').filter({ hasText: more });
	const append = another.getByRole('button', { name: '노트에 추가' });
	try {
		await view.reload();
		await linked(view);
		await review(view);
		await expect(append).toBeDisabled();
		await expect(another.getByRole('button', { name: '수정 요청' })).toBeEnabled();
	} finally { permission.resolve(); }
	await expect(row).toContainText('노트에 추가함');
	await expect(asked).toContainText('접수됨');
	await expect(view.locator('.ph-review-notice')).not.toContainText('다른 판');
	await expect(row.getByRole('button', { name: /수정 요청|노트에 추가/ })).toHaveCount(0);
	await expect(append).toBeEnabled();
	await append.click();
	expect(await view.locator('.ph-review-text').textContent()).toBe(expected + '\n\n' + more);
	const [again] = await Promise.all([
		view.waitForResponse((r) => r.request().method() === 'PUT', { timeout: 40_000 }),
		button(view, '추가 저장').click()
	]);
	expect(again.status()).toBe(204);
	expect(again.request().headers()['if-match']).toBe(tag(written));
	await expect(another).toContainText('노트에 추가함', { timeout: 20_000 });
	written.segments[0].notes += '\n\n' + more;
	await site.check(written, 'setNotes', 'setNotes');
	await button(view, '여기서 다시 연습').click();
	await at(view, 0);
	await expect(page).toHaveURL(/&at=0$/);
	const changed = { ...written, title: '다른 창에서 바꾼 제목' };
	const outside = await page.request.put(site.url + '/api/decks/demo', {
		headers: { origin: site.url, 'if-match': tag(written), 'x-deck-operations': 'setDeck' }, data: changed
	});
	expect(outside.status()).toBe(204);
	await expect(view.locator('.ph-presenter-status')).toContainText('덱이 바뀌었습니다', { timeout: 20_000 });
	await view.close();
	await page.goto('about:blank');
	const reopened = await open(page, site.url, 0);
	await review(reopened);
	await expect(reopened.locator('.ph-review-notice')).toContainText('다른 판');
	await expect(reopened.getByRole('button', { name: /편집기 열기|여기서 다시 연습|수정 요청|노트에 추가/ })).toHaveCount(0);
	await site.check(changed, 'setNotes', 'setNotes', 'setDeck');
});

// 허브의 요청 생성 API까지 나가지 않는다. 처리와 답을 개별 요청을 열 때만 흉내 낸다.
async function fakeRequests(context: BrowserContext, lose = false) {
	const id = 'a44e2488-55dd-4a2a-a809-64afbe6a0517';
	const sent: { text: string; target: unknown }[] = [];
	const reads: string[] = [];
	const etag = '"' + 'f'.repeat(64) + '"';
	await context.route('**/api/requests**', async (route) => {
		const request = route.request();
		const create = request.method() === 'POST';
		if (create) sent.push(request.postDataJSON());
		else reads.push(request.url());
		if (lose || (!create && !request.url().endsWith('/decks/demo/' + id))) return route.abort();
		const { target, text } = sent[0];
		const json = { id, at: '2026-12-29T00:00:00.000Z', target, text, ...(create ? { status: 'open' } : { status: 'done', reply: '위치를 옮겼습니다.' }) };
		await route.fulfill({ status: create ? 201 : 200, headers: { etag }, json });
	});
	return { sent, reads };
}

test('번호 영역과 선택한 메모만 확인 후 한 번 보낸다. 답변과 발표자 확인은 별도로 기억한다', async ({ page, site, context }) => {
	const { sent, reads } = await fakeRequests(context);
	const view = await open(page, site.url);
	const text = '이 부분의 숫자를 키워 주세요.';
	await memo(view, '개인 메모로만 남길 글');
	await memo(view, text);
	await review(view);
	await view.locator('.ph-review-entry').filter({ hasText: text }).getByRole('button', { name: '수정 요청' }).click();
	await expect(view.locator('.ph-review-body')).not.toContainText('개인 메모로만');
	await expect(view.locator('.ph-review-body')).toContainText('슬라이드 1 · 장면 2');
	const surface = button(view, '수정할 영역 표시');
	await expect(surface).toBeVisible({ timeout: 30_000 });
	await surface.click();
	await expect(view.locator('.ph-review-region')).toHaveText('①');
	await button(view, '마지막 영역 취소').click();
	await surface.press('ArrowRight');
	await surface.press('Enter');
	await expect(view.locator('.ph-review-region')).toHaveText('①');
	await expect(page).toHaveURL(/&at=1$/);
	await accessible(view);
	expect(sent).toEqual([]);
	await button(view, '요청 보내기').dblclick();
	const row = view.locator('.ph-review-entry').filter({ hasText: text });
	await expect(row).toContainText('접수됨', { timeout: 15_000 });
	expect(sent).toEqual([{ deck: 'demo', picture: expect.stringMatching(/^[0-9a-f]{64}$/), target: { segment: 'board-rules', beat: 0.2,
		marks: [{ n: 1, region: { x: 640, y: 340, w: 40, h: 40 } }] }, text }]);
	expect(reads).toHaveLength(0);
	await view.reload();
	await linked(view);
	await review(view);
	await expect(row).toContainText('접수됨');
	expect(reads).toHaveLength(0);
	await row.getByRole('button', { name: '답변 확인' }).click();
	await expect(row).toContainText('답변 완료');
	await expect(row).toContainText('위치를 옮겼습니다.');
	const confirmed = row.getByRole('button', { name: /다시 발표해 확인함/ });
	await expect(confirmed).toHaveAttribute('aria-pressed', 'false');
	await confirmed.click();
	await view.reload();
	await linked(view);
	await review(view);
	await expect(confirmed).toHaveAttribute('aria-pressed', 'true');
	await expect(row).toContainText('답변 완료');
	await expect(row.getByRole('button', { name: /수정 요청|노트에 추가/ })).toHaveCount(0);
	expect(reads).toHaveLength(1);
	await site.check(site.original);
});

test('두 탭에서 노트와 요청을 동시에 확정하고 요청 응답을 잃어도 한 번만 쓴다', async ({ page, site, context }) => {
	const { sent } = await fakeRequests(context, true);
	const one = await open(page, site.url);
	await memo(one, '확인할 숫자');
	const two = await context.newPage();
	await two.goto(one.url());
	await linked(two);
	await expect(button(two, '노트 편집')).toBeVisible();
	await Promise.all([review(one), review(two)]);
	await button(one, '수정 요청').click();
	await button(two, '노트에 추가').click();
	await expect(button(two, '추가 저장')).toBeEnabled();
	const hold = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	await one.route('**/api/decks/demo', async (route) => {
		started.resolve();
		await hold.promise;
		await route.continue();
	}, { times: 1 });
	try {
		await button(one, '요청 보내기').click();
		await started.promise;
		await button(two, '추가 저장').click();
	} finally { hold.resolve(); }
	for (const view of [one, two]) {
		await expect(view.locator('.ph-review-entry')).toContainText('결과를 받지 못했습니다');
		await view.reload();
		await linked(view);
		await review(view);
		await expect(view.getByRole('button', { name: /수정 요청|노트에 추가/ })).toHaveCount(0);
	}
	expect(sent).toHaveLength(1);
	await site.check(site.original);
});

async function experiment(page: Page, url: string) {
	await page.goto(url + '/decks');
	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '새 실험', exact: true }).click();
	await page.getByRole('textbox', { name: '실험 이름' }).fill('review');
	await button(page, '실험 만들기').click();
	const base = url + '/w/review';
	await expect(page).toHaveURL(base + '/decks', { timeout: 45_000 });
	return base;
}

test('실험에서 노트를 저장한 뒤 같은 장면을 연다. 파일 편집으로 인계하면 덱에 쓰지 않고 그 실험에 요청을 남긴다', async ({ page, site }) => {
	const base = await experiment(page, site.url);
	const view = await open(page, base);
	const note = '두 번째 장면에서 잠시 멈춘다.';
	await memo(view, note);
	await button(view, '노트 편집').click();
	const original = '첫 숫자를 읽는다.';
	await view.getByRole('textbox', { name: '2번째 장면 노트' }).fill(original);
	await button(view, '저장').click();
	await expect(view.locator('.ph-presenter-beat-note')).toHaveText(original, { timeout: 30_000 });
	await expect(button(view, '노트 편집')).toBeVisible();
	await review(view);
	await button(view, '노트에 추가').click();
	expect(await view.locator('.ph-review-text').textContent()).toBe(original + '\n\n' + note);
	await button(view, '추가 저장').click();
	await expect(view.locator('.ph-review-entry')).toContainText('노트에 추가함', { timeout: 30_000 });
	const [editor] = await Promise.all([view.waitForEvent('popup', { timeout: 10_000 }), button(view, '편집기 열기').click()]);
	await expect(editor).toHaveURL(base + '/decks/demo/edit?segment=board-rules&beat=1');
	await editor.close();

	const api = site.url + '/api/experiments';
	const current = await page.request.get(api + '?name=review');
	expect(current.status()).toBe(200);
	const handoff = await page.request.post(api, {
		headers: { origin: site.url, 'if-match': current.headers().etag }, data: { action: 'give', name: 'review' }
	});
	expect(handoff.status()).toBe(200);
	const source = site.url + '/api/w/review/decks/demo';
	const read = await page.request.get(source);
	expect(read.headers()).toMatchObject({ 'x-deck-writable': '0', 'x-deck-owner': 'files' });
	const writes: string[] = [];
	view.on('request', (r) => { if (['POST', 'PUT'].includes(r.method())) writes.push(r.url()); });
	const [permission] = await Promise.all([
		view.waitForResponse((r) => r.url() === source && r.request().method() === 'HEAD'),
		view.reload()
	]);
	expect(permission.headers()).toMatchObject({ 'x-deck-writable': '0', 'x-deck-owner': 'files' });
	await linked(view);
	await expect(button(view, '노트 편집')).toHaveCount(0);
	const text = '이 숫자를 키워 주세요.';
	await memo(view, text);
	await review(view);
	await expect(view.locator('.ph-review-entry').filter({ hasText: note })).toContainText('노트에 추가함');
	await expect(button(view, '노트에 추가')).toBeDisabled();
	await expect(button(view, '수정 요청')).toBeEnabled();
	await expect(button(view, '추가 저장')).toHaveCount(0);
	await button(view, '수정 요청').click();
	const requests = site.url + '/api/w/review/requests';
	const [sent] = await Promise.all([
		view.waitForResponse((r) => r.request().method() === 'POST' && r.url() === requests, { timeout: 30_000 }),
		button(view, '요청 보내기').click()
	]);
	expect(sent.status()).toBe(201);
	const saved = await sent.json();
	expect(saved).toMatchObject({ text, target: { segment: 'board-rules', beat: 0.2 }, status: 'open' });
	const row = view.locator('.ph-review-entry').filter({ hasText: text });
	await expect(row).toContainText('접수됨');
	const [checked] = await Promise.all([
		view.waitForResponse(requests + '/decks/demo/' + saved.id),
		row.getByRole('button', { name: '답변 확인' }).click()
	]);
	expect(checked.status()).toBe(200);
	await expect(row).toContainText('접수됨');
	expect(writes).toEqual([requests]);
	expect((await page.request.get(source)).headers().etag).toBe(read.headers().etag);
	await site.check(site.original);
});

test('실험의 장면만 열고 메모 편집에서 복귀한다. 서명이 바뀌면 다시 연습과 쓰기를 모두 막는다', async ({ page, site, context }) => {
	const base = await experiment(page, site.url);
	const view = await open(page, base);
	await view.keyboard.press('m');
	await review(view);
	await button(view, '메모 추가').click();
	await view.getByRole('textbox', { name: '개인 메모' }).fill('첫째 장면의 다음 장면');
	await button(view, '저장').click();
	await expect(button(view, '메모 편집')).toBeFocused();
	// 판을 확인하는 동안 저장소에서 같은 표시를 다시 읽어도 장면 선택이 사라지지 않는다.
	await view.route('**/w/review/decks/demo/stops?*', async (route) => {
		await view.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
		await route.continue();
	}, { times: 1 });
	const [editor] = await Promise.all([view.waitForEvent('popup', { timeout: 10_000 }), button(view, '편집기 열기').click()]);
	await expect(editor).toHaveURL(base + '/decks/demo/edit?segment=board-rules&beat=1');
	await editor.close();
	const writes: string[] = [];
	await context.route('**/api/w/review/**', async (route) => {
		if (['GET', 'HEAD'].includes(route.request().method())) return route.continue();
		writes.push(route.request().url());
		await route.abort();
	});
	await view.route('**/w/review/decks/demo/presenter', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, headers: { ...response.headers(), 'x-presenter-screen': '1'.repeat(64) } });
	});
	await page.keyboard.press('ArrowRight');
	await at(view, 2);
	await button(view, '여기서 다시 연습').click();
	await expect(view.locator('.ph-review-notice')).toContainText('확인할 수 없습니다');
	await expect(page).toHaveURL(/&at=2$/);
	await button(view, '수정 요청').click();
	const surface = button(view, '수정할 영역 표시');
	await expect(surface).toBeVisible({ timeout: 30_000 });
	await surface.click();
	const changed = '발표 화면과 발표자 보기를 다시 열고 장면을 새로 표시하세요.';
	await expect(view.locator('.ph-review-body')).toContainText(changed, { timeout: 15_000 });
	await expect(view.locator('#ph-review-pin-help')).toBeHidden();
	await expect(view.locator('.ph-review-body [aria-live]')).not.toContainText('끌어 영역');
	await expect(view.locator('.ph-review-body')).toContainText('이 메모는 기록에 남습니다.');
	await expect(surface).toBeDisabled();
	await expect(button(view, '요청 보내기')).toBeDisabled();
	await expect(button(view, '취소')).toBeFocused();
	await view.keyboard.press('Escape');
	await expect(button(view, '수정 요청')).toBeFocused();
	await button(view, '수정 요청').click();
	// 그림을 누르지 않고 보내도 전송 직전에 같은 판 검사를 거친다.
	await button(view, '요청 보내기').click();
	await expect(view.locator('.ph-review-result')).toContainText(changed);
	await button(view, '노트에 추가').click();
	await expect(view.locator('.ph-review-text')).toHaveText('첫째 장면의 다음 장면');
	await button(view, '추가 저장').click();
	await expect(view.locator('.ph-review-result')).toContainText('현재 판');
	expect(writes).toEqual([]);
	await site.check(site.original);
});
