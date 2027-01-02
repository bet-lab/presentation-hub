/** 편집기에서 확정한 연산을 새 탭, 실제 HTTP 응답, 작업 파일과 커밋으로 대조한다. */
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page, type Route } from '@playwright/test';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { source, tag, test, type Site } from '../helpers/editor-save.ts';
import { axe } from '../helpers/hub-screen.ts';
import { clipboard } from '../helpers/library-e2e.ts';

const api = '/api/decks/demo';
const match = '**' + api;
const wait = { timeout: 60_000 };
test.describe.configure({ timeout: 180_000 });

/** 같은 글을 가진 팔레트·알림과 편집기의 동작을 구분한다. */
const button = (page: Page, name: string) => page.locator('[data-deck-editor]').getByRole('button', { name, exact: true });
/** 머리줄은 전송 중인 연산도 저장 전으로 표시해야 한다. */
const status = (page: Page) => page.locator('[data-save-status]');
const overwriting = (page: Page) => page.getByRole('dialog', { name: '다른 곳에서 저장한 덱을 덮어쓸까요?' });
/** 배너에서 확인 창을 열고 덮어쓴다. */
async function overwrite(page: Page) {
	await button(page, '덮어쓰기').click();
	await overwriting(page).getByRole('button', { name: '덮어쓰기' }).click();
}
/** 구간의 제목이 같아도 각 구간의 순서와 정지 자리를 구별한다. */
const rows = (page: Page) => page.locator('[data-segment-id]');

/** 화면의 성공 표시와 미확인 연산이 비었는지를 함께 확인한다. */
async function saved(page: Page) {
	await expect(status(page)).toHaveText('저장됨', wait);
	await expect(status(page)).toHaveAttribute('data-pending', '0');
	await expect(page.locator('[data-save-banner]')).toHaveCount(0);
}

/** 열어 둔 탭의 메모리와 별개로 방금 연 탭의 목록·제목·정지 자리와 이력을 본다. */
async function open(page: Page, site: Site, deck = site.original) {
	await page.goto(site.url + '/decks/demo/edit');
	await saved(page);
	await expect(page.getByRole('heading', { name: deck.title, exact: true })).toBeVisible();
	await expect(button(page, '되돌리기')).toBeDisabled();
	await expect(rows(page)).toHaveCount(deck.segments.length);
	for (const [index, segment] of deck.segments.entries()) {
		await expect(rows(page).nth(index)).toHaveAttribute('data-segment-id', segment.id);
		// 멈춤점이 없으면 줄 전체가 그 한 단계다
		const points = segment.beats.length ? [segment.range?.[0] ?? 0, ...segment.beats.map(({ at }) => at)] : [];
		const stops = page.locator('[data-stop-grid="' + segment.id + '"] [data-stop]');
		await expect(stops).toHaveText(points.map((_, at) => String(at + 1)));
		expect(await stops.evaluateAll((buttons) => buttons.map((item) => item.getAttribute('title')))).toEqual(
			points.map((point, at) => '장면 ' + (at + 1) + ', 진행도 ' + Math.round(point * 100) + '%')
		);
	}
}

/** 덱을 읽는 GET과 썸네일을 제외하고 이 탭에서 보낸 PUT만 기다린다. */
function nextPut(page: Page) {
	return page.waitForResponse((r) => new URL(r.url()).pathname === api && r.request().method() === 'PUT', wait);
}

/** 확정 직전에 관찰을 시작해 앞 요청의 성공이나 이전의 ‘저장됨’을 잘못 읽지 않는다. */
async function write(page: Page, before: DeckJson, action: () => Promise<void>) {
	const [response] = await Promise.all([nextPut(page), action()]);
	expect(response.request().headers()['if-match']).toBe(tag(before));
	expect(response.status(), response.ok() ? undefined : await response.text()).toBe(204);
	expect(response.headers().etag).toBe(tag(response.request().postDataJSON()));
	await saved(page);
	return response;
}

test('구간을 나누고 옮긴 뒤 새 탭에서 열고, 같은 탭에서 두 번 되돌리면 원문과 목록이 복원된다', async ({ site, page, context }) => {
	const { original } = site;
	const [first, title, ...rest] = original.segments;
	await open(page, site);
	await page.locator('[data-stop-grid="board-rules"] [data-stop="2"]').click();
	const split = await write(page, original, () => button(page, '여기서 나누기').click());
	const id = await rows(page).nth(1).getAttribute('data-segment-id');
	if (!id || original.segments.some((item) => item.id === id)) throw new Error('새 구간 id가 없습니다.');
	const left = { ...first, range: [0, 0.4] as [number, number], beats: [{ at: 0.2 }, { at: 0.4 }] };
	const right = { ...first, id, range: [0.4, 0.6] as [number, number], beats: [{ at: 0.6 }] };
	const divided = { ...original, segments: [left, right, title, ...rest] };
	expect(split.request().postData()).toBe(source(divided));
	await site.check(divided, 'split');
	const moved = { ...original, segments: [left, title, right, ...rest] };
	await write(page, divided, () => rows(page).nth(1).press('Alt+ArrowDown'));
	await site.check(moved, 'split', 'move');
	const next = await context.newPage();
	await open(next, site, moved);
	await next.close();

	await write(page, moved, () => button(page, '되돌리기').click());
	await site.check(divided, 'split', 'move', 'undo');
	await write(page, divided, () => button(page, '되돌리기').click());
	await site.check(original, 'split', 'move', 'undo', 'undo');
	await expect(button(page, '되돌리기')).toBeDisabled();
	await open(await context.newPage(), site);
});

