import { expect, type Page } from '@playwright/test';
import { book, button, first, open, test } from './editor-list-fixture.ts';

const talk = { ...book, id: 'talk', title: '연구 발표', segments: ['a', 'b', 'c', 'd'].map(id =>
	({ ...first, id, props: { title: id.toUpperCase() }, notes: id + ' 노트' })) };
test.use({ actionTimeout: 15_000, more: { decks: [talk] } });
test.describe.configure({ timeout: 240_000 });
const wait = { timeout: 60_000 };
const row = (page: Page, id: string) => page.locator('[data-editor-list] [data-segment-id="' + id + '"]');
const menu = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const slide = (page: Page) => page.locator('.ph-stage:not([inert]) h1');
const editor = (page: Page) => page.locator('[data-run-editor]');
const picker = (page: Page) => page.getByRole('combobox', { name: '발표 구성', exact: true });
const saved = (page: Page) => expect(page.locator('[data-save-status]')).toHaveText('저장됨', wait);
const linked = (view: Page) => expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', wait);

async function launch(page: Page, label: string) {
	await button(page, '발표 준비').click();
	await picker(page).selectOption({ label });
	if (label === '전체 슬라이드') await expect(page.locator('[data-run-picker] p')).toHaveText('발표 4장');
	const [stage] = await Promise.all([page.waitForEvent('popup'), button(page, '저장본으로 발표').click()]);
	await expect(slide(stage)).toBeVisible(wait);
	return stage;
}

async function order(stage: Page, titles: string[]) {
	for (const [i, title] of titles.entries()) {
		if (i) await stage.keyboard.press('ArrowRight');
		await expect(slide(stage)).toHaveText(title, wait);
	}
	await stage.keyboard.press('ArrowRight');
	await expect(slide(stage)).toHaveText(titles.at(-1)!);
}

