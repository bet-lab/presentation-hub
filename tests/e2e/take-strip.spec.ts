/** 편집 화면에서 버전을 바꾸고 남기고 적고 지운다. 화면에 보이는 것과 저장된 덱의 원문을 함께 본다. */
import { expect, type CDPSession, type Locator, type Page } from '@playwright/test';
import { format } from './editor-list-fixture.ts';
import {
	BEATS, button, deckOf, kept, openEditor, restored, row, SAVED, savedDeck, slide, staged, take, testWith, used, WAIT
} from './take-fixture.ts';

const test = testWith((bare) => [
	deckOf('fold', [
		slide('open', '여는 글'),
		slide('body', '둘째 모습', { beats: BEATS, takes: [kept('one', '버전 1', '첫 모습'), used('two', '버전 2'), kept('three', '버전 3', '셋째 모습')] }),
		slide('end', '맺는 글')
	]),
	deckOf('pick', [
		slide('open', '여는 글', { beats: BEATS }),
		slide('body', '둘째 모습', { beats: BEATS, takes: [
			kept('one', '버전 1', '첫 모습', { beats: BEATS }), used('two', '버전 2'), kept('three', '버전 3', '셋째 모습')
		] }),
		slide('end', '맺는 글')
	]),
	deckOf('remove', [
		slide('open', '여는 글', { beats: BEATS }),
		slide('body', '둘째 모습', { takes: [kept('one', '버전 1', '첫 모습'), used('two', '버전 2'), kept('three', '버전 3', '셋째 모습')] }),
		slide('end', '맺는 글')
	]),
	deckOf('used', [
		slide('open', '여는 글', { beats: BEATS }),
		slide('body', '둘째 모습', { takes: [kept('one', '버전 1', '첫 모습'), used('two', '버전 2'), kept('three', '버전 3', '셋째 모습')] }),
		slide('map', '지도 가', { takes: [used('map-a', '가', { pair: 'a' }), kept('map-b', '나', '지도 나', { pair: 'b' })] }),
		slide('between', '사이 글'),
		slide('table', '표 가', { takes: [used('table-a', '가', { pair: 'a' }), kept('table-b', '나', '표 나', { pair: 'b' })] })
	]),
	deckOf('raced', [
		slide('open', '여는 글'),
		slide('body', '둘째 모습', { takes: [kept('one', '버전 1', '첫 모습'), used('two', '버전 2'), kept('three', '버전 3', '셋째 모습')] }),
		slide('end', '맺는 글')
	]),
	deckOf('odd', [
		slide('many', '글 1', { takes: [
			used('v1', '버전 1'), ...Array.from({ length: 19 }, (_, at) => kept('v' + (at + 2), `버전 ${at + 2}`, `글 ${at + 2}`))
		] }),
		slide('left', '앞 가', { takes: [used('left-a', '3번도 함께 바뀝니다', { pair: 'a' }), kept('left-b', '나', '앞 나', { pair: 'b' })] }),
		slide('right', '뒤 가', { takes: [used('right-a', '가', { pair: 'a' }), kept('right-b', '나', '뒤 나', { pair: 'b' })] })
	]),
	deckOf('keep', [
		slide('note', '고치기 전 글', { beats: BEATS, notes: '고치기 전 노트' }),
		slide('left', '이어진 앞', { part: 'pair' }), slide('right', '이어진 뒤', { part: 'pair' })
	]),
	deckOf('pair', [
		slide('map', '지도 가', { takes: [used('map-a', '가', { pair: 'a' }), kept('map-b', '나', '지도 나', { pair: 'b' })] }),
		slide('between', '사이 글'),
		slide('table', '표 가', { takes: [used('table-a', '가', { pair: 'a' }), kept('table-b', '나', '표 나', { pair: 'b' })] })
	]),
	deckOf('labels', [
		slide('two', '쓰는 글', { takes: [used('now', '버전 1'), kept('old', '버전 2', '남긴 글')] }),
		slide('lost', '멀쩡한 글', { takes: [
			used('fine', '버전 1'), kept('gone', '버전 2', '그릴 수 없는 글', { at: bare }), kept('other', '버전 3', '다른 멀쩡한 글')
		] })
	]),
	deckOf('show', [
		slide('a', '쓰는 모습', { beats: BEATS, takes: [kept('hidden', '감춘 이름', '감춘 모습', { why: '감춘 까닭', notes: '감춘 노트' }), used('shown', '버전 2')] }),
		slide('b', '다음 글')
	]),
	deckOf('touch', Array.from({ length: 8 }, (_, index) => slide('n' + (index + 1), index + 1 + '번째 글')))
]);

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