/** 미리보기와 확정을 구분하려고 실제 입력 칸에서 Enter로 끝낸다. */
async function rename(page: Page, title: string) {
	const field = page.getByRole('textbox', { name: '덱 제목' });
	await field.fill(title);
	await field.press('Enter');
	await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
}

/** 같은 원문에서 시작한 두 탭이 서로 다른 제목을 입력한다. */
async function titles(page: Page, site: Site) {
	await open(page, site);
	await page.getByRole('radio', { name: '덱 설정' }).click();
	await expect(page.getByRole('textbox', { name: '덱 제목' })).toBeEditable();
}

test('저장 전 검사가 중단되면 까닭을 알리고 같은 입력을 다시 저장한다', async ({ site, page }) => {
	await titles(page, site);
	const title = '다시 저장할 제목';
	const reason = '검사가 제한 시간을 넘겼습니다. 잠시 뒤 다시 시도하세요.';
	await page.route(match, (route) => route.request().method() === 'PUT'
		? route.fulfill({ status: 424, json: { code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason } })
		: route.continue());
	await Promise.all([nextPut(page), rename(page, title)]);
	await expect(status(page)).toHaveAttribute('data-pending', '1');
	const toast = page.locator('[data-sonner-toast]').filter({ hasText: '고친 내용은 화면에 남아 있습니다.' });
	await expect(toast).toContainText(reason);
	await expect(page.locator('[data-save-banner]')).toContainText(reason);
	await page.unroute(match);
	await write(page, site.original, () => toast.getByRole('button', { name: '다시 시도' }).click());
	await site.check({ ...site.original, title }, 'setDeck');
});

/** 먼저 보낸 요청만 지연한다. 다른 탭의 저장과 412 응답을 모두 실제 허브에서 받는다. */
async function conflict(page: Page, other: Page, before: DeckJson, mine: DeckJson, theirs: DeckJson, action: () => Promise<void>) {
	const release = Promise.withResolvers<void>();
	let held = false;
	const pause = async (route: Route) => {
		if (route.request().method() === 'PUT') {
			held = true;
			await release.promise;
		}
		await route.continue();
	};
	await page.route(match, pause);
	try {
		await action();
		await expect.poll(() => held).toBe(true);
		await expect(status(page).getByText('저장 중', { exact: true })).toBeVisible();
		await write(other, before, () => rename(other, theirs.title));
		const rejected = nextPut(page);
		release.resolve();
		const response = await rejected;
		expect(response.status()).toBe(412);
		expect(response.request().headers()['if-match']).toBe(tag(before));
		expect(response.request().postData()).toBe(source(mine));
		await expect(page.locator('[data-save-banner]')).toContainText('다른 곳에서 바뀜', wait);
		await expect(status(page)).toHaveText('저장 못 함');
		await expect(status(page)).toHaveAttribute('data-pending', '1');
		await expect(page.getByRole('textbox', { name: '덱 제목' })).toHaveValue(mine.title);
	} finally {
		release.resolve();
		await page.unroute(match, pause);
	}
}

test('412 뒤 다시 읽기를 취소하면 편집을 보존하고 확인하면 덧쓰기 없이 바깥 판과 이력을 연다', async ({ site, page, context }) => {
	const other = await context.newPage();
	await titles(page, site);
	await titles(other, site);
	const mine = { ...site.original, title: '나의 무늬' };
	const theirs = { ...site.original, title: '다른 탭의 무늬' };
	// 앞서 알린 복구가 새 충돌과 함께 남으면 서로 다른 상태를 동시에 말한다.
	const toast = page.locator('[data-sonner-toast]');
	await page.evaluate(() => window.dispatchEvent(new Event('offline')));
	await expect(toast).toContainText('연결이 끊겼습니다.');
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await expect(toast).toContainText('편집 내용을 확인했습니다.');
	await conflict(page, other, site.original, mine, theirs, () => rename(page, mine.title));
	await expect(toast).toHaveCount(0);
	await site.check(theirs, 'setDeck');

	const dialog = page.getByRole('dialog', { name: '다른 곳에서 저장한 덱을 열까요?' });
	// 창을 띄운 사이 연결이 끊기면 그 단추는 누를 수 없다. 초점은 저장 상태로 간다.
	await button(page, '다시 읽기').click();
	await page.evaluate(() => window.dispatchEvent(new Event('offline')));
	await dialog.getByRole('button', { name: '취소' }).click();
	await expect(status(page)).toBeFocused();
	const again = page.waitForResponse((r) => new URL(r.url()).pathname === api && r.request().method() === 'GET', wait);
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await again;
	await expect(page.locator('[data-save-banner]')).toContainText('내 편집을 보존했습니다.', wait);

	await button(page, '다시 읽기').click();
	await expect(dialog).toContainText('그 덱을 열면 아직 저장하지 않은 아래 편집이 사라집니다.');
	await expect(dialog).toContainText('덱 설정: 덱 제목');
	await expect(dialog.getByRole('listitem')).toHaveCount(0);
	await dialog.getByRole('button', { name: '취소' }).click();
	await expect(button(page, '다시 읽기')).toBeFocused();
	await expect(page.getByRole('textbox', { name: '덱 제목' })).toHaveValue(mine.title);
	await button(page, '다시 읽기').click();
	await dialog.getByRole('button', { name: '그 덱 열기' }).click();
	await saved(page);
	await expect(page.getByRole('textbox', { name: '덱 제목' })).toHaveValue(theirs.title);
	await expect(button(page, '되돌리기')).toBeDisabled();
	await site.check(theirs, 'setDeck');
});

