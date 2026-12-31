/** 실제 발표 창, 발표자 보기, 저장 API, 독립된 예제 Git을 함께 대조한다. */
import { expect, type Page, type Response } from '@playwright/test';
import { putDeck } from '../helpers/decks.ts';
import { source, tag, test } from '../helpers/editor-save.ts';

test.describe.configure({ timeout: 150_000 });

const token = '0123456789abcdef0123456789abcdef';
const api = '/api/decks/demo';
const saved = { timeout: 60_000 };
const button = (view: Page, name: string) => view.getByRole('button', { name, exact: true });
const slide = (view: Page) => view.getByRole('textbox', { name: '슬라이드 노트' });
const beat = (view: Page) => view.getByRole('textbox', { name: '2번째 장면 노트' });
const linked = (view: Page) => expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', { timeout: 10_000 });

async function open(stage: Page, base: string, query = '', at = 1) {
	await stage.goto(base + '/decks/demo/present' + query + '#s=' + token + '&at=' + at);
	await stage.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await linked(view);
	return view;
}

/** 저장 전에 청한 그림은 저장한 뒤에 409 로 늦게 올 수 있다. 화면이 새 비교값으로 다시 받은 답을 본다 */
const picture = (response: Response) => response.url().includes('/thumbnails/') && response.status() !== 409;

async function overviewImage(view: Page) {
	const [response] = await Promise.all([view.waitForResponse(picture, saved), view.keyboard.press('o')]);
	expect(response.status()).toBe(200);
	await expect(view.locator('.ph-overview img').first()).toBeVisible(saved);
	await view.keyboard.press('Escape');
}

test('목록을 받기 전 전체 보기를 열고 발표 화면을 다시 열어 한 번 더 저장해도 중간 판과 이어진다', async ({ page, site }) => {
	const view = await open(page, site.url);
	await view.route('**/decks.json', (route) => route.abort());
	const release = Promise.withResolvers<void>();
	const checking = Promise.withResolvers<void>();
	await view.route('**/decks/demo/presenter', async (route) => {
		checking.resolve();
		await release.promise;
		await route.continue();
	}, { times: 1 });
	await button(view, '노트 편집').click();
	await slide(view).fill('첫 저장');
	await button(view, '저장').click();
	await checking.promise;
	const image = overviewImage(view);
	try {
		await expect(view.locator('.ph-overview')).toBeVisible();
	} finally {
		release.resolve();
	}
	await image;
	await expect(view.locator('.ph-presenter-note')).toHaveText('첫 저장');
	await expect(view.locator('.ph-presenter-frame[data-state=shown]')).toHaveCount(2);
	await page.close();
	const [stage] = await Promise.all([view.waitForEvent('popup'), button(view, '발표 화면 다시 열기').click()]);
	await linked(view);
	await expect(view).not.toHaveURL(new RegExp(token + '$'));
	await button(view, '노트 편집').click();
	await slide(view).fill('두 번째 저장');
	await button(view, '저장').click();
	await expect(view.locator('.ph-presenter-note')).toHaveText('두 번째 저장', saved);
	await expect(view.getByRole('status')).toBeEmpty();
	await view.reload();
	await linked(view);
	await expect(view.locator('.ph-presenter-note')).toHaveText('두 번째 저장');
	await view.keyboard.press('ArrowRight');
	await expect(stage).toHaveURL(/&at=2$/);
	const written = structuredClone(site.original);
	written.segments[0].notes = '두 번째 저장';
	await site.check(written, 'setNotes', 'setNotes');
});

test('다른 창에서 덱을 바꾸면 새 노트 편집만 막고 같은 판의 발표는 계속한다', async ({ page, site }) => {
	const view = await open(page, site.url);
	await expect(button(view, '노트 편집')).toBeVisible();
	const changed = { ...site.original, title: '다른 창의 제목' };
	const response = await page.request.put(site.url + api, {
		headers: { origin: site.url, 'if-match': tag(site.original), 'x-deck-operations': 'setDeck' },
		data: changed
	});
	expect(response.status()).toBe(204);
	await expect(view.getByRole('status')).toContainText('덱이 바뀌었습니다', saved);
	await expect(button(view, '노트 편집')).toHaveCount(0);
	await view.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/&at=2$/);
	await expect(button(view, '노트 편집')).toHaveCount(0);
	await site.check(changed, 'setDeck');
});

