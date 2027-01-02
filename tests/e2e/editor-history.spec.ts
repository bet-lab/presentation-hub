/** 덱의 이력에서 지난 판을 골라 보고, 덱 전체나 구간 하나를 되돌린 결과를 화면과 커밋에서 본다. */
import { expect, type Locator, type Page } from '@playwright/test';
import { button, format, heading, open, order, outline, test, type Site } from './editor-list-fixture.ts';
import { drawn } from '../helpers/hub-editing.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 15_000, timezoneId: 'Asia/Seoul' });
test.setTimeout(240_000);

/** 저장 하나에 빌드와 그려 보는 검사가 든다. */
const SAVE = { timeout: 90_000 };
const READ = { timeout: 45_000 };
const [p, q, r, s, t, u] = outline.segments;
const titled = (segment: typeof p, title: string) => ({ ...segment, props: { title } });
/** 구간 2가 앞에 있고, 자유 배치 구간이 하나 더 있고, 이어진 구간의 글이 다르다. */
const old: DeckJson = {
	...outline, title: '옛 차례', segments: [
		q, titled(p, '옛 구간 1'), r, titled(s, '옛 이어진 장면'), titled(t, '옛 이어진 장면'), u,
		{ ...p, id: 'x', scene: 'free-layout', props: { boxes: [{
			kind: 'text', x: 80, y: 60, width: 600, height: 90, rotation: 0, appear: 0, text: '빠진 구간', font: '--font-heading', color: '--color-text-primary'
		}] } }
	]
};
/** 구간 2의 칸은 지금 장면에 없다. */
const reshaped: DeckJson = { ...outline, segments: [titled(p, '더 옛 구간 1'), { ...q, props: { heading: '옛 칸' } }, r] };
const retired: DeckJson = { ...outline, theme: 'retired', segments: [titled(p, '첫 글')] };
const file = 'decks/outline/deck.json';
const past = [
	{ at: '2026-12-21T10:00:00+09:00', title: '덱 outline 생성', files: { [file]: format(retired) } },
	{ at: '2026-12-21T11:00:00+09:00', title: '손으로 고침', files: { [file]: format(outline).replace('"v": 1', '"v": 99') } },
	{ at: '2026-12-23T09:10:00+09:00', title: '실험 작업 사본 저장', files: { [file]: format(reshaped) } },
	{ at: '2026-12-23T11:20:00+09:00', title: '덱 outline 저장 (setProps)', files: { [file]: format({ ...old, title: '옛 차례 초안' }) } },
	{ at: '2026-12-23T11:25:00+09:00', title: '덱 outline 저장 (setDeck)', files: { [file]: format(old) } },
	{ at: '2026-12-23T13:00:00+09:00', title: '덱 outline 삭제', files: { [file]: null } }
];
test.use({ more: { past, at: '2026-12-24T16:14:00+09:00' } });

const opener = (page: Page) => button(page, '이력');
const panel = (page: Page) => page.getByRole('region', { name: '이력', exact: true });
const rows = (page: Page) => panel(page).locator('[data-version]');
/** 시험이 도는 동안 같은 때에 저장해도 정해 둔 판은 그 아래에 있다. */
const at = (page: Page, time: string) => rows(page).filter({ hasText: time }).last();
const bar = (page: Page) => page.locator('[data-history-bar]');
const whole = (page: Page) => button(bar(page), '이때로 되돌리기');
const one = (page: Page) => button(bar(page), '이 슬라이드만 되돌리기');
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const raw = (site: Site) => site.git('show', 'HEAD:' + file);
const state = (page: Page) => page.locator('[data-save-status]');

async function openHistory(page: Page, count: number) {
	await opener(page).click();
	await expect(rows(page)).toHaveCount(count, READ);
}

/** 판을 골라 무대 위의 줄과 구간 목록이 그 판이 될 때까지 기다린다. */
async function look(page: Page, row: Locator, deck: Pick<DeckJson, 'segments'>) {
	await row.click();
	await expect(row).toHaveAttribute('aria-current', 'true', READ);
	await expect(bar(page)).toBeVisible();
	await order(page, deck.segments);
}