test('덮어쓰기 도중 다시 바뀌면 또 412로 막고 재선택한 최신 판에만 한 번 저장해 다른 탭에도 알린다', async ({ site, page, context }) => {
	const other = await context.newPage();
	await titles(page, site);
	await titles(other, site);
	const mine = { ...site.original, title: '규칙이 만든 무늬' };
	const first = { ...site.original, title: '다른 탭의 첫 편집' };
	const second = { ...site.original, title: '다른 탭의 두 번째 편집' };
	await conflict(page, other, site.original, mine, first, () => rename(page, mine.title));
	await site.check(first, 'setDeck');
	await conflict(page, other, first, mine, second, () => overwrite(page));
	await site.check(second, 'setDeck', 'setDeck');
	await write(page, second, () => overwrite(page));
	await site.check(mine, 'setDeck', 'setDeck', 'setDeck');
	await expect(other.getByRole('textbox', { name: '덱 제목' })).toHaveValue(mine.title, wait);
	await saved(other);
	await expect(button(other, '되돌리기')).toBeDisabled();
});

/** 제목 장면 구간의 제목을 고친 덱이다. */
function retitled(deck: DeckJson, id: string, title: string): DeckJson {
	return { ...deck, segments: deck.segments.map((row) => (row.id === id ? { ...row, props: { ...row.props, title } } : row)) };
}

/** 오른쪽 내용 칸에서 구간 제목을 고친다. */
async function segmentTitleField(page: Page, id: string) {
	await page.locator('[data-segment-id="' + id + '"]').click();
	return page.getByRole('textbox', { name: '제목', exact: true });
}

/** 구간 제목을 고쳐 저장까지 기다린다. */
async function segmentTitle(page: Page, before: DeckJson, id: string, title: string) {
	const field = await segmentTitleField(page, id);
	await field.fill(title);
	await write(page, before, () => field.press('Enter'));
}

/** 이 탭의 첫 저장을 놓아줄 때까지 붙들어, 그사이 다른 곳에서 먼저 저장하게 한다. 놓으면 그 저장은 412로 거절된다. */
async function holdSave(page: Page) {
	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const pause = async (route: Route) => {
		if (route.request().method() === 'PUT') {
			held.resolve();
			await release.promise;
		}
		await route.continue();
	};
	await page.route(match, pause);
	return {
		held: held.promise,
		/** 거절된 저장과, 합쳐서 다시 보낸 저장을 차례로 돌려준다 */
		async release() {
			const rejected = nextPut(page);
			const joined = page.waitForResponse((r) => new URL(r.url()).pathname === api && r.request().method() === 'PUT' && r.ok(), wait);
			release.resolve();
			expect((await rejected).status()).toBe(412);
			const response = await joined;
			await page.unroute(match, pause);
			return response;
		}
	};
}
const merged = (page: Page) => page.locator('[data-sonner-toast]').filter({ hasText: '함께 담았습니다.' });