const list = '[data-editor-list] ';
const picture = (at: Locator) => at.locator('[data-picture] img');
const source = (at: Locator) => picture(at).getAttribute('src');
const titleField = (page: Page) => page.getByRole('textbox', { name: '제목', exact: true });
const notesField = (page: Page) => page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
/** 줄에 보이는 버전과 그 가운데 눌린 것 */
const strip = (page: Page) => page.locator('[data-takes] [data-take]').evaluateAll((all) =>
	all.map((one) => (one.getAttribute('aria-pressed') === 'true' ? '*' : '') + one.getAttribute('data-take')));
const stripIs = (page: Page, ...takes: string[]) => expect.poll(() => strip(page)).toEqual(takes);
/** 목록의 그림이 모두 지금 모습의 것이다 */
const pictured = (page: Page, count: number) => expect(page.locator(list + '[data-picture="drawn"]')).toHaveCount(count, WAIT);

/** 화면에 놓인 그림이 그 주소의 그림과 바이트까지 같은지 */
const sameAs = (image: Locator, path: string) => image.evaluate(async (img: HTMLImageElement, path) => {
	const [shown, asked] = await Promise.all([img.src, path].map(async (url) => {
		const response = await fetch(url);
		if (!response.ok) throw new Error(url + ' ' + response.status + ' ' + await response.text());
		return new Uint8Array(await response.arrayBuffer());
	}));
	return shown.length > 0 && shown.length === asked.length && shown.every((byte, at) => byte === asked[at]);
}, path);

/** 여기부터 목록의 그림이 한 번이라도 비면 그 구간을 적어 둔다. 돌려준 함수가 그 목록을 준다 */
async function watchPictures(page: Page) {
	const watching = await page.evaluateHandle((list) => {
		const lost = new Set<string>();
		let frames = 0;
		const look = () => {
			frames++;
			for (const group of document.querySelectorAll(list + '[data-group]')) {
				const img = group.querySelector<HTMLImageElement>('[data-picture] img');
				// 새 그림을 읽는 동안에는 complete가 거짓이지만 브라우저가 앞 그림을 그대로 칠한다
				if (!img || (img.complete && !img.naturalWidth)) lost.add(group.getAttribute('data-group') ?? '');
			}
			requestAnimationFrame(look);
		};
		look();
		return { lost, frames: () => frames };
	}, list);
	return () => watching.evaluate(({ lost, frames }) => ({ lost: [...lost], watched: frames() > 1 }));
}

/** 그 덱의 저장 요청을 붙들어, 아직 저장하지 않은 화면을 본다. 센 것은 보낸 저장의 수다 */
async function holdSaves(page: Page, id: string) {
	const gate = Promise.withResolvers<void>();
	const held = { count: 0, release: gate.resolve };
	await page.route('**/api/decks/' + id, async (route) => {
		if (route.request().method() === 'PUT') {
			held.count++;
			await gate.promise;
		}
		await route.continue();
	});
	return held;
}

test('키보드로 버전을 둘러보고 취소하면 저장 요청이 없고 원문도 그대로다', async ({ page, site }) => {
	const before = await site.raw('pick');
	const writes: string[] = [];
	page.on('request', (request) => {
		if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/decks/pick') writes.push(request.url());
	});
	await openEditor(page, site.url, 'pick?segment=body');
	await take(page, 'one').press('Enter');
	await expect(page.locator('[data-take-preview]')).toHaveAttribute('data-take-preview', 'one');
	await page.keyboard.press('Escape');
	await expect(page.locator('[data-take-preview]')).toHaveCount(0);
	await page.keyboard.press('v');
	await expect(page.locator('[data-take-preview]')).toHaveAttribute('data-take-preview', 'three');
	await button(page, '원래대로').press('Enter');
	await expect(page.locator('[data-take-preview]')).toHaveCount(0);
	await stripIs(page, 'one', '*two', 'three');
	expect(await site.raw('pick')).toBe(before);
	expect(writes).toEqual([]);
});

test('후보를 보다가 비교하거나 테마에서 돌아와도 선택과 현재 장을 잃지 않는다', async ({ page, site }) => {
	const before = await site.raw('pick');
	await openEditor(page, site.url, 'pick?segment=body&beat=1');
	await take(page, 'one').click();
	await page.locator('[data-compare-takes]').click();
	await expect(page).toHaveURL(/versions\?segment=body/, WAIT);
	await page.goBack();
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', WAIT);
	await stripIs(page, 'one', '*two', 'three');
	await page.getByRole('radio', { name: '덱 설정' }).click();
	await page.getByRole('link', { name: '이 덱으로 테마 비교' }).click();
	await expect(page).toHaveURL(/themes\?.+segment=body&beat=1&stop=/, WAIT);
	await page.getByRole('link', { name: '덱 편집 열기' }).click({ timeout: 12_000 });
	await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', 'body', WAIT);
	await expect(page).toHaveURL(/segment=body&beat=1/, WAIT);
	await expect(page.getByRole('radio', { name: '덱 설정' })).toHaveAttribute('aria-checked', 'true');
	expect(await site.raw('pick')).toBe(before);
});