/** 다른 탭이나 에이전트가 허브로 저장한 것이다. */
async function saveOutside(page: Page, site: Site, deck: DeckJson) {
	const api = site.url + '/api/decks/' + deck.id;
	const now = await page.request.get(api);
	const answer = await page.request.put(api, {
		data: format(deck), ...SAVE,
		headers: { origin: site.url, 'if-match': now.headers().etag ?? '', 'x-deck-operations': 'setProps', 'content-type': 'application/json' }
	});
	expect(answer.status(), await answer.text()).toBe(204);
}

test('판을 고르면 목록과 무대가 그 판이 되고, 고칠 수 없으며, Esc로 지금 판에 돌아온다', async ({ page, site }) => {
	await page.clock.setFixedTime(new Date('2026-12-24T18:00:00+09:00'));
	await open(page, site, outline);
	await openHistory(page, 6);
	await expect(opener(page)).toHaveAttribute('aria-pressed', 'true');
	await expect(panel(page).getByRole('heading', { name: '이력', exact: true })).toBeFocused();
	await expect(page.getByRole('radio', { name: '내용' })).toHaveCount(0);
	await expect(panel(page).getByRole('heading', { level: 3 })).toHaveText(['오늘', '어제', '12월 21일 (월)']);
	expect(await rows(page).evaluateAll((all) => all.map((row) => row.textContent?.trim().replace(/\s+/g, ' ')))).toEqual([
		'16:14 슬라이드 6장 더함 지금 덱 hub-test · 허브 밖의 변경',
		'13:00 덱을 삭제함 hub-test 덱을 삭제한 때라 볼 내용이 없습니다.',
		'11:25 「구간 2」 외 1장 고침 · 슬라이드 4장 더함 · 「구간 1」 옮김 · 덱 제목 바꿈 hub-test · 편집기에서 저장 2번 · 11:20부터',
		'09:10 「구간 1」 외 1장 고침 · 「이어진 장면」 외 2장 뺌 hub-test · 파일로 고침',
		'11:00 「구간 1」 고침 · 슬라이드 5장 더함 · 테마 바꿈 hub-test · 허브 밖의 변경',
		'10:00 「구간 1」 더함 hub-test · 덱을 만듦'
	]);
	await expect(rows(page).first()).toHaveAttribute('aria-current', 'true');

	await test.step('지운 판은 고를 수 없고, 지금 형식으로 읽을 수 없는 판은 열어 본 뒤 까닭이 남는다', async () => {
		await expect(at(page, '13:00')).toHaveAttribute('aria-disabled', 'true');
		await at(page, '13:00').click({ force: true });
		await at(page, '11:00').click();
		await expect(at(page, '11:00')).toContainText('지금 허브에서 열 수 없는 옛 형식입니다.', READ);
		await expect(at(page, '11:00')).toHaveAttribute('aria-disabled', 'true');
		await expect(bar(page)).toHaveCount(0);
		await order(page, outline.segments);
	});

	const address = page.url();
	const drawing = page.waitForRequest((request) => {
		const { pathname, searchParams } = new URL(request.url());
		return pathname === '/decks/outline/picture' && searchParams.get('segment') === 'p' && searchParams.has('at');
	});
	await look(page, at(page, '11:25'), old);
	await expect(bar(page)).toContainText('12월 23일 11:25의 덱');
	await expect(bar(page)).toContainText('되돌리면 슬라이드 3장이 바뀌고 1장이 돌아오고 1장의 순서가 바뀌고 덱 제목 설정이 바뀝니다.');
	// 보던 구간이 그 판에도 있으면 그대로 본다
	await expect(heading(page, 'p')).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('[data-group="p"] [data-version-mark]')).toContainText('고침');
	await expect(heading(page, 'p')).toHaveAccessibleDescription(/고침/);
	await expect(page.locator('[data-group="x"] [data-version-mark]')).toHaveText('더함');
	await expect(page.locator('[data-group="r"] [data-version-mark]')).toHaveCount(0);
	await drawn(page, 'p');
	await expect(page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])').getByText('옛 구간 1')).toBeVisible();
	const commit = await at(page, '11:25').getAttribute('data-version');
	expect(new URL((await drawing).url()).searchParams.get('at')).toBe(commit);
	const picture = page.locator('[data-group="p"] [data-picture]');
	await expect(picture).toHaveAttribute('data-picture', 'drawn', READ);
	await expect.poll(() => picture.locator('img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0), READ).toBe(true);
	expect(page.url()).toBe(address);
	await expect(page.getByRole('heading', { name: '차례', exact: true })).toBeVisible();

	await test.step('이어진 구간은 하나만 되돌릴 수 없는 까닭을 누르기 전에 적는다', async () => {
		await heading(page, 's').click();
		await expect(bar(page)).toContainText('이어진 슬라이드는 함께 되돌려야 합니다.');
		await expect(one(page)).toBeDisabled();
		await expect(whole(page)).toBeEnabled();
		await heading(page, 'r').click();
		await expect(bar(page)).toContainText('이 슬라이드는 지금 덱과 같습니다.');
		await expect(one(page)).toBeDisabled();
	});

	await test.step('막는 것: 슬라이드 추가, 구간 복제와 삭제, 되돌리기 단추', async () => {
		await heading(page, 'p').click();
		for (const name of ['슬라이드 추가', '슬라이드 복제', '슬라이드 삭제', '되돌리기', '다시 실행']) await expect(button(page, name)).toBeDisabled();
	});
	await test.step('막는 것: 구간을 끌거나 키보드로 옮기기', async () => {
		await heading(page, 'p').focus();
		await page.keyboard.press('Space');
		await expect(page.locator('[data-lifted]')).toHaveCount(0);
		await heading(page, 'p').click();
		await page.keyboard.press('Alt+ArrowDown');
		const [from, to] = [await heading(page, 'p').boundingBox(), await heading(page, 'q').boundingBox()];
		if (!from || !to) throw new Error('보이지 않는 줄');
		await page.mouse.move(from.x + 60, from.y + from.height / 2);
		await page.mouse.down();
		await page.mouse.move(to.x + 60, to.y + 4, { steps: 8 });
		await expect(page.locator('[data-lifted]')).toHaveCount(0);
		await page.mouse.up();
		await order(page, old.segments);
	});
	await test.step('막는 것: 복제, 삭제, 잘라내기, 멈춤점, 되돌리기 단축키', async () => {
		await heading(page, 'p').click();
		for (const key of ['ControlOrMeta+d', 'Delete', 'ControlOrMeta+x', 'b', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z']) await page.keyboard.press(key);
		await order(page, old.segments);
		await expect(bar(page)).toBeVisible();
	});
	await test.step('막는 것: 구간 메뉴는 복사만 남는다', async () => {
		await heading(page, 'p').click({ button: 'right' });
		const items = page.getByRole('menuitem');
		await expect(items).toHaveCount(13);
		for (const name of ['내보내기…', '에이전트용 주소 복사']) await expect(page.getByRole('menuitem', { name })).toBeDisabled();
		await expect(page.locator('[role="menuitem"]:not([aria-disabled="true"])')).toHaveText([/^\s*복사/]);
		await page.keyboard.press('Escape');
		await expect(items).toHaveCount(0);
		// 메뉴를 닫은 Esc는 지난 판을 떠나지 않는다
		await expect(bar(page)).toBeVisible();
	});
	await test.step('막는 것: 내보내기, 주소 복사, 영역 선택과 요청', async () => {
		await expect(button(page.locator('[data-editor-bar]'), '내보내기')).toBeDisabled();
		await expect(button(page.locator('.stage-title'), '에이전트용 주소 복사')).toBeDisabled();
		await expect(button(page, '영역 선택')).toBeDisabled();
		await expect(button(page, '요청 남기기')).toBeDisabled();
	});
	await test.step('막는 것: 시간축의 멈춤점과 슬라이드 설정', async () => {
		for (const name of ['멈춤 지점 추가', '슬라이드 설정']) await expect(button(page, name)).toBeDisabled();
	});
	await test.step('막는 것: 무대에서 요소 고르기', async () => {
		const title = page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])').getByText('옛 구간 1');
		const box = await title.boundingBox();
		if (!box) throw new Error('보이지 않는 글');
		await page.mouse.click(box.x + 10, box.y + box.height / 2);
		await page.waitForTimeout(700);
		await expect(page.locator('[data-element-layer][data-picked]')).toHaveCount(0);
	});
	await test.step('막는 것: 자유 배치 도구', async () => {
		await heading(page, 'x').click();
		await drawn(page, 'x');
		const tools = page.locator('[data-slot="free-layout-tools"]');
		await expect(tools).toBeVisible();
		await expect(tools.locator('button:not(:disabled)')).toHaveCount(0);
		await expect(one(page)).toBeEnabled();
	});

	await heading(page, 'x').click();
	await page.keyboard.press('Escape');
	await order(page, outline.segments);
	await expect(bar(page)).toHaveCount(0);
	await expect(opener(page)).toBeFocused();
	await expect(rows(page).first()).toHaveAttribute('aria-current', 'true');
	// 그 판에만 있던 구간을 보다 돌아오면 가까운 앞 구간이다
	await expect(heading(page, 'u')).toHaveAttribute('aria-current', 'true');

	await test.step('장면이 바뀐 구간이 있는 판과 테마가 없는 판은 까닭을 적고, 보이는 구간은 되돌릴 수 있다', async () => {
		await heading(page, 'p').click();
		await look(page, at(page, '09:10'), { segments: [p, r] });
		await expect(bar(page)).toContainText('슬라이드 1장은 그 뒤에 컴포넌트가 바뀌어 여기에 보이지 않고, 덱 전체를 이때로 되돌릴 수 없습니다.');
		await expect(whole(page)).toBeDisabled();
		await expect(one(page)).toBeEnabled();
		await look(page, at(page, '10:00'), retired);
		await expect(bar(page)).toContainText('그때의 테마(retired)가 지금 없어 덱 전체를 이때로 되돌릴 수 없습니다.');
		await expect(whole(page)).toBeDisabled();
		await expect(one(page)).toBeEnabled();
	});

	// 발표 문서는 지금 판을 보인다. 지난 판을 보면서 열면 다른 덱이 나온다
	await expect(button(page, '슬라이드 쇼 · 여기부터 (새 탭)')).toBeDisabled();
	await button(bar(page), '지금 덱 보기').click();
	await order(page, outline.segments);
	await expect(button(page, '슬라이드 쇼 · 여기부터 (새 탭)')).toBeEnabled();
	await expect(opener(page)).toBeFocused();
	await look(page, at(page, '11:25'), old);
	await button(page, '이력 닫기').click();
	await order(page, outline.segments);
	await expect(panel(page)).toHaveCount(0);
	await expect(page.getByRole('radio', { name: '내용' })).toBeVisible();
	await expect(opener(page)).toBeFocused();
	expect(await raw(site)).toBe(format(outline));
	expect(await site.git('status', '--porcelain')).toBe('');
});

