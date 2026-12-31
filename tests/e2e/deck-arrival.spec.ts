/** 장면 화면과 애셋 화면에서 고른 것이 편집기에 한 번만 들어가고, 되돌리기와 거절이 저장된 덱을 지키는지 실제 허브에서 본다. */
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page, type Request } from '@playwright/test';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { drawn } from '../helpers/hub-editing.ts';
import { button, experiment, test } from '../helpers/library-e2e.ts';

const READ = { timeout: 45_000 };
/** 장면 화면이 있는 실험의 이름 */
const LAB = 'lab';
const api = '/api/decks/demo';
const labApi = '/api/w/' + LAB + '/decks/demo';
test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(240_000);

const segments = (page: Page) => page.locator('[data-segment-id]');
const told = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const saved = (page: Page) => expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 90_000 });
/** 넣으라고 보낸 장면과 애셋이 주소에 남지 않았다 */
const settled = (page: Page) => expect(page).toHaveURL((url) => !url.searchParams.has('scene') && !url.searchParams.has('asset'), READ);

function putsOf(page: Page, path = api) {
	const puts: Request[] = [];
	page.on('request', (request) => {
		if (request.method() === 'PUT' && new URL(request.url()).pathname === path) puts.push(request);
	});
	return puts;
}

test('장면 화면에서 두 번 눌러 보내도 한 번만 들어가고, 새로 고치거나 앞뒤로 오가도 다시 들어가지 않는다', async ({ page, library }) => {
	const hub = await library.start();
	const { url } = await experiment(hub, library.repo, LAB);
	const puts = putsOf(page, labApi);
	const read = async (): Promise<DeckJson> => (await page.request.get(hub.url + labApi)).json();
	const before = (await read()).segments;
	await page.goto(url + '/scenes?scene=comparison&deck=demo');
	const insert = page.getByRole('link', { name: '덱 끝에 넣기' });
	await expect(insert).toBeVisible(READ);
	await insert.dblclick();

	await expect(segments(page)).toHaveCount(before.length + 1, READ);
	// 자리를 알린다. 알림은 30초 뒤에 걷히므로 저장과 그리기를 기다리기 전에 본다
	await expect(told(page, `‘두 안 비교’ 슬라이드를 ${before.length + 1}번째에 넣었습니다.`)).toBeVisible();
	await settled(page);
	await saved(page);
	const after = (await read()).segments;
	expect(after.map(({ scene }) => scene)).toEqual(before.map(({ scene }) => scene).concat('comparison'));
	const { id } = after[before.length];
	expect(puts).toHaveLength(1);
	expect(puts[0].headers()['x-deck-operations']).toBe('insert');
	// 새 구간을 고르고 있다
	await expect(page).toHaveURL((url) => url.searchParams.get('segment') === id);
	await drawn(page, id);

	await page.reload();
	await drawn(page, id);
	await saved(page);
	await expect(segments(page)).toHaveCount(before.length + 1);
	await page.goBack();
	await expect(page).toHaveURL(/\/scenes\?scene=comparison&deck=demo$/, READ);
	await page.goForward();
	await drawn(page, id);
	await saved(page);
	await expect(segments(page)).toHaveCount(before.length + 1);
	await settled(page);
	expect(puts).toHaveLength(1);
});