test('목록은 다 펼친 모습을 보이고, 버전을 누르면 저장을 기다리지 않고 무대와 목록과 줄이 함께 바뀌며 한 번에 되돌아온다', async ({ page, site }) => {
	const before = await site.raw('pick');
	await openEditor(page, site.url, 'pick?segment=body');
	const body = row(page, 'body');
	await expect(page.locator(list + '[data-group]')).toHaveCount(3);
	await expect(page.locator(list + '[data-picture]')).toHaveCount(3);
	await pictured(page, 3);
	await expect(body.locator('[data-take-count]')).toHaveText('버전 3개');
	await expect(page.locator(list + '[data-take-count]')).toHaveCount(1);
	// 여는 글이 세 자리, 둘째 슬라이드가 세 자리를 쓴다. 구간마다 마지막 자리의 그림이다
	for (const [id, stop] of [['open', 2], ['body', 5], ['end', 6]] as const) {
		expect(await sameAs(picture(row(page, id)), '/decks/pick/thumbnails/' + stop), id).toBe(true);
	}
	const [box, room] = [await body.locator('[data-picture]').boundingBox(), await body.boundingBox()];
	if (!box || !room) throw new Error('목록의 그림이 보이지 않는다');
	expect(box.x - room.x, '왼쪽에는 번호만 있다').toBeLessThan(36);
	expect(room.x + room.width - box.x - box.width, '오른쪽 끝까지 채운다').toBeLessThan(16);

	await stripIs(page, 'one', '*two', 'three');
	await expect(page.locator('[data-takes] [data-picture="drawn"]')).toHaveCount(3, WAIT);
	const [now, next] = [await source(body), await source(take(page, 'one'))];
	expect(await source(take(page, 'two'))).toBe(now);
	expect(next).not.toBe(now);
	const pictures = await watchPictures(page);
	const saves = await holdSaves(page, 'pick');
	await take(page, 'one').click();
	await stripIs(page, '*one', 'two', 'three');
	await expect(take(page, 'one')).toContainText('미리보는 중');
	await expect(take(page, 'two')).toContainText('쓰는 중');
	await expect(page.locator('[data-browse-hint]')).toContainText('저장되지 않음');
	await expect(page.locator('[data-take-preview] iframe[data-drawn]')).toBeVisible();
	await page.keyboard.press('ControlOrMeta+s');
	await page.waitForTimeout(4200);
	expect(await site.raw('pick')).toBe(before);
	expect(saves.count).toBe(0);
	await page.getByRole('button', { name: '이걸로 쓰기', exact: true }).click();
	await expect(picture(body)).toHaveAttribute('src', next ?? '');
	await expect(body.locator('[data-picture]')).toHaveAttribute('data-picture', 'drawn');
	await expect(body).toContainText('첫 모습');
	await staged(page, '첫 모습');
	await expect.poll(() => saves.count).toBe(1);
	await expect(page.locator('[data-save-status]').getByText('저장 중', { exact: true })).toBeVisible();
	expect(await site.raw('pick')).toBe(before);
	saves.release();

	const deck = await savedDeck(page, () => site.raw('pick'), before);
	await button(page, '발표 준비').click();
	const prep = page.getByRole('dialog', { name: '발표 준비' });
	await expect(prep.getByRole('radio')).toHaveCount(1);
	await prep.getByRole('button', { name: '발표 단축키' }).click();
	await expect(prep.getByText(/이 탭의 마지막 저장/)).toBeVisible();
	await expect(prep).toContainText('첫 넘김에 시계가 시작됩니다.');
	await page.keyboard.press('Escape');
	expect(deck.segments.map(({ id }) => id)).toEqual(['open', 'body', 'end']);
	expect(deck.segments[1]).toMatchObject({ props: { title: '첫 모습' }, takes: [
		{ id: 'one', use: true }, { id: 'two', props: { title: '둘째 모습' }, beats: BEATS }, { id: 'three', props: { title: '셋째 모습' } }
	] });
	expect(await sameAs(picture(body), '/decks/pick/thumbnails/5')).toBe(true);
	await expect(page.locator(list + '[data-group]')).toHaveCount(3);

	await page.keyboard.press('ControlOrMeta+z');
	await stripIs(page, 'one', '*two', 'three');
	await staged(page, '둘째 모습');
	await expect(picture(body)).toHaveAttribute('src', now ?? '');
	await restored(page, site, 'pick');
	expect(await pictures()).toEqual({ lost: [], watched: true });

	await page.keyboard.press('v');
	await stripIs(page, 'one', 'two', '*three');
	await page.keyboard.press('v');
	await stripIs(page, '*one', 'two', 'three');
	await page.keyboard.press('Shift+V');
	await page.getByRole('button', { name: '이걸로 쓰기', exact: true }).click();
	await stripIs(page, 'one', 'two', '*three');
	await staged(page, '셋째 모습');
	// 글을 쓰는 칸에서는 글자다
	const field = titleField(page);
	await field.press('v');
	await expect(field).toHaveValue(/^(v셋째 모습|셋째 모습v)$/);
	await stripIs(page, 'one', 'two', '*three');
});