test('덱 전체와 구간 하나를 한 단계로 되돌리고, 알림의 취소와 ⌘Z로 처음 바이트에 돌아온다', async ({ page, site }) => {
	await open(page, site, outline);
	await openHistory(page, 6);
	await look(page, at(page, '11:25'), old);
	await whole(page).click();
	const all = toast(page, '12월 23일 11:25의 덱으로 되돌렸습니다.');
	await expect(all).toBeVisible();
	// 바쁜 기기에서는 저장이 알림의 30초보다 오래 걸린다. 포인터를 올려 둔 동안에는 그 시간이 흐르지 않는다.
	await all.hover();
	await expect(panel(page)).toHaveCount(0);
	await order(page, old.segments);
	await page.keyboard.press('ControlOrMeta+s');
	await expect(state(page)).toHaveText('저장됨', SAVE);
	// 되돌린 파일은 그 판의 바이트와 같다
	expect(await raw(site)).toBe(format(old));
	await button(all, '취소').click();
	await order(page, outline.segments);
	await expect(all).toHaveCount(0);
	await page.keyboard.press('ControlOrMeta+s');
	await expect(state(page)).toHaveText('저장됨', SAVE);
	expect(await raw(site)).toBe(format(outline));

	// 되돌린 저장은 앞뒤의 저장과 묶지 않아, 곧 취소해도 되돌린 판이 목록에 남는다
	await openHistory(page, 8);
	await expect(rows(page).nth(1)).toContainText('이력에서 되돌림');
	await look(page, at(page, '11:25'), old);
	await heading(page, 'x').click();
	await one(page).click();
	const single = toast(page, '이 슬라이드를 ');
	await expect(single).toContainText('12월 23일 11:25의 내용으로 되돌렸습니다.');
	await single.hover();
	await expect(panel(page)).toBeVisible();
	const added = { ...outline, segments: [...outline.segments, ...old.segments.slice(6)] };
	await order(page, added.segments);
	await expect(heading(page, 'x')).toHaveAttribute('aria-current', 'true');
	await page.keyboard.press('ControlOrMeta+s');
	await expect(state(page)).toHaveText('저장됨', SAVE);
	expect(await raw(site)).toBe(format(added));
	// 뒤에 다른 것을 고쳤으면 취소가 그것을 대신 되돌리지 않는다
	await heading(page, 'u').click();
	await button(page, '슬라이드 삭제').click();
	await button(single, '취소').click();
	await expect(toast(page, '그 뒤에 덱이 바뀌어 취소하지 않았습니다.')).toBeVisible();
	await expect(toast(page, '그 뒤에 덱이 바뀌어 취소하지 않았습니다.')).toHaveAttribute('data-removed', 'false');
	await page.keyboard.press('ControlOrMeta+z');
	await order(page, added.segments);
	await page.keyboard.press('ControlOrMeta+z');
	await order(page, outline.segments);
	await page.keyboard.press('ControlOrMeta+s');
	await expect(state(page)).toHaveText('저장됨', SAVE);
	expect(await raw(site)).toBe(format(outline));
});