test('두 탭이 서로 다른 곳을 고치면 묻지 않고 함께 저장하고, 쓰던 글을 지키며, 되돌려도 다른 탭의 편집은 남는다', async ({ site, page, context }) => {
	const other = await context.newPage();
	await titles(page, site);
	await open(other, site);
	const saving = await holdSave(page);
	await rename(page, '나의 무늬');
	await saving.held;
	const theirs = retitled(site.original, 'local-rule', '다른 탭의 규칙');
	await segmentTitle(other, site.original, 'local-rule', '다른 탭의 규칙');
	// 확정하지 않은 글이 있는 채로 합쳐진다.
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	const notes = page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
	await notes.fill('합치는 동안 쓰던 글');

	const both = { ...theirs, title: '나의 무늬' };
	// 알림은 합친 때 뜨고 몇 초 뒤 사라진다. 저장이 끝나기를 기다리면 늦는다.
	const joining = saving.release();
	await expect(merged(page)).toContainText('다른 곳에서 고친 2번 슬라이드를 함께 담았습니다.', wait);
	const response = await joining;
	expect(response.request().headers()['if-match']).toBe(tag(theirs));
	expect(response.request().postData()).toBe(source(both));
	await expect(page.locator('[data-save-banner]')).toHaveCount(0);
	await expect(notes).toHaveValue('합치는 동안 쓰던 글');
	await expect(notes).toBeFocused();
	await expect(status(page)).toHaveText('입력 중');
	await site.check(both, 'setProps', 'setDeck');
	await expect(other.getByRole('heading', { name: '나의 무늬', exact: true })).toBeVisible(wait);

	const [first, ...rest] = both.segments;
	const noted = { ...both, segments: [{ ...first, notes: '합치는 동안 쓰던 글' }, ...rest] };
	await write(page, both, () => notes.press('Tab'));
	await write(page, noted, () => button(page, '되돌리기').click());
	await write(page, both, () => button(page, '되돌리기').click());
	await site.check(theirs, 'setProps', 'setDeck', 'setNotes', 'undo', 'undo');
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test('200번 고친 뒤 바깥 변경을 합치고 되돌리거나 다시 실행해도 바깥 글이 남는다', async ({ site, page }) => {
	await titles(page, site);
	const saving = await holdSave(page);
	for (let i = 1; i <= 200; i++) await rename(page, '발표 ' + i);
	await saving.held;
	await expect(status(page)).toHaveAttribute('data-pending', '200');

	const theirs = retitled(site.original, 'local-rule', '다른 곳에서 고친 규칙');
	await writeFile(deckFile(site), source(theirs));
	await commit(site, '슬라이드 제목 고치기');
	const joined = { ...theirs, title: '발표 200' };
	expect((await saving.release()).request().postData()).toBe(source(joined));
	await saved(page);
	const previous = { ...theirs, title: '발표 199' };
	await write(page, joined, () => button(page, '되돌리기').click());
	expect(await readFile(deckFile(site), 'utf8')).toBe(source(previous));
	await write(page, previous, () => button(page, '다시 실행').click());
	expect(await readFile(deckFile(site), 'utf8')).toBe(source(joined));
});

test('저장하는 사이 파일을 고친 커밋이 들어와도 겹치지 않으면 함께 저장하고 보던 구간에 머문다', async ({ site, page }) => {
	await open(page, site);
	const field = await segmentTitleField(page, 'local-rule');
	const saving = await holdSave(page);
	await field.fill('내가 고친 규칙');
	await field.press('Enter');
	await saving.held;
	const [first, second, third, ...rest] = site.original.segments;
	const added = { ...third, id: 'added', props: { ...third.props, title: '바깥에서 더한 구간' } };
	await writeFile(deckFile(site), source({ ...site.original, segments: [first, second, third, added, ...rest] }));
	await commit(site, '구간 더하기');

	const joining = saving.release();
	await expect(merged(page)).toContainText('다른 곳에서 더한 4번 슬라이드를 함께 담았습니다.', wait);
	await joining;
	await saved(page);
	await expect(rows(page)).toHaveCount(site.original.segments.length + 1);
	await expect(page.locator('[data-segment-id="local-rule"]')).toHaveAttribute('aria-current', 'true');
	await expect(field).toHaveValue('내가 고친 규칙');
	const both = retitled({ ...site.original, segments: [first, second, third, added, ...rest] }, 'local-rule', '내가 고친 규칙');
	expect(await readFile(deckFile(site), 'utf8')).toBe(source(both));
	expect((await axe(page)).filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
});

test('연결이 끊긴 사이 저장한 것은 덮어쓰기 전에 이름으로 보이고, 확인한 때에만 한 번 저장한다', async ({ site, page, context, browser }) => {
	const away = await browser.newContext();
	try {
		const other = await away.newPage();
		await open(page, site);
		await open(other, site);
		const field = await segmentTitleField(page, 'local-rule');
		const mine = retitled(site.original, 'local-rule', '나의 규칙');
		await context.setOffline(true);
		await field.fill('나의 규칙');
		await field.press('Enter');
		await expect(status(page)).toHaveAttribute('data-pending', '1');
		const first = retitled(site.original, 'local-rule', '다른 탭의 규칙');
		await segmentTitle(other, site.original, 'local-rule', '다른 탭의 규칙');
		const puts: Route[] = [];
		await context.setOffline(false);
		await expect(page.locator('[data-save-banner]')).toContainText('다른 곳에서 바뀜', wait);
		await page.route(match, (route) => {
			if (route.request().method() === 'PUT') puts.push(route);
			return route.continue();
		});

		await button(page, '덮어쓰기').click();
		const dialog = overwriting(page);
		await expect(dialog).toContainText('다른 곳에서 저장한 아래 내용이 사라집니다.');
		await expect(dialog.getByRole('listitem')).toHaveText(['「다른 탭의 규칙」 고침']);
		await expect(dialog).not.toContainText('덱 설정');
		expect((await axe(page)).filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
		// 창을 띄운 사이 다시 바뀌면 옛 목록으로는 덮어쓰지 않는다.
		const second = { ...first, title: '다른 탭의 제목' };
		await other.getByRole('radio', { name: '덱 설정' }).click();
		await write(other, first, () => rename(other, second.title));
		await expect(dialog).toContainText('덱이 또 바뀌었습니다. 취소하고 다시 확인해 주세요.', wait);
		await expect(dialog.getByRole('button', { name: '덮어쓰기' })).toBeDisabled();
		// 새 판을 다 읽으면 배너의 단추가 새로 생긴다. 창을 닫으면 그 단추로 돌아간다.
		await expect(page.locator('[data-save-banner]')).toContainText('다른 곳에서 바뀜', wait);
		await dialog.getByRole('button', { name: '취소' }).click();
		await expect(button(page, '덮어쓰기')).toBeFocused();

		await button(page, '덮어쓰기').click();
		await expect(dialog.getByRole('listitem')).toHaveText(['「다른 탭의 규칙」 고침']);
		await expect(dialog).toContainText('덱 설정: 덱 제목');
		expect(puts).toHaveLength(0);
		await write(page, second, () => dialog.getByRole('button', { name: '덮어쓰기' }).click());
		await expect(status(page)).toBeFocused();
		expect(puts).toHaveLength(1);
		await site.check(mine, 'setProps', 'setDeck', 'setProps');
	} finally {
		await away.close();
	}
});

test('바깥에서 덱의 내용이 그대로면 묻지 않고 이어서 저장하며, 함께 담았다고 알리지 않는다', async ({ site, page, context }) => {
	await titles(page, site);
	const mine = { ...site.original, title: '나의 무늬' };
	await context.setOffline(true);
	await rename(page, mine.title);
	// 내용은 같고 들여쓰기만 다른 판을 허브 밖에서 커밋한다.
	await writeFile(deckFile(site), JSON.stringify(site.original) + '\n');
	await commit(site, '들여쓰기');
	await context.setOffline(false);
	await saved(page);
	await expect(merged(page)).toHaveCount(0);
	expect(await readFile(deckFile(site), 'utf8')).toBe(source(mine));
});

test('확인 창을 띄운 사이 다른 덱이 저장돼도 바깥 판이 그대로면 그 확인으로 덮어쓴다', async ({ site, page }) => {
	await titles(page, site);
	const saving = await holdSave(page);
	await rename(page, '나의 무늬');
	await saving.held;
	const theirs = { ...site.original, title: '바깥 제목' };
	await writeFile(deckFile(site), source(theirs));
	await commit(site, '바깥 제목');
	const joined = saving.release();
	await expect(page.locator('[data-save-banner]')).toContainText('다른 곳에서 바뀜', wait);
	await button(page, '덮어쓰기').click();
	const dialog = overwriting(page);
	await expect(dialog).toContainText('덱 설정: 덱 제목');
	// 다른 덱이 저장되면 이 덱도 다시 읽는다. 판이 그대로라 새로 확인할 것이 없다.
	const again = page.waitForResponse((r) => new URL(r.url()).pathname === api && r.request().method() === 'GET', wait);
	const other = await page.request.post(site.url + '/api/decks/other', {
		headers: { Origin: site.url, 'If-None-Match': '*' }, data: { deck: { ...site.original, id: 'other' } }
	});
	expect(other.status(), await other.text()).toBe(201);
	await again;
	await dialog.getByRole('button', { name: '덮어쓰기' }).click();
	await joined;
	await saved(page);
	expect(await readFile(deckFile(site), 'utf8')).toBe(source({ ...site.original, title: '나의 무늬' }));
});

test('외부 파일 때문에 409로 멈추면 초안과 실패 알림을 남기고 파일을 치우면 누르지 않아도 한 번만 저장한다', async ({ site, page }) => {
	await titles(page, site);
	const note = join(site.root, 'outline.md');
	const title = '검토 후 이어서 저장할 무늬';
	// 조회가 먼저 잠긴 것을 알면 제목을 고칠 수 없어 PUT이 나가지 않는다. 첫 PUT까지는 조회에 잠기지 않았다고 답한다.
	let sent = false;
	await page.route(match, async (route) => {
		if (route.request().method() === 'PUT') sent = true;
		if (sent) return route.continue();
		const response = await route.fetch();
		const headers: Record<string, string> = { ...response.headers(), 'x-deck-writable': '1' };
		delete headers['x-deck-held'];
		await route.fulfill({ response, headers });
	});
	await writeFile(note, '바깥에서 작성한 글');
	const [blocked] = await Promise.all([nextPut(page), rename(page, title)]);
	expect(blocked.status()).toBe(409);
	await expect(status(page)).toHaveText('저장 못 함');
	await expect(status(page)).toHaveAttribute('data-pending', '1');
	const toast = page.locator('[data-sonner-toast]').filter({ hasText: '허브 밖에서' });
	await expect(toast).toBeVisible();
	await expect(page.locator('[data-save-banner]')).toContainText('허브 밖에서');
	await expect(page.getByRole('textbox', { name: '덱 제목' })).toHaveValue(title);
	expect(await readFile(note, 'utf8')).toBe('바깥에서 작성한 글');
	await expect(toast.getByRole('button', { name: '다시 시도' })).toBeVisible();
	await write(page, site.original, () => unlink(note));
	await site.check({ ...site.original, title }, 'setDeck');
	const resolved = page.locator('[data-sonner-toast]').filter({ hasText: '편집 내용을 확인했습니다.' });
	await expect(resolved).toBeVisible();
	await resolved.locator('[data-close-button]').click();
	await expect(resolved).toHaveCount(0);
});

test('연결이 끊긴 동안 첫 저장이 실패해도 뒤의 이동까지 재접속 때 자동으로 함께 저장한다', async ({ site, page, context }) => {
	await titles(page, site);
	const title = '다시 연결한 무늬';
	const [first, second, ...rest] = site.original.segments;
	// 끊기는 순간의 조회가 실패하면 판을 몰라 PUT을 보내지 않는다. 보낸 저장이 실패하는 길을 보려고 첫 PUT이 나갈 때까지의 조회에만 연 덱으로 답한다.
	const opened = await page.request.get(site.url + api);
	expect(opened.headers()).toMatchObject({ etag: tag(site.original), 'x-deck-writable': '1' });
	let sent = false;
	await page.route(match, (route) => {
		sent ||= route.request().method() === 'PUT';
		return sent ? route.fallback() : route.fulfill({ response: opened });
	});
	await context.setOffline(true);
	try {
		await expect(page.locator('[data-save-banner]')).toContainText('연결 끊김');
		const failed = page.waitForEvent('requestfailed', (r) => r.method() === 'PUT' && r.url() === site.url + api);
		await rename(page, title);
		expect((await failed).postData()).toBe(source({ ...site.original, title }));
		await expect(status(page)).toHaveText('저장 못 함');
		await rows(page).first().press('Alt+ArrowDown');
		await expect(status(page)).toHaveAttribute('data-pending', '2');
		await expect(rows(page).first()).toHaveAttribute('data-segment-id', second.id);
		await site.check(site.original);
	} finally {
		await context.setOffline(false);
	}
	await saved(page);
	const moved = { ...site.original, title, segments: [second, first, ...rest] };
	await site.check(moved, 'setDeck, move');
	await open(await context.newPage(), site, moved);
});

test('204 응답만 잃으면 보낸 원문을 다시 읽어 전송 중 추가한 이동만 다음 커밋에 남긴다', async ({ site, page }) => {
	await titles(page, site);
	const first = { ...site.original, title: '응답을 잃은 저장' };
	const [a, b, ...rest] = first.segments;
	const final = { ...first, segments: [b, a, ...rest] };
	const release = Promise.withResolvers<void>();
	const committed = Promise.withResolvers<number>();
	const puts: string[] = [];
	await page.route(match, async (route) => {
		const request = route.request();
		if (request.method() !== 'PUT') return route.continue();
		puts.push(request.headers()['if-match']);
		if (puts.length > 1) return route.continue();
		// 실제 커밋을 마치고 브라우저에만 답을 주지 않는다.
		const response = await route.fetch();
		committed.resolve(response.status());
		await release.promise;
		await route.abort();
	});
	try {
		await rename(page, first.title);
		expect(await committed.promise).toBe(204);
		await site.check(first, 'setDeck');
		await expect(status(page).getByText('저장 중', { exact: true })).toBeVisible();
		await expect(status(page).getByText('라이브 · 1건완료 후 닫으세요', { exact: true })).toBeVisible();
		// 안내가 붙어도 덱 제목을 읽을 수 있다.
		const size = page.viewportSize();
		for (const width of [320, 390, 700, 900]) {
			await page.setViewportSize({ width, height: 900 });
			await expect.poll(() => page.locator('[data-editor-bar] h2').evaluate((node) => node.clientWidth)).toBeGreaterThanOrEqual(120);
		}
		if (size) await page.setViewportSize(size);
		await rows(page).first().press('Alt+ArrowDown');
		await expect(status(page)).toHaveAttribute('data-pending', '2');
		await expect(status(page).getByText('라이브 · 2건완료 후 닫으세요', { exact: true })).toBeVisible();
		// 조회하는 사이에 덱 알림이 오면 편집기는 그 응답을 읽지 않고 다시 조회한다. Chrome은 읽지 않은 응답을 끝내지 않으므로 끝까지 받은 조회를 본다.
		const read = page.waitForEvent('requestfinished', {
			predicate: (r) => r.url() === site.url + api && r.method() === 'GET', ...wait
		});
		const next = nextPut(page);
		release.resolve();
		expect(await (await (await read).response())?.text()).toBe(source(first));
		const response = await next;
		expect(response.status()).toBe(204);
		expect(response.request().postData()).toBe(source(final));
		await saved(page);
		expect(puts).toEqual([tag(site.original), tag(first)]);
		await site.check(final, 'setDeck', 'move');
	} finally {
		release.resolve();
	}
});

test('한글 조합 중 Enter와 단축키를 눌러도 이력에 남기지 않고 완성된 제목만 저장한다', async ({ site, page }) => {
	await titles(page, site);
	const field = page.getByRole('textbox', { name: '덱 제목' });
	const title = '무늬를 만드는 한 칸';
	await field.focus();
	// OS 입력기 전환은 자동화할 수 없어 조합 경계와 그 안의 키만 DOM 이벤트로 보낸다.
	await field.evaluate((node: HTMLInputElement) => {
		node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		node.value = '무늬를 만드는 한 ㅋ';
		node.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'ㅋ', isComposing: true }));
	});
	await field.press('Enter');
	await field.dispatchEvent('keydown', { key: '?', code: 'Slash', shiftKey: true, isComposing: true });
	await field.dispatchEvent('keydown', { key: 'Process', code: 'KeyB', isComposing: true });
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(field).toBeFocused();
	await expect(button(page, '되돌리기')).toBeDisabled();
	await expect(status(page)).toHaveText('입력 중');
	await expect(status(page)).toHaveAttribute('data-pending', '0');
	await site.check(site.original);
	await field.evaluate((node: HTMLInputElement, complete) => {
		node.value = complete;
		node.dispatchEvent(new InputEvent('input', { bubbles: true, data: '칸', isComposing: true }));
		node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '칸' }));
	}, title);
	await write(page, site.original, () => field.press('Enter'));
	await site.check({ ...site.original, title }, 'setDeck');
	await expect(field).toHaveValue(title);
});