test('요약과 상세를 저장하고 두 창에서 원본의 노트와 요청, 순서와 제외를 확인한다', async ({ page, site }) => {
	await open(page, site, talk);
	const file = async () => (await page.request.get(site.url + '/api/decks/talk')).json();
	const save = async (name: string) => {
		await editor(page).getByRole('textbox').fill(name);
		await button(page, '구성 저장').click();
		await expect(editor(page)).toBeHidden();
		await saved(page);
	};
	await row(page, 'a').click();
	await row(page, 'd').click({ modifiers: ['ControlOrMeta'] });
	await row(page, 'd').click({ button: 'right' });
	await menu(page, '발표 구성으로 저장').click();
	await save('요약');
	await button(page, '전체 보기').click();
	const tile = (id: string) => page.locator('[data-slide-grid] [data-segment-id="' + id + '"]');
	await tile('a').click();
	await tile('d').click({ modifiers: ['Shift'] });
	await button(page, '고른 슬라이드 메뉴').click();
	await menu(page, '발표 구성으로 저장').click();
	await button(page, 'C 위로').press('Enter');
	await button(page, 'C 위로').press('Enter');
	await expect(button(page, 'C 아래로')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(button(page, '변경 사항 버리기')).toBeVisible();
	await button(page, '계속 편집').click();
	await button(page, 'C 아래로').press('Enter');
	await save('상세');
	await button(page, '전체 보기 닫기').click();
	const runs = (await file()).runs;
	expect(runs).toMatchObject([{ name: '요약', segments: ['a', 'd'] }, { name: '상세', segments: ['a', 'c', 'b', 'd'] }]);
	await row(page, 'd').click();
	const title = page.getByRole('textbox', { name: '제목', exact: true });
	await title.fill('수정한 D');
	await title.blur();
	await saved(page);
	await order(await launch(page, '전체 슬라이드'), ['A', 'B', 'C', '수정한 D']);
	await order(await launch(page, '상세'), ['A', 'C', 'B', '수정한 D']);
	const stage = await launch(page, '요약');
	await order(stage, ['A', '수정한 D']);
	await expect(stage).toHaveURL(/&at=3$/);
	const copied: string[] = [];
	await stage.exposeFunction('recordCopy', (text: string) => copied.push(text));
	await stage.evaluate(() => {
		Object.defineProperty(navigator.clipboard, 'writeText', { value: Reflect.get(window, 'recordCopy') });
	});
	await stage.mouse.move(400, 300);
	await button(stage, '에이전트용 주소 복사').click();
	await expect.poll(() => copied[0]).toContain('2번 「수정한 D」');
	expect(copied[0]).toContain('segments[3] · id d');
	expect(copied[0]).toContain('/decks/talk/edit?segment=d&beat=0');
	const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await linked(view);
	for (const tab of [stage, view]) expect(new URL(tab.url()).searchParams.get('run')).toBe(runs[0].id);
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('2');
	await button(view, '전체 보기').click();
	await expect(view.locator('.ph-overview-tile')).toHaveCount(2);
	await expect.poll(() => view.locator('.ph-overview-tile img').evaluateAll(images =>
		images.filter(image => image instanceof HTMLImageElement && image.naturalWidth > 0).length), wait).toBe(2);
	await view.keyboard.press('Escape');
	await button(view, '노트 편집').click();
	await view.getByRole('textbox', { name: '슬라이드 노트' }).fill('요약에서 수정');
	await button(view, '저장').click();
	await expect(view.locator('.ph-presenter-note')).toHaveText('요약에서 수정', wait);
	expect((await file()).segments.map((s: { notes: string }) => s.notes)).toEqual(['a 노트', 'b 노트', 'c 노트', '요약에서 수정']);
	await view.locator('#nr-open').click();
	await view.locator('#nr-prompt').fill('대본을 줄여 주세요.');
	await view.locator('#nr-send').click();
	await expect(view.locator('#nr-inbox')).toBeVisible(wait);
	const inbox = await view.request.get(site.url + '/api/decks/talk/note-requests?run=' + runs[0].id, { headers: { origin: site.url } });
	expect(await inbox.json()).toMatchObject({ items: [{ segment: 1, segmentId: 'd', beat: 0, source: '요약에서 수정' }] });
	await stage.bringToFront();
	await stage.keyboard.press('r');
	const field = stage.getByRole('textbox', { name: '요청 내용' });
	await expect(field).toBeFocused();
	await slide(stage).click({ force: true });
	await expect(field).toHaveValue('①');
	await stage.keyboard.type(' 제목을 확인해 주세요.');
	const [sent] = await Promise.all([
		stage.waitForResponse(res => res.url().endsWith('/api/requests') && res.request().method() === 'POST'),
		button(stage, '남기기').click()
	]);
	expect(sent.status()).toBe(201);
	const target = sent.request().postDataJSON().target;
	expect(target).toMatchObject({ segment: 'd', marks: [{ n: 1 }] });
	expect(target.beat ?? 0).toBe(0);
	await expect(stage.locator('.ph-request-tab')).toContainText('2번 슬라이드 · 지금 보는 슬라이드');
	await page.reload();
	await expect(row(page, 'd')).toBeVisible(wait);
	await row(page, 'd').click({ button: 'right' });
	await menu(page, '발표 구성 편집').click();
	await button(page, 'A 구성에서 빼기').click();
	await expect(button(page, '수정한 D 구성에서 빼기')).toBeFocused();
	await expect(editor(page).getByRole('status')).toContainText('뺐습니다');
	await editor(page).getByRole('combobox', { name: '편집할 발표 구성' }).selectOption({ label: '상세' });
	await button(page, '계속 편집').click();
	await expect(editor(page).getByRole('textbox')).toHaveValue('요약');
	for (const id of ['b', 'c']) {
		await editor(page).getByRole('combobox', { name: '추가할 슬라이드' }).selectOption(id);
		await editor(page).getByRole('button', { name: '추가', exact: true }).click();
	}
	await save('요약');
	await row(page, 'b').click({ button: 'right' });
	await menu(page, '발표·내보내기에서 제외').click();
	await saved(page);
	await order(await launch(page, '요약'), ['수정한 D', 'C']);
	await view.reload();
	await linked(view);
	await view.keyboard.press('ArrowLeft');
	await expect(slide(stage)).toHaveText('A');
	await view.keyboard.press('ArrowRight');
	await expect(slide(stage)).toHaveText('수정한 D');
	await stage.reload();
	await linked(view);
	await expect(slide(stage)).toHaveText('수정한 D');
	await row(page, 'd').click({ button: 'right' });
	await menu(page, '발표 구성 편집').click();
	await button(page, '구성 삭제').click();
	await editor(page).getByRole('button', { name: '삭제', exact: true }).click();
	await saved(page);
	await stage.reload();
	await linked(view);
	await expect(slide(stage)).toHaveText('수정한 D');
	await view.reload();
	await linked(view);
	await button(view, '전체 보기').click();
	await expect.poll(() => view.locator('.ph-overview-tile img').evaluateAll(images =>
		images.filter(image => image instanceof HTMLImageElement && image.naturalWidth > 0).length), wait).toBe(2);
	await view.keyboard.press('Escape');
	const missing = await page.context().newPage();
	await missing.goto(site.url + '/decks/talk/present?run=' + runs[0].id);
	await expect(missing.getByRole('alert')).toContainText('삭제');
	await expect(missing.getByRole('button', { name: /상세/ })).toBeVisible();
	await button(page, '되돌리기').click();
	await saved(page);
	expect((await file()).runs[0].segments).toEqual(['d', 'b', 'c']);
	await row(page, 'b').click({ button: 'right' });
	await menu(page, '다시 포함').click();
	await saved(page);
	await row(page, 'd').click({ button: 'right' });
	await menu(page, '발표 구성 편집').click();
	await save('다시 연 요약');
	await order(await launch(page, '다시 연 요약'), ['수정한 D', 'B', 'C']);
	const viewer = await page.context().newPage();
	await viewer.goto(site.url + '/decks/talk/present#s=0123456789abcdef0123456789abcdef&at=1');
	await viewer.getByRole('button', { name: /다시 연 요약/ }).click();
	await expect(slide(viewer)).toHaveText('B', wait);
});

test.describe('처음 발표한 순서', () => {
	const run = { id: 'short', name: '요약', segments: ['d', 'a'] };
	const original = { ...talk, runs: [run] };
	const large = { ...talk, id: 'large', segments: Array.from({ length: 100 }, (_, i) => ({
		...first, id: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'), props: { title: String(i) }
	})) };
	test.use({ more: { decks: [original, { ...large, runs: [{ ...run, segments: large.segments.map(row => row.id) }] }] } });

	test('덱 이름과 본문·구성을 바꾸고 허브를 다시 띄워도 같은 장에서 노트와 요청을 남긴다', async ({ page, site }) => {
		await page.goto(site.url + '/decks/talk/present?run=short');
		await expect(slide(page)).toHaveText('D', wait);
		await page.keyboard.press('ArrowRight');
		await expect(slide(page)).toHaveText('A');
		const [view] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
		await linked(view);
		const api = site.url + '/api/decks/talk';
		const headers = async () => ({ origin: site.url, 'if-match': (await page.request.get(api)).headers().etag });
		const data = { ...original, segments: [{ ...first, id: 'new' }, ...talk.segments.map(row =>
			row.id === 'a' ? { ...row, props: { title: '새 제목' }, skip: true } : row)] };
		expect((await page.request.put(api, { headers: { ...await headers(), 'x-deck-operations': 'setDeck' }, data })).status()).toBe(204);
		await Promise.all([page.reload(), view.reload()]);
		await expect(slide(page)).toHaveText('새 제목', wait);
		await linked(view);
		await expect(button(view, '노트 편집')).toBeVisible(wait);
		expect((await page.request.post(api + '/rename', { headers: await headers(), data: { to: 'next' } })).ok()).toBeTruthy();
		await site.restart();
		await Promise.all([page.reload(), view.reload()]);
		await expect(page).toHaveURL(/\/decks\/next\/present\?/);
		await expect(view).toHaveURL(/\/decks\/next\/presenter\?/);
		await expect(slide(page)).toHaveText('새 제목', wait);
		await linked(view);
		await button(view, '노트 편집').click();
		await view.getByRole('textbox', { name: '슬라이드 노트' }).fill('재시작 뒤');
		await button(view, '저장').click();
		await expect(view.locator('.ph-presenter-note')).toHaveText('재시작 뒤', wait);
		const next = await (await page.request.get(site.url + '/api/decks/next')).json();
		expect(next.segments[1]).toMatchObject({ id: 'a', notes: '재시작 뒤', skip: true });
		await view.locator('#nr-open').click();
		await view.locator('#nr-prompt').fill('더 짧게 써 주세요.');
		await view.locator('#nr-send').click();
		await expect(view.locator('#nr-inbox')).toBeVisible(wait);
		const list = await view.request.get(site.url + '/api/decks/next/note-requests' + new URL(view.url()).search, { headers: { origin: site.url } });
		expect(await list.json()).toMatchObject({ items: [{ segment: 1, segmentId: 'a', beat: 0, source: '재시작 뒤' }] });
		await view.keyboard.press('Escape');
		await page.bringToFront();
		await page.keyboard.press('r');
		await page.getByRole('textbox', { name: '요청 내용' }).fill('글자 크기를 확인해 주세요.');
		const [sent] = await Promise.all([page.waitForResponse(res => res.url().endsWith('/api/requests') && res.request().method() === 'POST'),
			button(page, '남기기').click()]);
		expect(sent.status()).toBe(201);
		expect(sent.request().postDataJSON().target.segment).toBe('a');
	});

	test('저장 전 사본과 청중 창에서 구성이 바뀌어도 처음 순서를 유지한다', async ({ page, site }) => {
		await open(page, site, original);
		const pending = Promise.withResolvers<void>();
		await page.route('**/api/decks/talk', async route => {
			if (route.request().method() === 'PUT') await pending.promise;
			await route.continue();
		});
		await row(page, 'a').click();
		const title = page.getByRole('textbox', { name: '제목', exact: true });
		await title.fill('편집한 A');
		await title.blur();
		await button(page, '발표 준비').click();
		await page.getByText('현재 편집본', { exact: true }).click();
		await picker(page).selectOption('short');
		const [stage] = await Promise.all([page.waitForEvent('popup'), button(page, '편집본으로 발표').click()]);
		await expect(slide(stage)).toHaveText('D', wait);
		await expect(stage).toHaveURL(/copy=/);
		const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
		await linked(view);
		pending.resolve();
		await saved(page);
		await expect(stage).not.toHaveURL(/copy=/, wait);
		await expect(view).not.toHaveURL(/copy=/, wait);
		await row(page, 'a').click({ button: 'right' });
		await menu(page, '발표 구성 편집').click();
		await button(page, 'D 아래로').click();
		await button(page, '구성 저장').click();
		await saved(page);
		await stage.reload();
		await expect(slide(stage)).toHaveText('D', wait);
		await linked(view);
		await view.keyboard.press('ArrowRight');
		await expect(slide(stage)).toHaveText('편집한 A', wait);
	});

	test('100장 구성의 주소를 다시 열어도 마지막 장까지 간다', async ({ page, site }) => {
		await page.goto(site.url + '/decks/large/present?run=short');
		await expect(slide(page)).toHaveText('0', wait);
		expect(new URL(page.url()).searchParams.has('order')).toBe(true);
		console.log('100장 발표 주소 길이', page.url().length);
		expect(page.url().length).toBeLessThan(10_500);
		expect((await page.reload())?.status()).toBe(200);
		await expect(slide(page)).toHaveText('0', wait);
		await page.keyboard.press('End');
		await expect(slide(page)).toHaveText('99', wait);
	});
});

test.describe('발표 도중 원본을 편집한 뒤', () => {
	const [a, b, c, d] = talk.segments;
	const stops = { ...b, beats: [{ at: 0.2 }, { at: 0.5 }, { at: 0.8 }] };
	const run = { id: 'short', name: '요약', segments: ['d', 'b', 'a', 'c'] };
	const current = { ...talk, runs: [run], segments: [a, stops, c, d] };
	const skipped = { ...current, id: 'skipped', segments: [a, b, c, { ...d, skip: true as const }] };
	const oversized = Array.from({ length: 40 }, (_, i) => ({ ...first, id: 's'.repeat(210) + i, props: { title: '주제 ' + i } }));
	const long = { ...talk, id: 'long', segments: oversized, runs: [{ ...run, segments: oversized.map(row => row.id) }] };
	test.use({ more: { decks: [current, long, skipped] } });

	test('보던 멈춤점을 옮기거나 나누고 지워도 두 창에서 같은 장면으로 돌아간다', async ({ page, site }) => {
		await page.goto(site.url + '/decks/talk/present?run=short#s=0123456789abcdef0123456789abcdef&at=3');
		await expect(slide(page)).toHaveText('B', wait);
		const [view] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
		const place = view.locator('.ph-presenter-place');
		await linked(view);
		await expect(place).toHaveAttribute('aria-label', /2번째, 장면 4개 가운데 3번째/);
		const address = page.url();
		const api = site.url + '/api/decks/talk';
		async function update(segments: typeof book.segments, label: RegExp, title = 'B') {
			const headers = { origin: site.url, 'if-match': (await page.request.get(api)).headers().etag, 'x-deck-operations': 'setDeck' };
			const response = await page.request.put(api, { headers, data: { ...current, segments } });
			expect(response.status(), await response.text()).toBe(204);
			if (page.url() !== address) await page.evaluate(url => history.replaceState(null, '', url), address);
			await page.reload();
			await expect(slide(page)).toHaveText(title, wait);
			await expect(place).toHaveAttribute('aria-label', label, wait);
			await linked(view);
		}
		await update([a, { ...b, beats: [{ at: 0.2 }, { at: 0.6 }, { at: 0.8 }] }, c, d], /2번째, 장면 4개 가운데 2번째/);
		await update([a, { ...b, beats: [{ at: 0.8 }] }, c, d], /2번째, 장면 2개 가운데 1번째/);
		await update([a, { ...b, part: 'p', range: [0, 0.2], beats: [{ at: 0.2 }] },
			{ ...b, id: 'tail', part: 'p', range: [0.2, 1], beats: [{ at: 0.5 }, { at: 0.8 }] }, c, d],
			/5장 가운데 3번째, 장면 3개 가운데 2번째/);
		await update([a, c, d], /3장 가운데 2번째$/, 'A');
	});

	test('390px에서 제목과 제외 표시를 띄우고 구성 편집창 안에 둔다', async ({ page, site }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(site.url + '/decks/skipped/edit');
		await saved(page);
		await button(page, '전체 보기').click();
		await page.locator('[data-slide-grid] [data-segment-id="a"]').click();
		await button(page, '고른 슬라이드 메뉴').click();
		await menu(page, '발표 구성 편집').click();
		const first = editor(page).locator('li').first();
		// 창이 커지며 열리는 동안에는 두 자리를 따로 재면 어긋난다. 한 번에 재고 다 열릴 때까지 본다.
		await expect.poll(() => first.getByText('제외', { exact: true }).evaluate(node =>
			node.getBoundingClientRect().left - (node.previousElementSibling?.getBoundingClientRect().right ?? Infinity))).toBeGreaterThanOrEqual(7.9);
		expect(await editor(page).evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
	});

	test('발표 주소가 길면 저장과 새 탭을 열기 전에 담을 수 있는 장수를 알린다', async ({ page, site }) => {
		await open(page, site, long);
		await button(page, '발표 준비').click();
		await picker(page).selectOption('short');
		const warning = page.getByRole('alert').filter({ hasText: '발표 주소가 너무 깁니다' });
		await expect(warning).toContainText(/앞에서 34장까지/);
		await expect(button(page, '저장본으로 발표')).toBeDisabled();
		await page.keyboard.press('Escape');
		await row(page, oversized[0].id).click({ button: 'right' });
		await menu(page, '발표 구성 편집').click();
		await expect(warning).toContainText(/앞에서 34장까지/);
		await expect(button(page, '구성 저장')).toBeDisabled();
		for (let i = 39; i >= 34; i--) await button(page, '주제 ' + i + ' 구성에서 빼기').click();
		await expect(warning).toHaveCount(0);
		await expect(button(page, '구성 저장')).toBeEnabled();
	});
});