test('보내지 않은 편집을 먼저 저장하고, 보는 동안 온 바깥 변경은 지금 판에만 닿으며, 바로 누른 ⌘Z는 그 변경을 지킨다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'u').click();
	await button(page, '슬라이드 삭제').click();
	const mine = { ...outline, segments: outline.segments.slice(0, 5) };
	await order(page, mine.segments);
	await opener(page).click();
	await expect(rows(page)).toHaveCount(7, SAVE);
	expect(await raw(site)).toBe(format(mine));
	await expect(rows(page).first()).toContainText('편집기에서 저장');

	await look(page, at(page, '11:25'), old);
	await heading(page, 'x').click();
	const theirs = { ...mine, title: '바깥 제목', segments: mine.segments.map((row) => row.id === 'r' ? titled(row, '바깥에서 고침') : row) };
	await saveOutside(page, site, theirs);
	await expect(page.getByRole('heading', { name: '바깥 제목', exact: true })).toBeVisible(READ);
	// 보던 판, 구간과 고른 줄은 그대로다
	await order(page, old.segments);
	await expect(heading(page, 'x')).toHaveAttribute('aria-current', 'true');
	await expect(at(page, '11:25')).toHaveAttribute('aria-current', 'true');
	await expect(rows(page).first()).toContainText('덱 제목 바꿈', READ);
	await expect(rows(page).first()).toContainText('지금 덱');
	await expect(bar(page)).toContainText('되돌리면 슬라이드 4장이 바뀌고 2장이 돌아오고');
	await whole(page).click();
	await order(page, old.segments);
	await page.keyboard.press('ControlOrMeta+z');
	await order(page, theirs.segments);
	await page.keyboard.press('ControlOrMeta+s');
	await expect(state(page)).toHaveText('저장됨', SAVE);
	expect(await raw(site)).toBe(format(theirs));
});