test('새로 띄운 발표 화면을 자동으로 찾은 뒤 노트를 저장하면 새 세션으로 다시 이어진다', async ({ context, page, site }) => {
	const view = await open(page, site.url);
	const before = new URL(view.url()).hash;
	await page.close();
	const stage = await context.newPage();
	await stage.goto(site.url + '/decks/demo/present');
	await stage.evaluate(() => window.__deck.ready());
	await view.waitForURL((url) => url.hash !== before, { timeout: 20_000 });
	await linked(view);
	await button(view, '노트 편집').click();
	await slide(view).fill('다시 만난 화면');
	await button(view, '저장').click();
	await expect(view.locator('.ph-presenter-note')).toHaveText('다시 만난 화면', saved);
	await view.reload();
	await linked(view);
	await expect(view.locator('.ph-presenter-note')).toHaveText('다시 만난 화면');
	await expect(button(view, '다음')).toBeEnabled();
});

test('대본과 별도로 남긴 메모는 원래 구간을 지운 뒤 그 번호를 차지한 장면에 붙지 않는다', async ({ page, site }) => {
	const view = await open(page, site.url);
	await view.setViewportSize({ width: 1440, height: 900 });
	await button(view, '노트 편집').click();
	await beat(view).fill('대본 ');
	await beat(view).press('End');
	await view.keyboard.type('mr');
	await expect(beat(view)).toHaveValue('대본 mr');
	await expect(button(view, '기록 0개')).toBeVisible();
	await button(view, '취소').click();
	const thumbnails = view.getByRole('navigation', { name: '슬라이드별 이동' });
	const third = thumbnails.getByRole('button', { name: /^3 / });
	await third.click();
	await expect(page).toHaveURL(/&at=5$/);
	await expect(third).toHaveAttribute('aria-current', 'page');
	await view.keyboard.press('r');
	const memo = view.getByRole('textbox', { name: '개인 메모' });
	await memo.fill('숫자를 천천히 읽기');
	await button(view, '저장').click();
	await expect(button(view, '기록 1개')).toBeVisible();
	await site.check(site.original);

	const segments = site.original.segments.filter((s) => s.id !== 'rule-30');
	await putDeck(site.root, 'demo', source({ ...site.original, segments }));
	await expect(view.getByRole('status').filter({ hasText: '다시 열면' })).toBeVisible();
	await view.close();
	await page.goto('about:blank');
	const next = await open(page, site.url);
	await next.setViewportSize({ width: 1440, height: 900 });
	const nextThumbnails = next.getByRole('navigation', { name: '슬라이드별 이동' });
	await expect(nextThumbnails.getByRole('button', { name: /^3 / })).toBeVisible();
	await expect(nextThumbnails.locator('[data-marked]')).toHaveCount(0);
	await button(next, '기록 1개').click();
	const record = next.getByRole('dialog');
	await expect(record).toContainText('다른 판 · 슬라이드 3 · 장면 1');
	await expect(record).toContainText('rule-30');
	await expect(record).toContainText('숫자를 천천히 읽기');
});