const deckFile = (site: Site) => join(site.root, 'decks/demo/deck.json');
const commit = (site: Site, message: string) => gitIn(site.root)('commit', '-qam', message);

test('바깥에서 고친 덱을 커밋하면 새로고침 없이 새 제목을 열고 이어서 저장한다', async ({ site, page }) => {
	const outside = { ...site.original, title: '바깥에서 고친 무늬' };
	await titles(page, site);
	await writeFile(deckFile(site), source(outside));
	const banner = page.locator('[data-save-banner]');
	await expect(banner).toContainText('저장 잠김', wait);
	await expect(banner).toContainText('허브 밖에서');
	await expect(page.getByRole('textbox', { name: '덱 제목' })).not.toBeEditable();

	await commit(site, '바깥 수정');
	await expect(page.getByRole('heading', { name: outside.title, exact: true })).toBeVisible(wait);
	await saved(page);
	const mine = { ...outside, title: '이어서 고친 무늬' };
	await write(page, outside, () => rename(page, mine.title));
	expect(JSON.parse(await readFile(deckFile(site), 'utf8')).title).toBe(mine.title);
});

test('칸을 떠나지 않은 글은 바깥 커밋 뒤에도 남고, 같은 칸이 바뀌면 고른 쪽만 저장한다', async ({ site, page }) => {
	await titles(page, site);
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	const notes = page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
	await notes.fill('바깥 변경이 와도 남을 글');
	await expect(status(page)).toHaveText('입력 중');
	const [first, ...rest] = site.original.segments;
	const outside = { ...site.original, title: '바깥 제목' };
	await writeFile(deckFile(site), source(outside));
	await expect(page.locator('[data-save-banner]')).toContainText('저장 잠김', wait);
	await expect(notes).toHaveValue('바깥 변경이 와도 남을 글');
	await commit(site, '바깥 제목');
	await expect(page.getByRole('heading', { name: outside.title, exact: true })).toBeVisible(wait);
	await expect(notes).toHaveValue('바깥 변경이 와도 남을 글');
	await expect(notes).toBeFocused();

	const theirs = { ...outside, segments: [{ ...first, notes: '바깥 노트' }, ...rest] };
	await writeFile(deckFile(site), source(theirs));
	await commit(site, '바깥 노트');
	const choice = page.locator('[data-draft-moved]');
	await expect(choice).toContainText('바깥 노트', wait);
	await notes.press('Tab');
	await expect(status(page)).toHaveText('입력 중');
	await expect(notes).toHaveValue('바깥 변경이 와도 남을 글');
	const mine = { ...theirs, segments: [{ ...first, notes: '바깥 변경이 와도 남을 글' }, ...rest] };
	const response = await write(page, theirs, () => choice.getByRole('button', { name: '내 글 사용' }).click());
	expect(response.request().postData()).toBe(source(mine));
	await expect(choice).toHaveCount(0);
	await expect(notes).toBeFocused();
});