test('지금 모습을 남긴 뒤에 고친 글과 노트는 새 버전에만 들어가고, 앞 버전을 누르면 고치기 전 것이 돌아온다. 이어진 구간은 남길 수 없다', async ({ page, site }) => {
	await openEditor(page, site.url, 'keep?segment=note');
	await pictured(page, 3);
	const pictures = await watchPictures(page);
	const keep = page.locator('[data-keep-look]');
	await expect(page.locator('[data-takes] [data-take]')).toHaveCount(0);
	await keep.click();
	const names = page.locator('[data-takes] [data-take]');
	await expect(names).toHaveCount(2);
	await expect(names.first()).toContainText('버전 1');
	await expect(names.last()).toContainText('버전 2');
	await expect(names.last()).toHaveAttribute('aria-pressed', 'true');
	await expect(row(page, 'note').locator('[data-take-count]')).toHaveText('버전 2개');

	await titleField(page).fill('고친 글');
	await titleField(page).press('Enter');
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	await expect(notesField(page)).toHaveValue('고치기 전 노트');
	await notesField(page).fill('고친 노트');
	await notesField(page).press('Escape');
	await staged(page, '고친 글');
	const written = async () => {
		const deck = JSON.parse(await site.raw('keep'));
		const [{ props, notes, takes = [] }] = deck.segments;
		return { body: [props.title, notes], takes: takes.map((one: { name: string; use?: true; props?: { title: string }; notes?: string }) =>
			one.use ? one.name : [one.name, one.props?.title, one.notes]) };
	};
	await expect.poll(written, SAVED).toEqual({ body: ['고친 글', '고친 노트'], takes: [['버전 1', '고치기 전 글', '고치기 전 노트'], '버전 2'] });

	await names.first().click();
	await page.getByRole('button', { name: '이걸로 쓰기', exact: true }).click();
	await expect(notesField(page)).toHaveValue('고치기 전 노트');
	await staged(page, '고치기 전 글');
	await page.getByRole('radio', { name: '내용', exact: true }).click();
	await expect(titleField(page)).toHaveValue('고치기 전 글');
	await expect.poll(written, SAVED).toEqual({ body: ['고치기 전 글', '고치기 전 노트'], takes: ['버전 1', ['버전 2', '고친 글', '고친 노트']] });
	expect(await pictures()).toEqual({ lost: [], watched: true });

	await expect(keep).toBeEnabled();
	await page.locator('[data-segment-id="left"]').click();
	await expect(page.locator('[data-takes="left"]')).toBeVisible();
	await expect(keep).toBeDisabled();
	await expect(keep).toHaveAttribute('title', /이어진 슬라이드에는 버전을 남길 수 없습니다/);
});

test('짝인 슬라이드의 버전은 함께 바뀌고 한 번에 함께 돌아온다', async ({ page, site }) => {
	const before = await site.raw('pair');
	await openEditor(page, site.url, 'pair?segment=map');
	await pictured(page, 3);
	const partners = page.locator('[data-takes] [data-take-partners]');
	await expect(partners).toHaveText('3번과 함께 바뀝니다');
	const [map, table] = [row(page, 'map'), row(page, 'table')];
	const old = [await source(map), await source(table), await source(row(page, 'between'))];
	await take(page, 'map-b').click();
	await page.getByRole('button', { name: '이걸로 쓰기', exact: true }).click();
	await stripIs(page, 'map-a', '*map-b');
	for (const [at, title] of [[map, '지도 나'], [table, '표 나']] as const) await expect(at).toContainText(title);
	await staged(page, '지도 나');
	const deck = await savedDeck(page, () => site.raw('pair'), before);
	expect(deck.segments.map(({ props }) => props.title)).toEqual(['지도 나', '사이 글', '표 나']);
	expect(deck.segments.map(({ takes }) => takes?.find(({ use }) => use)?.id)).toEqual(['map-b', undefined, 'table-b']);
	await pictured(page, 3);
	const now = [await source(map), await source(table), await source(row(page, 'between'))];
	expect(now.map((src, at) => src === old[at])).toEqual([false, false, true]);
	expect(await sameAs(picture(table), '/decks/pair/thumbnails/2')).toBe(true);

	// 짝의 줄에서도 같은 버전이 눌려 있다
	await page.locator('[data-segment-id="table"]').click();
	await stripIs(page, 'table-a', '*table-b');
	await expect(partners).toHaveText('1번과 함께 바뀝니다');
	await button(page, '되돌리기').click();
	for (const [at, title] of [[map, '지도 가'], [table, '표 가']] as const) await expect(at).toContainText(title);
	await restored(page, site, 'pair');
});

