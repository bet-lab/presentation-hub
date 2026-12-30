import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../helpers/editor-save.ts';
import { axe } from '../helpers/hub-screen.ts';

const token = '0123456789abcdef0123456789abcdef';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const menu = (page: Page) => page.locator('.ph-rehearsal');
const panel = (page: Page) => page.locator('.ph-rehearsal-panel');
const at = (view: Page, index: number) =>
	expect(view.locator('.ph-presenter-stop[aria-current]')).toHaveAttribute('data-at', String(index));
const runs = (view: Page) => view.evaluate(() => Object.keys(localStorage)
	.filter((key) => key.startsWith('ph-presenter:rehearsal:')).map((key) => JSON.parse(localStorage.getItem(key) ?? 'null')));

async function open(stage: Page, path = '/decks/pages', index = 3) {
	await stage.goto(`${path}/present#s=${token}&at=${index}`);
	await stage.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await view.setViewportSize({ width: 1100, height: 760 });
	await at(view, index);
	await expect(view.locator('.ph-presenter-frame[data-state=shown]')).toHaveCount(2);
	await expect(menu(view)).toHaveText('연습');
	await expect(stage.locator('.ph-rehearsal, .ph-rehearsal-panel')).toHaveCount(0);
	return view;
}

async function accessible(view: Page) {
	const issues = (await axe(view)).filter((v) => v.impact === 'serious' || v.impact === 'critical');
	expect(issues.map((v) => [v.id, ...v.nodes.map((n) => n.target)])).toEqual([]);
}

async function start(view: Page) {
	await menu(view).click();
	await button(view, '연습 시작').click();
	await expect(menu(view)).toHaveAttribute('data-running', '');
}
async function finish(view: Page) {
	await menu(view).click();
	await button(view, '회차 마무리').click();
	await expect(view.getByRole('dialog', { name: '지난 연습' })).toBeVisible();
	await expect(menu(view)).toHaveText('연습');
}