test('쓰던 구간이 바깥에서 지워지면 글을 다른 구간에 쓰지 않고 옮겨 적게 남긴다', async ({ site, page }) => {
	await titles(page, site);
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	await page.getByRole('textbox', { name: '슬라이드 노트', exact: true }).fill('지워진 구간의 글');
	const outside = { ...site.original, segments: site.original.segments.slice(1) };
	await writeFile(deckFile(site), source(outside));
	await commit(site, '첫 구간 삭제');
	const lost = page.locator('[data-draft-lost]');
	await expect(lost.getByRole('textbox')).toHaveValue('지워진 구간의 글', wait);
	await expect(rows(page)).toHaveCount(outside.segments.length);
	await saved(page);
	expect(await readFile(deckFile(site), 'utf8')).toBe(source(outside));
	await lost.getByRole('button', { name: '남긴 글 삭제' }).click();
	await expect(lost).toHaveCount(0);
});

test('쓰던 목록 항목이 바깥에서 지워지면 같은 글이던 다음 항목에도 쓰지 않는다', async ({ site, page }) => {
	const steps = (list: string[]) => ({
		...site.original,
		segments: site.original.segments.map((item) => item.part === 'a' ? { ...item, props: { ...item.props, steps: list } } : item)
	});
	const before = steps(['같은 단계', '같은 단계', '셋째 단계', '넷째 단계']);
	const outside = steps(['같은 단계', '셋째 단계', '넷째 단계']);
	await writeFile(deckFile(site), source(before));
	await commit(site, '같은 단계 둘');
	await open(page, site, before);
	const field = page.locator('[data-at="/steps/0"]');
	await field.fill('지워진 단계의 글');
	await expect(status(page)).toHaveText('입력 중');
	await writeFile(deckFile(site), source(outside));
	await commit(site, '첫 단계 삭제');
	const lost = page.locator('[data-draft-lost]');
	await expect(lost.getByRole('textbox')).toHaveValue('지워진 단계의 글', wait);
	await expect(field).toHaveValue('같은 단계');
	await saved(page);
	expect(await readFile(deckFile(site), 'utf8')).toBe(source(outside));
});

