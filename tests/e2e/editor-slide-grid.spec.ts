/** 전체 보기에서 순서를 바꾼 결과가 목록, 편집 이력, 저장된 덱에 똑같이 남는지 확인한다. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { book, button, first, format, open, order, saved, test } from './editor-list-fixture.ts';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.ts';

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

const slide = (id: string, title: string, more: Partial<SegmentJson> = {}): SegmentJson => ({ ...first, id, props: { title }, ...more });
/** 옮길 두 장에 노트와 장면이 있다 */
const letters: DeckJson = {
	...book, id: 'letters', title: '글자', segments: [
		slide('a', '에이'), slide('b', '비', { notes: '비의 노트', beats: [{ at: 0.5 }] }), slide('c', '시'), slide('d', '디', { notes: '디의 노트' }), slide('e', '이')
	]
};
const twins: DeckJson = { ...book, id: 'twins', title: '쌍둥이', segments: [slide('x1', '같은 글'), slide('x2', '같은 글'), slide('y', '다른 글')] };
const long: DeckJson = { ...book, id: 'long', title: '긴 책', segments: Array.from({ length: 64 }, (_, index) => slide('n' + (index + 1), index + 1 + '번째', { seed: index })) };
/** 예제 덱에서 한 장면을 앞뒤로 나눈 두 장. 뒤의 것이 앞의 것에서 이어 간다 */
const demo = JSON.parse(readFileSync(join(HUB, 'examples/content/decks/demo/deck.json'), 'utf8')) as DeckJson;
const half = (id: string, part: string, later: boolean): SegmentJson => {
	const found = demo.segments.filter((segment) => segment.part === 'a')[later ? 1 : 0];
	if (!found) throw new Error('예제 덱에 나눈 장면이 없다');
	return { ...structuredClone(found), id, part };
};
/** 나눈 장면이 쓰는 영상. 있어야 저장된다 */
const clip = String(demo.segments[0]?.props.clip).replace('media:', '');
const film = Object.fromEntries([`media/objects/${clip.slice(0, 2)}/${clip}`, `media/meta/${clip.slice(0, 2)}/${clip}.json`]
	.map((file) => [file, readFileSync(join(HUB, 'examples/content', file))]));
const split: DeckJson = {
	...book, id: 'split', title: '나눈 장면', segments: [slide('p', '하나'), slide('q', '둘'), slide('r', '셋'), half('s', 'pair', false), half('t', 'pair', true), slide('u', '끝')]
};
/** a·c와 b·d가 엇갈려 이어진다 */
const crossed: DeckJson = {
	...book, id: 'crossed', title: '엇갈린 장면', segments: [half('a', 'one', false), half('b', 'two', false), half('c', 'one', true), half('d', 'two', true), slide('e', '끝')]
};

const panel = (page: Page) => page.locator('[data-slide-grid]');
const tile = (page: Page, id: string) => panel(page).locator('[data-segment-id="' + id + '"]');
const cell = (page: Page, id: string) => panel(page).locator('li').filter({ has: page.locator('[data-segment-id="' + id + '"]') });
const status = (page: Page) => panel(page).locator('[data-grid-status]');
const search = (page: Page) => panel(page).getByRole('searchbox', { name: '전체 보기에서 슬라이드 검색' });
const row = (page: Page, id: string) => page.locator('[data-editor-list] [data-segment-id="' + id + '"]');
const read = (of: Locator) => of.evaluateAll((items) => items.map((item) => item.getAttribute('data-segment-id')));
const inGrid = (page: Page, ids: string[]) => expect.poll(() => read(panel(page).locator('[data-segment-id]'))).toEqual(ids);
const picked = (page: Page, ids: string[]) => expect.poll(() => read(panel(page).locator('[aria-pressed="true"]'))).toEqual(ids);
const names = (deck: DeckJson) => deck.segments.map(({ id }) => id);
const arranged = (deck: DeckJson, ids: string[]): DeckJson => ({ ...deck, segments: ids.flatMap((id) => deck.segments.filter((segment) => segment.id === id)) });