test('시작 전에는 회차를 만들지 않고, 작은 창에서도 연습·목표·기록 조회는 발표 자리와 시계를 그대로 둔다', async ({ page }) => {
	const view = await open(page);
	const notes = view.locator('.ph-presenter-notes-body');
	const wide = await notes.boundingBox();
	await view.setViewportSize({ width: 390, height: 844 });
	await expect(view.getByRole('separator')).toHaveAttribute('aria-orientation', 'horizontal');
	const narrow = await notes.boundingBox();
	await menu(view).press('Enter');
	await expect(button(view, '연습 시작')).toBeFocused();
	await button(view, '지난 연습 0회').click();
	await expect(panel(view)).toContainText('마친 연습이 없습니다');
	await view.keyboard.press('Escape');
	await expect(menu(view)).toBeFocused();
	expect(await runs(view)).toEqual([]);
	await menu(view).click();
	const renew = panel(view).getByText('수정본 열기 안내');
	await renew.click();
	await expect(panel(view).getByText(/‘수정됨’.*U/)).toBeVisible();
	await expect(panel(view).getByText(/발표자 창에서 보낸 요청.*발표 화면을 새로고침/)).toBeVisible();
	await expect(panel(view).getByText(/발표자 창도 새로고침.*전체화면이 풀립니다.*F/)).toBeVisible();
	await renew.click();
	await expect(panel(view).getByText(/‘수정됨’.*U/)).toBeHidden();
	await at(view, 3);
	await expect(page).toHaveURL(/&at=3$/);
	await expect(view.locator('.ph-presenter-timer')).toHaveAttribute('data-waiting', '');
	await expect(view.locator('.ph-presenter-clock')).toHaveText('00:00');
	await expect(menu(view)).toHaveText('연습');
	expect(await runs(view)).toEqual([]);
	await view.getByText('구간별 목표 설정').click();
	const field = panel(view).getByRole('textbox', { name: '슬라이드 3 목표 시간(초)' });
	await field.fill('30');
	for (const key of ['m', 'r', 'o', 'b', 'ArrowRight', 'PageDown']) await field.press(key);
	await field.dispatchEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: true });
	await expect(panel(view)).toBeVisible();
	await field.fill('30');
	await accessible(view);
	await button(view, '연습 시작').click();
	await expect(menu(view)).toHaveText(/연습 00:0[1-9]/);
	expect(await notes.boundingBox()).toEqual(narrow);
	await view.setViewportSize({ width: 1100, height: 760 });
	await expect(view.getByRole('separator')).toHaveAttribute('aria-orientation', 'vertical');
	expect(await notes.boundingBox()).toEqual(wide);
	await expect(button(view, '기록 0개')).toBeVisible();
	await expect(button(view, '재기 시작')).toBeVisible();
	await expect(page).toHaveURL(/&at=3$/);
	const asked = view.waitForEvent('dialog');
	await view.close({ runBeforeUnload: true });
	const warning = await asked;
	expect(warning.type()).toBe('beforeunload');
	await warning.dismiss();
	expect(await runs(view)).toEqual([]);
	await finish(view);
	await expect(panel(view).locator('tbody tr').first()).toContainText('00:30');
	await accessible(view);
	expect(await runs(view)).toMatchObject([{ goals: [{ segmentId: 'life', ms: 30000 }] }]);
	await button(view, '닫기').click();
	await start(view);
	await expect(menu(view)).toHaveText(/연습 00:0[1-9]/);
	await finish(view);
	await expect(panel(view).getByRole('columnheader', { name: '직전 대비' })).toBeVisible();
	await expect(panel(view).locator('tbody td').last()).toContainText('직전 00:');
	await button(view, '닫기').click();
	await view.reload();
	await at(view, 3);
	await menu(view).click();
	await button(view, '지난 연습 2회').click();
	const picker = view.getByRole('combobox', { name: '완료한 회차' });
	await picker.selectOption({ index: 1 });
	await button(view, '이 회차 삭제').click();
	await button(view, '취소').click();
	expect(await runs(view)).toHaveLength(2);
	await button(view, '이 회차 삭제').click();
	await button(view, '삭제').click();
	expect(await runs(view)).toHaveLength(1);
	await button(view, '닫기').click();
	await expect(button(view, '재기 시작')).toBeVisible();
	await expect(view.locator('.ph-presenter-clock')).toHaveText('00:00');
	await expect(page).toHaveURL(/&at=3$/);
});

test('낮은 연습 창에서 잘린 목표 입력란에 초점을 두면 테두리 전체가 보인다', async ({ page }) => {
	const view = await open(page);
	await view.setViewportSize({ width: 480, height: 260 });
	await expect(view.getByRole('separator')).toHaveAttribute('aria-orientation', 'horizontal');
	await menu(view).click();
	await panel(view).getByText('구간별 목표 설정').click();
	const field = panel(view).getByRole('textbox', { name: '슬라이드 3 목표 시간(초)' });
	const nextField = panel(view).getByRole('textbox', { name: '슬라이드 4 목표 시간(초)' });
	const presenter = view.locator('.ph-presenter');
	await presenter.evaluate((root) => { root.scrollTop = 12; });
	const outerScroll = () => presenter.evaluate((root) => [root.scrollTop, window.scrollY]);
	const before = await outerScroll();
	expect(before[0]).toBeGreaterThan(0);
	/** 입력란의 아래쪽을 가리고 보이는 부분의 클릭 위치를 구한다. */
	const clipField = (field: Locator, pixels: number) => field.evaluate((input, hidden) => {
		const scroller = input.closest<HTMLElement>('.ph-rehearsal-body');
		if (!scroller) throw new Error('연습 스크롤 영역이 없다');
		const bottom = scroller.getBoundingClientRect().bottom;
		scroller.scrollTop += input.getBoundingClientRect().bottom - bottom - hidden;
		const bounds = input.getBoundingClientRect();
		return { x: bounds.left + bounds.width / 2, y: (bounds.top + bottom) / 2, hidden: bounds.bottom - bottom };
	}, pixels);
	const clipped = await clipField(field, 10);
	expect(clipped.hidden).toBeGreaterThan(5);
	/** 초점 테두리가 온전히 보이고 바깥 스크롤이 유지되는지 확인한다. */
	const visible = async (field: Locator) => {
		await expect(field).toBeFocused();
		await expect.poll(() => field.evaluate((input) => {
			const scroller = input.closest('.ph-rehearsal-body');
			if (!scroller) throw new Error('연습 스크롤 영역이 없다');
			const bounds = input.getBoundingClientRect();
			const clip = scroller.getBoundingClientRect();
			const style = getComputedStyle(input);
			const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
			return Math.min(bounds.top - clip.top, clip.bottom - bounds.bottom) - ring;
		})).toBeGreaterThanOrEqual(0);
		expect(await outerScroll()).toEqual(before);
	};
	await view.mouse.click(clipped.x, clipped.y);
	await view.keyboard.press('5');
	await expect(field).toHaveValue('5');
	await visible(field);
	expect((await clipField(nextField, 13)).hidden).toBeGreaterThanOrEqual(10);
	await expect(field).toBeFocused();
	await view.keyboard.press('Tab');
	await visible(nextField);
});

