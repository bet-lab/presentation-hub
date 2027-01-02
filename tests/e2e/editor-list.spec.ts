/** 목록에서 확정한 한 동작이 새 탭과 커밋에 그대로 보이고 한 번에 되돌아가는지 확인한다. */
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import {
	article, book, button, first, heading, missing, open, order, outline, roundTrip, saved, second, test
} from './editor-list-fixture.ts';
import { deckMenu, deckMenuItem, pressDeckMenu } from '../helpers/deck-menu.ts';
import { loaded, tabTo } from '../helpers/library-e2e.ts';
import { press } from '../helpers/pointer.ts';
import { holdingRelay } from '../helpers/relay.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

/** 실제 포인터로 목적지를 가리키고 삽입선이 생긴 뒤 놓거나 취소한다. */
async function drag(page: Page, source: Locator, target: Locator, cancel: boolean) {
	await source.scrollIntoViewIfNeeded();
	const middle = async (of: Locator) => {
		const box = await of.boundingBox();
		if (!box) throw new Error('끌기 시작 또는 도착 위치를 찾지 못했다');
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};
	const from = await middle(source);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	try {
		// 끄는 동안 목록이 밀리면 처음에 잰 자리에는 다른 항목이 와 있다. 도착 항목이 제자리에 멈출 때까지 다시 가리킨다.
		await expect(async () => {
			const to = await middle(target);
			await page.mouse.move(to.x, to.y, { steps: 20 });
			await expect(page.locator('[data-drop]')).toHaveCount(1);
			expect(await middle(target)).toEqual(to);
		}).toPass({ timeout: 15_000 });
		if (cancel) await page.keyboard.press('Escape');
	} finally {
		await page.mouse.up();
	}
}

/** 구간의 다 펼친 모습을 그린 그림의 자리 */
const picture = (page: Page, id: string) => page.locator('[data-group="' + id + '"] [data-picture]');

test('구간을 끌다가 취소하면 그대로이고 다시 놓으면 한 번에 이동하고 되돌린다', async ({ page, site }) => {
	await open(page, site);
	const source = heading(page, 'b');
	const target = heading(page, 'a');
	await expect(page.locator('[data-group="c"]')).toContainText('컴포넌트 없음 · lost-scene');
	await expect(picture(page, 'c')).toHaveAttribute('data-picture', 'none');
	await expect(picture(page, 'c').locator('img')).toHaveCount(0);
	await loaded(picture(page, 'a').locator('img'));
	await drag(page, source, target, true);
	await expect(source).toBeFocused();
	await order(page, book.segments);
	await expect(button(page, '되돌리기')).toBeDisabled();
	await drag(page, source, target, false);
	await expect(source).toBeFocused();
	await expect(source).toHaveAttribute('aria-current', 'true');
	await roundTrip(page, site, [second, first, missing]);
});

test('구간 그림이 느려도 두 장만 연결을 쓰고, 실패한 자리는 다음 그림이 받으며 다른 화면으로 바로 옮긴다', async ({ page, baseURL }) => {
	const relay = await holdingRelay(baseURL ?? '', (path) => path.startsWith('/decks/demo/picture?'));
	const pictures = (state: string) => page.locator('[data-editor-list] [data-picture="' + state + '"]');
	const again = page.getByRole('button', { name: /그림 다시 시도$/ });
	try {
		await page.goto(relay.url + '/decks/demo/edit');
		await expect(pictures('waiting')).toHaveCount(4, { timeout: 45_000 });
		await expect.poll(() => relay.held.size).toBe(2);
		await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-stop', '0', { timeout: 45_000 });
		expect(relay.held.size).toBe(2);
		for (const response of relay.held) response.writeHead(503).end();
		await expect(again).toHaveCount(2);
		await expect.poll(() => relay.held.size).toBe(2);
		await expect(pictures('failed')).toHaveCount(2);
		await page.locator('[data-slot="sidebar"]').getByRole('link', { name: '덱', exact: true }).click();
		await page.getByRole('link', { name: '슬라이드 보기', exact: true }).click();
		await expect(page.locator('[data-slide]').first()).toBeVisible();
		expect(relay.held.size).toBeLessThanOrEqual(2);
	} finally {
		relay.close();
	}
	await page.goto('/decks/demo/edit');
	await loaded(pictures('drawn').locator('img'), 4);
});

test('글을 쓰다가 다른 구간의 그림을 누르면 그 구간으로 옮기고 쓴 글을 저장한다. 고친 구간의 그림만 저장 뒤에 바뀌고, 그때까지 앞 그림이 남는다', async ({ page, site }) => {
	await open(page, site);
	const [changed, other] = [picture(page, 'a'), picture(page, 'b')];
	await loaded(changed.locator('img'));
	await loaded(other.locator('img'));
	const [old, kept] = [await changed.locator('img').getAttribute('src') ?? '', await other.locator('img').getAttribute('src') ?? ''];
	const asked: string[] = [];
	const drawing = Promise.withResolvers<void>();
	await page.route('**/decks/book/picture?*', async (route) => {
		asked.push(route.request().url());
		await drawing.promise;
		await route.continue();
	});
	await page.getByRole('textbox', { name: '제목', exact: true }).fill('누르기 직전까지 쓴 글');
	await press(page, other);
	// 누를 때 칸을 떠나며 저장이 시작된다. 놓기 전에 고친 구간의 그림에 표시가 붙고, 앞 그림은 그대로 보인다.
	await expect(changed.getByTitle('저장하면 그림이 바뀝니다')).toBeVisible();
	await expect(changed).toHaveAttribute('data-picture', 'behind');
	await expect(changed.locator('img')).toHaveAttribute('src', old);
	await expect(other).toHaveAttribute('data-picture', 'drawn');
	await page.mouse.up();
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true');

	// 저장을 마치고 새 그림을 받는 동안에도 앞 그림이 보인다.
	await expect.poll(() => asked.length, { timeout: 90_000 }).toBe(1);
	await expect(changed.getByTitle('저장하면 그림이 바뀝니다')).toHaveCount(0);
	await expect(changed.locator('img')).toHaveAttribute('src', old);
	drawing.resolve();
	await expect(changed).toHaveAttribute('data-picture', 'drawn', { timeout: 45_000 });
	await loaded(changed.locator('img'));
	await expect(changed.locator('img')).not.toHaveAttribute('src', old);
	await expect(other.locator('img')).toHaveAttribute('src', kept);
	expect(asked).toHaveLength(1);
	await saved(page, site, { ...book, segments: [{ ...first, props: { title: '누르기 직전까지 쓴 글' } }, second, missing] });
});

test.describe('내용 폴더의 장면', () => {
	const note = (word: string) => [
		'<script lang="ts">', "\timport type { SceneInput } from '@presentation-hub/scene-kit';", '\tlet { props }: SceneInput = $props();', '</script>', '',
		`<p>${word} {props.title}</p>`, ''
	].join('\n');
	const deck: DeckJson = { ...book, id: 'notes', title: '메모 덱', segments: [first, second].map((row) => ({ ...row, scene: 'note' })) };
	test.use({ more: { decks: [deck], files: {
		'scenes/note/scene.ts': "import { defineScene, text } from '@presentation-hub/scene-kit';\n\n" +
			"export default defineScene({ id: 'note', version: 1, name: '메모', kind: 'slide', props: { title: text({ label: '제목' }) } });\n",
		'scenes/note/preview.json': '{ "title": "미리보기" }\n', 'scenes/note/Scene.svelte': note('앞')
	} } });

	test('편집기를 연 채 장면이 빠졌다가 돌아오면 받아 둔 그림이 다시 보이고, 장면을 고치면 고친 장면의 것으로 바뀐다', async ({ page, site }) => {
		const asked: string[] = [];
		page.on('request', (request) => { if (new URL(request.url()).pathname === '/decks/notes/picture') asked.push(request.url()); });
		await open(page, site, deck);
		const pictures = page.locator('[data-editor-list] [data-picture="drawn"] img');
		const sources = () => pictures.evaluateAll((images: HTMLImageElement[]) => images.map(({ src }) => src));
		await loaded(pictures, 2);
		// 첫 구간만 고친다. 둘째 구간의 그림은 그대로이고 다시 청하지 않는다
		const [first, second] = await sources();
		const title = page.getByRole('textbox', { name: '제목', exact: true });
		await title.fill('고친 글');
		await title.press('Enter');
		await expect.poll(async () => (await sources())[0], { timeout: 90_000 }).not.toBe(first);
		await loaded(pictures, 2);
		const before = await sources();
		expect(before[1]).toBe(second);
		expect(asked).toHaveLength(3);
		const [scene, away] = [join(site.root, 'scenes/note'), join(site.root, '../note-away')];
		await rename(scene, away);
		await expect(page.locator('[data-editor-list] [data-picture="none"]')).toHaveCount(2, { timeout: 90_000 });
		await rename(away, scene);
		await loaded(pictures, 2);
		expect(await sources()).toEqual(before);
		expect(asked).toHaveLength(3);
		await writeFile(join(site.root, 'scenes/note/Scene.svelte'), note('뒤'));
		await expect(page.frameLocator('[data-editor-stage] iframe').getByText('뒤 고친 글')).toBeVisible({ timeout: 90_000 });
		await expect.poll(async () => (await sources()).filter((source) => !before.includes(source)).length, { timeout: 90_000 }).toBe(2);
		await loaded(pictures, 2);
		expect(asked).toHaveLength(5);
	});
});