test('고른 구간 뒤에 넣고, 알림의 되돌리기로 앞의 덱이 돌아온다. 그 뒤에 고치면 알림을 걷는다', async ({ page, library }) => {
	const hub = await library.start();
	const file = 'HEAD:decks/demo/deck.json';
	const original = await library.repo.git('show', file);
	const deck: DeckJson = JSON.parse(original);
	const stored = async (): Promise<DeckJson> => JSON.parse(await library.repo.git('show', file));
	const third = deck.segments[2].id;
	const open = () => page.goto(`${hub.url}/decks/demo/edit?segment=${third}&scene=section`);
	const toast = told(page, '‘간지’ 슬라이드를 4번째에 넣었습니다.');
	await open();
	await expect(segments(page).nth(3)).toBeFocused(READ);
	// 알림은 30초 뒤에 걷힌다. 저장이 더 걸려도 남아 있게 포인터를 올려 둔다
	await toast.hover();
	await saved(page);
	await toast.getByRole('button', { name: '되돌리기' }).click();
	await expect(segments(page)).toHaveCount(deck.segments.length);
	await expect(toast).toHaveCount(0);
	await saved(page);
	expect(await stored()).toEqual(deck);

	await open();
	await expect(toast).toBeVisible(READ);
	await button(page, '슬라이드 복제').click();
	await expect(segments(page)).toHaveCount(deck.segments.length + 2);
	await expect(toast).toHaveCount(0);
});

test('없는 장면과 없는 애셋은 까닭을 알리고 주소에서 거두며 덱을 바꾸지 않는다', async ({ page, library }) => {
	const hub = await library.start();
	const puts = putsOf(page);
	const count = (await (await page.request.get(hub.url + api)).json()).segments.length;
	for (const [query, reason] of [
		['scene=gone', '넣으려던 슬라이드가 여기에 없습니다.'],
		['scene=full-image&asset=asset-gone', '넣으려던 애셋이 여기에 없습니다.']
	]) {
		await page.goto(`${hub.url}/decks/demo/edit?${query}`);
		await expect(page.getByText(reason, { exact: true })).toBeVisible(READ);
		await settled(page);
		await expect(segments(page)).toHaveCount(count);
		await page.reload();
		await saved(page);
		await expect(segments(page)).toHaveCount(count);
		await expect(page.getByText(reason, { exact: true })).toHaveCount(0);
	}
	expect(puts).toHaveLength(0);
});

test('저장이 막힌 동안에는 기다렸다가, 풀리면 한 번만 넣는다', async ({ page, library }) => {
	const hub = await library.start();
	const puts = putsOf(page);
	const count = (await (await page.request.get(hub.url + api)).json()).segments.length;
	const outside = join(library.repo.root, 'outline.md');
	await writeFile(outside, '검토 중인 목차');
	await page.goto(hub.url + '/decks/demo/edit?scene=section');
	await expect(segments(page)).toHaveCount(count, READ);
	await expect(page.getByText('저장이 잠시 멈춰 있어 슬라이드를 아직 넣지 않았습니다. 풀리면 이어서 넣습니다.', { exact: true })).toBeVisible();
	await expect(button(page, '슬라이드 추가')).toBeDisabled();
	await expect(page).toHaveURL(/scene=section/);
	// 기다리는 동안 다른 구간을 골라도 안내가 남는다
	await segments(page).nth(1).click();
	await expect(page.getByText('저장이 잠시 멈춰 있어')).toBeVisible();
	await rm(outside);
	await expect(segments(page)).toHaveCount(count + 1, READ);
	await settled(page);
	await saved(page);
	expect(puts).toHaveLength(1);
	await expect(page.getByText('저장이 잠시 멈춰 있어')).toHaveCount(0);
});