test.describe('터치 화면의 발표 연습', () => {
	test.use({ hasTouch: true });
	test('목표가 길어도 지난 연습은 머리줄에 남고, 세로로 든 휴대폰에서 아홉 칸이 한눈에 보인다', async ({ page }) => {
		const view = await open(page);
		await menu(view).tap();
		await panel(view).getByText('구간별 목표 설정').tap();
		const last = panel(view).getByRole('textbox', { name: '슬라이드 9 목표 시간(초)' });
		const past = button(view, '지난 연습 0회');
		for (const [width, height] of [[1100, 760], [390, 844], [320, 568], [480, 260]]) {
			await view.setViewportSize({ width, height });
			await expect(past).toBeInViewport({ ratio: 1 });
			await expect(button(view, '닫기')).toBeInViewport({ ratio: 1 });
			const columns = await panel(view).locator('.ph-rehearsal-goals input')
				.evaluateAll((fields) => new Set(fields.map((input) => input.getBoundingClientRect().left)).size);
			expect(columns).toBeGreaterThanOrEqual(2);
			if (width >= 390 && height >= 760) {
				await expect(button(view, '연습 시작')).toBeInViewport({ ratio: 1 });
				await expect(last).toBeInViewport({ ratio: 1 });
			}
			const body = panel(view).locator('.ph-rehearsal-body');
			expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
		}
		await last.scrollIntoViewIfNeeded();
		await expect(past).toBeInViewport({ ratio: 1 });
		await past.tap();
		await button(view, '연습으로 돌아가기').tap();
		const phoneLayout = async () => {
			const sizes = [];
			for (const [width, height] of [[320, 568], [390, 844]]) {
				await view.setViewportSize({ width, height });
				await expect(view.getByRole('separator', { includeHidden: true })).toHaveAttribute('aria-orientation', 'horizontal');
				const state = view.locator('.desk-audience');
				await expect(state).toHaveText('청중 화면 표시 중');
				await expect(state).toBeInViewport({ ratio: 1 });
				const line = await state.evaluate((el) => {
					const range = document.createRange();
					range.selectNodeContents(el);
					return range.getClientRects().length;
				});
				expect(line, width + 'px 청중 상태 줄 수').toBe(1);
				sizes.push(await view.locator('.desk-audience, .ph-presenter-layout, .desk-pref, .ph-rehearsal, .ph-presenter-notes-body')
					.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON())));
			}
			return sizes;
		};
		const before = await phoneLayout();
		await button(view, '연습 시작').tap();
		await expect(view.locator('.ph-presenter-elapsed .ph-presenter-timer-label')).toHaveText('발표');
		await expect(menu(view)).toHaveText(/연습 00:/);
		expect(await phoneLayout()).toEqual(before);
		await finish(view);
		expect(await phoneLayout()).toEqual(before);
	});
});