test.describe('구간이 많은 덱', () => {
	const long: DeckJson = {
		...book, id: 'long', title: '긴 책', segments: Array.from({ length: 14 }, (_, index) => ({
			...first, id: 'n' + (index + 1), seed: 60 + index, props: { title: index + 1 + '번째' }
		}))
	};
	test.use({ more: { decks: [long] } });

	/** 구간의 줄 전체가 목록 상자 안에 있는지 */
	const seen = (page: Page, id: string) => expect.poll(() => heading(page, id).evaluate((node) => {
		const [row, box] = [node.closest('[data-segment-index]'), node.closest('[data-list-scroll]')].map((item) => item?.getBoundingClientRect());
		return !!row && !!box && row.top >= box.top - 1 && row.bottom <= box.bottom + 1;
	})).toBe(true);

	test('덱을 열거나 방향키로 가거나 구간을 옮기거나 검색을 지우면 지금 구간의 줄 전체가 보이고, 좁은 화면에서도 목록만 움직인다', async ({ page, site }) => {
		const address = site.url + '/decks/long/edit?segment=n9';
		await page.goto(address);
		await order(page, long.segments);
		await expect(heading(page, 'n9')).toHaveAttribute('aria-current', 'true');
		for (const id of ['n8', 'n9', 'n10']) await seen(page, id);
		await heading(page, 'n9').focus();
		for (const id of ['n10', 'n11', 'n12', 'n13', 'n14']) {
			await page.keyboard.press('ArrowDown');
			await expect(heading(page, id)).toHaveAttribute('aria-current', 'true');
			await seen(page, id);
		}
		const search = page.getByRole('searchbox', { name: '슬라이드 검색', exact: true });
		await search.fill('1번째');
		await order(page, long.segments.filter(({ id }) => id === 'n1' || id === 'n11'));
		await search.fill('');
		await order(page, long.segments);
		await seen(page, 'n14');

		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(address);
		await order(page, long.segments);
		await seen(page, 'n9');
		expect(await page.evaluate(() => window.scrollY)).toBe(0);

		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(address);
		await expect(button(page, '슬라이드 추가')).toBeEnabled();
		await heading(page, 'n9').focus();
		const moved = long.segments.filter(({ id }) => id !== 'n9');
		for (const at of [9, 10, 11, 12]) {
			await page.keyboard.press('Alt+ArrowDown');
			await order(page, moved.toSpliced(at, 0, long.segments[8]));
			await seen(page, 'n9');
		}
	});

	test('끌다가 목록 끝에 멈춰 목록이 저절로 밀려도, 삽입선이 가리키는 자리에 놓인다', async ({ page, site }) => {
		await page.goto(site.url + '/decks/long/edit?segment=n1');
		await order(page, long.segments);
		const list = page.locator('[data-list-scroll]');
		const top = () => list.evaluate((node) => node.scrollTop);
		const [from, box] = [await heading(page, 'n2').boundingBox(), await list.boundingBox()];
		if (!from || !box) throw new Error('목록을 재지 못했다');
		const x = from.x + from.width / 2;
		await page.mouse.move(x, from.y + from.height / 2);
		await page.mouse.down();
		await page.mouse.move(x, box.y + box.height - 12, { steps: 12 });
		await expect.poll(top).toBeGreaterThan(200);
		await expect.poll(() => list.evaluate((node) => Math.round(node.scrollHeight - node.clientHeight - node.scrollTop)), { timeout: 20_000 }).toBeLessThanOrEqual(1);
		const line = page.locator('[data-drop]');
		await expect(line).toHaveCount(1);
		const index = Number(await line.getAttribute('data-segment-index'));
		expect(index).toBeGreaterThan(5);
		await page.mouse.up();
		await order(page, long.segments.filter(({ id }) => id !== 'n2').toSpliced(index, 0, long.segments[1]));
	});

	test('편집기가 한 줄로 쌓인 넓은 창에서도 PageDown은 한 화면만 간다', async ({ page, site }) => {
		await page.setViewportSize({ width: 700, height: 600 });
		await open(page, site, long);
		const list = page.locator('[data-list-scroll]');
		// 첫 줄부터 한 화면에 온전히 들어가는 마지막 줄까지 갔다가 되돌아온다.
		async function checkPage() {
			await heading(page, 'n1').focus();
			const count = await list.evaluate((box) => {
				const rows = Array.from(box.querySelectorAll('[data-segment-index]'));
				const bottom = rows[0].getBoundingClientRect().top + Math.min(box.clientHeight, innerHeight);
				return rows.filter((row) => row.getBoundingClientRect().bottom <= bottom).length;
			});
			expect(count).toBeGreaterThan(1);
			expect(count).toBeLessThan(long.segments.length);
			await page.keyboard.press('PageDown');
			await expect(heading(page, 'n' + count)).toHaveAttribute('aria-current', 'true');
			await page.keyboard.press('PageUp');
			await expect(heading(page, 'n1')).toHaveAttribute('aria-current', 'true');
		}

		// 쌓인 편집기는 검색과 아래 단추를 남기고 목록 안에서 스크롤한다.
		await expect.poll(() => list.evaluate((box) => box.clientHeight < innerHeight && box.scrollHeight > box.clientHeight)).toBe(true);
		await checkPage();
		// 높이 제한이 없던 배치에서도 화면 높이를 넘어 건너뛰지 않는다.
		await page.locator('[data-editor-list]').evaluate((panel) => { panel.style.maxHeight = 'none'; });
		expect(await list.evaluate((box) => box.clientHeight - innerHeight)).toBeGreaterThan(0);
		await checkPage();
	});
});

test('들어오는 전환은 번호 아래의 아이콘이고, 누르면 그 전환을 본다', async ({ page, site }) => {
	await open(page, site);
	const icon = page.locator('[data-entry]');
	await expect(icon).toHaveCount(1);
	await expect(icon).toHaveAccessibleName('페이드, 가운데');
	await expect(icon).toHaveAttribute('aria-pressed', 'false');
	// 구간의 높이를 늘리지 않고 그림 왼쪽에 있다
	const [box, slide] = [await icon.boundingBox(), await picture(page, 'b').boundingBox()];
	expect(box?.y).toBeGreaterThan(slide?.y ?? Infinity);
	expect((box?.x ?? Infinity) + (box?.width ?? 0)).toBeLessThanOrEqual(slide?.x ?? 0);
	await icon.click();
	await expect(icon).toHaveAttribute('aria-pressed', 'true');
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true');
	await expect(page.getByRole('region', { name: '타임라인' }).getByRole('heading', { name: '슬라이드 전환' })).toBeVisible();
	await heading(page, 'b').click();
	await expect(icon).toHaveAttribute('aria-pressed', 'false');
});

test.describe('목록의 그림 크기', () => {
	const stepped: DeckJson = { ...outline, id: 'stepped', segments: outline.segments.map((row) => row.id === 'r' ? { ...row, beats: [{ at: 0.5 }] } : row) };
	test.use({ more: { decks: [stepped] } });

	test('마우스를 올린 배경은 줄 전체에 깔려 번호를 가리지 않고, 번호의 위쪽 끝을 눌러도 그 화면으로 간다', async ({ page, site }) => {
		await open(page, site, stepped);
		const row = page.locator('[data-group="r"]');
		const color = (of: Locator) => of.evaluate((node) => getComputedStyle(node).backgroundColor);
		const before = await color(row);
		await heading(page, 'r').hover();
		expect(await color(row)).not.toBe(before);
		expect(await color(heading(page, 'r'))).toBe('rgba(0, 0, 0, 0)');
		await page.locator('[data-stop-grid="r"] [data-stop]').nth(1).click({ position: { x: 11, y: 1 } });
		await expect(page).toHaveURL(/\?segment=r&beat=1$/);
	});

	test('함께 고른 줄에 마우스를 올려도 고른 색이 남는다', async ({ page, site }) => {
		await open(page, site, stepped);
		const color = (id: string) => page.locator(`[data-group="${id}"]`).evaluate((node) => getComputedStyle(node).backgroundColor);
		const plain = await color('r');
		await heading(page, 'q').click();
		await heading(page, 'r').click({ modifiers: ['Shift'] });
		await chosen(page, ['q', 'r'], 'r');
		await page.mouse.move(0, 0);
		await expect.poll(() => color('r')).not.toBe(plain);
		for (const id of ['q', 'r']) {
			const blue = await color(id);
			expect(blue).not.toBe(plain);
			await heading(page, id).hover();
			await expect(page.locator(`[data-group="${id}"] [data-cite]`)).toHaveCSS('opacity', '1');
			expect(await color(id)).toBe(blue);
		}
	});

	test('작은 그림을 고르면 지금 구간만 단계 번호를 펼치고, 끌어 옮길 수 있으며, 다시 열어도 남는다', async ({ page, site }) => {
		await open(page, site, stepped);
		const size = (name: string) => page.getByRole('radio', { name, exact: true });
		const steps = page.locator('[data-stop-grid]');
		const box = () => page.locator('[data-list-scroll] > ol').evaluate((node) => [node.clientWidth, node.clientHeight]);
		await expect(size('큰 그림')).toBeChecked();
		await expect(steps).toHaveCount(1);
		const [width, height] = await box();

		await size('작은 그림').click();
		await expect(size('작은 그림')).toBeChecked();
		await expect(steps).toHaveCount(0);
		await expect(page.locator('[data-group="r"]').getByText('장면 2개')).toBeVisible();
		expect((await picture(page, 'r').boundingBox())?.width).toBeLessThan(width / 2);
		expect((await box())[1]).toBeLessThan(height / 2);
		await heading(page, 'r').click();
		await expect(page.locator('[data-stop-grid="r"]').getByRole('button')).toHaveCount(2);
		await expect(page.locator('[data-step-count]')).toHaveCount(0);

		await drag(page, heading(page, 'p'), heading(page, 'r'), false);
		const [p, q, r, ...rest] = stepped.segments;
		await order(page, [q, r, p, ...rest]);
		await page.reload();
		await expect(size('작은 그림')).toBeChecked();
		await expect(heading(page, 'q')).toBeVisible();
	});
});

test('스페이스로 집어 취소한 뒤 두 칸을 옮기고 한 번에 되돌리고 다시 실행한다', async ({ page, site }) => {
	await open(page, site);
	const source = heading(page, 'a');
	await source.press('Space');
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[data-segment-index="1"]')).toHaveAttribute('data-drop', 'after');
	await page.keyboard.press('Escape');
	await expect(source).toBeFocused();
	await expect(button(page, '되돌리기')).toBeDisabled();
	await source.press('Space');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await order(page, book.segments);
	await page.keyboard.press('Space');
	await expect(source).toBeFocused();
	const moved = [second, missing, first];
	await roundTrip(page, site, moved);
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await order(page, moved);
	await expect(source).toBeFocused();
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 90_000 });
});

test('목록 아래 단추로 슬라이드를 한 칸씩 옮기고 양 끝에서는 멈춘다', async ({ page, site }) => {
	await open(page, site);
	await heading(page, 'b').click();
	const up = button(page, '슬라이드 위로 이동');
	const down = button(page, '슬라이드 아래로 이동');
	await up.click();
	await order(page, [second, first, missing]);
	await expect(up).toBeDisabled();
	await down.click();
	await down.click();
	await order(page, [first, missing, second]);
	await expect(down).toBeDisabled();
	await up.click();
	await order(page, [first, second, missing]);
});