test('발표를 이은 채 장면과 슬라이드 노트를 저장하고 두 창을 차례로 갱신해 지운다', async ({ page, site }) => {
	const view = await open(page, site.url);
	const panel = view.locator('.ph-presenter-notes-body');
	// 한 번 열어 만들어 둔 칸도 노트를 저장한 뒤에는 새 글로 읽힌다.
	await view.keyboard.press('o');
	await expect(view.locator('.ph-overview')).toBeVisible();
	await view.keyboard.press('Escape');
	await view.setViewportSize({ width: 390, height: 844 });
	await button(view, '노트 편집').click();
	await expect(beat(view)).toBeFocused();
	await expect(button(view, '저장')).toBeInViewport({ ratio: 1 });
	await expect(slide(view)).toBeInViewport({ ratio: 0.99 });
	await beat(view).fill('두 번째 장면');
	await slide(view).fill('설명');
	await slide(view).press('Enter');
	await view.keyboard.type('o b w 1.-+');
	await slide(view).press('ArrowLeft');
	await slide(view).press('PageDown');
	const common = '설명\no b w 1.-+';
	await expect(slide(view)).toHaveValue(common);
	await expect(page).toHaveURL(/&at=1$/);
	await page.bringToFront();
	await page.keyboard.press('p');
	await expect(view.context().pages()).toHaveLength(2);
	await expect(slide(view)).toHaveValue(common);
	await view.setViewportSize({ width: 1100, height: 760 });
	await expect(button(view, '저장')).toBeInViewport({ ratio: 1 });

	const [response] = await Promise.all([
		view.waitForResponse((r) => r.url().endsWith(api) && r.request().method() === 'PUT', saved),
		slide(view).press('Control+Enter')
	]);
	expect(response.status()).toBe(204);
	expect(response.request().headers()['if-match']).toBe(tag(site.original));
	const written = structuredClone(site.original);
	written.segments[0].notes = common;
	written.segments[0].beats[0].notes = '두 번째 장면';
	await site.check(written, 'setNotes');
	await expect(panel.locator('.ph-presenter-beat-note')).toHaveText('두 번째 장면');
	await expect(panel.locator('.ph-presenter-note')).toHaveText(common);
	await view.keyboard.press('o');
	await expect(view.locator('.ph-overview-tile[data-at="1"]')).toHaveAccessibleName(/두 번째 장면/);
	await expect(view.locator('.ph-overview-tile[data-at="0"] .ph-overview-note')).toHaveText('설명');
	await view.keyboard.press('Escape');
	await view.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/&at=2$/);
	await expect(panel).toHaveText(common);
	await expect(view.getByRole('status')).toBeEmpty();
	// 발표자 창을 먼저 다시 열면 발표 창에는 저장 전 판이 남아 있다.
	await view.reload();
	await linked(view);
	await view.keyboard.press('ArrowLeft');
	await expect(page).toHaveURL(/&at=1$/);
	await expect(panel.locator('.ph-presenter-beat-note')).toHaveText('두 번째 장면');
	await button(view, '노트 편집').click();
	await beat(view).fill('');
	await slide(view).fill('');
	await button(view, '저장').click();
	await expect(panel).toHaveText('이 장면에는 노트가 없습니다', saved);
	delete written.segments[0].notes;
	delete written.segments[0].beats[0].notes;
	await site.check(written, 'setNotes', 'setNotes');
	// 이번에는 발표 창을 먼저 다시 연다.
	await page.reload();
	await page.evaluate(() => window.__deck.ready());
	await linked(view);
	await expect(view.getByRole('status')).toBeEmpty();
	await view.keyboard.press('Home');
	await expect(page).toHaveURL(/&at=0$/);
	await button(view, '노트 편집').click();
	await expect(view.locator('.ph-note-field')).toHaveCount(1);
	await slide(view).fill('입력 도중');
	await button(view, '취소').click();
	await expect(panel).toHaveText('이 장면에는 노트가 없습니다');
	await site.check(written, 'setNotes', 'setNotes');
});

test('실패한 노트는 남기고 발표 도중 다른 장으로 넘어가도 고치기 시작한 장에만 저장한다', async ({ page, site }) => {
	const view = await open(page, site.url);
	await button(view, '노트 편집').click();
	await beat(view).fill('원래 자리');
	await view.route('**' + api, (route) => route.request().method() === 'PUT' ? route.abort() : route.continue());
	await button(view, '저장').click();
	await expect(view.getByRole('alert')).toContainText('저장을 확인하지 못했습니다');
	await view.unrouteAll();
	await page.keyboard.press('End');
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('4');
	await expect(view.locator('#ph-presenter-notes-label')).toHaveText('슬라이드 1 노트');
	await expect(beat(view)).toHaveValue('원래 자리');
	await button(view, '저장').click();
	await expect(button(view, '노트 편집')).toBeVisible(saved);
	const written = structuredClone(site.original);
	written.segments[0].beats[0].notes = '원래 자리';
	await site.check(written, 'setNotes');

	await button(view, '노트 편집').click();
	await slide(view).fill('충돌 뒤에도 남긴다');
	// 원문을 읽은 바로 뒤에 외부 저장이 먼저 도착한다.
	await view.route('**' + api, async (route) => {
		if (route.request().method() === 'PUT') {
			const competing = { ...written, title: '다른 창의 수정' };
			const response = await view.request.put(site.url + api, {
				headers: { origin: site.url, 'if-match': tag(written), 'x-deck-operations': 'setDeck' },
				data: competing
			});
			expect(response.status()).toBe(204);
		}
		await route.continue();
	});
	await button(view, '저장').click();
	await expect(view.getByRole('alert')).toContainText('다른 곳에서 덱을 저장했습니다', saved);
	await expect(slide(view)).toHaveValue('충돌 뒤에도 남긴다');
	await site.check({ ...written, title: '다른 창의 수정' }, 'setNotes', 'setDeck');
	await button(view, '취소').click();
	await expect(view.getByRole('status')).toContainText('덱이 바뀌었습니다');
	await expect(button(view, '노트 편집')).toHaveCount(0);
	await view.reload();
	await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'stale');
	await expect(button(view, '노트 편집')).toHaveCount(0);
});