test('버전이 있는 슬라이드를 지우면 버전까지 모두 사라진다고 먼저 적고, 지운 뒤 한 번에 되돌린다', async ({ page, site }) => {
	await openEditor(page, site.url, 'remove?segment=open');
	const removal = page.locator('[data-remove-slides]');
	const menu = async (id: string) => {
		await page.locator(`[data-segment-id="${id}"]`).click({ button: 'right' });
		await expect(removal).toBeVisible();
	};
	await menu('open');
	await expect(removal).not.toContainText('버전');
	await page.keyboard.press('Escape');
	await menu('body');
	await expect(removal).toContainText('슬라이드 삭제');
	await expect(removal).toContainText('버전 3개 모두');
	await stripIs(page, 'one', '*two', 'three');
	await removal.click();
	await expect(row(page, 'body')).toHaveCount(0);
	const toast = (text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
	await toast('2번 슬라이드를 버전 3개와 함께 삭제했습니다.').getByRole('button', { name: '되돌리기' }).click();
	await stripIs(page, 'one', '*two', 'three');
	// 알림의 「되돌리기」가 사라져야 도구 줄의 것 하나만 남는다
	await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
	await restored(page, site, 'remove');

	// 뒤에 다른 것을 고쳤으면 그것을 대신 되돌리지 않고, 까닭을 적은 알림이 남는다
	await menu('body');
	await removal.click();
	await expect(row(page, 'body')).toHaveCount(0);
	await button(page, '슬라이드 복제').click();
	await expect(page.locator('[data-segment-id]')).toHaveCount(site.original('remove').segments.length);
	await toast('2번 슬라이드를 버전 3개와 함께 삭제했습니다.').getByRole('button', { name: '되돌리기' }).click();
	const kept = toast('그 뒤에 덱이 바뀌어 되돌리지 않았습니다.');
	await expect(kept).toBeVisible();
	await expect(kept).toHaveAttribute('data-removed', 'false');
	await expect(row(page, 'body')).toHaveCount(0);
});

test('슬라이드 메뉴에서 지금 쓰는 버전만 지우고, 남은 것이 여럿이면 대신 쓸 버전을 고른다', async ({ page, site }) => {
	const only = page.locator('[data-remove-version]');
	const instead = page.locator('[data-instead-menu]');
	const menu = async (id: string) => {
		await page.locator(`[data-segment-id="${id}"]`).click({ button: 'right' });
		await expect(page.locator('[data-remove-slides]')).toBeVisible();
	};
	const undo = async (text: string) => {
		const toast = page.locator('[data-sonner-toast]').filter({ hasText: text });
		await toast.getByRole('button', { name: '되돌리기' }).click();
		await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
	};
	const before = await site.raw('used');
	await openEditor(page, site.url, 'used?segment=open');
	await menu('open');
	await expect(only).toHaveCount(0);
	await page.keyboard.press('Escape');
	await menu('body');
	await expect(only).toHaveText(/이 버전만 삭제\s*버전 2/);
	await only.click();
	await expect(instead.getByRole('menuitem')).toHaveText(['버전 1', '버전 3']);
	// 하위 메뉴가 열려도 지우는 줄의 색이 남는다
	const inked = (at: Locator) => at.locator('span').nth(1).evaluate((el) => getComputedStyle(el).color);
	expect(await inked(only)).toBe(await inked(page.locator('[data-remove-slides]')));
	await instead.getByRole('menuitem', { name: '버전 3' }).click();
	await stripIs(page, 'one', '*three');
	await staged(page, '셋째 모습');
	const swapped = await savedDeck(page, () => site.raw('used'), before);
	expect(swapped.segments).toHaveLength(site.original('used').segments.length);
	expect(swapped.segments[1]).toMatchObject({ id: 'body', props: { title: '셋째 모습' } });
	expect(swapped.segments[1].takes?.map(({ id }) => id)).toEqual(['one', 'three']);
	await undo('2번 슬라이드에서 버전 하나를 삭제했습니다. 이제 「버전 3」 모습을 씁니다.');
	await stripIs(page, 'one', '*two', 'three');
	await restored(page, site, 'used');

	// 남는 것이 하나면 묻지 않는다. 짝에 생기는 일은 누르기 전에 적는다
	await menu('map');
	await expect(only).toContainText('5번도 함께 바뀝니다');
	await only.click();
	await expect(instead).toHaveCount(0);
	for (const [id, title] of [['map', '지도 나'], ['table', '표 나']]) await expect(row(page, id)).toContainText(title);
	await undo('짝인 5번도 함께 바뀌었습니다.');
	for (const [id, title] of [['map', '지도 가'], ['table', '표 가']]) await expect(row(page, id)).toContainText(title);
	await restored(page, site, 'used');

	// 여러 장을 고르면 어느 버전인지 알 수 없어 두지 않는다
	await page.locator('[data-segment-id="body"]').click();
	await page.locator('[data-segment-id="map"]').click({ modifiers: ['Shift'] });
	await menu('map');
	await expect(page.locator('[data-remove-slides]')).toContainText('슬라이드 2장 삭제');
	await expect(only).toHaveCount(0);
});

test('메뉴를 연 사이 다른 곳에서 쓰는 버전이 바뀌면, 메뉴에 보인 버전 대신 그 버전을 지우지 않는다', async ({ page, site }) => {
	await openEditor(page, site.url, 'raced?segment=body');
	await page.locator('[data-segment-id="body"]').click({ button: 'right' });
	const only = page.locator('[data-remove-version]');
	await only.click();
	const third = page.locator('[data-instead-menu]').getByRole('menuitem', { name: '버전 3' });
	await expect(third).toBeVisible();
	const api = site.url + '/api/decks/raced';
	const { etag = '' } = (await page.request.get(api)).headers();
	const deck = site.original('raced');
	const [open, body, ...rest] = deck.segments;
	const outside = { ...deck, segments: [open, { ...slide('body', '첫 모습'), takes: [used('one', '버전 1'), kept('two', '버전 2', '둘째 모습'), kept('three', '버전 3', '셋째 모습')] }, ...rest] };
	expect(body.id).toBe('body');
	expect((await page.request.put(api, { headers: { origin: site.url, 'if-match': etag }, data: outside })).status()).toBe(204);
	await expect(row(page, 'body')).toContainText('첫 모습');
	const written = await site.raw('raced');
	await expect(only).toContainText('버전 2');
	await third.click();
	await expect(page.locator('[data-sonner-toast]').filter({ hasText: '그사이 덱이 바뀌어 삭제하지 않았습니다.' })).toBeVisible();
	await stripIs(page, '*one', 'two', 'three');
	expect(await site.raw('raced')).toBe(written);
});

test.describe('손가락 화면의 버전 메뉴', () => {
	test.use({ viewport: { width: 390, height: 700 }, hasTouch: true });
	test('버전이 많아도 마지막 것까지 고르고, 버전의 이름이 짝을 알리는 글과 같아도 메뉴가 열린다', async ({ page, site }) => {
		await openEditor(page, site.url, 'odd?segment=many');
		const only = page.locator('[data-remove-version]');
		const menu = (id: string) => page.locator(`[data-segment-id="${id}"]`).click({ button: 'right' });
		await menu('many');
		await only.tap();
		const last = page.locator('[data-instead-menu]').getByRole('menuitem').last();
		await expect(last).toHaveText('버전 20');
		await last.scrollIntoViewIfNeeded();
		await expect(last).toBeInViewport({ ratio: 1 });
		await last.tap();
		await expect(row(page, 'many')).toContainText('글 20');
		await expect(page.locator('[data-sonner-toast]')).toContainText('이제 「버전 20」 모습을 씁니다.');

		await menu('left');
		await expect(only).toHaveText(/이 버전만 삭제\s*3번도 함께 바뀝니다\s*3번도 함께 바뀝니다/);
	});
});

test('이름과 메모를 적고 지웠다가 되살리며, 쓰는 버전은 대신 쓸 것을 골라 지우고 그릴 수 없는 버전은 고르지 못한다', async ({ page, site }) => {
	const before = await site.raw('labels');
	await openEditor(page, site.url, 'labels?segment=two');
	const item = (name: string) => page.getByRole('menuitem', { name, exact: true });
	await button(page, '버전 1 메뉴').click();
	await expect(page.getByRole('group', { name: '삭제하고 대신 쓸 버전' }).getByRole('menuitem')).toHaveText(['버전 2']);
	await item('버전 2').click();
	await stripIs(page);
	await staged(page, '남긴 글');
	const swapped = await savedDeck(page, () => site.raw('labels'), before);
	expect(swapped.segments[0]).toMatchObject({ take: 'old', props: { title: '남긴 글' } });
	expect(swapped.segments[0]).not.toHaveProperty('takes');
	await button(page, '되돌리기').click();
	await stripIs(page, '*now', 'old');
	await restored(page, site, 'labels');

	await button(page, '버전 2 메뉴').click();
	await item('이름과 메모…').click();
	const dialog = page.getByRole('dialog', { name: '이름과 메모' });
	await dialog.getByRole('textbox', { name: '이름', exact: true }).fill('짧은 글');
	await dialog.getByRole('textbox', { name: '메모', exact: true }).fill('한눈에 들어온다');
	await button(dialog, '적기').click();
	await expect(dialog).toHaveCount(0);
	await expect(take(page, 'old')).toContainText('짧은 글');
	await expect(take(page, 'old')).toContainText('한눈에 들어온다');
	const labelled = await savedDeck(page, () => site.raw('labels'), before);
	expect(labelled.segments[0].takes?.[1]).toMatchObject({ id: 'old', name: '짧은 글', why: '한눈에 들어온다', props: { title: '남긴 글' } });

	const named = await site.raw('labels');
	await button(page, '짧은 글 메뉴').click();
	await item('이 버전 삭제').click();
	await stripIs(page);
	await expect(row(page, 'two').locator('[data-take-count]')).toHaveCount(0);
	const single = await savedDeck(page, () => site.raw('labels'), named);
	// 하나만 남은 버전의 id가 구간의 id와 다르면 그 id를 덱에 적는다
	expect(single.segments[0]).toEqual({ ...site.original('labels').segments[0], takes: undefined, take: 'now' });
	await button(page, '되돌리기').click();
	await stripIs(page, '*now', 'old');
	await expect(row(page, 'two').locator('[data-take-count]')).toHaveText('버전 2개');
	await expect.poll(() => site.raw('labels'), SAVED).toBe(named);

	await page.locator('[data-segment-id="lost"]').click();
	await stripIs(page, '*fine', 'gone', 'other');
	const gone = take(page, 'gone');
	await expect(gone).toBeDisabled();
	await expect(gone).toContainText('그릴 수 없음');
	await expect(gone).toHaveAttribute('title', /지금 그릴 수 없습니다/);
	await expect(take(page, 'other')).not.toContainText('그릴 수 없음');
	await button(page, '버전 1 메뉴').click();
	await expect(item('버전 2')).toHaveAttribute('aria-disabled', 'true');
	await expect(item('버전 3')).not.toHaveAttribute('aria-disabled', 'true');
	await page.keyboard.press('Escape');
	await expect(item('버전 3')).toHaveCount(0);
	await page.keyboard.press('v');
	await stripIs(page, 'fine', 'gone', '*other');
	await expect(page.locator('[data-take-preview] iframe[data-drawn]')).toBeVisible();
	await take(page, 'fine').click();
	await stripIs(page, '*fine', 'gone', 'other');
	await staged(page, '멀쩡한 글');
});

test('발표 화면에는 쓰는 버전만 나오고 V 를 눌러도 바뀌지 않는다', async ({ page, site }) => {
	const response = await page.goto(site.url + '/decks/show/present');
	const text = await response?.text();
	expect(text).toContain('쓰는 모습');
	expect(text).not.toContain('감춘');
	await page.evaluate(() => window.__deck.ready());
	const shown = () => page.locator('.ph-stage:not([inert])').locator('h2, p').allTextContents();
	await expect.poll(shown, WAIT).toEqual(['쓰는 모습']);
	// V 가 무엇이든 했으면 다음 단계의 모습이 다르다
	for (const [key, expected] of [
		['v', ['쓰는 모습', '첫 줄']], ['Shift+V', ['쓰는 모습', '첫 줄', '둘째 줄']], ['v', ['다음 글']]
	] as const) {
		await page.keyboard.press(key);
		await page.keyboard.press('ArrowRight');
		await expect.poll(shown).toEqual(expected);
	}
	expect(await site.raw('show')).toBe(format(site.original('show')));
});

test.describe('손가락', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 1180, height: 820 } });
	test.skip(({ browserName }) => browserName !== 'chromium', '손가락 입력은 크로미움의 개발자 도구로만 낸다');

	const touch = (client: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
		client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });

	test('목록의 큰 그림 위를 쓸면 목록이 넘어가고, 누르고 있으면 집어서 옮긴다', async ({ page, site }) => {
		await openEditor(page, site.url, 'touch');
		expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
		await expect(page.locator(list + '[data-picture="drawn"]').first()).toBeVisible(WAIT);
		const client = await page.context().newCDPSession(page);
		const scroller = page.locator('[data-editor-list] [data-list-scroll]');
		const top = () => scroller.evaluate((node) => node.scrollTop);
		const middle = async (id: string) => {
			const box = await row(page, id).locator('[data-picture]').boundingBox();
			if (!box) throw new Error('그림이 보이지 않는다: ' + id);
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		};
		const ids = () => page.locator('[data-segment-id]').evaluateAll((all) => all.map((one) => one.getAttribute('data-segment-id')));
		const order = await ids();

		expect(await top()).toBe(0);
		const swipe = await middle('n3');
		await touch(client, 'touchStart', swipe.x, swipe.y);
		for (let step = 1; step <= 8; step++) await touch(client, 'touchMove', swipe.x, swipe.y - step * 25);
		await touch(client, 'touchEnd');
		await expect.poll(top).toBeGreaterThan(100);
		// 손을 뗀 뒤에도 미끄러지는 동안에는 자리를 옮길 수 없다
		await expect.poll(() => scroller.evaluate(async (node) => {
			const from = node.scrollTop;
			for (let frame = 0; frame < 10; frame++) await new Promise(requestAnimationFrame);
			return node.scrollTop - from;
		})).toBe(0);
		await expect(page.locator('[data-drop]')).toHaveCount(0);
		expect(await ids()).toEqual(order);

		// 미끄러지던 끝자락이 남아 있으면 맨 위로 보낸 뒤에도 1px 밀린다. 멈출 때까지 다시 보낸다
		await expect.poll(() => scroller.evaluate(async (node) => {
			node.scrollTop = 0;
			for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame);
			return node.scrollTop;
		})).toBe(0);
		const [from, to] = [await middle('n1'), await middle('n2')];
		await touch(client, 'touchStart', from.x, from.y);
		// 집은 뒤에야 움직임이 끌기가 된다. 집기 전에 움직이면 쓸기다
		await expect(page.locator('[data-lifted]')).toHaveCount(1);
		for (let step = 1; step <= 6; step++) await touch(client, 'touchMove', from.x, from.y + (to.y - from.y) * step / 5);
		await expect(page.locator('[data-drop]')).toHaveCount(1);
		await touch(client, 'touchEnd');
		await expect.poll(ids).toEqual(['n2', 'n1', ...order.slice(2)]);
	});
});