test('같은 장면에서 새 회차를 시작하면 메모를 따로 남기고 기록에서 고른 글만 고친다', async ({ page }) => {
	const view = await open(page);
	const memo = view.getByRole('textbox', { name: '개인 메모' });
	const save = async (text: string) => {
		await memo.fill(text);
		await memo.press('Control+Enter');
		await expect(memo).toBeHidden();
	};
	await start(view);
	await view.keyboard.press('m');
	await view.keyboard.press('r');
	await save('첫 회차');
	await finish(view);
	const [first] = await runs(view);
	await button(view, '닫기').click();
	await start(view);
	await view.keyboard.press('r');
	await expect(memo).toHaveValue('');
	await save('둘째 회차');
	await button(view, '기록 2개').click();
	const previous = view.locator('.ph-mark-list li').filter({ hasText: '첫 회차' });
	await previous.getByRole('button', { name: /메모 편집/ }).click();
	await save('첫 회차 수정');
	await button(view, '닫기').click();
	await view.keyboard.press('r');
	await expect(memo).toHaveValue('둘째 회차');
	await memo.press('Escape');
	await finish(view);
	const second = (await runs(view)).find((run) => run.id !== first.id);
	const marks = await view.evaluate(() => Object.keys(localStorage)
		.filter((key) => key.startsWith('ph-presenter:mark:')).map((key) => JSON.parse(localStorage.getItem(key) ?? 'null')));
	expect(marks).toHaveLength(2);
	expect(marks).toContainEqual(expect.objectContaining({ run: first.id, memo: '첫 회차 수정' }));
	expect(marks).toContainEqual(expect.objectContaining({ run: second.id, memo: '둘째 회차' }));
	await at(view, 3);
});

test('표시를 고를 때는 이동하지 않고 같은 구간을 세 번 반복해도 첫 진행으로 세지 않는다', async ({ page }) => {
	const view = await open(page);
	await view.keyboard.press('m');
	await view.keyboard.press('PageDown');
	await at(view, 4);
	await page.evaluate(() => window.__deck.ready());
	await start(view);
	for (let i = 0; i < 3; i++) {
		await menu(view).click();
		const target = view.getByRole('combobox', { name: '반복할 장면' });
		if (i === 0) await target.selectOption({ label: '표시 · 슬라이드 3 · 장면 2' });
		else await expect(panel(view)).toContainText('반복 구간의 마지막 장면');
		await expect(target).toHaveValue('3');
		await expect(page).toHaveURL(/&at=4$/);
		await button(view, '앞 장면부터 다시').click();
		await expect(menu(view)).toContainText('반복');
		await at(view, 2);
		for (const index of [3, 4]) {
			await view.keyboard.press('Space');
			await at(view, index);
			await page.evaluate(() => window.__deck.ready());
		}
	}
	await menu(view).click();
	await button(view, '반복 종료').click();
	await expect(menu(view)).toContainText('연습');
	await finish(view);
	await expect(panel(view)).toContainText('구간 반복 3회');
	const [run] = await runs(view);
	expect(run.repeats).toHaveLength(3);
	for (const repeat of run.repeats) {
		expect(repeat).toMatchObject({ first: 2, target: 3, last: 4 });
		expect(repeat.ms).toBeGreaterThan(0);
	}
	expect(run.stops.slice(2, 4)).toMatchObject([{ firstMs: 0 }, { firstMs: 0 }]);
	expect(JSON.stringify(run)).not.toContain(token);
	await expect(page).toHaveURL(/&at=4$/);
});

