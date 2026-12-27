/** 편집 화면에서 비슷한 슬라이드를 골라 한 슬라이드의 버전으로 합치고, 버전을 다시 슬라이드로 꺼낸다. 화면과 저장된 덱의 원문을 함께 본다. */
import { expect, type Page } from '@playwright/test';
import { button, deckOf, kept, openEditor, restored, row, savedDeck, slide, staged, take, testWith, used, WAIT } from './take-fixture.ts';

const test = testWith(() => [
	deckOf('alike', [
		slide('open', '여는 글'), slide('new', '새 모습', { notes: '새 노트' }), slide('mid', '중간 모습', { notes: '중간 노트' }),
		slide('old', '옛 모습'), slide('end', '맺는 글')
	]),
	deckOf('mixed', [
		slide('plain', '홑 글'), slide('left', '이어진 앞', { part: 'pair' }), slide('right', '이어진 뒤', { part: 'pair' }),
		slide('both', '쓰는 글', { takes: [used('both', '버전 1'), kept('spare', '버전 2', '남긴 글')] })
	])
]);

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

const heading = (page: Page, id: string) => page.locator('[data-segment-id="' + id + '"]');
const rows = (page: Page) => page.locator('[data-segment-id]').evaluateAll((all) => all.map((one) => one.getAttribute('data-segment-id')));
const rowsAre = (page: Page, ...ids: string[]) => expect.poll(() => rows(page)).toEqual(ids);
const bar = (page: Page) => page.locator('[data-chosen-bar]');
const merge = (page: Page) => bar(page).getByRole('button', { name: '버전으로 합치기' });
const notice = (page: Page) => page.locator('[data-sonner-toast]').filter({ hasText: '버전 3개로 합쳤습니다' });

test('Shift로 고른 슬라이드를 맨 앞 슬라이드의 버전으로 합치고, 알림의 단추로 되돌린다. 저장한 뒤 되돌리면 처음 글자까지 돌아온다', async ({ page, site }) => {
	const before = await site.raw('alike');
	await openEditor(page, site.url, 'alike?segment=new');
	await expect(bar(page)).toHaveCount(0);
	await heading(page, 'new').click();
	await heading(page, 'old').click({ modifiers: ['Shift'] });
	await expect(bar(page)).toContainText('3장 선택');
	await expect(merge(page)).toHaveAttribute('title', /맨 앞 2번의 모습을 쓰고/);
	await merge(page).click();
	await rowsAre(page, 'open', 'new', 'end');
	await expect(bar(page)).toHaveCount(0);
	await expect(row(page, 'new').locator('[data-take-count]')).toHaveText('버전 3개');
	await staged(page, '새 모습');
	await expect(take(page, 'new')).toHaveAttribute('aria-pressed', 'true');

	// 알림은 저절로 사라지므로 저장을 기다리기 전에 누른다
	await notice(page).getByRole('button', { name: '되돌리기' }).click();
	await rowsAre(page, 'open', 'new', 'mid', 'old', 'end');
	await expect(notice(page)).toHaveCount(0);
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await rowsAre(page, 'open', 'new', 'end');

	const deck = await savedDeck(page, () => site.raw('alike'), before);
	expect(deck.segments[1]).toMatchObject({ id: 'new', props: { title: '새 모습' }, notes: '새 노트', takes: [
		{ id: 'new', name: '버전 1', use: true },
		{ id: 'mid', name: '버전 2', props: { title: '중간 모습' }, notes: '중간 노트' }, { id: 'old', name: '버전 3', props: { title: '옛 모습' } }
	] });
	// 합친 버전은 보통 버전처럼 그려지고 바꿀 수 있다
	await expect(page.locator('[data-takes] [data-picture="drawn"]')).toHaveCount(3, WAIT);
	await page.keyboard.press('ControlOrMeta+z');
	await rowsAre(page, 'open', 'new', 'mid', 'old', 'end');
	await restored(page, site, 'alike');
});

test('떨어진 슬라이드를 골라 ⌘G로 합치고, 버전을 하나씩 꺼내면 합치기 앞의 덱이 된다', async ({ page, site }) => {
	const before = await site.raw('alike');
	await openEditor(page, site.url, 'alike?segment=old');
	await heading(page, 'old').click();
	await heading(page, 'new').click({ modifiers: ['ControlOrMeta'] });
	await expect(bar(page)).toContainText('2장 선택');
	await page.keyboard.press('ControlOrMeta+g');
	await rowsAre(page, 'open', 'new', 'mid', 'end');
	await savedDeck(page, () => site.raw('alike'), before);

	const out = page.getByRole('menuitem', { name: '슬라이드로 꺼내기' });
	await button(page, '버전 1 메뉴').click();
	await expect(out).toHaveAttribute('aria-disabled', 'true');
	await page.keyboard.press('Escape');
	await expect(out).toHaveCount(0);
	await button(page, '버전 2 메뉴').click();
	await out.click();
	// 꺼낸 슬라이드는 원래 슬라이드 바로 뒤에 서고 그 슬라이드로 간다
	await rowsAre(page, 'open', 'new', 'old', 'mid', 'end');
	await staged(page, '옛 모습');
	await expect(heading(page, 'old')).toBeFocused();
	await expect(row(page, 'new').locator('[data-take-count]')).toHaveCount(0);
	await page.keyboard.press('ControlOrMeta+z');
	await page.keyboard.press('ControlOrMeta+z');
	await restored(page, site, 'alike');
});

test('이어진 슬라이드가 섞이면 까닭을 적고 합치지 않는다. 모두 고른 것은 한 번에 푼다', async ({ page, site }) => {
	await openEditor(page, site.url, 'mixed?segment=plain');
	await heading(page, 'plain').click();
	await page.keyboard.press('ControlOrMeta+a');
	await expect(bar(page)).toContainText('4장 선택');
	await expect(merge(page)).toBeDisabled();
	await expect(bar(page)).toContainText('2번은 이어진 슬라이드라 버전으로 합칠 수 없습니다');
	await page.keyboard.press('ControlOrMeta+g');
	await rowsAre(page, 'plain', 'left', 'right', 'both');
	await bar(page).getByRole('button', { name: '선택 해제' }).click();
	await expect(bar(page)).toHaveCount(0);
	await expect(heading(page, 'plain')).toBeFocused();
	await expect(page.locator('[data-segment-id][aria-pressed="true"]')).toHaveCount(1);

	// 버전이 있는 슬라이드는 그 버전까지 함께 들어온다
	await heading(page, 'both').click({ modifiers: ['ControlOrMeta'] });
	await heading(page, 'both').click({ button: 'right' });
	await page.getByRole('menuitem', { name: '버전으로 합치기' }).click();
	await rowsAre(page, 'plain', 'left', 'right');
	await expect(notice(page)).toContainText('슬라이드 2장을 버전 3개로');
	await page.keyboard.press('ControlOrMeta+z');
	await rowsAre(page, 'plain', 'left', 'right', 'both');
});