test('기본 예제 허브의 읽기 전용 덱에는 편집 단추를 보이지 않는다', async ({ page }) => {
	const view = await open(page, '');
	await expect(button(view, '노트 편집')).toHaveCount(0);
	await view.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/&at=2$/);
});

test('발표 사본과 원문이 일치하는 순간부터 노트를 저장하고 P로 다시 열어 읽는다', async ({ page, site }) => {
	const endpoint = site.url + api;
	const headers = { origin: site.url, 'if-match': tag(site.original), 'x-deck-operations': 'setDeck' };
	const deck = { ...site.original, title: '저장하기 전의 발표' };
	const response = await page.request.post(endpoint + '/present', { headers, data: deck });
	expect(response.status()).toBe(201);
	const { copy } = await response.json();
	const view = await open(page, site.url, '?copy=' + copy);
	await expect(button(view, '노트 편집')).toHaveCount(0);
	expect((await page.request.put(endpoint, { headers, data: deck })).status()).toBe(204);
	await expect(button(view, '노트 편집')).toBeVisible(saved);
	await button(view, '노트 편집').click();
	await beat(view).fill('사본에서 고친 노트');
	await button(view, '저장').click();
	await expect(view.locator('.ph-presenter-beat-note')).toHaveText('사본에서 고친 노트', saved);
	await expect(view).not.toHaveURL(/copy=/);
	await view.close();
	const [again] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(again.locator('.ph-presenter-beat-note')).toHaveText('사본에서 고친 노트');
	await linked(again);
});

test('허브가 관리하는 실험에서 저장하면 실험 원문만 바뀐다', async ({ page, site }) => {
	await page.goto(site.url + '/decks');
	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '새 실험', exact: true }).click();
	await page.getByRole('textbox', { name: '실험 이름' }).fill('script');
	await button(page, '실험 만들기').click();
	const base = site.url + '/w/script';
	await expect(page).toHaveURL(base + '/decks', saved);
	const endpoint = site.url + '/api/w/script/decks/demo';
	const headers = { origin: site.url, 'if-match': tag(site.original), 'x-deck-operations': 'setDeck' };
	const deck = { ...site.original, title: '실험에서 연 발표 사본' };
	const response = await page.request.post(endpoint + '/present', { headers, data: deck });
	expect(response.status()).toBe(201);
	const { copy } = await response.json();
	const view = await open(page, base, '?copy=' + copy);
	await expect(button(view, '노트 편집')).toHaveCount(0);
	expect((await page.request.put(endpoint, { headers, data: deck })).status()).toBe(204);
	await expect(button(view, '노트 편집')).toBeVisible(saved);
	await button(view, '노트 편집').click();
	await slide(view).fill('실험에 남기는 글');
	await button(view, '저장').click();
	await expect(view.locator('.ph-presenter-note')).toHaveText('실험에 남기는 글', saved);
	await view.close();
	const [again] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(again.locator('.ph-presenter-note')).toHaveText('실험에 남기는 글');
	await linked(again);
	await button(again, '노트 편집').click();
	await slide(again).fill('실험의 새 글');
	await button(again, '저장').click();
	await expect(again.locator('.ph-presenter-note')).toHaveText('실험의 새 글', saved);
	await expect(again).not.toHaveURL(/copy=/);
	await overviewImage(again);
	await again.reload();
	await expect(again.locator('.ph-presenter-note')).toHaveText('실험의 새 글');
	await again.close();
	const [latest] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(latest.locator('.ph-presenter-note')).toHaveText('실험의 새 글');
	await linked(latest);
	await site.check(site.original);
});