async function spread(page: Page) {
	await button(page, '전체 보기').click();
	await expect(panel(page)).toBeVisible();
}
/** 칸의 왼쪽이나 오른쪽 가장자리까지 끌고 가 놓을 선을 확인한다. 놓지는 않는다. */
async function hold(page: Page, source: string, target: string, side: 'before' | 'after') {
	const from = await tile(page, source).boundingBox(), to = await tile(page, target).boundingBox();
	if (!from || !to) throw new Error('끌 자리를 찾지 못했다');
	await page.mouse.move(from.x + from.width / 2, from.y + from.height / 3);
	await page.mouse.down();
	await page.mouse.move(to.x + (side === 'before' ? 8 : to.width - 8), to.y + to.height / 3, { steps: 20 });
	await expect(cell(page, target)).toHaveAttribute('data-drop', side);
	await expect(panel(page).locator('[data-drop]')).toHaveCount(1);
}

/** 끄는 동안 따라오는 이름표가 놓을 자리의 선에 닿지 않고 창 안에 있다 */
async function clearOfLine(page: Page, target: string, side: 'before' | 'after') {
	const tag = await page.locator('[data-grid-tag]').boundingBox(), to = await cell(page, target).boundingBox();
	if (!tag || !to) throw new Error('이름표가 없다');
	const line = side === 'before' ? to.x - 4 : to.x + to.width + 4;
	expect(Math.max(line - tag.x - tag.width, tag.x - line)).toBeGreaterThan(4);
	expect(tag.x).toBeGreaterThanOrEqual(0);
	expect(tag.x + tag.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
}

test.describe('떨어진 여러 장', () => {
	test.use({ more: { decks: [letters, twins] } });
	const moved = ['a', 'c', 'e', 'b', 'd'];

	test('떨어진 두 장을 끌어 맨 뒤로 옮기면 상대 순서와 노트, 장면이 남고, 되돌리고 다시 실행한 뒤 다시 열어도 같다', async ({ page, site }) => {
		await open(page, site, letters);
		await spread(page);
		await inGrid(page, names(letters));
		await expect(tile(page, 'b')).toContainText('장면 2개');
		// 지금 슬라이드든 아니든 번호가 그림의 왼쪽 끝에서 시작한다
		for (const id of ['a', 'b']) {
			const [picture, number] = [await tile(page, id).locator('[data-picture]').boundingBox(), await tile(page, id).locator('.tabular-nums').first().boundingBox()];
			expect(number?.x, id).toBeCloseTo(picture?.x ?? 0, 0);
		}
		await tile(page, 'b').click();
		await tile(page, 'd').click({ modifiers: ['ControlOrMeta'] });
		await picked(page, ['b', 'd']);
		await expect(status(page)).toHaveText('2장 선택');

		await hold(page, 'd', 'e', 'after');
		await expect(status(page)).toHaveText('슬라이드 2장을 5번 다음 맨 뒤에 놓습니다.');
		await clearOfLine(page, 'e', 'after');
		await page.keyboard.press('Escape');
		await page.mouse.up();
		await inGrid(page, names(letters));
		await picked(page, ['b', 'd']);
		await expect(panel(page)).toBeVisible();

		await hold(page, 'b', 'e', 'after');
		await page.mouse.up();
		await inGrid(page, moved);
		await picked(page, ['b', 'd']);
		await button(page, '되돌리기').click();
		await inGrid(page, names(letters));
		await button(page, '다시 실행').click();
		await inGrid(page, moved);

		await button(page, '전체 보기 닫기').click();
		await expect(panel(page)).toHaveCount(0);
		await expect(button(page, '전체 보기')).toBeFocused();
		await saved(page, site, arranged(letters, moved));
		await page.keyboard.press('ControlOrMeta+z');
		await order(page, letters.segments);
	});

	test('키보드만으로 떨어진 두 장을 골라 옮기고 취소하고 한 자리씩 옮긴다', async ({ page, site }) => {
		await open(page, site, letters);
		await button(page, '전체 보기').focus();
		await page.keyboard.press('Enter');
		await expect(tile(page, 'a')).toBeFocused();
		await page.keyboard.press('ArrowRight');
		await expect(tile(page, 'b')).toBeFocused();
		// ⌘를 누르면 고른 것을 두고 초점만 간다
		await page.keyboard.press('ControlOrMeta+ArrowRight');
		await page.keyboard.press('ControlOrMeta+ArrowRight');
		await expect(tile(page, 'd')).toBeFocused();
		await picked(page, ['b']);
		await page.keyboard.press('Shift+Space');
		await picked(page, ['b', 'd']);
		await page.keyboard.press('Shift+Space');
		await picked(page, ['b']);
		await page.keyboard.press('Shift+Space');
		await expect(status(page)).toHaveText('2장 선택');

		await page.keyboard.press('Space');
		await page.keyboard.press('End');
		await expect(cell(page, 'e')).toHaveAttribute('data-drop', 'after');
		await page.keyboard.press('Escape');
		await inGrid(page, names(letters));
		await expect(tile(page, 'd')).toBeFocused();

		await page.keyboard.press('Space');
		await page.keyboard.press('ArrowRight');
		await expect(panel(page).locator('[data-drop]')).toHaveCount(1);
		await page.keyboard.press('End');
		await page.keyboard.press('Space');
		await inGrid(page, moved);
		await expect(tile(page, 'd')).toBeFocused();
		await page.keyboard.press('Alt+ArrowLeft');
		await inGrid(page, ['a', 'c', 'b', 'd', 'e']);
		await page.keyboard.press('ControlOrMeta+z');
		await inGrid(page, moved);
		await page.keyboard.press('Tab');
		await expect(button(panel(page), '고른 슬라이드 메뉴')).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(button(panel(page), '선택 해제')).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(button(panel(page), '앞으로 옮기기')).toBeFocused();
		await page.keyboard.press('Enter');
		await inGrid(page, ['a', 'c', 'b', 'd', 'e']);
		// 목록의 단축키도 격자에서 그대로 듣는다
		await expect(tile(page, 'd')).toBeFocused();
		await page.keyboard.press('Delete');
		await inGrid(page, ['a', 'c', 'e']);
		await expect(tile(page, 'e')).toBeFocused();
		await page.keyboard.press('ControlOrMeta+z');
		await inGrid(page, ['a', 'c', 'b', 'd', 'e']);
	});

	test('찾는 동안 가려진 고른 슬라이드가 함께 움직인다고 알리고 전체 순서에서 놓을 자리를 말한다', async ({ page, site }) => {
		await open(page, site, letters);
		await spread(page);
		await tile(page, 'b').click();
		await tile(page, 'd').click({ modifiers: ['ControlOrMeta'] });
		await search(page).fill('이');
		await inGrid(page, ['a', 'e']);
		await search(page).fill('비');
		await inGrid(page, ['b']);
		await expect(status(page)).toHaveText('2장 선택 · 1장은 검색에 가려져 있고, 옮기면 함께 움직입니다.');
		await search(page).fill('노트');
		await inGrid(page, ['b', 'd']);
		await search(page).fill('');
		await tile(page, 'a').click();
		await search(page).fill('이');
		await hold(page, 'a', 'e', 'before');
		await expect(status(page)).toContainText('4번과 5번 사이에 놓습니다. 4번은 검색에 가려져 있습니다.');
		await page.mouse.up();
		await search(page).fill('');
		await inGrid(page, ['b', 'c', 'd', 'a', 'e']);
	});

	test('찾는 동안에는 단추와 단축키도 놓을 자리를 먼저 보이고, 놓기를 눌러야 옮긴다', async ({ page, site }) => {
		const places = panel(page).locator('[data-drop]');
		await open(page, site, letters);
		await spread(page);
		await tile(page, 'a').click();
		await search(page).fill('이');
		await inGrid(page, ['a', 'e']);
		await button(panel(page), '뒤로 옮기기').click();
		await expect(cell(page, 'e')).toHaveAttribute('data-drop', 'after');
		await expect(status(page)).toHaveText('1번 슬라이드를 5번 다음 맨 뒤에 놓습니다.');
		await expect(button(page, '되돌리기')).toBeDisabled();
		// 더 갈 자리가 없으면 놓기 단추가 초점을 받는다
		await expect(button(panel(page), '놓기')).toBeFocused();
		await button(panel(page), '앞으로 옮기기').click();
		await expect(status(page)).toHaveText('1번 슬라이드를 4번과 5번 사이에 놓습니다. 4번은 검색에 가려져 있습니다.');
		await button(panel(page), '취소').click();
		await expect(places).toHaveCount(0);
		await inGrid(page, ['a', 'e']);
		await expect(tile(page, 'a')).toBeFocused();
		await expect(button(page, '되돌리기')).toBeDisabled();

		await page.keyboard.press('Alt+ArrowRight');
		await expect(places).toHaveCount(1);
		await page.keyboard.press('Escape');
		await expect(places).toHaveCount(0);
		await expect(search(page)).toHaveValue('이');
		await page.keyboard.press('Alt+ArrowRight');
		await page.keyboard.press('Alt+ArrowLeft');
		await expect(status(page)).toContainText('4번과 5번 사이에 놓습니다.');
		await page.keyboard.press('Enter');
		await expect(places).toHaveCount(0);
		await search(page).fill('');
		await inGrid(page, ['b', 'c', 'd', 'a', 'e']);
		// 찾던 말을 바꾸거나 다른 칸을 누르면 놓지 않는다
		await search(page).fill('이');
		await tile(page, 'e').click();
		await button(panel(page), '앞으로 옮기기').click();
		await expect(places).toHaveCount(1);
		await search(page).fill('');
		await expect(places).toHaveCount(0);
		await inGrid(page, ['b', 'c', 'd', 'a', 'e']);
	});

	test('가려진 선택 때문에 갈 자리가 없으면 이동 단추가 꺼지고, 가려진 장은 삭제하지 않는다', async ({ page, site }) => {
		const [back, on] = [button(panel(page), '앞으로 옮기기'), button(panel(page), '뒤로 옮기기')];
		await open(page, site, letters);
		await spread(page);
		await tile(page, 'e').click();
		await tile(page, 'b').click({ modifiers: ['ControlOrMeta'] });
		await expect(back).toBeEnabled();
		// b와 d만 보인다. 가려진 e가 맨 뒤에 있어 뒤로는 갈 수 없다
		await search(page).fill('노트');
		await inGrid(page, ['b', 'd']);
		await expect(on).toBeDisabled();
		await expect(back).toBeDisabled();
		await tile(page, 'b').focus();
		for (const [key, left] of [['Delete', '삭제하지'], ['ControlOrMeta+x', '잘라내지']] as const) {
			await page.keyboard.press(key);
			await expect(panel(page)).toContainText(`고른 슬라이드 1장이 검색에 가려져 있어 ${left} 않았습니다.`);
			await expect(button(page, '되돌리기')).toBeDisabled();
		}
		await search(page).fill('');
		await inGrid(page, names(letters));
		await tile(page, 'b').focus();
		await page.keyboard.press('Delete');
		await inGrid(page, ['a', 'c', 'd']);
	});

	test('이동 단추로 놓을 자리를 보이면 초점이 놓기로 가서 Enter가 그 자리에 놓는다', async ({ page, site }) => {
		await open(page, site, twins);
		await spread(page);
		await tile(page, 'x1').click();
		await search(page).fill('글');
		await button(panel(page), '뒤로 옮기기').click();
		await expect(status(page)).toHaveText('1번 슬라이드를 2번과 3번 사이에 놓습니다.');
		await expect(button(panel(page), '놓기')).toBeFocused();
		await expect(panel(page).locator('p.sr-only[role="status"]')).toContainText('놓기 단추를 누르면 옮깁니다.');
		await page.keyboard.press('Enter');
		await inGrid(page, ['x2', 'x1', 'y']);
	});

	test('초점이 머리줄에 있어도 검색에 가려진 장은 잘라내거나 복제하거나 합치지 않고, 그 뒤에 붙여넣지 않는다', async ({ page, site }) => {
		await open(page, site, letters);
		await spread(page);
		await tile(page, 'c').click();
		await page.keyboard.press('ControlOrMeta+c');
		await tile(page, 'e').click();
		await tile(page, 'b').click({ modifiers: ['ControlOrMeta'] });
		await search(page).fill('노트');
		await inGrid(page, ['b', 'd']);
		for (const place of [button(page, '이력'), tile(page, 'b')]) {
			for (const [key, left] of [['x', '잘라내지'], ['d', '복제하지'], ['g', '합치지'], ['v', '붙여넣지']] as const) {
				await place.focus();
				await page.keyboard.press('ControlOrMeta+' + key);
				await expect(panel(page)).toContainText(`고른 슬라이드 1장이 검색에 가려져 있어 ${left} 않았습니다.`);
				await expect(button(page, '되돌리기')).toBeDisabled();
			}
		}
		// 덮인 무대의 앞뒤 구간으로 가지 않고, Esc는 격자에서와 같은 차례로 푼다
		await button(page, '이력').focus();
		await page.keyboard.press('PageDown');
		await expect(status(page)).toContainText('2장 선택');
		await page.keyboard.press('Escape');
		await inGrid(page, names(letters));
		await picked(page, ['b', 'e']);
		await button(page, '이력').focus();
		await page.keyboard.press('ControlOrMeta+x');
		await inGrid(page, ['a', 'c', 'd']);
	});

	test('내용이 같은 두 장을 따로 옮긴다', async ({ page, site }) => {
		await open(page, site, twins);
		await spread(page);
		await hold(page, 'x1', 'y', 'after');
		await page.mouse.up();
		await inGrid(page, ['x2', 'y', 'x1']);
		await picked(page, ['x1']);
		await button(page, '전체 보기 닫기').click();
		await saved(page, site, arranged(twins, ['x2', 'y', 'x1']));
	});
});

test.describe('이어진 슬라이드', () => {
	test.use({ more: { decks: [split, crossed], files: film } });
	const dialog = (page: Page) => page.locator('[data-linked-move]');
	/** 닫히는 창의 배경막이 다 걷힌 뒤에야 다시 끌 수 있다 */
	const lifted = (page: Page) => expect(page.locator('[data-slot="dialog-overlay"]')).toHaveCount(0);

	test('일부를 옮겨 연결이 끊기면 확정하기 전에 묻고, 취소하거나 함께 옮기거나 고른 것만 옮긴다', async ({ page, site }) => {
		const ask = dialog(page);
		await open(page, site, split);
		await spread(page);
		await hold(page, 's', 'u', 'after');
		await page.mouse.up();
		await expect(ask).toContainText('이어진 슬라이드의 연결이 끊깁니다');
		await expect(ask).toContainText('4번만 옮기면');
		await expect(ask).toContainText('함께 옮기면 4~5번이 모두 움직입니다');
		await inGrid(page, names(split));
		await button(ask, '취소').click();
		await inGrid(page, names(split));
		await expect(tile(page, 's')).toBeFocused();
		await expect(button(page, '되돌리기')).toBeDisabled();
		await lifted(page);

		await hold(page, 's', 'u', 'after');
		await page.mouse.up();
		await button(ask, '함께 옮기기').click();
		await inGrid(page, ['p', 'q', 'r', 'u', 's', 't']);
		await page.keyboard.press('ControlOrMeta+z');
		await inGrid(page, names(split));

		// 사이에 다른 슬라이드가 끼어도 재생기가 이어 가면 묻지 않는다. 목록도 같다
		await lifted(page);
		await hold(page, 's', 'p', 'before');
		await page.mouse.up();
		await inGrid(page, ['s', 'p', 'q', 'r', 't', 'u']);
		await page.keyboard.press('ControlOrMeta+z');
		await button(page, '전체 보기 닫기').click();
		await row(page, 't').click();
		await page.keyboard.press('Alt+ArrowDown');
		await order(page, arranged(split, ['p', 'q', 'r', 's', 'u', 't']).segments);
		await page.keyboard.press('ControlOrMeta+z');
		await order(page, split.segments);
		await row(page, 's').click();
		await page.keyboard.press('Alt+ArrowDown');
		await button(ask, '고른 것만 옮기기').click();
		await order(page, arranged(split, ['p', 'q', 'r', 't', 's', 'u']).segments);
	});

	test('함께 옮기면 다른 묶음이 끊기는 자리에서는 그 묶음까지 함께 옮기고, 그 범위를 먼저 적는다', async ({ page, site }) => {
		await open(page, site, crossed);
		await spread(page);
		await tile(page, 'a').click();
		await tile(page, 'b').click({ modifiers: ['ControlOrMeta'] });
		await button(panel(page), '뒤로 옮기기').click();
		await expect(dialog(page)).toContainText('1번, 3번은 한 장면을 이어서');
		await expect(dialog(page)).toContainText('함께 옮기면 1~4번이 모두 움직입니다');
		await button(dialog(page), '함께 옮기기').click();
		await inGrid(page, ['e', 'a', 'b', 'c', 'd']);
	});

	test('묻는 동안 밀린 붙여넣기로 슬라이드가 끼어들면 옮기지 않고 알린다', async ({ page, site }) => {
		await open(page, site, split);
		await spread(page);
		await tile(page, 'p').click();
		const asked = Promise.withResolvers<void>(), gate = Promise.withResolvers<void>();
		await page.route('**/api/decks/split/media?*', async (route) => {
			asked.resolve();
			await gate.promise;
			await route.fulfill({ json: { missing: [] } });
		});
		// 매체가 있는 구간이라 허브에 있는지 확인한 뒤에 들어온다
		const later = demo.segments.find(({ id }) => id === 'rule-30');
		await tile(page, 'p').evaluate((node, text) => {
			const clipboardData = new DataTransfer();
			clipboardData.setData('text/plain', text);
			node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
		}, 'presentation-hub/segments@1\n' + JSON.stringify({ deckId: 'demo', workspace: 'paper', segments: [later] }));
		await asked.promise;
		await tile(page, 't').press('Space');
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('ArrowLeft');
		await expect(status(page)).toContainText('2번과 3번 사이에 놓습니다.');
		await page.keyboard.press('Space');
		await expect(dialog(page)).toContainText('5번만 옮기면');
		gate.resolve();
		await expect(panel(page).locator('li')).toHaveCount(7);
		const mixed = await read(panel(page).locator('[data-segment-id]'));
		await button(dialog(page), '함께 옮기기').click();
		await expect(panel(page)).toContainText('그사이 덱이 바뀌어 슬라이드를 옮기지 않았습니다.');
		expect(await read(panel(page).locator('[data-segment-id]'))).toEqual(mixed);
		expect(mixed.filter((id) => names(split).includes(String(id)))).toEqual(names(split));
	});
});

test.describe('다른 곳에서 바뀐 연결', () => {
	test.use({ more: { decks: [crossed], files: film } });

	test('묻는 동안 함께 옮길 범위가 달라지면 끊기는 묶음이 그대로여도 옮기지 않고 알린다', async ({ page, site }) => {
		const api = site.url + '/api/decks/crossed', ask = page.locator('[data-linked-move]');
		await open(page, site, crossed);
		const held = Promise.withResolvers<void>(), gate = Promise.withResolvers<void>();
		await page.route('**/api/decks/crossed', async (route) => {
			if (route.request().method() === 'PUT') {
				held.resolve();
				await gate.promise;
			}
			await route.continue();
		});
		// 저장을 붙들어 둔 사이 다른 곳에서 d의 전환을 바꾸면, 풀었을 때 두 변경이 저절로 합쳐진다
		await row(page, 'e').click();
		await page.getByRole('radio', { name: '덱 설정' }).click();
		const title = page.getByRole('textbox', { name: '덱 제목' });
		await title.fill('바뀐 제목');
		await title.press('Enter');
		await page.keyboard.press('ControlOrMeta+s');
		await held.promise;
		await spread(page);
		await tile(page, 'a').click();
		await tile(page, 'b').click({ modifiers: ['ControlOrMeta'] });
		await button(panel(page), '뒤로 옮기기').click();
		await expect(ask).toContainText('함께 옮기면 1~4번이 모두 움직입니다');
		const now = await page.request.get(api);
		const theirs = await now.json() as DeckJson;
		theirs.segments = theirs.segments.map((segment) => segment.id === 'd' ? { ...segment, enter: { kind: 'fade' } } : segment);
		const put = await page.request.put(api, {
			data: format(theirs),
			headers: { origin: site.url, 'if-match': now.headers().etag ?? '', 'x-deck-operations': 'setEnter', 'content-type': 'application/json' }
		});
		expect(put.status()).toBe(204);
		gate.resolve();
		await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 20_000 });
		await button(ask, '함께 옮기기').click();
		await expect(panel(page)).toContainText('그사이 덱이 바뀌어 슬라이드를 옮기지 않았습니다.');
		await inGrid(page, names(crossed));
	});
});

