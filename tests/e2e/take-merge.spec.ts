/** 편집 화면에서 비슷한 슬라이드를 골라 한 슬라이드의 버전으로 합치고, 버전을 다시 슬라이드로 꺼낸다. 화면과 저장된 덱의 원문을 함께 본다. */
import { expect, type Page } from '@playwright/test';
import { button, deckOf, kept, openEditor, restored, row, savedDeck, slide, staged, take, testWith, used, WAIT } from './take-fixture.ts';

/** 적을 칸이 많은 기본 장면을 쓰는 슬라이드 */
const compared = (id: string, title: string) => ({ ...slide(id, title, { enter: { kind: 'fade' } }), scene: 'comparison', props: {
	title, leftName: '왼쪽', leftText: '', leftPicture: { kind: 'none' }, leftConclusion: '', leftColor: '--color-accent',
	rightName: '오른쪽', rightText: '', rightPicture: { kind: 'none' }, rightConclusion: '', rightColor: '--color-accent'
} });

const test = testWith(() => [
	deckOf('alike', [
		slide('open', '여는 글'), slide('new', '새 모습', { notes: '새 노트' }), slide('mid', '중간 모습', { notes: '중간 노트' }),
		slide('old', '옛 모습'), slide('end', '맺는 글')
	]),
	deckOf('mixed', [
		slide('plain', '홑 글'), slide('left', '이어진 앞', { part: 'pair' }), slide('right', '이어진 뒤', { part: 'pair' }),
		slide('both', '쓰는 글', { takes: [used('both', '버전 1'), kept('spare', '버전 2', '남긴 글')] })
	]),
	// 장면마다 편집 칸의 길이가 크게 다르다
	deckOf('touch', [
		slide('open', '여는 글'), slide('new', '새 모습'), compared('mid', '중간 모습'), slide('old', '옛 모습'), compared('end', '맺는 글')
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

test.describe('손가락 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
	test.skip(({ browserName }) => browserName !== 'chromium', '누르고 있는 손가락은 Chrome의 디버깅 규약으로만 흉내 낸다');

	/** 줄의 그림을 손가락으로 누르고, 집힐 때까지 있다가 by만큼 움직인 뒤 뗀다. flick이면 한 번에 움직이고 바로 뗀다 */
	async function hold(page: Page, id: string, by = 0, flick = false) {
		const row = heading(page, id);
		await row.scrollIntoViewIfNeeded();
		const box = await row.boundingBox();
		if (!box) throw new Error('누를 줄을 찾지 못했다');
		const at = { x: box.x + box.width / 2, y: box.y + 40 };
		const cdp = await page.context().newCDPSession(page);
		const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
			cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: at.x, y }] });
		await send('touchStart', at.y);
		await expect(page.locator('[data-editor-list]')).toHaveAttribute('data-lifted', '');
		if (flick) await Promise.all([send('touchMove', at.y + by), send('touchEnd')]);
		else {
			for (let step = 1; by && step <= 10; step++) await send('touchMove', at.y + by * step / 10);
			if (by) await expect(page.locator('[data-drop]')).toHaveCount(1);
			await send('touchEnd');
		}
		await expect(page.locator('[data-lifted]')).toHaveCount(0);
		await cdp.detach();
	}
	const chosen = (page: Page) => page.locator('[data-segment-id][aria-pressed="true"]').evaluateAll((all) => all.map((one) => one.getAttribute('data-segment-id')));

	test('길게 눌렀다 떼면 고르기를 시작하고, 누르는 줄마다 더하거나 빼서 버전으로 합친다', async ({ page, site }) => {
		await openEditor(page, site.url, 'touch?segment=end');
		const list = page.locator('[data-editor-list]');
		await list.evaluate((node) => { node.scrollIntoView({ block: 'end' }); });
		const top = () => list.evaluate((node) => Math.round(node.getBoundingClientRect().top));
		const scrolled = () => page.locator('[data-list-scroll]').evaluate((node) => node.scrollTop);
		const began = await top();
		/** 고르는 동안에는 무대로 옮기지 않고, 위에 있는 편집 칸이 그 구간의 것으로 바뀐 뒤에도 목록이 밀리지 않는다 */
		const stays = async (now: string) => {
			await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', now, WAIT);
			await expect.poll(async () => Math.abs(await top() - began)).toBeLessThanOrEqual(2);
		};
		await heading(page, 'new').scrollIntoViewIfNeeded();
		const shown = await scrolled();
		await hold(page, 'new');
		await expect(bar(page)).toContainText('1장 선택');
		await expect(merge(page)).toBeDisabled();
		await stays('new');
		expect(await scrolled()).toBe(shown);
		await heading(page, 'mid').tap();
		await expect(bar(page)).toContainText('2장 선택');
		await stays('mid');
		await heading(page, 'old').tap();
		// 줄에 있는 다른 단추를 눌러도 그 줄을 뺀다
		await page.locator('[data-entry="mid"]').tap();
		await expect.poll(() => chosen(page)).toEqual(['new', 'old']);
		await stays('old');
		await merge(page).tap();
		await rowsAre(page, 'open', 'new', 'mid', 'end');
		await expect(row(page, 'new').locator('[data-take-count]')).toHaveText('버전 2개');
		await stays('new');
		await expect(bar(page)).toHaveCount(0);
		const told = page.locator('[data-sonner-toast]').filter({ hasText: '합쳤습니다' });
		await told.getByRole('button', { name: '되돌리기' }).tap();
		await rowsAre(page, 'open', 'new', 'mid', 'old', 'end');
		await stays('old');
		// 사라지는 알림의 단추가 머리줄의 되돌리기와 이름이 같다
		await expect(told).toHaveCount(0);
		await restored(page, site, 'touch');
		// 합치면 고르기가 끝난 것이라, 누르면 그 슬라이드로 간다
		await heading(page, 'end').tap();
		await expect.poll(() => chosen(page)).toEqual(['end']);
		await expect(page.locator('[data-canvas-wrap]')).toBeInViewport({ ratio: 1 });
	});

	test('하나 남은 줄을 다시 누르거나 선택을 해제하면 끝나고, 길게 누른 채 움직이면 옮긴다', async ({ page, site }) => {
		await openEditor(page, site.url, 'touch?segment=end');
		await page.locator('[data-editor-list]').evaluate((node) => { node.scrollIntoView({ block: 'end' }); });
		await hold(page, 'new');
		await expect(bar(page)).toContainText('1장 선택');
		await heading(page, 'new').tap();
		await expect(bar(page)).toHaveCount(0);
		await hold(page, 'new');
		await heading(page, 'mid').tap();
		await bar(page).getByRole('button', { name: '선택 해제' }).tap();
		await expect(bar(page)).toHaveCount(0);
		await expect.poll(() => chosen(page)).toHaveLength(1);
		await hold(page, 'new');
		await expect(bar(page)).toContainText('1장 선택');
		await page.keyboard.press('Escape');
		await expect(bar(page)).toHaveCount(0);
		await hold(page, 'new');
		await page.getByRole('searchbox', { name: '슬라이드 검색' }).fill('맺는');
		await expect(bar(page)).toHaveCount(0);
		await page.getByRole('searchbox', { name: '슬라이드 검색' }).fill('');
		// 움직이자마자 떼어도 고르기가 아니다
		await hold(page, 'mid', 60, true);
		await expect(bar(page)).toHaveCount(0);
		// 놓을 윗줄까지 목록 상자 안에 보이는 자리에서 집는다
		await page.locator('[data-list-scroll]').evaluate((node) => { node.scrollTop = 0; });
		const box = await page.locator('[data-group="new"]').boundingBox();
		await hold(page, 'new', -(box?.height ?? 0));
		await rowsAre(page, 'new', 'open', 'mid', 'old', 'end');
		await expect(bar(page)).toHaveCount(0);
		await page.keyboard.press('ControlOrMeta+z');
		await restored(page, site, 'touch');
	});

	test('목록이 화면 아래쪽에 걸쳐 있어도 고르는 동안 밀리지 않는다', async ({ page, site }) => {
		await openEditor(page, site.url, 'touch?segment=open');
		// 브라우저가 스스로 자리를 지키는 기능에 기대지 않는다
		await page.addStyleTag({ content: '* { overflow-anchor: none; }' });
		const list = page.locator('[data-editor-list]');
		await list.getByRole('radio', { name: '작은 그림' }).tap();
		const top = () => list.evaluate((node) => Math.round(node.getBoundingClientRect().top));
		await list.evaluate((node) => { scrollBy({ top: node.getBoundingClientRect().top - 500, behavior: 'instant' }); });
		expect(await top()).toBe(500);
		// 칸이 적은 장면에서 많은 장면으로 갔다가 돌아온다
		for (const id of ['mid', 'new']) {
			await hold(page, id);
			await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', id, WAIT);
			await expect.poll(async () => Math.abs(await top() - 500)).toBeLessThanOrEqual(2);
			await bar(page).getByRole('button', { name: '선택 해제' }).evaluate((node) => { if (node instanceof HTMLElement) node.click(); });
			await expect(bar(page)).toHaveCount(0);
		}
	});
});