test('Alt 방향키로 옮긴 뒤 돌아와 단추로 복제·삭제하고 키보드로도 삭제한다', async ({ page, site }) => {
	// 저장과 새 탭 확인을 열 번 차례로 한다.
	test.setTimeout(240_000);
	await open(page, site);
	const source = heading(page, 'b');
	await source.press('Enter');
	await source.press('Alt+ArrowUp');
	await expect(source).toBeFocused();
	await roundTrip(page, site, [second, first, missing]);
	await source.press('Alt+ArrowDown');
	await roundTrip(page, site, [first, missing, second]);
	await button(page, '슬라이드 복제').click();
	const id = await added(page, 2);
	await roundTrip(page, site, [first, second, { ...second, id }, missing]);
	await source.press('Enter');
	await button(page, '슬라이드 삭제').click();
	await expect(heading(page, 'c')).toBeFocused();
	await roundTrip(page, site, [first, missing]);
	await source.press('Enter');
	await page.keyboard.press('Delete');
	await expect(heading(page, 'c')).toBeFocused();
	await roundTrip(page, site, [first, missing]);
});

/** 새 구간의 초점과 선택을 확인하고 저장 결과와 견줄 id를 읽는다. */
async function added(page: Page, index: number) {
	const item = page.locator('[data-segment-id]').nth(index);
	await expect(item).toBeFocused();
	await expect(item).toHaveAttribute('aria-current', 'true');
	const id = await item.getAttribute('data-segment-id');
	if (!id) throw new Error('새 구간 id가 없다');
	expect(book.segments.map((row) => row.id)).not.toContain(id);
	return id;
}

test('다른 덱에서 복사해 붙이면 새 id로 내용과 씨앗을 가져오고 원본은 남는다', async ({ page, site }) => {
	await open(page, site);
	await heading(page, 'b').press('Enter');
	await page.keyboard.press('ControlOrMeta+c');
	const tab = await page.context().newPage();
	await open(tab, site, article);
	await heading(tab, 'opening').press('Enter');
	await tab.keyboard.press('ControlOrMeta+v');
	const id = await added(tab, 1);
	await roundTrip(tab, site, [...article.segments, { ...second, id }], article);
	expect(await site.git('show', 'HEAD:decks/book/deck.json')).toBe(JSON.stringify(book, null, 2) + '\n');
});

test('새 덱 대화창을 취소하면 초점이 돌아오고 빈 덱을 만들면 가운데에서 장면을 고른다', async ({ page, site }) => {
	await page.goto(site.url + '/decks');
	const create = button(page, '새 덱');
	await expect(create).toBeEnabled({ timeout: 45_000 });
	const blankDeck = page.getByRole('button', { name: '빈 덱 만들기' });
	await create.press('Enter');
	await blankDeck.click();
	const dialog = page.getByRole('dialog', { name: '새 덱', exact: true });
	await dialog.getByLabel('제목').fill('새 책');
	await page.keyboard.press('Escape');
	await expect(create).toBeFocused();
	await create.click();
	await blankDeck.click();
	await dialog.getByLabel('제목').fill('새 책');
	await dialog.getByRole('button', { name: /^주소 편집/ }).click();
	await dialog.getByLabel('덱 id').fill('new-book');
	await dialog.getByRole('button', { name: '만들기' }).click();
	const blank = { ...book, id: 'new-book', title: '새 책', segments: [] };
	// 덱을 만드는 저장이 끝난 뒤에 옮긴다. 저장은 후보를 빌드해 모든 장면을 그려 본다.
	await expect(page).toHaveURL((url) => url.pathname === '/decks/new-book/edit', { timeout: 45_000 });
	const choice = page.locator('[data-editor-stage] [data-scene-id="title"]');
	await expect(choice).toBeVisible({ timeout: 45_000 });
	await saved(page, site, blank);
	const writing = nextWrite(page);
	await choice.click();
	const id = await added(page, 0);
	await roundTrip(page, site, [inserted(await writing, id)], blank);
	await expect(page.getByRole('searchbox', { name: '추가할 슬라이드 검색' })).toBeFocused();
});

for (const [screen, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['휴대폰', { width: 390, height: 844 }]] as const) {
	test(`복제 창의 단추는 원본 확인이 끝나도 제자리에 있다(${screen})`, async ({ page, site }) => {
		await page.setViewportSize(viewport);
		let answer = () => {};
		const asked = new Promise<void>((resolve) => { answer = resolve; });
		await page.route((url) => url.pathname === '/api/decks/book', async (route) => {
			if (route.request().method() === 'HEAD') await asked;
			await route.continue();
		});
		await page.goto(site.url + '/decks');
		await (await deckMenuItem(page, '책', '복제')).click({ timeout: 45_000 });
		const dialog = page.getByRole('dialog', { name: '덱 복제' });
		const cancel = dialog.getByRole('button', { name: '취소' });
		await expect(dialog.getByRole('status')).toHaveText('원본 확인 중');
		await dialog.evaluate((box) => Promise.all(box.getAnimations().map((motion) => motion.finished)));
		const before = await cancel.boundingBox();
		answer();
		await expect(dialog.getByRole('button', { name: '복제', exact: true })).toBeEnabled();
		await expect(dialog.getByRole('status')).toHaveCount(0);
		// 누르는 도중에 단추가 옮겨 가면 뗀 자리가 창의 여백이라 창이 닫히지 않는다
		expect(await cancel.boundingBox()).toEqual(before);
		await cancel.click();
		await expect(dialog).toHaveCount(0);
	});
}