test('애셋을 찾는 사이에 저장이 막히거나 글을 쓰기 시작하면, 풀리고 다 쓴 뒤에 넣는다', async ({ page, library }) => {
	const hub = await library.start();
	const count = (await (await page.request.get(hub.url + api)).json()).segments.length;
	const waits: (() => void)[] = [];
	await page.route('**/api/library', async (route) => {
		await new Promise<void>((resolve) => waits.push(resolve));
		await route.continue();
	});
	/** 붙잡아 둔 애셋 목록을 놓아준다 */
	const answer = async () => {
		await expect.poll(() => waits.length, READ).toBeGreaterThan(0);
		for (const go of waits.splice(0)) go();
	};
	/** 편집기가 읽는 목록과 넣을 애셋을 찾는 목록이 모두 기다리게 한다 */
	const arrive = async () => {
		await page.goto(hub.url + '/decks/demo/edit?scene=full-image&asset=asset-rule-90');
		await expect.poll(() => waits.length, READ).toBeGreaterThan(1);
	};
	const held = page.getByText('저장이 잠시 멈춰 있어 슬라이드를 아직 넣지 않았습니다. 풀리면 이어서 넣습니다.', { exact: true });
	const file = join(library.repo.root, 'decks/demo/deck.json');
	const original = await readFile(file, 'utf8');

	await arrive();
	// 커밋하지 않은 바깥 편집이 있으면 저장이 멈춘다
	await writeFile(file, original + '\n');
	await expect(held).toBeVisible(READ);
	await answer();
	await expect(segments(page)).toHaveCount(count);
	await writeFile(file, original);
	await answer();
	await expect(segments(page)).toHaveCount(count + 1, READ);
	await settled(page);
	await saved(page);

	await arrive();
	await segments(page).first().click();
	const field = page.locator('[data-editor-details]').getByRole('textbox', { name: '제목', exact: true });
	await field.fill('규칙 하나로 그린 무늬');
	await answer();
	await expect(page.getByText('쓰던 글을 마치면 슬라이드를 넣습니다.', { exact: true })).toBeVisible();
	await expect(field).toBeFocused();
	await expect(segments(page)).toHaveCount(count + 1);
	await page.unroute('**/api/library');
	await field.press('Enter');
	await expect(segments(page)).toHaveCount(count + 2, READ);
	await settled(page);
	await saved(page);
	await expect(page.locator('[data-draft-lost]')).toHaveCount(0);
	const deck: DeckJson = await (await page.request.get(hub.url + api)).json();
	expect(deck.segments[0].props).toMatchObject({ title: '규칙 하나로 그린 무늬' });
	expect(deck.segments.map(({ scene }) => scene).slice(-2)).toEqual(['full-image', 'full-image']);
});

test('애셋 화면에서 보낸 그림을 「큰 그림」에 담아 넣고, 애셋 목록을 읽지 못하면 다시 시도한다', async ({ page, library }) => {
	const hub = await library.start();
	const puts = putsOf(page);
	const { length } = (await (await page.request.get(hub.url + api)).json()).segments;
	const { items }: { items: { id: string; title: string; detail: { value: string } }[] } = await (await page.request.get(hub.url + '/api/library')).json();
	const asset = items.find(({ id }) => id === 'asset-rule-90');
	if (!asset) throw new Error('예제 애셋이 없다');
	await page.goto(hub.url + '/assets?item=' + asset.id);
	await page.getByRole('combobox', { name: '덱', exact: true }).selectOption('demo');
	let fail = true;
	await page.route('**/api/library', (route) => fail ? route.fulfill({ status: 503, body: '' }) : route.continue());
	await page.getByRole('link', { name: '그림 한 장 추가' }).click();
	const failure = told(page, '애셋 목록을 읽지 못해 그림을 넣지 못했습니다.');
	await expect(failure).toBeVisible(READ);
	expect(puts).toHaveLength(0);
	fail = false;
	await failure.getByRole('button', { name: '다시 시도' }).click();
	await expect(told(page, `‘${asset.title}’ 그림을 ${length + 1}번째 슬라이드로 넣었습니다.`)).toBeVisible(READ);
	await settled(page);
	await saved(page);
	const deck: DeckJson = await (await page.request.get(hub.url + api)).json();
	expect(deck.segments[length]).toMatchObject({ scene: 'full-image', props: { image: asset.detail.value, caption: asset.title, fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } });
	await drawn(page, deck.segments[length].id);
	const picture = page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert]) img');
	await expect.poll(() => picture.evaluate((img) => img instanceof HTMLImageElement && img.naturalWidth > 0), READ).toBe(true);
	expect(puts).toHaveLength(1);
});
