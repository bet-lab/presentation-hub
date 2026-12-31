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
	await expect(stage.getByRole('alert')).toContainText('삭제');
	await expect(stage.getByRole('button', { name: /상세/ })).toBeVisible();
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