test('보내기 창을 연 뒤에 지난 판이 나타나도 이동과 복사는 지금 판의 구간을 보낸다', async ({ page, site }) => {
	const dialog = page.getByRole('dialog', { name: /다른 덱으로 보내기$/ });
	const received = async () => {
		const deck: DeckJson = JSON.parse(await site.git('show', 'HEAD:decks/article/deck.json'));
		return deck.segments.map(({ props }) => props.title);
	};
	/** 판을 고르고, 그 답이 오기 전에 구간의 메뉴로 창을 연 뒤 답을 놓는다. */
	async function sendLate(time: string, id: string, way: '이동' | '복사') {
		const held = Promise.withResolvers<void>();
		await page.route('**/api/decks/outline/history/*', async (route) => { await held.promise; await route.continue(); });
		await at(page, time).click();
		await heading(page, id).click({ button: 'right' });
		await page.getByRole('menuitem', { name: `다른 덱으로 ${way}…` }).click();
		await dialog.locator('label').filter({ hasText: '글' }).click();
		await expect(dialog.getByRole('combobox', { name: '넣을 위치' })).toBeEnabled(READ);
		await expect(bar(page)).toHaveCount(0);
		held.resolve();
		await expect(bar(page)).toBeVisible(READ);
		await expect(dialog.getByRole('alert')).toHaveCount(0);
		await button(dialog.locator('[data-slot="dialog-footer"]'), way).click();
		await expect(toast(page, `슬라이드 1장을 「글」 덱으로 ${way}했습니다.`)).toBeVisible(SAVE);
	}
	await open(page, site, outline);
	await openHistory(page, 6);

	await sendLate('11:25', 'p', '이동');
	// 옮긴 결과는 지금 판에서 보인다
	await expect(bar(page)).toHaveCount(0);
	const left = { ...outline, segments: outline.segments.slice(1) };
	await order(page, left.segments);
	expect(await received()).toEqual(['글의 시작', '구간 1']);
	expect(await raw(site)).toBe(format(left));

	// 고른 구간이 없는 판이 나타나도 막지 않고, 보던 판에 머문다
	await sendLate('09:10', 'u', '복사');
	await expect(bar(page)).toContainText('12월 23일 09:10의 덱');
	expect(await received()).toEqual(['글의 시작', '구간 1', '구간 6']);
	expect(await raw(site)).toBe(format(left));

	// 옮긴 구간을 이력에서 되돌린 뒤 받는 덱에서 지우면, 하나만 남은 구간은 취소나 ⌘Z로 빠지지 않는다
	await heading(page, 'p').click();
	await one(page).click();
	const single = toast(page, '이 슬라이드를 ');
	await expect(single).toBeVisible();
	await button(toast(page, '되돌린 슬라이드가 「글」 덱에도 남아 있습니다.'), '받는 덱에서 삭제').click();
	await expect(toast(page, '「글」 덱에서 삭제했습니다.')).toBeVisible(SAVE);
	await expect(single).toHaveCount(0);
	expect(await received()).toEqual(['글의 시작', '구간 6']);
	await heading(page, 'p').click();
	await page.keyboard.press('ControlOrMeta+z');
	const back = { ...left, segments: [reshaped.segments[0], ...left.segments] };
	await order(page, back.segments);
	await page.keyboard.press('ControlOrMeta+s');
	await expect(state(page)).toHaveText('저장됨', SAVE);
	expect(await raw(site)).toBe(format(back));
});