test('초점이 있던 칸이 걷히면 쓰던 글을 남기기만 하고 저장하지 않는다', async ({ site, page }) => {
	await titles(page, site);
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	await page.getByRole('textbox', { name: '슬라이드 노트', exact: true }).fill('저장하지 않을 노트');
	// 초점을 옮기지 않고 칸만 걷는다. Chromium은 요소를 떼기 직전에 blur를 보낸다.
	await page.getByRole('radio', { name: '덱 설정', exact: true }).evaluate((node: HTMLElement) => node.click());
	await expect(page.locator('[data-draft-lost]').getByRole('textbox')).toHaveValue('저장하지 않을 노트');
	const next = { ...site.original, title: '다음에 저장한 제목' };
	await write(page, site.original, () => rename(page, next.title));
	await site.check(next, 'setDeck');
});

test('칸을 떠나지 않은 글이 있으면 새로고침 전에 묻고, 저장 단축키는 한글 자판에서도 바로 저장한다', async ({ site, page }) => {
	await titles(page, site);
	const field = page.getByRole('textbox', { name: '덱 제목' });
	await field.fill('저장 전에 닫지 않을 제목');
	await expect(status(page)).toHaveText('입력 중');
	const asked = page.waitForEvent('dialog');
	const reload = page.evaluate(() => location.reload());
	const dialog = await asked;
	expect(dialog.type()).toBe('beforeunload');
	await dialog.dismiss();
	await reload;
	await expect(field).toHaveValue('저장 전에 닫지 않을 제목');

	const mine = { ...site.original, title: '저장 전에 닫지 않을 제목' };
	const prevented = await field.evaluate((node) => {
		const init = { key: 'ㄴ', code: 'KeyS', metaKey: true, bubbles: true, cancelable: true };
		return !node.dispatchEvent(new KeyboardEvent('keydown', init));
	});
	expect(prevented).toBe(true);
	await saved(page);
	await site.check(mine, 'setDeck');
});

/** 이 브라우저에 적어 둔 확정하지 않은 글의 수. */
const kept = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('deck-draft:')).length);
const leftovers = (page: Page) => page.locator('[data-kept-drafts]');

/** 노트를 쓰다가 적어 두기를 기다린다. 이 탭은 closeUnsaved로 닫는다. */
async function writeNote(page: Page, site: Site, text: string) {
	await page.addInitScript(() => {
		const original = window.fetch.bind(window);
		window.fetch = (input, init) => init?.method === 'PUT' && Reflect.get(window, '__closing') ? new Promise<Response>(() => undefined) : original(input, init);
	});
	await open(page, site);
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	await page.getByRole('textbox', { name: '슬라이드 노트', exact: true }).fill(text);
	await expect.poll(() => kept(page)).toBe(1);
}

/**
 * 쓰던 글을 확정하지 않은 채 묻지 않고 탭을 닫는다. 닫을 때 Chrome이 칸을 떠난 것으로 알려 글이 확정되고, 그 저장은 드물게 서버에 닿는다.
 * 닿으면 저장된 글이라 남은 글로 보이지 않으므로 닫는 동안의 저장만 내보내지 않는다. 그 전에 나간 저장은 막지 않아 시험이 실패한다.
 */