test.describe('접고 펼치는 편집 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 720 } });

	test('목록에서 버전이 있는 슬라이드를 눌러도 미리보기가 보이고 검색 결과를 열면 무대로 돌아간다', async ({ page, site }) => {
		await openEditor(page, site.url, 'fold?segment=open');
		const canvas = page.locator('[data-canvas-wrap]');
		const list = button(page, '목록');
		await list.tap();
		await page.locator('[data-segment-id="body"]').tap();
		await staged(page, '둘째 모습');
		await expect(canvas).toBeInViewport({ ratio: 1 });
		await list.tap();
		const field = page.getByRole('searchbox', { name: '슬라이드 검색' });
		await field.fill('맺는 글');
		await field.press('Enter');
		await staged(page, '맺는 글');
		await expect(canvas).toBeInViewport({ ratio: 1 });
		await expect(list).toBeInViewport({ ratio: 1 });
	});

	test('펼친 화면에서 목록의 머리와 편집 단추가 함께 보이고 회전해도 선택한 슬라이드가 보인다', async ({ page, site }) => {
		await page.setViewportSize({ width: 768, height: 960 });
		await openEditor(page, site.url, 'fold?segment=body');
		const list = button(page, '목록');
		await list.tap();
		await expect(page.getByRole('searchbox', { name: '슬라이드 검색' })).toBeInViewport({ ratio: 1 });
		await expect(page.getByRole('group', { name: '슬라이드 목록 편집' })).toBeInViewport({ ratio: 1 });
		await expect(page.locator('[data-segment-id="body"]')).toBeInViewport({ ratio: 1 });
		await button(page, '슬라이드로 돌아가기').tap();
		await staged(page, '둘째 모습');
		for (const viewport of [{ width: 852, height: 640 }, { width: 960, height: 720 }]) {
			await page.setViewportSize(viewport);
			await expect(page.locator('[data-canvas-wrap]')).toBeInViewport({ ratio: 1 });
			await expect.poll(() => page.locator('[data-canvas-wrap]').evaluate((el) => el.clientWidth)).toBeGreaterThan(540);
			await expect(list).toBeInViewport({ ratio: 1 });
		}
	});
});