test('저장하지 못한 동안에는 이력을 보이되 되돌리지 못하는 까닭을 적고, 목록을 읽지 못하면 다시 읽게 한다', async ({ page, site }) => {
	const list = '**/api/decks/outline/history';
	await page.route(list, (route) => route.fulfill({ status: 503, json: { message: '현재 상태를 확인할 수 없습니다.' } }));
	await open(page, site, outline);
	let asked = 0;
	page.on('request', (request) => { if (request.url().endsWith('/history')) asked++; });
	await opener(page).click();
	await expect(panel(page).getByRole('alert')).toHaveText('이력을 읽지 못했습니다.', READ);
	await page.waitForTimeout(1500);
	expect(asked).toBe(1);
	await page.unroute(list);
	await button(panel(page), '다시 읽기').click();
	await expect(rows(page)).toHaveCount(6, READ);
	await expect(panel(page).getByRole('alert')).toHaveCount(0);

	const deck = '**/api/decks/outline';
	await page.route(deck, (route) => route.request().method() === 'PUT' ? route.fulfill({ status: 500, body: '' }) : route.continue());
	await heading(page, 'u').click();
	await button(page, '슬라이드 삭제').click();
	await page.keyboard.press('ControlOrMeta+s');
	await expect(state(page)).toHaveText('저장 못 함', READ);
	// 저장하지 못한 편집이 있으면 맨 위의 판은 편집기의 덱이 아니다. 고르면 저장된 덱을 보인다
	await expect(rows(page).first()).not.toContainText('지금 덱');
	await look(page, rows(page).first(), outline);
	await expect(bar(page)).toContainText('되돌리면 슬라이드 1장이 돌아옵니다. 지금 덱을 저장하지 못해 되돌릴 수 없습니다.');
	await look(page, at(page, '11:25'), old);
	await expect(bar(page)).toContainText('지금 덱을 저장하지 못해 되돌릴 수 없습니다.');
	await expect(whole(page)).toBeDisabled();
	await expect(one(page)).toBeDisabled();
	await page.unroute(deck);
	await page.keyboard.press('ControlOrMeta+s');
	await expect(state(page)).toHaveText('저장됨', SAVE);
	await expect(rows(page).first()).toContainText('지금 덱', READ);
	await expect(whole(page)).toBeEnabled();
	await order(page, old.segments);
});