test('메모와 노트 입력, 직접 정지, 연결 끊김을 구분해도 발표 시계는 계속 간다', async ({ page, site }) => {
	test.setTimeout(120_000);
	const view = await open(page, site.url + '/decks/demo', 1);
	await button(view, '재기 시작').click();
	await start(view);
	await view.keyboard.press('r');
	await expect(menu(view)).toContainText('편집');
	await view.getByRole('textbox', { name: '개인 메모' }).fill('다시 읽기');
	await view.keyboard.press('Escape');
	await expect(menu(view)).toContainText('연습');
	await button(view, '노트 편집').click();
	await expect(menu(view)).toContainText('편집');
	const note = view.getByRole('textbox', { name: '슬라이드 노트' });
	await note.fill('한글');
	await note.press('m');
	await note.press('r');
	await expect(note).toHaveValue('한글mr');
	await button(view, '취소').click();
	await expect(menu(view)).toContainText('연습');
	await menu(view).click();
	await button(view, '일시정지').click();
	const held = await menu(view).innerText();
	const clock = view.locator('.ph-presenter-clock');
	await expect(clock).not.toHaveText(await clock.innerText());
	expect(await menu(view).innerText()).toBe(held);
	await menu(view).click();
	await button(view, '계속').click();
	await expect(menu(view)).toContainText('연습');
	await page.close();
	await expect(menu(view)).toContainText('끊김');
	await menu(view).click();
	await expect(button(view, '앞 장면부터 다시')).toBeDisabled();
	await button(view, '회차 마무리').click();
	const [run] = await runs(view);
	expect(run.editingMs).toBeGreaterThan(0);
	expect(run.pausedMs).toBeGreaterThan(0);
	expect(run.disconnectedMs).toBeGreaterThan(0);
	await site.check(site.original);
});

test('표시한 장면을 읽을 때는 계속 재고 노트 추가와 수정 요청을 작성할 때만 편집으로 센다', async ({ page, site }) => {
	const view = await open(page, site.url + '/decks/demo', 1);
	await button(view, '재기 시작').click();
	await start(view);
	await view.keyboard.press('r');
	const memo = view.getByRole('textbox', { name: '개인 메모' });
	await memo.fill('강조할 부분');
	await memo.press('Control+Enter');
	await expect(memo).toBeHidden();
	await view.keyboard.press('o');
	await button(view, '표시한 장면만').click();
	const clock = view.locator('.ph-presenter-clock');
	for (const name of ['노트에 추가', '수정 요청']) {
		await expect(menu(view)).toContainText('연습');
		await button(view, name).click();
		await expect(menu(view)).toContainText('편집');
		const held = await menu(view).innerText();
		await expect(clock).not.toHaveText(await clock.innerText());
		expect(await menu(view).innerText()).toBe(held);
		await button(view, '취소').click();
		await expect(menu(view)).toContainText('연습');
	}
	await view.keyboard.press('Escape');
	await finish(view);
	await site.check(site.original);
});

test('브라우저가 삭제와 저장을 막으면 원래 회차를 그대로 두고 이 창에만 남은 결과를 알린다', async ({ page }) => {
	const view = await open(page);
	await start(view);
	await finish(view);
	await view.evaluate(() => {
		Storage.prototype.removeItem = () => { throw new DOMException('차단', 'SecurityError'); };
	});
	await button(view, '이 회차 삭제').click();
	await button(view, '삭제').click();
	await expect(panel(view)).toContainText('삭제를 확인하지 못했습니다');
	expect(await runs(view)).toHaveLength(1);
	await button(view, '닫기').click();
	await view.evaluate(() => {
		Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('차단', 'SecurityError'); } });
	});
	await start(view);
	await finish(view);
	await expect(panel(view)).toContainText('이 창에만 보관');
	await button(view, '닫기').click();
	await view.reload();
	await at(view, 3);
	await menu(view).click();
	await button(view, '지난 연습 1회').click();
	await expect(panel(view)).not.toContainText('이 창에만 보관');
});