test.describe('슬라이드가 많은 덱', () => {
	test.use({ more: { decks: [long] } });

	test('그림은 두 장씩만 청하고, 한 장을 편집하고 돌아오면 보던 자리와 고른 것이 그대로다', async ({ page, site }) => {
		// 목록과 격자가 같은 그림을 나눠 쓰고, 한 번에 두 장까지만 청한다
		const flying = new Set<Request>();
		let most = 0;
		page.on('request', (request) => {
			if (!request.url().includes('/decks/long/picture?')) return;
			flying.add(request);
			most = Math.max(most, flying.size);
		});
		for (const event of ['requestfinished', 'requestfailed'] as const) page.on(event as 'requestfinished', (request) => { flying.delete(request); });
		await open(page, site, long);
		await spread(page);
		const box = panel(page).locator('[data-list-scroll]');
		await expect(panel(page).locator('li').first().locator('[data-picture]')).toHaveAttribute('data-picture', 'drawn', { timeout: 45_000 });
		expect(await panel(page).locator('[data-picture="waiting"]').count()).toBeGreaterThan(20);

		await tile(page, 'n40').scrollIntoViewIfNeeded();
		await tile(page, 'n40').click();
		await tile(page, 'n42').click({ modifiers: ['ControlOrMeta'] });
		const top = await box.evaluate((node) => node.scrollTop);
		expect(top).toBeGreaterThan(0);
		await tile(page, 'n40').focus();
		await page.keyboard.press('Enter');
		await expect(panel(page)).toHaveCount(0);
		await expect(row(page, 'n40')).toBeFocused();
		await expect(row(page, 'n40')).toHaveAttribute('aria-current', 'true');
		await spread(page);
		await expect(tile(page, 'n40')).toBeFocused();
		expect(await box.evaluate((node) => node.scrollTop)).toBe(top);
		// 고른 것 가운데 하나를 두 번 눌러 편집해도 함께 고른 것이 남는다
		await picked(page, ['n40', 'n42']);
		await tile(page, 'n42').dblclick();
		await expect(panel(page)).toHaveCount(0);
		await expect(row(page, 'n42')).toHaveAttribute('aria-current', 'true');
		await expect(page.locator('[data-chosen-count]')).toHaveText('2장 선택');
		await spread(page);
		await picked(page, ['n40', 'n42']);
		// 여럿을 골랐으면 먼저 지금 슬라이드 하나로 줄이고, 한 번 더 누르면 닫는다
		await picked(page, ['n40', 'n42']);
		await page.keyboard.press('Escape');
		await picked(page, ['n42']);
		await page.keyboard.press('Escape');
		await expect(panel(page)).toHaveCount(0);
		await spread(page);
		await tile(page, 'n41').dblclick();
		await expect(panel(page)).toHaveCount(0);
		await expect(row(page, 'n41')).toBeFocused();
		expect(most).toBeGreaterThan(0);
		expect(most).toBeLessThanOrEqual(2);
	});

	test('초점이 있는 슬라이드는 다시 열거나 폭이 바뀌어도 보이고, 화면 밖에 있으면 삭제하지 않는다', async ({ page, site }) => {
		const box = panel(page).locator('[data-list-scroll]');
		await open(page, site, long);
		await spread(page);
		await tile(page, 'n60').click();
		await button(page, '전체 보기 닫기').click();
		await row(page, 'n1').click();
		await spread(page);
		await expect(tile(page, 'n1')).toBeFocused();
		await expect(tile(page, 'n1')).toBeInViewport({ ratio: 0.99 });

		await tile(page, 'n50').click();
		await page.setViewportSize({ width: 700, height: 900 });
		await expect(tile(page, 'n50')).toBeFocused();
		await expect(tile(page, 'n50')).toBeInViewport({ ratio: 0.99 });
		await page.setViewportSize({ width: 1440, height: 900 });
		await expect(tile(page, 'n50')).toBeInViewport({ ratio: 0.99 });

		for (const [key, left] of [['Delete', '삭제하지'], ['ControlOrMeta+x', '잘라내지']] as const) {
			await box.evaluate((node) => { node.scrollTop = 0; });
			await expect(tile(page, 'n50')).not.toBeInViewport();
			await page.keyboard.press(key);
			await expect(tile(page, 'n50')).toBeInViewport({ ratio: 0.99 });
			await expect(panel(page)).toContainText(`50번 슬라이드가 화면 밖에 있어 ${left} 않았습니다.`);
			await expect(panel(page).locator('li')).toHaveCount(64);
		}
		await page.keyboard.press('Delete');
		await expect(panel(page).locator('li')).toHaveCount(63);
		await expect(tile(page, 'n50')).toHaveCount(0);
	});

	test('끌다가 격자 아래 끝에 멈추면 격자가 밀리고, 선이 가리키는 자리에 놓인다', async ({ page, site }) => {
		await open(page, site, long);
		await spread(page);
		const box = panel(page).locator('[data-list-scroll]');
		const area = await box.boundingBox(), from = await tile(page, 'n2').boundingBox();
		if (!area || !from) throw new Error('끌 자리를 찾지 못했다');
		await page.mouse.move(from.x + 40, from.y + 40);
		await page.mouse.down();
		await page.mouse.move(from.x + 40, area.y + area.height - 6, { steps: 20 });
		await expect.poll(() => box.evaluate((node) => node.scrollTop), { timeout: 15_000 }).toBeGreaterThan(300);
		await page.mouse.move(from.x + 40, area.y + area.height / 2, { steps: 5 });
		const line = panel(page).locator('[data-drop]');
		await expect(line).toHaveCount(1);
		const id = await line.locator('[data-segment-id]').getAttribute('data-segment-id');
		const side = await line.getAttribute('data-drop');
		await page.mouse.up();
		const left = names(long).filter((name) => name !== 'n2');
		const at = left.indexOf(String(id)) + (side === 'after' ? 1 : 0);
		await inGrid(page, [...left.slice(0, at), 'n2', ...left.slice(at)]);
	});
});