async function closeUnsaved(page: Page) {
	await expect(status(page)).toHaveText('입력 중');
	await page.evaluate(() => Reflect.set(window, '__closing', true));
	await page.close();
}

test('확정하지 못하고 탭이 닫힌 글은 열려 있는 탭에는 보이지 않다가, 닫히면 다시 연 편집기에서 이어서 쓴다', async ({ site, page, context }) => {
	const [first, ...rest] = site.original.segments;
	await writeNote(page, site, '탭과 함께 닫힌 글');
	const other = await context.newPage();
	await open(other, site);
	expect(await kept(other)).toBe(1);
	await expect(leftovers(other)).toHaveCount(0);

	await closeUnsaved(page);
	await expect(leftovers(other)).toContainText('저장하지 못한 글이 있습니다.');
	await expect(leftovers(other)).toContainText('노트');
	await expect(leftovers(other)).toContainText('탭과 함께 닫힌 글');
	expect((await axe(other)).filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
	await leftovers(other).getByRole('button', { name: '이어서 쓰기' }).click();
	const notes = other.getByRole('textbox', { name: '슬라이드 노트', exact: true });
	await expect(notes).toHaveValue('탭과 함께 닫힌 글');
	await expect(notes).toBeFocused();
	await expect(leftovers(other)).toHaveCount(0);
	await write(other, site.original, () => notes.press('Tab'));
	await site.check({ ...site.original, segments: [{ ...first, notes: '탭과 함께 닫힌 글' }, ...rest] }, 'setNotes');
	await expect.poll(() => kept(other)).toBe(0);
});

test('저장 공간이 찼다가 비워진 뒤 더 쓰지 않고 탭을 닫아도 마지막 글이 남는다', async ({ site, page, context }) => {
	await page.addInitScript(() => {
		const write = Storage.prototype.setItem;
		Object.assign(window, { __refused: 0 });
		Storage.prototype.setItem = function (key: string, value: string) {
			if (key.startsWith('deck-draft:') && value.includes('마지막') && !Reflect.get(window, '__refused')) {
				Object.assign(window, { __refused: 1 });
				throw new DOMException('가득 찼다', 'QuotaExceededError');
			}
			write.call(this, key, value);
		};
	});
	await writeNote(page, site, '앞서 적은 글');
	await page.getByRole('textbox', { name: '슬라이드 노트', exact: true }).fill('마지막 글');
	await expect.poll(() => page.evaluate('window.__refused')).toBe(1);
	expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain('마지막 글');
	await closeUnsaved(page);
	const next = await context.newPage();
	await open(next, site);
	await expect(leftovers(next)).toContainText('마지막 글');
	await expect(leftovers(next).locator('[data-kept-draft]')).toHaveCount(1);
});

test('남은 글의 칸이 그사이 바뀌었으면 두 값에서 고르게 하고, 버린 글은 되돌릴 수 있다', async ({ site, page, context }) => {
	const [first, ...rest] = site.original.segments;
	await writeNote(page, site, '닫힌 탭의 노트');
	await closeUnsaved(page);
	const theirs = { ...site.original, segments: [{ ...first, notes: '그사이 바뀐 노트' }, ...rest] };
	await writeFile(deckFile(site), source(theirs));
	await commit(site, '바깥 노트');
	const next = await context.newPage();
	await open(next, site, theirs);
	await leftovers(next).getByRole('button', { name: '버리기' }).click();
	await expect(leftovers(next)).toHaveCount(0);
	expect(await kept(next)).toBe(0);
	await next.locator('[data-sonner-toast]').getByRole('button', { name: '되돌리기' }).click();
	await leftovers(next).getByRole('button', { name: '이어서 쓰기' }).click();
	const choice = next.locator('[data-draft-moved]');
	await expect(choice).toContainText('그사이 바뀐 노트');
	await expect(next.getByRole('textbox', { name: '슬라이드 노트', exact: true })).toHaveValue('닫힌 탭의 노트');
	expect(JSON.parse(await readFile(deckFile(site), 'utf8')).segments[0].notes).toBe('그사이 바뀐 노트');
	await write(next, theirs, () => choice.getByRole('button', { name: '내 글 사용' }).click());
	expect(await readFile(deckFile(site), 'utf8')).toBe(
		source({ ...theirs, segments: [{ ...first, notes: '닫힌 탭의 노트' }, ...rest] })
	);
});

test('덱이 잠긴 동안에는 남은 글을 복사할 수 있고, 넓게 보기에서 버리면 무대가 초점을 받는다', async ({ site, page, context }) => {
	await writeNote(page, site, '잠긴 덱의 노트');
	await closeUnsaved(page);
	const note = join(site.root, 'outline.md');
	await writeFile(note, '바깥에서 작성한 글');
	const next = await context.newPage();
	const copied = await clipboard(next);
	await next.goto(site.url + '/decks/demo/edit');
	const row = leftovers(next).locator('[data-kept-draft]');
	await expect(row.getByRole('button', { name: '이어서 쓰기' })).toBeDisabled();
	await row.getByRole('button', { name: '복사' }).click();
	await expect.poll(() => copied).toEqual(['잠긴 덱의 노트']);
	await unlink(note);
	await expect(row.getByRole('button', { name: '이어서 쓰기' })).toBeEnabled(wait);
	await expect(row.getByRole('button', { name: '복사' })).toHaveCount(0);
	await button(next, '넓게 보기').click();
	await row.getByRole('button', { name: '버리기' }).click();
	await expect(leftovers(next)).toHaveCount(0);
	await expect(next.getByRole('application', { name: '편집 화면' })).toBeFocused();
});