test.describe('판이 많은 덱과 좁은 화면', () => {
	const long = (n: number): DeckJson => ({ ...outline, id: 'long', title: '긴 이력 ' + n, segments: [titled(p, '글 ' + n), q, r] });
	const saves = Array.from({ length: 34 }, (_, n) => ({
		at: new Date(Date.UTC(2026, 10, 1 + Math.floor(n / 6), n % 6)).toISOString(), title: '덱 long 저장 (setProps)', files: { 'decks/long/deck.json': format(long(n)) }
	}));
	test.use({ more: { past: saves, decks: [long(34)], at: '2026-12-01T09:00:00+09:00' } });

	test('이전 이력을 이어 읽고, 새 저장이 생겨도 보던 줄이 제자리에 있으며, 한 판뿐인 덱에는 지금 판만 있다', async ({ page, site }) => {
		await open(page, site, long(34));
		await openHistory(page, 30);
		await button(panel(page), '이전 이력 더 보기').click();
		await expect(rows(page)).toHaveCount(35, READ);
		await expect(button(panel(page), '이전 이력 더 보기')).toHaveCount(0);
		const row = rows(page).nth(20);
		await look(page, row, long(14));
		await expect(bar(page)).toContainText('슬라이드 1장이 바뀌고');
		const kept = page.locator(`[data-version="${await row.getAttribute('data-version')}"]`);
		const before = await kept.boundingBox();
		await saveOutside(page, site, long(99));
		await expect(rows(page)).toHaveCount(36, READ);
		await expect(kept).toHaveAttribute('aria-current', 'true');
		await expect.poll(async () => Math.abs(((await kept.boundingBox())?.y ?? 0) - (before?.y ?? 0))).toBeLessThanOrEqual(1);

		await open(page, site);
		await openHistory(page, 1);
		await expect(rows(page)).toContainText('지금 덱');
	});

	test('390px에서 판을 고르면 무대와 되돌리기 단추가 보이고, 누르는 곳이 44px이며, 옆으로 넘치지 않는다', async ({ page, site }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await open(page, site, long(34));
		await openHistory(page, 30);
		await expect(panel(page).getByRole('heading', { name: '이력', exact: true })).toBeInViewport();
		await rows(page).nth(12).scrollIntoViewIfNeeded();
		await look(page, rows(page).nth(12), long(22));
		await drawn(page, 'p');
		await expect(bar(page)).toBeInViewport({ ratio: 1 });
		await expect(page.locator('[data-canvas-wrap]')).toBeInViewport({ ratio: 1 });
		// 위에 붙은 두 줄에 가리지 않는다
		expect(await bar(page).evaluate((node) => {
			const { left, top } = node.getBoundingClientRect();
			return node.contains(document.elementFromPoint(left + 20, top + 4));
		})).toBe(true);
		for (const target of [opener(page), whole(page), one(page), button(bar(page), '지금 덱 보기'), button(page, '이력 닫기')]) {
			await target.scrollIntoViewIfNeeded();
			// 단추의 가운데에서 가로와 세로로 재어 이 단추가 받는 길이다
			const [wide, tall] = await target.evaluate((node) => {
				const box = node.getBoundingClientRect();
				const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
				const steps = Array.from({ length: 121 }, (_, index) => index / 2 - 30);
				const count = (hit: (step: number) => Element | null) => steps.filter((step) => node.contains(hit(step))).length / 2;
				return [count((step) => document.elementFromPoint(x + step, y)), count((step) => document.elementFromPoint(x, y + step))];
			});
			expect(Math.min(wide, tall), await target.getAttribute('aria-label') ?? await target.innerText()).toBeGreaterThanOrEqual(43.5);
		}
		expect((await rows(page).nth(12).boundingBox())?.height).toBeGreaterThanOrEqual(44);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
	});
});