test.describe('손가락 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, more: { decks: [letters] } });

	test('두 줄로 펼쳐 길게 눌러 고르고 단추로 옮기며, 누르면 그 슬라이드의 편집으로 간다', async ({ page, site }) => {
		await open(page, site, letters);
		await button(page, '목록').tap();
		await button(page, '전체 보기').tap();
		await expect(panel(page)).toBeVisible();
		const [a, b, c] = await Promise.all(['a', 'b', 'c'].map((id) => tile(page, id).boundingBox()));
		expect(b?.y).toBe(a?.y);
		expect(c?.y).toBeGreaterThan(a?.y ?? 0);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
		const press = await tile(page, 'b').boundingBox();
		if (!press) throw new Error('누를 자리를 찾지 못했다');
		const touch = await page.context().newCDPSession(page);
		await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: press.x + 60, y: press.y + 40 }] });
		await page.waitForTimeout(700);
		await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await picked(page, ['b']);
		await tile(page, 'd').tap();
		await picked(page, ['b', 'd']);
		for (const name of ['선택 해제', '전체 보기 닫기', '앞으로 옮기기', '뒤로 옮기기', '고른 슬라이드 메뉴']) {
			const size = await button(panel(page), name).boundingBox();
			expect(Math.min(size?.width ?? 0, size?.height ?? 0), name).toBeGreaterThanOrEqual(44);
		}
		for (const name of ['발표·내보내기에서 제외', '다시 포함']) {
			await button(panel(page), '고른 슬라이드 메뉴').tap();
			const item = page.getByRole('menuitem', { name, exact: true });
			await expect.poll(async () => (await item.boundingBox())?.height).toBeGreaterThanOrEqual(44);
			await item.tap();
			for (const id of ['b', 'd']) await expect(tile(page, id).getByText('제외')).toHaveCount(name === '다시 포함' ? 0 : 1);
		}
		await button(panel(page), '뒤로 옮기기').tap();
		await inGrid(page, ['a', 'c', 'e', 'b', 'd']);
		await button(panel(page), '선택 해제').tap();

		// 길게 누른 채 움직이면 그 한 장을 끈다
		const from = await tile(page, 'c').boundingBox(), to = await tile(page, 'a').boundingBox();
		if (!from || !to) throw new Error('끌 자리를 찾지 못했다');
		const at = (x: number, y: number) => ({ touchPoints: [{ x, y }] });
		await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', ...at(from.x + 60, from.y + 40) });
		await page.waitForTimeout(700);
		for (const part of [0.25, 0.5, 0.75, 1]) {
			await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', ...at(from.x + 60 + (to.x + 10 - from.x - 60) * part, from.y + 40 + (to.y - from.y) * part) });
		}
		await expect(cell(page, 'a')).toHaveAttribute('data-drop', 'before');
		await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await inGrid(page, ['c', 'a', 'e', 'b', 'd']);
		await tile(page, 'e').tap();
		await expect(panel(page)).toHaveCount(0);
		await expect(page.locator('[data-editor-stage]')).toBeInViewport();
		await expect(row(page, 'e')).toHaveAttribute('aria-current', 'true');
	});
});

test.describe('발표에서 제외한 장', () => {
	const excluded = { ...letters, segments: letters.segments.map((row) => row.id === 'b' ? { ...row, skip: true as const } : row) };
	test.use({ more: { decks: [excluded] } });
	test('전체 보기에서 고르기 전과 뒤에 모두 제외 표시와 장면 수가 보인다', async ({ page, site }) => {
		await open(page, site, excluded);
		await spread(page);
		const card = tile(page, 'b');
		await expect(card.getByText('제외', { exact: true })).toBeVisible();
		await expect(card).toContainText('장면 2개');
		await card.click();
		await expect(card.getByText('제외', { exact: true })).toBeVisible();
		await expect(tile(page, 'a')).not.toContainText('제외');
	});
});