test('표에서 복제한 덱은 첨부와 없는 장면도 보존하고 원본을 건드리지 않는다', async ({ page, site }) => {
	await page.goto(site.url + '/decks');
	await page.getByRole('radio', { name: '표로 보기' }).click();
	const menu = deckMenu(page, '책');
	await pressDeckMenu(page, '책');
	const copy = page.getByRole('menuitem', { name: '복제', exact: true });
	await expect(copy).toBeEnabled({ timeout: 45_000 });
	await copy.press('Enter');
	const dialog = page.getByRole('dialog', { name: '덱 복제' });
	await expect(dialog).toContainText('「책」의 내용과 첨부 파일을 함께 복제합니다.');
	const title = dialog.getByLabel('제목');
	await expect(title).toHaveValue('책 사본');
	await expect(dialog.getByLabel('덱 id')).toHaveValue('book-copy');
	await dialog.getByRole('button', { name: '취소' }).click();
	await expect(menu).toBeFocused();
	await (await deckMenuItem(page, '책', '복제')).click();
	// 채워 둔 제목은 골라진 채라 바로 새 제목을 적는다
	await expect(title).toBeFocused();
	await page.keyboard.type('두 번째 책');
	await dialog.getByRole('button', { name: '복제', exact: true }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/decks/book-copy/edit', { timeout: 45_000 });
	await expect(page.locator('[data-group="c"]')).toContainText('컴포넌트 없음 · lost-scene');
	const { segments, ...fields } = book;
	await saved(page, site, { ...fields, id: 'book-copy', title: '두 번째 책', derivedFrom: 'book', segments });
	expect(await site.git('show', 'HEAD:decks/book-copy/notes.txt')).toBe('부록');
	expect(await site.git('diff', 'HEAD^', 'HEAD', '--', 'decks/book')).toBe('');
});

// 무작위 씨앗은 브라우저가 내보낸 값과 커밋의 값이 일치해야 한다.
function nextWrite(page: Page) {
	return page.waitForRequest((r) => r.method() === 'PUT' && r.url().includes('/api/decks/'));
}

/** 씨앗 외의 값은 장면 미리보기와 기본 멈춤점에서 정한 값이다. */
function inserted(request: Request, id: string) {
	const deck: { segments: { id: string; seed: number }[] } = request.postDataJSON();
	const seed = deck.segments.find((item) => item.id === id)?.seed;
	if (seed === undefined || !Number.isSafeInteger(seed) || seed < 0) throw new Error('새 장면 씨앗이 없다');
	return { ...first, id, seed, props: { title: '발표 허브' } };
}

for (const mode of ['끌기', '팔레트', '단추']) {
	test(mode + '로 장면을 넣고 한 번에 되돌린다', async ({ page, site }) => {
		await open(page, site);
		await heading(page, 'b').press('Enter');
		const opener = button(page, '슬라이드 추가');
		const search = page.getByRole('searchbox', { name: '추가할 슬라이드 검색' });
		await opener.click();
		await expect(search).toBeFocused();
		await search.press('Escape');
		await expect(opener).toBeFocused();
		await expect(button(page, '되돌리기')).toBeDisabled();
		if (mode === '팔레트') {
			await page.keyboard.press('ControlOrMeta+k');
			const palette = page.getByRole('dialog', { name: '명령 팔레트' });
			const option = palette.getByRole('option', { name: /슬라이드 추가/ });
			await expect(option).toBeEnabled({ timeout: 45_000 });
			await palette.getByPlaceholder('페이지, 덱, 참고 찾기').fill('슬라이드 추가');
			await expect(option).toHaveAttribute('aria-selected', 'true');
			await page.keyboard.press('Enter');
		} else await opener.click();
		await expect(search).toBeFocused();
		await search.fill('title');
		const choice = page.locator('[data-editor-list] [data-scene-id="title"]');
		if (mode === '단추') {
			// 이름이 긴 장면이 있어도 목록의 칸을 넓히지 않는다.
			await choice.locator('.font-medium').evaluate((node) => { node.textContent = '이름이 긴 장면 '.repeat(20); });
			const [inner, outer] = [await page.locator('[data-scene-browser]').boundingBox(), await page.locator('[data-editor-list]').boundingBox()];
			expect(inner?.width).toBeLessThanOrEqual(outer?.width ?? 0);
		}
		const writing = nextWrite(page);
		if (mode === '끌기') {
			await drag(page, choice, heading(page, 'a'), true);
			await expect(choice).toBeFocused();
			await expect(button(page, '되돌리기')).toBeDisabled();
			await drag(page, choice, heading(page, 'a'), false);
		} else if (mode === '팔레트') {
			// 검색 칸과 첫 칸 사이에 「템플릿」과 「만든 슬라이드」를 고르는 단추가 있다
			const tab = page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';
			await search.press(tab);
			await expect(page.getByRole('radio', { name: /템플릿/ })).toBeFocused();
			await page.keyboard.press(tab);
			await expect(choice).toBeFocused();
			await page.keyboard.press('Enter');
		} else await choice.click();
		const index = mode === '끌기' ? 0 : 2;
		const id = await added(page, index);
		const segments = book.segments.toSpliced(index, 0, inserted(await writing, id));
		await roundTrip(page, site, segments);
	});
}

test('장면을 그림으로 보고 방향키로 옮기며, 찾는 말을 적고 Enter를 누르면 첫 결과를 넣는다', async ({ page, site }) => {
	await open(page, site);
	await button(page, '슬라이드 추가').click();
	const search = page.getByRole('searchbox', { name: '추가할 슬라이드 검색' });
	const cells = page.locator('[data-scene-browser] [data-scene-id]');
	await expect(search).toBeFocused();
	await expect(cells.first().locator('[data-scene-picture]')).toHaveAttribute('data-scene-picture', 'drawn', { timeout: 60_000 });
	// 찾는 말이 없으면 Enter로 아무것도 넣지 않는다.
	await search.press('Enter');
	await search.press('ArrowDown');
	await expect(cells.first()).toBeFocused();
	for (const [key, at] of [['ArrowRight', 1], ['ArrowDown', 3], ['ArrowLeft', 2], ['ArrowUp', 0]] as const) {
		await page.keyboard.press(key);
		await expect(cells.nth(at)).toBeFocused();
	}
	await page.keyboard.press('ArrowUp');
	await expect(search).toBeFocused();
	await expect(button(page, '되돌리기')).toBeDisabled();
	await search.fill('title');
	const writing = nextWrite(page);
	await search.press('Enter');
	const id = await added(page, 1);
	await saved(page, site, { ...book, segments: book.segments.toSpliced(1, 0, inserted(await writing, id)) });
});

test('구간 제목과 장면은 오래 눌렀다 떼도 끌리지 않고 골라진다', async ({ page, site }) => {
	await open(page, site);
	// 끌기는 포인터를 옮겨야 시작한다. 화면이 바쁘면 짧게 눌러도 놓기가 늦게 전해진다.
	const held = { delay: 500 };
	await heading(page, 'b').click(held);
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true');
	await expect(button(page, '되돌리기')).toBeDisabled();
	await button(page, '슬라이드 추가').click();
	await page.getByRole('searchbox', { name: '추가할 슬라이드 검색' }).fill('title');
	const writing = nextWrite(page);
	await page.locator('[data-editor-list] [data-scene-id="title"]').click(held);
	const id = await added(page, 2);
	await saved(page, site, { ...book, segments: book.segments.toSpliced(2, 0, inserted(await writing, id)) });
});

test('목록 폭을 기억하고 내용 패널을 접었다 펼쳐도 선택을 유지한다', async ({ page, site }) => {
	await open(page, site);
	const list = page.locator('[data-editor-list]');
	const width = () => list.evaluate((el) => el.clientWidth);
	const initial = await width();
	await page.getByLabel('슬라이드 목록 너비').press('ArrowRight');
	await expect.poll(width).toBeGreaterThan(initial);
	const changed = await width();
	await heading(page, 'b').press('Enter');
	await button(page, '내용 접기').click();
	await expect(button(page, '내용 펼치기')).toHaveAttribute('aria-expanded', 'false');
	await expect(page.locator('#editor-details')).toHaveJSProperty('clientWidth', 0);
	await button(page, '내용 펼치기').click();
	await expect(button(page, '내용 접기')).toHaveAttribute('aria-expanded', 'true');
	await expect.poll(width).toBe(changed);
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('[data-drawn-segment="b"]')).toBeVisible({ timeout: 45_000 });
	// 폭은 잠시 모았다가 저장된다. 그 전에 새로고침하면 남지 않는다.
	await expect.poll(() => page.evaluate(() =>
		Object.values<{ layout: number[] }>(JSON.parse(localStorage.getItem('paneforge:deck-editor') ?? '{}'))[0]?.layout
	)).toEqual([25, 47, 28]);
	await page.reload();
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true', { timeout: 45_000 });
	await expect.poll(width).toBe(changed);
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test('넓게 보기는 두 옆 칸을 접어 슬라이드를 키우고 접기 전의 폭으로 돌아온다', async ({ page, site }) => {
	await open(page, site);
	const panes = () => page.evaluate(() => ['editor-outline', 'editor-details'].map((id) => document.getElementById(id)?.clientWidth));
	const slide = page.locator('[data-canvas-wrap]');
	const size = () => slide.evaluate((el) => el.clientWidth);
	await page.getByLabel('슬라이드 목록 너비').press('ArrowRight');
	await expect(page.getByLabel('슬라이드 목록 너비')).toHaveAttribute('aria-valuenow', '25');
	const before = { panes: await panes(), slide: await size() };
	const wide = button(page, '넓게 보기');
	await wide.click();
	await expect(wide).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(panes).toEqual([0, 0]);
	await expect.poll(size).toBeGreaterThan(before.slide);
	// 폭이 넉넉해도 아래가 잘리지 않는다.
	await expect(slide).toBeInViewport({ ratio: 1 });
	// 내용 칸만 펼쳐도 목록은 접힌 채다.
	await button(page, '내용 펼치기').click();
	await expect(wide).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(panes).toEqual([0, before.panes[1]]);
	await wide.click();
	await expect(wide).toHaveAttribute('aria-pressed', 'false');
	await expect.poll(panes).toEqual(before.panes);
	await expect.poll(size).toBe(before.slide);
	// 접어 두었던 내용 칸은 넓게 보기를 끝내도 접힌 채로 둔다.
	await button(page, '내용 접기').click();
	await wide.click();
	await expect.poll(panes).toEqual([0, 0]);
	await wide.click();
	await expect.poll(panes).toEqual([before.panes[0], 0]);
	// 새로 읽어도, 손잡이로 목록을 접었어도 같다.
	await wide.click();
	await expect.poll(panes).toEqual([0, 0]);
	await expect.poll(() => page.evaluate(() => localStorage.getItem('paneforge:deck-editor'))).toContain('"layout":[0,100,0]');
	await page.reload();
	await expect(wide).toHaveAttribute('aria-pressed', 'true', { timeout: 45_000 });
	await wide.click();
	await expect.poll(panes).toEqual([before.panes[0], 0]);
	const grip = page.getByLabel('슬라이드 목록 너비');
	for (const key of ['Home', 'Enter']) {
		await grip.press(key);
		await expect(wide).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(panes).toEqual([0, 0]);
		await expect(page.locator('#editor-outline')).toHaveJSProperty('inert', true);
		await wide.click();
		await expect.poll(panes).toEqual([before.panes[0], 0]);
	}
	// 접은 채로 다시 연 뒤 손잡이의 Enter로 펴도 목록을 바로 쓴다.
	await grip.press('Enter');
	await expect.poll(() => page.evaluate(() => localStorage.getItem('paneforge:deck-editor'))).toContain('"layout":[0,100,0]');
	await page.reload();
	await expect(wide).toHaveAttribute('aria-pressed', 'true', { timeout: 45_000 });
	await grip.press('Enter');
	await expect(wide).toHaveAttribute('aria-pressed', 'false');
	await expect.poll(panes).toEqual([before.panes[0], 0]);
	await heading(page, 'b').click();
	await expect(heading(page, 'b')).toHaveAttribute('aria-current', 'true');
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(wide).toHaveCount(0);
});

test('넓게 보기에서 팔레트로 장면을 넣으면 접은 목록을 펼치고 추가할 슬라이드 검색으로 간다', async ({ page, site }) => {
	await open(page, site);
	await button(page, '넓게 보기').click();
	await expect(button(page, '넓게 보기')).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('ControlOrMeta+k');
	const palette = page.getByRole('dialog', { name: '명령 팔레트' });
	await palette.getByPlaceholder('페이지, 덱, 참고 찾기').fill('슬라이드 추가');
	await expect(palette.getByRole('option', { name: /슬라이드 추가/ })).toBeEnabled({ timeout: 45_000 });
	await page.keyboard.press('Enter');
	await expect(page.getByRole('searchbox', { name: '추가할 슬라이드 검색' })).toBeFocused();
	await expect(button(page, '넓게 보기')).toHaveAttribute('aria-pressed', 'false');
});

test('입력 칸과 한글 조합, 열린 대화창에서는 목록 단축키가 구간을 바꾸지 않는다', async ({ page, site }) => {
	await open(page, site);
	const source = heading(page, 'b');
	await source.press('Enter');
	const search = page.getByRole('searchbox', { name: '슬라이드 검색', exact: true });
	await search.fill('가운데');
	await expect(page.locator('[data-segment-id]')).toHaveCount(1);
	await search.press('Backspace');
	await expect(search).toHaveValue('가운');
	await search.fill('');
	await source.focus();
	await source.dispatchEvent('compositionstart');
	await page.keyboard.press('Delete');
	await source.dispatchEvent('compositionend');
	await source.dispatchEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', altKey: true, isComposing: true, keyCode: 229 });
	await page.keyboard.press('Shift+Slash');
	const dialog = page.getByRole('dialog', { name: '단축키' });
	await expect(dialog).toBeVisible();
	await page.keyboard.press('b');
	await page.keyboard.press('Escape');
	await expect(source).toBeFocused();
	await order(page, book.segments);
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test('팔레트에서 권한 응답보다 먼저 찾은 단일 명령도 Enter로 실행한다', async ({ page, site }) => {
	await open(page, site);
	const ready = Promise.withResolvers<void>();
	await page.route('**/api/library', async (route) => {
		await ready.promise;
		await route.continue();
	});
	await heading(page, 'b').press('Enter');
	const palette = page.getByRole('dialog', { name: '명령 팔레트' });
	const option = palette.getByRole('option', { name: /슬라이드 추가/ });
	try {
		await page.keyboard.press('ControlOrMeta+k');
		await palette.getByPlaceholder('페이지, 덱, 참고 찾기').fill('슬라이드 추가');
		// 찾은 명령은 하나이고, 그 뒤에 아직 받지 못한 목록을 적은 줄이 선다
		await expect(palette.getByRole('option')).toHaveText([/슬라이드 추가/, /참고와 테마 목록을 불러오는 중/]);
		await expect(option).toBeDisabled();
	} finally {
		ready.resolve();
	}
	await expect(option).toBeEnabled({ timeout: 45_000 });
	await page.keyboard.press('Enter');
	await expect(page.getByRole('searchbox', { name: '추가할 슬라이드 검색' })).toBeFocused();
});

/** 고른 줄은 눌린 것으로, 지금 줄은 현재로 알린다. */
async function chosen(page: Page, ids: string[], now: string) {
	const read = (selector: string) => page.locator('[data-segment-id]' + selector)
		.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-segment-id')));
	await expect.poll(() => read('[aria-pressed="true"]')).toEqual(ids);
	expect(await read('[aria-current="true"]')).toEqual([now]);
	const count = page.locator('[data-chosen-count]');
	if (ids.length > 1) await expect(count).toHaveText(ids.length + '장 선택');
	else await expect(count).toHaveCount(0);
}

const ids = (page: Page) => page.locator('[data-segment-id]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-segment-id') ?? ''));
const menu = (page: Page) => page.getByRole('menu', { name: '슬라이드 메뉴' });
const [p, q, r, s, t, u] = outline.segments;
/** 앞 구간과 이어지지 않아 교차로 재생하는 전환이 있다 */
const broken: DeckJson = { ...outline, id: 'broken', segments: outline.segments.map((row) => (row.id === 'r' ? { ...row, enter: { kind: 'continue' } } : row)) };

test.describe('목록의 높이', () => {
	test.use({ more: { decks: [broken] } });
	test('구간을 옮기며 무대를 다시 그려도 전환의 경고 줄을 걷지 않는다', async ({ page, site }) => {
		await open(page, site, broken);
		await expect(page.locator('[data-warning="r"]')).toBeVisible({ timeout: 45_000 });
		const lost = await page.locator('[data-editor-list]').evaluateHandle((list) => {
			const seen: number[] = [];
			new MutationObserver(() => { seen.push(list.querySelectorAll('[data-warning]').length); }).observe(list, { childList: true, subtree: true });
			return seen;
		});
		await heading(page, 'p').focus();
		const frame = page.locator('[data-editor-stage] iframe');
		for (const id of ['q', 'r', 's']) {
			await page.keyboard.press('ArrowDown');
			await expect(heading(page, id)).toHaveAttribute('aria-current', 'true');
			await expect(frame).toHaveAttribute('data-drawn-segment', id);
		}
		expect((await lost.jsonValue()).filter((count) => count !== 1)).toEqual([]);
	});
});

test('셋을 이어서 골라 ⌘D로 복제하고 한 번에 되돌린다. 하나씩 더하고 빼며 Esc와 검색은 하나로 줄인다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'p').click();
	await heading(page, 'r').click({ modifiers: ['Shift'] });
	await chosen(page, ['p', 'q', 'r'], 'r');
	expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
	await page.keyboard.press('ControlOrMeta+d');
	await expect.poll(async () => (await ids(page)).length).toBe(9);
	const rows = await ids(page);
	expect(rows.toSpliced(3, 3)).toEqual(outline.segments.map(({ id }) => id));
	await chosen(page, rows.slice(3, 6), rows[3] ?? '');
	await expect(heading(page, rows[3] ?? '')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+z');
	await order(page, outline.segments);
	await chosen(page, ['r'], 'r');

	await picture(page, 't').click({ modifiers: ['ControlOrMeta'] });
	await heading(page, 'p').click({ modifiers: ['ControlOrMeta'] });
	await chosen(page, ['p', 'r', 't'], 'p');
	await heading(page, 'p').click({ modifiers: ['ControlOrMeta'] });
	await chosen(page, ['r', 't'], 'r');
	await heading(page, 'r').focus();
	await page.keyboard.press('Escape');
	await chosen(page, ['r'], 'r');
	await picture(page, 't').click();
	await chosen(page, ['t'], 't');
	await heading(page, 't').focus();
	await page.keyboard.press('Shift+ArrowUp');
	await page.keyboard.press('Shift+ArrowUp');
	await chosen(page, ['r', 's', 't'], 'r');
	await expect(heading(page, 'r')).toBeFocused();
	await page.keyboard.press('Shift+ArrowDown');
	await chosen(page, ['s', 't'], 's');
	await page.keyboard.press('ArrowDown');
	await chosen(page, ['t'], 't');

	// 검색에 가려진 구간은 고른 것에 남지 않는다
	await page.keyboard.press('Shift+ArrowUp');
	const search = page.getByRole('searchbox', { name: '슬라이드 검색', exact: true });
	await search.pressSequentially('구간 2');
	await expect(search).toHaveValue('구간 2');
	await order(page, [q]);
	await search.fill('구간');
	await order(page, [p, q, r, u]);
	await heading(page, 'p').click({ modifiers: ['ControlOrMeta'] });
	await heading(page, 'u').click({ modifiers: ['Shift'] });
	await chosen(page, ['p', 'q', 'r', 'u'], 'u');
	await search.fill('');
	await chosen(page, ['u'], 'u');
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test('메뉴로 잘라 내 다른 자리에 붙이고, 이어진 구간의 일부를 복사하면 모두 고를 수 있다', async ({ page, site, browserName }) => {
	if (browserName === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	await open(page, site, outline);
	await heading(page, 'p').click();
	await heading(page, 'q').click({ modifiers: ['Shift'] });
	await heading(page, 'q').click({ button: 'right' });
	await expect(menu(page)).toContainText('슬라이드 2장');
	await expect(menu(page).getByRole('menuitem')).toHaveText([/^복제/, /^복사/, /^잘라내기/, /^버전으로 합치기/, '전환 바꾸기', '구역으로 묶기…', '발표·내보내기에서 제외', '발표 구성으로 저장', '다른 덱으로 복사…', '다른 덱으로 이동…', '내보내기…', '에이전트용 주소 복사', /^\s*슬라이드 2장 삭제/]);
	await menu(page).getByRole('menuitem', { name: /^잘라내기/ }).click();
	await order(page, [r, s, t, u]);
	await expect(page.getByText(/^슬라이드 2장을 잘라냈습니다\. .+로 붙여넣으세요\.$/)).toBeVisible();
	await expect(menu(page)).toHaveCount(0);
	await expect(heading(page, 'r')).toBeFocused();
	await heading(page, 'u').press('Enter');
	await page.keyboard.press('ControlOrMeta+v');
	await expect.poll(async () => (await ids(page)).length).toBe(6);
	const added = (await ids(page)).slice(4);
	await chosen(page, added, added[0] ?? '');
	await saved(page, site, { ...outline, segments: [r, s, t, u, { ...p, id: added[0] ?? '' }, { ...q, id: added[1] ?? '' }] });
	// 자른 뒤에 붙이기까지가 저장을 기다리는 시간보다 길면 두 커밋으로 나뉜다
	expect(await site.git('log', '-2', '--reverse', '--format=%s')).toMatch(/remove[^]*duplicate/);

	// 고르지 않은 줄에서 열면 그 줄을 고른다
	await heading(page, 's').hover();
	await page.locator('[data-group="s"]').getByRole('button', { name: '이어진 장면 메뉴' }).click();
	await chosen(page, ['s'], 's');
	await expect(menu(page)).not.toContainText('슬라이드 1장');
	await menu(page).getByRole('menuitem', { name: /^복사/ }).click();
	await expect(page.getByText(/이어진 슬라이드 2장 가운데 일부입니다\.$/)).toBeVisible();
	await button(page, '모두 고르기').click();
	await chosen(page, ['s', 't'], 's');
	await expect(heading(page, 's')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+c');
	await expect(page.getByText(/^슬라이드 2장을 복사했습니다\. .+로 붙여넣으세요\.$/)).toBeVisible();
	await expect(button(page, '모두 고르기')).toHaveCount(0);

	await expect(menu(page)).toHaveCount(0);
	await page.keyboard.press('Shift+F10');
	if (!await menu(page).isVisible()) await heading(page, 's').click({ button: 'right' });
	await menu(page).getByRole('menuitem', { name: '에이전트용 주소 복사' }).click();
	await expect(page.getByText('주소를 복사했습니다. 에이전트 대화에 붙여넣으세요.')).toBeVisible();
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	const notes = page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
	await notes.press('ControlOrMeta+v');
	await expect(notes).toHaveValue('덱 「차례」 (decks/outline/deck.json)\n' +
		'- 2번 「이어진 장면」 · 컴포넌트 title · segments[1] · id s\n  ' + site.url + '/decks/outline/edit?segment=s&beat=0\n' +
		'- 3번 「이어진 장면」 · 컴포넌트 title · segments[2] · id t\n  ' + site.url + '/decks/outline/edit?segment=t&beat=0\n');
	// 입력 칸의 단축키는 브라우저가 받는다
	await notes.selectText();
	await page.evaluate(() => {
		for (const type of ['keydown', 'cut']) window.addEventListener(type, (event) => {
			if (type === 'cut' || (event instanceof KeyboardEvent && event.code === 'KeyD')) Reflect.set(window, type + 'Prevented', event.defaultPrevented);
			if (type === 'keydown') event.preventDefault();
		});
	});
	await notes.press('ControlOrMeta+d');
	expect(await page.evaluate(() => Reflect.get(window, 'keydownPrevented'))).toBe(false);
	await notes.dispatchEvent('cut');
	expect(await page.evaluate(() => Reflect.get(window, 'cutPrevented'))).toBe(false);
	expect(await ids(page)).toHaveLength(6);
});

test('마우스를 올린 줄의 @ 단추는 고른 것과 보던 화면을 두고 그 줄의 주소를 복사하고, 고른 줄이면 고른 것 모두를 복사한다', async ({ page, site, browserName }) => {
	if (browserName === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	await open(page, site, outline);
	const cite = (id: string) => page.locator(`[data-group="${id}"]`).getByRole('button', { name: /에이전트용 주소 복사$/ });
	const copied = page.getByText('주소를 복사했습니다. 에이전트 대화에 붙여넣으세요.');
	await heading(page, 'p').click();
	await expect(cite('q')).toHaveCSS('opacity', '0');
	await heading(page, 'q').hover();
	await expect(cite('q')).toHaveCSS('opacity', '1');
	await cite('q').click();
	await expect(copied).toBeVisible();
	await chosen(page, ['p'], 'p');
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	const notes = page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
	await notes.press('ControlOrMeta+v');
	await expect(notes).toHaveValue(/^덱 「차례」 \(decks\/outline\/deck\.json\)\n- 2번 .+ · id q\n .+\?segment=q&beat=0\n$/);
	await notes.fill('');

	await heading(page, 'p').click();
	await heading(page, 'q').click({ modifiers: ['Shift'] });
	await expect(cite('q')).toHaveAttribute('title', '고른 슬라이드 2장의 에이전트용 주소 복사');
	// 마우스가 줄 위에 있으면 초점이 없어도 보인다
	await page.mouse.move(0, 0);
	await expect(cite('q')).toHaveCSS('opacity', '0');
	await tabTo(page, cite('q'));
	await expect(cite('q')).toHaveCSS('opacity', '1');
	await page.keyboard.press('Enter');
	await expect(copied).toBeVisible();
	await chosen(page, ['p', 'q'], 'q');
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	await notes.press('ControlOrMeta+v');
	await expect(notes).toHaveValue(/^덱 .+\n- 1번 .+ · id p\n .+\n- 2번 .+ · id q\n .+\n$/);
});

test('고른 구간을 끌거나 스페이스로 집으면 함께 옮기고, 고르지 않은 줄은 그 하나만 옮긴다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'q').click();
	await heading(page, 'r').click({ modifiers: ['Shift'] });
	await heading(page, 'u').click({ modifiers: ['ControlOrMeta'] });
	// 고른 것 가운데 어느 줄을 끌어도 함께 옮긴다. 목록이 화면보다 길어 처음과 끝의 줄은 함께 보이지 않는다
	await heading(page, 'p').scrollIntoViewIfNeeded();
	const from = await heading(page, 'r').boundingBox();
	const to = await heading(page, 'p').boundingBox();
	if (!from || !to) throw new Error('끌 자리를 찾지 못했다');
	await page.mouse.move(from.x + 80, from.y + from.height / 2);
	await page.mouse.down();
	await page.mouse.move(to.x + 80, to.y + to.height / 2, { steps: 20 });
	await expect(page.locator('[data-drop]')).toHaveCount(1);
	await expect(page.getByText('슬라이드 3장', { exact: true })).toBeVisible();
	await page.mouse.up();
	await order(page, [q, r, u, p, s, t]);
	// 끌던 줄이 지금 구간이 된다
	await chosen(page, ['q', 'r', 'u'], 'r');
	await page.keyboard.press('ControlOrMeta+z');
	await order(page, outline.segments);

	await heading(page, 'p').click();
	await heading(page, 'q').click({ modifiers: ['Shift'] });
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[data-segment-index="3"]')).toHaveAttribute('data-drop', 'after');
	await page.keyboard.press('Space');
	await order(page, [r, s, p, q, t, u]);
	await page.keyboard.press('Alt+ArrowUp');
	await order(page, [r, p, q, s, t, u]);
	await chosen(page, ['p', 'q'], 'q');
	await heading(page, 'u').focus();
	await page.keyboard.press('Alt+ArrowUp');
	await order(page, [r, p, q, s, u, t]);
	await chosen(page, ['u'], 'u');
	await saved(page, site, { ...outline, segments: [r, p, q, s, u, t] });
});

test('마지막 구간을 지우면 앞 구간으로, 여럿을 지우면 다음 구간으로 가고 모두 지우면 추가할 슬라이드 검색으로 간다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'u').click();
	await heading(page, 'u').focus();
	await page.keyboard.press('Backspace');
	await expect(heading(page, 't')).toBeFocused();
	await chosen(page, ['t'], 't');
	await heading(page, 'q').click();
	await heading(page, 'r').click({ modifiers: ['Shift'] });
	await page.keyboard.press('Delete');
	await order(page, [p, s, t]);
	await expect(heading(page, 's')).toBeFocused();
	await heading(page, 'p').click();
	await heading(page, 't').click({ modifiers: ['Shift'] });
	await heading(page, 't').click({ button: 'right' });
	await menu(page).getByRole('menuitem', { name: /^슬라이드 3장 삭제/ }).click();
	await order(page, []);
	await expect(menu(page)).toHaveCount(0);
	await expect(page.locator('[data-editor-stage] [data-scene-browser] input')).toBeFocused();
});

test('메뉴가 사라지는 동안 마우스가 그 위를 지나가도 초점은 복제한 구간에 남는다', async ({ page, site }) => {
	await open(page, site, outline);
	// 사라지는 움직임을 멈춰 두고 그 위에서 마우스를 움직인다
	const hold = await page.addStyleTag({ content: '[data-segment-menu][data-state="closed"] { animation-play-state: paused !important; }' });
	await heading(page, 'q').click({ button: 'right' });
	const item = menu(page).getByRole('menuitem', { name: /^복제/ });
	const box = await item.boundingBox();
	if (!box) throw new Error('메뉴의 줄을 찾지 못했다');
	await item.click();
	await expect.poll(async () => (await ids(page)).length).toBe(7);
	const [, , added = ''] = await ids(page);
	await expect(heading(page, added)).toBeFocused();
	await expect(page.locator('[data-segment-menu]')).toHaveAttribute('data-state', 'closed');
	await page.mouse.move(box.x + 8, box.y + box.height / 2, { steps: 4 });
	await expect(heading(page, added)).toBeFocused();
	await hold.evaluate((style: Element) => style.remove());
	await expect(page.locator('[data-segment-menu]')).toHaveCount(0);
	await expect(heading(page, added)).toBeFocused();
});

test('고른 구간 여럿의 전환을 메뉴에서 한 번에 바꾸고 한 번에 되돌린다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'p').click();
	await heading(page, 'r').click({ modifiers: ['Shift'] });
	await heading(page, 'r').click({ button: 'right' });
	await menu(page).getByRole('menuitem', { name: '전환 바꾸기' }).click();
	const kinds = page.getByRole('menu', { name: '전환 바꾸기' });
	// 이어진 구간이 하나도 없으면 이어 가기를 줄 수 없다
	await expect(kinds.getByRole('menuitemradio', { name: '이어 가기' })).toBeDisabled();
	await kinds.getByRole('menuitemradio', { name: '페이드' }).click();
	await expect(menu(page)).toHaveCount(0);
	await expect(page.getByText('슬라이드 2장을 「페이드」 전환으로 바꿨습니다. 이 전환을 쓸 수 없는 1장은 그대로입니다.')).toBeVisible();
	await chosen(page, ['p', 'q', 'r'], 'r');
	await roundTrip(page, site, [p, { ...q, enter: { kind: 'fade' } }, { ...r, enter: { kind: 'fade' } }, s, t, u], outline);
});

test.describe('손가락 화면', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
	test('무대에서 목록을 누르면 슬라이드 검색으로 이동한다', async ({ page, site }) => {
		await open(page, site, outline);
		await button(page, '목록').tap();
		const field = page.getByRole('searchbox', { name: '슬라이드 검색' });
		await expect(field).toBeFocused();
		await expect(field).toBeInViewport();
	});

	test('알림이 떠 있어도 목록 아래의 단추를 모두 누를 수 있다', async ({ page, site }) => {
		await open(page, site);
		await heading(page, 'a').click();
		await heading(page, 'b').click({ modifiers: ['Shift'] });
		await page.keyboard.press('ControlOrMeta+g');
		const merged = page.locator('[data-sonner-toast]').filter({ hasText: '합쳤습니다.' });
		await expect(merged).toBeVisible();
		await merged.evaluate((node) => Promise.all(node.getAnimations().map(({ finished }) => finished)).then(() => undefined));
		const bar = page.getByRole('group', { name: '슬라이드 목록 편집' });
		// 화면을 끝까지 굴린 자리에서 본다. 단추 줄이 가장 위로 올라온 때다.
		await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
		const [row, note] = [await bar.boundingBox(), await merged.boundingBox()];
		if (!row || !note) throw new Error('보이지 않는다');
		expect(note.y + note.height).toBeLessThanOrEqual(row.y);
		await button(bar, '슬라이드 추가').tap();
		await expect(page.locator('[data-scene-browser]')).toBeVisible();
	});

	test('눕힌 휴대폰에서 알림이 떠 있어도 실험 메뉴의 마지막 항목을 누를 수 있다', async ({ page, site }) => {
		await page.setViewportSize({ width: 844, height: 390 });
		await page.route('**/workspaces.json', (route) => route.fulfill({ json: {
			workspaces: ['하나', '둘', '셋', '넷'].map((name) => ({ name, branch: name, openable: true, blocked: null }))
		} }));
		await open(page, site);
		await heading(page, 'a').click();
		await heading(page, 'b').click({ modifiers: ['Shift'] });
		await page.keyboard.press('ControlOrMeta+g');
		const merged = page.locator('[data-sonner-toast]').filter({ hasText: '합쳤습니다.' });
		await expect(merged).toBeVisible();
		await merged.evaluate((node) => Promise.all(node.getAnimations().map(({ finished }) => finished)).then(() => undefined));
		await page.getByTestId('workspace-menu').tap();
		await expect(page.getByTestId('workspace-menu-item')).toHaveCount(4);
		const last = page.getByRole('menuitem', { name: '버린 실험 복원' });
		// 알림과 겹친 자리여야 이 시험에 뜻이 있다
		const [row, note] = [await last.boundingBox(), await merged.boundingBox()];
		if (!row || !note) throw new Error('보이지 않는다');
		expect(note.y).toBeLessThan(row.y + row.height / 2);
		await last.tap({ timeout: 5000 });
		await expect(page.getByRole('dialog', { name: '버린 실험 복원' })).toBeVisible();
	});

	test('사이드바를 연 채 알림의 단추를 누르면 그 일만 하고 사이드바가 남는다', async ({ page, site }) => {
		await open(page, site);
		await heading(page, 'a').click();
		await heading(page, 'b').click({ modifiers: ['Shift'] });
		await page.keyboard.press('ControlOrMeta+g');
		const merged = page.locator('[data-sonner-toast]').filter({ hasText: '합쳤습니다.' });
		await expect(merged).toBeVisible();
		await page.locator('header').getByRole('button', { name: /^사이드바 펴기/ }).tap();
		const sheet = page.getByRole('dialog', { name: '사이드바' });
		await expect(sheet).toBeVisible();
		await button(merged, '되돌리기').tap();
		await expect(page.locator('[data-segment-id]')).toHaveCount(3);
		await expect(merged).toHaveCount(0);
		await expect(sheet).toBeVisible();
	});

	test('합칠 수 없다는 안내가 여러 줄로 접혀도 알림이 여러 장을 고르는 줄을 덮지 않는다', async ({ page, site }) => {
		await open(page, site, outline);
		await heading(page, 'p').click();
		await heading(page, 'q').click({ modifiers: ['Shift'] });
		await page.keyboard.press('ControlOrMeta+g');
		const merged = page.locator('[data-sonner-toast]').filter({ hasText: '합쳤습니다.' });
		await expect(merged).toBeVisible();
		await heading(page, 's').click();
		await heading(page, 't').click({ modifiers: ['Shift'] });
		const bar = page.locator('[data-chosen-bar]');
		await expect(bar.locator('[data-merge-stuck]')).toBeVisible();
		for (const width of [390, 320]) {
			await page.setViewportSize({ width, height: 844 });
			await expect.poll(async () => {
				await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
				const [row, note] = [await bar.boundingBox(), await merged.boundingBox()];
				return row && note ? row.y - note.y - note.height : null;
			}, { timeout: 5000 }).toBeGreaterThanOrEqual(0);
		}
		await button(bar, '선택 해제').tap();
		await expect(bar).toHaveCount(0);
	});

	test('⋯ 단추와 메뉴의 줄은 44px 이상이고, 메뉴로 복제한다', async ({ page, site }) => {
		await open(page, site, outline);
		const more = page.locator('[data-group="q"]').getByRole('button', { name: '구간 2 메뉴' });
		await expect(more).toHaveCSS('opacity', '1');
		const cite = page.locator('[data-group="q"]').getByRole('button', { name: '구간 2 에이전트용 주소 복사' });
		await expect(cite).toHaveCSS('opacity', '1');
		for (const target of [cite, more, button(page, '슬라이드 추가'), button(page, '슬라이드 복제'), button(page, '슬라이드 삭제')]) {
			const box = await target.boundingBox();
			expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
		}
		await more.tap();
		await expect(menu(page)).toHaveCSS('outline-style', 'none');
		const rows = menu(page).getByRole('menuitem');
		await expect(rows).toHaveCount(13);
		await expect.poll(() => rows.evaluateAll((items) => Math.min(...items.map((item) => item.getBoundingClientRect().height)))).toBeGreaterThanOrEqual(44);
		await rows.filter({ hasText: '복제' }).tap();
		await expect.poll(async () => (await ids(page)).length).toBe(7);
		const [, , added = ''] = await ids(page);
		await chosen(page, [added], added);
		await expect(heading(page, added)).toBeFocused();
	});

	test('목록의 구간이나 전환을 누르면 무대로 화면을 옮기고, 방향키로는 옮기지 않는다', async ({ page, site }) => {
		// 부드럽게 옮기는 도중에 방향키를 누르면 멈추는 자리가 몇 px 흔들린다
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await open(page, site);
		const stage = page.locator('[data-canvas-wrap]');
		const head = page.locator('[data-editor-stage] .stage-title');
		for (const target of [heading(page, 'b'), page.locator('[data-entry="b"]')]) {
			await target.tap();
			await expect(stage).toBeInViewport({ ratio: 1 });
			// 머리줄은 위에 붙은 덱의 머리줄에 가리지 않는다
			await expect(head.getByRole('button', { name: '다음 슬라이드' })).toBeInViewport({ ratio: 1 });
		}
		await heading(page, 'b').tap();
		await expect(stage).toBeInViewport({ ratio: 1 });
		await expect(heading(page, 'b')).toBeFocused();
		await page.keyboard.press('ArrowUp');
		await expect(heading(page, 'a')).toBeInViewport({ ratio: 1 });
		await expect(stage).not.toBeInViewport();
	});

	test.describe('경고가 있는 전환', () => {
		test.use({ more: { decks: [broken] } });
		test('화면 아래쪽에서 눌러도 무대로 간다', async ({ page, site }) => {
			await page.emulateMedia({ reducedMotion: 'reduce' });
			await open(page, site, broken);
			const warning = page.locator('[data-warning="r"]');
			await expect(warning).toBeVisible({ timeout: 45_000 });
			await warning.evaluate((node) => { window.scrollBy(0, node.getBoundingClientRect().bottom - innerHeight + 8); });
			await warning.tap();
			await expect(warning).toHaveAttribute('aria-pressed', 'true');
			await expect(page.locator('[data-canvas-wrap]')).toBeInViewport({ ratio: 1 });
			await expect(heading(page, 'r')).toBeFocused();
			await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-stop', /.+/);
			await expect(page.locator('[data-canvas-wrap]')).toBeInViewport({ ratio: 1 });
		});
	});

	test('무대 머리줄은 한 줄이고 앞뒤 구간 단추는 44px 이상이다', async ({ page, site }) => {
		await open(page, site);
		const head = page.locator('[data-editor-stage] .stage-title');
		for (const width of [390, 360, 430, 480]) {
			await page.setViewportSize({ width, height: 844 });
			await expect(button(head, '목록')).toBeVisible();
			await expect(button(head, '슬라이드 추가 창 열기')).toBeVisible();
			for (const name of ['이전 슬라이드', '다음 슬라이드']) {
				const box = await button(head, name).boundingBox();
				expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
			}
			const line = await head.evaluate((node) => {
				const items = [...node.querySelectorAll('h2, .count, button')].filter(item => item.checkVisibility()).map(item => item.getBoundingClientRect());
				return { over: node.scrollWidth - node.clientWidth, middles: items.map(({ top, bottom }) => (top + bottom) / 2) };
			});
			expect(line.over, width + 'px').toBeLessThanOrEqual(0);
			expect(Math.max(...line.middles) - Math.min(...line.middles), width + 'px').toBeLessThanOrEqual(2);
		}
	});

	test('전환 아이콘은 44px 이상이고 그림을 가리지 않는다', async ({ page, site }) => {
		await open(page, site);
		const [box, slide] = [await page.locator('[data-entry="b"]').boundingBox(), await picture(page, 'b').boundingBox()];
		expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
		expect((box?.x ?? Infinity) + (box?.width ?? 0)).toBeLessThanOrEqual(slide?.x ?? 0);
	});
});

test('스페이스로 줄을 집고 있는 동안에는 지우기·담기·복제를 받지 않는다', async ({ page, site }) => {
	await open(page, site, outline);
	const list = page.locator('[data-editor-list]');
	await heading(page, 'p').click();
	await heading(page, 'u').focus();
	await page.keyboard.press('Space');
	await expect(list).toHaveAttribute('data-lifted', '');
	for (const key of ['Backspace', 'ControlOrMeta+x', 'ControlOrMeta+c', 'ControlOrMeta+d']) await page.keyboard.press(key);
	await order(page, outline.segments);
	await expect(list).toHaveAttribute('data-lifted', '');
	await page.keyboard.press('Escape');
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test('초점이 있는 줄이 고른 것이 아니면 그 줄에 지우기·담기·복제를 한다', async ({ page, site, browserName }) => {
	await open(page, site, outline);
	const search = page.getByRole('searchbox', { name: '슬라이드 검색', exact: true });
	// ⌘클릭으로 뺀 줄에는 초점이 남지 않는다
	await heading(page, 'p').click();
	await heading(page, 'r').click({ modifiers: ['Shift'] });
	await heading(page, 'p').click({ modifiers: ['ControlOrMeta'] });
	await expect(heading(page, 'r')).toBeFocused();
	await page.keyboard.press('Backspace');
	await order(page, [p, s, t, u]);
	await page.keyboard.press('ControlOrMeta+z');
	await order(page, outline.segments);

	// 검색에 가려진 s 대신 초점이 있는 q를 지운다
	await heading(page, 's').click();
	await search.fill('구간 2');
	await order(page, [q]);
	await search.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
	await expect(heading(page, 'q')).toBeFocused();
	await page.keyboard.press('Backspace');
	await order(page, [p, r, s, t, u]);

	await heading(page, 'p').click();
	await heading(page, 'u').focus();
	await page.keyboard.press('ControlOrMeta+x');
	await order(page, [p, r, s, t]);
	await expect(page.getByText(/^슬라이드 1장을 잘라냈습니다\./)).toBeVisible();
	await page.keyboard.press('ControlOrMeta+v');
	await expect(page.locator('[data-segment-id]').last()).toContainText('구간 6');

	await heading(page, 'p').click();
	await heading(page, 'r').focus();
	await page.keyboard.press('ControlOrMeta+c');
	await chosen(page, ['r'], 'r');
	await heading(page, 's').focus();
	await page.keyboard.press('ControlOrMeta+d');
	await expect.poll(async () => (await ids(page)).length).toBe(6);
	const rows = await ids(page);
	expect(rows.toSpliced(3, 1).slice(0, 4)).toEqual(['p', 'r', 's', 't']);
	await chosen(page, [rows[3] ?? ''], rows[3] ?? '');

	// 줄 안의 다른 단추에 초점이 있어도 검색에 가려진 구간이 아니라 그 줄이다
	await heading(page, 's').click();
	await search.fill('구간 1');
	await page.locator('[data-group="p"] [aria-haspopup="menu"]').focus();
	await page.keyboard.press('ControlOrMeta+x');
	await search.fill('');
	await expect.poll(() => ids(page)).toEqual(rows.slice(1));
});

test('⌘X를 누르고 있어도 고른 구간만 자른다. 줄을 누르면 초점도 그 줄에 있다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'q').click();
	await expect(heading(page, 'q')).toBeFocused();
	await page.keyboard.down('ControlOrMeta');
	for (let i = 0; i < 3; i++) await page.keyboard.down('x');
	await page.keyboard.up('x');
	await page.keyboard.up('ControlOrMeta');
	await order(page, [p, r, s, t, u]);
	await page.keyboard.press('ControlOrMeta+v');
	await expect.poll(async () => (await ids(page)).length).toBe(6);
});

test('메뉴를 연 사이 대상이 바깥에서 지워지면 메뉴를 닫고, 고른 것이 같으면 그대로 둔다', async ({ page, site }) => {
	await open(page, site, outline);
	const api = site.url + '/api/decks/outline';
	/** 다른 편집자의 저장 */
	async function write(deck: typeof outline) {
		const current = await page.request.get(api);
		const written = await page.request.put(api, {
			headers: { origin: site.url, 'if-match': current.headers().etag ?? '' }, data: deck
		});
		expect(written.status()).toBe(204);
	}
	await heading(page, 'q').click({ button: 'right' });
	await expect(menu(page)).toBeVisible();
	await write({ ...outline, segments: [p, r, s, t, u] });
	await order(page, [p, r, s, t, u]);
	await expect(menu(page)).toHaveCount(0);
	await chosen(page, ['r'], 'r');

	await heading(page, 'r').click({ button: 'right' });
	await expect(menu(page)).toBeVisible();
	await write({ ...outline, title: '바뀐 차례', segments: [p, r, s, t, u] });
	await expect(page.locator('[data-deck-editor] h2[title="바뀐 차례"]')).toBeVisible();
	await expect(menu(page)).toBeVisible();
});

test('지금 구간이 아닌 줄의 ⋯로 연 메뉴는 그 줄에 펼침을 알리고, 닫으면 그 줄로 돌아간다', async ({ page, site }) => {
	await open(page, site, outline);
	await heading(page, 'p').click();
	await heading(page, 'r').click({ modifiers: ['Shift'] });
	await heading(page, 'p').hover();
	const more = page.locator('[data-group="p"] [aria-haspopup="menu"]');
	await more.click();
	await expect(menu(page)).toBeVisible();
	await expect(more).toHaveAttribute('aria-expanded', 'true');
	await expect(page.locator('[data-editor-list] [aria-haspopup="menu"][aria-expanded="true"]')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(menu(page)).toHaveCount(0);
	await expect(heading(page, 'p')).toBeFocused();
	await chosen(page, ['p', 'q', 'r'], 'r');
});

test('고른 것만 바꾸면 보던 멈춤점과 주소를 둔다', async ({ page, site }) => {
	// q와 s에만 멈춤점을 하나씩 둔다
	const deck = { ...outline, segments: outline.segments.map((row) =>
		row.id === 'q' || row.id === 's' ? { ...row, beats: [{ at: 0.5 }] } : row) };
	const api = site.url + '/api/decks/outline';
	const current = await page.request.get(api);
	const written = await page.request.put(api, {
		headers: { origin: site.url, 'if-match': current.headers().etag ?? '' }, data: deck
	});
	expect(written.status()).toBe(204);
	await open(page, site, deck);
	await heading(page, 'p').click();
	await heading(page, 'r').click({ modifiers: ['Shift'] });
	await page.locator('[data-stop-grid="q"] [data-stop]').nth(1).click();
	await expect(page).toHaveURL(/\?segment=q&beat=1$/);
	await heading(page, 'p').click({ modifiers: ['ControlOrMeta'] });
	await chosen(page, ['q', 'r'], 'q');
	await expect(page).toHaveURL(/\?segment=q&beat=1$/);
	await expect(heading(page, 'q')).toBeFocused();

	await page.locator('[data-stop-grid="s"] [data-stop]').nth(1).click();
	await chosen(page, ['s'], 's');
	await heading(page, 's').focus();
	await page.keyboard.press('ControlOrMeta+c');
	await button(page, '모두 고르기').click();
	await chosen(page, ['s', 't'], 's');
	await expect(page).toHaveURL(/\?segment=s&beat=1$/);
	await expect(heading(page, 's')).toBeFocused();
});

test('검색하는 동안 키보드로 옮기면 보이는 줄만 건너간다', async ({ page, site }) => {
	await open(page, site, outline);
	const search = page.getByRole('searchbox', { name: '슬라이드 검색', exact: true });
	await heading(page, 'r').click();
	await search.fill('구간');
	await order(page, [p, q, r, u]);
	await heading(page, 'r').focus();
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[data-segment-index="5"]')).toHaveAttribute('data-drop', 'after');
	await page.keyboard.press('Space');
	await order(page, [p, q, u, r]);
	await expect(heading(page, 'r')).toBeFocused();
	await page.keyboard.press('Alt+ArrowUp');
	await order(page, [p, q, r, u]);
	await search.fill('');
	await order(page, [p, q, s, t, r, u]);
});

test.describe('키보드로 오가기', () => {
	const walk: DeckJson = { ...outline, id: 'walk', segments: outline.segments.map((row) =>
		row.id === 'r' ? { ...row, enter: { kind: 'fade' }, beats: [{ at: 0.5 }] } : row) };
	test.use({ more: { decks: [walk] } });

	test('Tab은 지금 구간의 줄에만 멈추고, 방향키로 단계와 전환, Home·End와 한 화면, 무대에서는 앞뒤 구간으로 간다', async ({ page, site }) => {
		await open(page, site, walk);
		const more = (id: string) => page.locator('[data-group="' + id + '"]').getByRole('button', { name: / 메뉴$/ });
		const now = (id: string) => expect(heading(page, id)).toHaveAttribute('aria-current', 'true');
		const search = page.getByRole('searchbox', { name: '슬라이드 검색', exact: true });
		await heading(page, 'r').click();
		await search.focus();
		await tabTo(page, heading(page, 'r'), 1);
		await tabTo(page, page.locator('[data-group="r"]').getByRole('button', { name: /에이전트용 주소 복사$/ }), 1);
		await tabTo(page, more('r'), 1);
		await tabTo(page, button(page, '슬라이드 추가'), 1);
		await tabTo(page, heading(page, 'r'), 3, true);

		const steps = page.locator('[data-stop-grid="r"]').getByRole('button');
		const icon = page.locator('[data-entry="r"]');
		await page.keyboard.press('ArrowRight');
		await expect(steps.nth(1)).toHaveAttribute('aria-pressed', 'true');
		await page.keyboard.press('ArrowRight');
		await expect(steps.nth(1)).toHaveAttribute('aria-pressed', 'true');
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('ArrowLeft');
		await expect(icon).toHaveAttribute('aria-pressed', 'true');
		await expect(heading(page, 'r')).toBeFocused();
		// 누른 단계 단추에서도 방향키로 이어 간다
		await steps.nth(1).click();
		await page.keyboard.press('ArrowLeft');
		await expect(steps.nth(0)).toHaveAttribute('aria-pressed', 'true');
		await expect(heading(page, 'r')).toBeFocused();

		await page.keyboard.press('End');
		await now('u');
		await page.keyboard.press('PageUp');
		await expect(heading(page, 'u')).not.toHaveAttribute('aria-current', 'true');
		await page.keyboard.press('Home');
		await now('p');
		await expect(heading(page, 'p')).toBeFocused();
		await page.keyboard.press('Shift+End');
		await chosen(page, ['p', 'q', 'r', 's', 't', 'u'], 'u');

		const stage = page.locator('[data-editor-stage] [data-slot="covered-frame-cover"]');
		await stage.focus();
		await page.keyboard.press('PageUp');
		await now('t');
		await page.keyboard.press('PageDown');
		await now('u');
		await page.keyboard.press('PageDown');
		await now('u');
		await expect(stage).toBeFocused();
		// 위의 단추를 누른 뒤에도, 어디에도 초점이 없을 때도 이어서 넘긴다
		await button(page, '내용 접기').focus();
		await page.keyboard.press('PageUp');
		await now('t');
		await expect(stage).toBeFocused();
		await stage.blur();
		await page.keyboard.press('PageDown');
		await now('u');
		await page.getByRole('textbox', { name: '제목', exact: true }).focus();
		await page.keyboard.press('PageUp');
		await now('u');
		// 멈춤점의 손잡이에서는 받지 않아 옮기던 것이 남는다
		await heading(page, 'r').click();
		const knob = page.locator('[data-beat="1"]');
		await knob.focus();
		await page.keyboard.press('Space');
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('PageDown');
		await now('r');
		await expect(knob).toBeFocused();
		await expect(page.getByText(/멈춤 지점 이동 중/)).not.toHaveCount(0);
	});
});

test('무대 머리줄의 단추로 앞뒤 구간에 가고, 끝에서는 꺼지며 초점은 돌아가는 단추가 받는다', async ({ page, site }) => {
	await open(page, site, outline);
	const stage = page.locator('[data-editor-stage]');
	const [back, next] = [button(stage, '이전 슬라이드'), button(stage, '다음 슬라이드')];
	const now = (id: string) => expect(heading(page, id)).toHaveAttribute('aria-current', 'true');
	await expect(stage.getByText('1 / 6', { exact: true })).toBeVisible();
	await expect(back).toBeDisabled();
	// 검색에 가려진 구간에도 덱의 차례로 간다
	await page.getByRole('searchbox', { name: '슬라이드 검색' }).fill('구간 6');
	await order(page, [u]);
	await next.click();
	await expect(stage.getByText('2 / 6', { exact: true })).toBeVisible();
	await expect(next).toBeFocused();
	await expect(stage.getByText('2번 「구간 2」')).toHaveRole('status');
	await page.getByRole('searchbox', { name: '슬라이드 검색' }).fill('');
	await now('q');
	await heading(page, 't').click();
	await next.focus();
	await page.keyboard.press('Enter');
	await now('u');
	await expect(next).toBeDisabled();
	await expect(back).toBeFocused();
	await page.keyboard.press('Enter');
	await now('t');
	await expect(back).toBeFocused();
});

test.describe('본문과 노트에서 찾기', () => {
	const words: DeckJson = { ...book, id: 'words', title: '찾을 책', segments: [
		{ ...first, id: 'one', props: { title: '첫째' }, notes: '인사하고 차례를 보인다.' },
		{ ...first, id: 'two', props: { title: '3번 규칙' } },
		{ ...first, id: 'three', props: { title: '셋째' }, source: 'Nature, 2004', beats: [{ at: 0.5, notes: '차례로 짚는다.' }] },
		{ ...first, id: 'four', props: { title: '넷째' } }
	] };
	test.use({ more: { decks: [words] } });

	test('노트와 출처, 번호로 찾아 맞은 글을 보이고 Enter와 아래 방향키로 목록에 간다', async ({ page, site }) => {
		await open(page, site, words);
		const [one, two, three] = words.segments;
		const search = page.getByRole('searchbox', { name: '슬라이드 검색', exact: true });
		const line = (id: string) => page.locator('[data-group="' + id + '"] [data-excerpt]');
		await search.fill('차례');
		await order(page, [one, three]);
		await expect(line('one')).toHaveText('노트 · 인사하고 차례를 보인다.');
		await expect(line('three').locator('strong')).toHaveText('차례');
		await expect(page.locator('[data-list-count]')).toHaveText('2장 찾음');
		await search.fill('2004 nature');
		await order(page, [three]);
		await expect(line('three')).toHaveText('출처 · Nature, 2004');
		// 번호가 맨 위이고, 제목에서 찾은 구간에는 글을 붙이지 않는다
		await search.fill('3');
		await order(page, [three, two]);
		await expect(page.locator('[data-excerpt]')).toHaveCount(0);

		await search.press('ArrowDown');
		await expect(heading(page, 'three')).toBeFocused();
		await expect(heading(page, 'three')).toHaveAttribute('aria-current', 'true');
		await search.fill('규칙');
		await search.press('Enter');
		await expect(heading(page, 'two')).toBeFocused();
		await expect(heading(page, 'two')).toHaveAttribute('aria-current', 'true');
		await search.fill('');
		await order(page, words.segments);
		await search.press('ArrowDown');
		await expect(heading(page, 'two')).toBeFocused();
	});
});

test('메뉴 잘라내기가 늦게 끝나면 그사이 다른 구간을 골랐을 때는 지우지 않고, 기다렸으면 지우고 다음 구간으로 간다', async ({ page, site }) => {
	await open(page, site, outline);
	// 클립보드 쓰기를 붙잡아 둔다
	await page.evaluate(() => {
		navigator.clipboard.writeText = () => new Promise<void>((done) => { Reflect.set(window, 'release', done); });
	});
	const release = () => page.evaluate(() => Reflect.get(window, 'release')());
	const cut = async (id: string) => {
		await heading(page, id).click({ button: 'right' });
		await menu(page).getByRole('menuitem', { name: /^잘라내기/ }).click();
		await expect(menu(page)).toHaveCount(0);
	};
	await cut('p');
	await heading(page, 'u').click();
	await heading(page, 'u').focus();
	await release();
	await expect(page.getByText('슬라이드 1장을 복사했습니다. 그사이 다른 작업을 해서 삭제하지는 않았습니다.')).toBeVisible();
	await order(page, [p, q, r, s, t, u]);
	await chosen(page, ['u'], 'u');
	await expect(heading(page, 'u')).toBeFocused();

	// 떨어진 둘을 잘라 내면 마지막 것의 다음 구간으로 간다
	await heading(page, 'q').click();
	await heading(page, 's').click({ modifiers: ['ControlOrMeta'] });
	await cut('s');
	await release();
	await order(page, [p, r, t, u]);
	await chosen(page, ['t'], 't');
	await expect(heading(page, 't')).toBeFocused();
});