test.describe('제외한 덱의 자동 굽기', () => {
	test.use({ bake: true, viewport: { width: 1440, height: 900 } });
	test.setTimeout(240_000);
	test('발표에서 제외한 둘째 장을 건너뛴 뒤 고친 노트와 요청은 원본 셋째 장에 붙는다', async ({ page, site }) => {
		const changed = structuredClone(site.original);
		const [board, first, last] = changed.segments;
		board.beats[0].notes = '두 번째 장면의 노트';
		changed.segments = [first, board, last];
		const response = await page.request.put(site.url + api, {
			headers: { origin: site.url, 'if-match': tag(site.original), 'x-deck-operations': 'setDeck' },
			data: changed
		});
		expect(response.status(), await response.text()).toBe(204);
		const editor = await page.context().newPage();
		await editor.goto(site.url + '/decks/demo/edit');
		const row = editor.locator('[data-segment-id="' + board.id + '"]');
		await expect(row).toBeVisible(saved);
		const menu = editor.locator('[data-group="' + board.id + '"] .more');
		await menu.click();
		await editor.getByRole('menuitem', { name: '발표·내보내기에서 제외' }).click();
		await expect(row).toHaveAccessibleName(/제외/);
		await expect(editor.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', board.id, saved);
		await expect(editor.locator('[data-save-status]')).toHaveText('저장됨', saved);
		board.skip = true;
		expect(await (await page.request.get(site.url + api)).json()).toEqual(changed);
		await button(editor, '슬라이드 쇼 · 여기부터 (새 탭)').click();
		const prep = editor.locator('[data-present-setup]');
		await expect(prep).toContainText('발표 2장 · 1장 제외', saved);
		await expect(prep).toContainText('다음 슬라이드 「' + last.props.title + '」');
		const [stage] = await Promise.all([editor.waitForEvent('popup'), button(editor, '저장본으로 발표').click()]);
		await stage.waitForFunction(() => !!window.__deck);
		await stage.evaluate(() => window.__deck.ready());
		const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
		await linked(view);
		await expect(view.locator('.ph-presenter-place-now')).toHaveText('2');
		await expect(view.locator('.ph-presenter-note')).toHaveText(last.notes ?? '');
		await stage.keyboard.press('ArrowLeft');
		await expect(view.locator('.ph-presenter-place-now')).toHaveText('1');
		await view.keyboard.press('ArrowRight');
		await expect(view.locator('.ph-presenter-place-now')).toHaveText('2');
		await expect(stage).toHaveURL(new RegExp('&at=' + (2 + first.beats.length + board.beats.length) + '$'));
		await expect.poll(async () => (await page.request.get(site.url + '/decks/demo/offline')).status(), saved).toBe(200);
		const html = await (await page.request.get(site.url + '/decks/demo/offline')).text();
		const data = /<script type="application\/json" id="ph-data">(.*?)<\/script>/s.exec(html)?.[1];
		expect(JSON.parse(data ?? '{}').data.deck.segments.map(({ id }: { id: string }) => id)).toEqual([first.id, last.id]);
		expect(html).not.toContain(board.beats[0].notes);

		await button(view, '노트 편집').click();
		const note = '셋째 장의 노트입니다.';
		await slide(view).fill(note);
		await button(view, '저장').click();
		await expect(view.locator('.ph-presenter-note')).toHaveText(note, saved);
		const current = await (await page.request.get(site.url + api)).json();
		expect(current.segments).toEqual([first, board, { ...last, notes: note }]);
		await view.locator('#nr-open').click();
		await view.locator('#nr-prompt').fill('대본을 줄여 주세요.');
		await view.locator('#nr-send').click();
		await expect(view.locator('#nr-inbox')).toBeVisible(saved);
		const inbox = await view.request.get(site.url + api + '/note-requests', { headers: { origin: site.url } });
		expect(await inbox.json()).toMatchObject({ items: [{ segment: 1, segmentId: last.id, beat: 0, source: note }] });

		await stage.bringToFront();
		await stage.keyboard.press('r');
		const request = stage.getByRole('textbox', { name: '요청 내용' });
		await request.fill('그림의 설명을 늘려 주세요.');
		const [sent] = await Promise.all([
			stage.waitForResponse((res) => res.url().endsWith('/api/requests') && res.request().method() === 'POST'),
			button(stage, '남기기').click()
		]);
		expect(sent.status()).toBe(201);
		expect(sent.request().postDataJSON().target.segment).toBe(last.id);
		const { id } = await sent.json();
		await editor.goto(site.url + '/decks/demo/edit?request=' + id);
		await expect(editor.locator('[data-pin-request]')).toContainText('그림의 설명을 늘려 주세요.', saved);
		await expect(editor.locator('[data-segment-id][aria-current]')).toHaveAttribute('data-segment-id', last.id);
		await editor.getByRole('radio', { name: '노트', exact: true }).click();
		await expect(slide(editor)).toHaveValue(note);
		await menu.click();
		await editor.getByRole('menuitem', { name: '다시 포함' }).click();
		await expect(row).not.toHaveAccessibleName(/제외/);
		await expect(editor.locator('[data-save-status]')).toHaveText('저장됨', saved);
		delete board.skip;
		expect((await (await page.request.get(site.url + api)).json()).segments).toEqual([first, board, { ...last, notes: note }]);
	});
});

test('발표에서 제외한 장만 남아도 원문은 저장하고 발표와 이전 파일 받기는 거절한다', async ({ page, site }) => {
	const changed = structuredClone(site.original);
	for (const segment of changed.segments) segment.skip = true;
	const response = await page.request.put(site.url + api, {
		headers: { origin: site.url, 'if-match': tag(site.original), 'x-deck-operations': 'setDeck' },
		data: changed
	});
	expect(response.status(), await response.text()).toBe(204);
	expect(await (await page.request.get(site.url + api)).json()).toEqual(changed);
	for (const suffix of ['', '?format=zip']) {
		const offline = await page.request.get(site.url + '/decks/demo/offline' + suffix);
		expect(offline.status()).toBe(409);
		expect(await offline.text()).toContain('모든 슬라이드가 제외');
	}
	const pdf = await page.request.post(site.url + '/decks/demo/export', {
		headers: { origin: site.url }, data: { format: 'pdf', pages: 'slide' }
	});
	expect(pdf.status()).toBe(409);
	expect(await pdf.text()).toContain('모든 슬라이드가 제외');
	const stage = await page.request.get(site.url + '/decks/demo/present');
	const body = await stage.text();
	expect(body).toContain('모든 슬라이드가 제외');
	expect(body).not.toContain(changed.segments[0].id);
});

test('발표에서 제외한 장의 글·노트·영상 이름은 저장 전 사본의 두 창에도 없다', async ({ page, site }) => {
	const changed = structuredClone(site.original);
	const [board, first, last] = changed.segments;
	board.skip = true;
	board.props.title = 'PRIVATEBOARD';
	board.notes = 'PRIVATENOTE';
	changed.segments = [first, board, last];
	const response = await page.request.post(site.url + api + '/present', {
		headers: { origin: site.url, 'if-match': tag(site.original), 'x-deck-operations': 'setDeck' },
		data: changed
	});
	expect(response.status()).toBe(201);
	const { copy } = await response.json();
	for (const mode of ['present', 'presenter']) {
		const result = await page.request.get(site.url + '/decks/demo/' + mode + '?copy=' + copy);
		expect(result.status()).toBe(200);
		const body = await result.text();
		for (const value of [board.id, board.props.title, board.notes, String(board.props.clip).slice(6)]) expect(body.includes(String(value)), String(value)).toBe(false);
		expect(body.includes(changed.title)).toBe(true);
	}
	expect(await (await page.request.get(site.url + api)).json()).toEqual(site.original);
});

for (const restore of [true, false]) {
	test(`제외한 장을 ${restore ? '다시 포함한 뒤' : '새로 정하고 두 창을 새로고침한 뒤'} 발표 화면을 다시 열어도 같은 장이다`, async ({ page, site }) => {
		const [board, first, last] = site.original.segments;
		const tail = { ...first, id: 'tail', props: { title: '끝 장' } };
		delete tail.enter;
		const deck = (skip: boolean) => ({
			...site.original, segments: [first, skip ? { ...board, skip: true as const } : board, last, ...(restore ? [] : [tail])]
		});
		const save = async (before: typeof site.original, skip: boolean) => {
			const response = await page.request.put(site.url + api, {
				headers: { origin: site.url, 'if-match': tag(before), 'x-deck-operations': 'setDeck' }, data: deck(skip)
			});
			expect(response.status(), await response.text()).toBe(204);
		};
		await save(site.original, restore);
		const at = restore ? 5 : 6;
		const view = await open(page, site.url, '', at);
		await save(deck(restore), !restore);
		if (!restore) {
			await page.reload();
			await page.evaluate(() => window.__deck.ready());
			await view.reload();
			await linked(view);
		}
		await expect(view.locator('.ph-presenter-place-now')).toHaveText(restore ? '2' : '3');
		await page.close();
		const [again] = await Promise.all([view.waitForEvent('popup'), button(view, '발표 화면 다시 열기').click()]);
		await again.waitForFunction(() => !!window.__deck);
		await again.evaluate(() => window.__deck.ready());
		await expect(again).toHaveURL(new RegExp('&at=' + at + '$'));
		await expect(again.locator('body')).toContainText(restore ? String(last.props.title) : '끝 장');
	});
}
