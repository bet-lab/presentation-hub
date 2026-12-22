/** 편집기에서 확정한 연산을 새 탭, 실제 HTTP 응답, 작업 파일과 커밋으로 대조한다. */
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page, type Route } from '@playwright/test';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { source, tag, test, type Site } from '../helpers/editor-save.ts';

const api = '/api/decks/demo';
const match = '**' + api;
const wait = { timeout: 60_000 };
test.describe.configure({ timeout: 180_000 });

/** 같은 글을 가진 팔레트·알림과 편집기의 동작을 구분한다. */
const button = (page: Page, name: string) => page.locator('[data-deck-editor]').getByRole('button', { name, exact: true });
/** 머리줄은 전송 중인 연산도 저장 전으로 표시해야 한다. */
const status = (page: Page) => page.locator('[data-save-status]');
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
		await expect(page.locator('[data-stop-grid="' + segment.id + '"] [data-stop]')).toHaveText([
			'도착', ...segment.beats.map(({ at }) => Math.round(at * 100) + '%')
		]);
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
		await expect(status(page)).toHaveText('저장 중');
		await write(other, before, () => rename(other, theirs.title));
		const rejected = nextPut(page);
		release.resolve();
		const response = await rejected;
		expect(response.status()).toBe(412);
		expect(response.request().headers()['if-match']).toBe(tag(before));
		expect(response.request().postData()).toBe(source(mine));
		await expect(page.locator('[data-save-banner]')).toContainText('바깥에서 바뀜', wait);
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
	await conflict(page, other, site.original, mine, theirs, () => rename(page, mine.title));
	await site.check(theirs, 'setDeck');

	const dialog = page.getByRole('dialog', { name: '바깥 판을 다시 읽을까요?' });
	await button(page, '다시 읽기').click();
	await dialog.getByRole('button', { name: '취소' }).click();
	await expect(button(page, '다시 읽기')).toBeFocused();
	await expect(page.getByRole('textbox', { name: '덱 제목' })).toHaveValue(mine.title);
	await button(page, '다시 읽기').click();
	await dialog.getByRole('button', { name: '바깥 판 열기' }).click();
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
	await conflict(page, other, first, mine, second, () => button(page, '덮어쓰기').click());
	await site.check(second, 'setDeck', 'setDeck');
	await write(page, second, () => button(page, '덮어쓰기').click());
	await site.check(mine, 'setDeck', 'setDeck', 'setDeck');
	await expect(other.getByRole('textbox', { name: '덱 제목' })).toHaveValue(mine.title, wait);
	await saved(other);
	await expect(button(other, '되돌리기')).toBeDisabled();
});

test('외부 파일 때문에 409로 멈추면 초안과 실패 알림을 남기고 알림에서 한 번만 다시 저장한다', async ({ site, page }) => {
	await titles(page, site);
	const note = join(site.root, 'outline.md');
	const title = '검토 후 이어서 저장할 무늬';
	await writeFile(note, '바깥에서 작성한 글');
	const [blocked] = await Promise.all([nextPut(page), rename(page, title)]);
	expect(blocked.status()).toBe(409);
	await expect(status(page)).toHaveText('저장 못 함');
	await expect(status(page)).toHaveAttribute('data-pending', '1');
	const toast = page.locator('[data-sonner-toast]').filter({ hasText: '외부 변경' });
	await expect(toast).toBeVisible();
	await expect(page.locator('[data-save-banner]')).toContainText('외부 변경');
	await expect(page.getByRole('textbox', { name: '덱 제목' })).toHaveValue(title);
	expect(await readFile(note, 'utf8')).toBe('바깥에서 작성한 글');
	await unlink(note);
	await site.check(site.original);

	await write(page, site.original, () => toast.getByRole('button', { name: '다시 시도' }).click());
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
		await expect(status(page)).toHaveText('저장 중');
		await rows(page).first().press('Alt+ArrowDown');
		await expect(status(page)).toHaveAttribute('data-pending', '2');
		const read = page.waitForResponse((r) => r.url() === site.url + api && r.request().method() === 'GET', wait);
		const next = nextPut(page);
		release.resolve();
		expect(await (await read).text()).toBe(source(first));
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
	await saved(page);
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
