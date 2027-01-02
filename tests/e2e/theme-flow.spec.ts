/** 테마를 찾아 견본, 검사, 초안, 후보, 전체 비교, 적용, 되돌리기로 이어지는 이음매를 본다. 주소를 치지 않고 화면의 단추와 링크로만 옮긴다. 단계마다의 세부는 theme-*.spec.ts 가 본다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { formatDeck } from '../../src/slices/deck-editing/format.wire.ts';
import { setAsideExampleLibrary } from '../helpers/content-repo.ts';
import { putDeck } from '../helpers/decks.ts';
import { button, test } from '../helpers/library-e2e.ts';
import { choose, deck, NIGHT, PAPER, readyStage, WAIT } from '../helpers/theme-e2e.ts';

const target = (page: Page) => page.locator('[data-target-summary="deck"]');
const themes = (page: Page) => page.getByRole('link', { name: '테마', exact: true });

/** 초안의 왼쪽 여백만 바꿔 새 후보로 저장하고 그 후보를 연다. */
async function saveCandidate(page: Page, id: string, margin: string) {
	await page.getByLabel('왼쪽 여백', { exact: true }).fill(margin);
	await page.getByLabel('후보 ID', { exact: true }).fill(id);
	await page.getByLabel('후보 이름', { exact: true }).fill(id);
	await button(page, '새 후보로 저장').click();
	await button(page, '후보 열기').click({ timeout: 100_000 });
}

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: WAIT });
test.setTimeout(180_000);

test('기본 테마만 있어도 견본과 스펙에서 새 후보까지 간다', async ({ page, library }) => {
	await setAsideExampleLibrary(library.repo);
	await library.repo.git('add', '--all');
	await library.repo.git('commit', '--quiet', '-m', '기본 테마만');
	const hub = await library.start();
	await page.goto(hub.url);
	await themes(page).click();
	await button(page, '상세').click();
	await button(page, '스펙').click();
	await expect(page.locator('[data-detail="default"]')).toContainText('Pretendard', { timeout: WAIT });
	await button(page, '견본').click();
	await page.locator('[data-layout="counts"] button').click();
	await readyStage(page, 'default', 11);
	await button(page, '여백·글꼴 검사').click();
	await button(page, '초안 편집').click();
	await saveCandidate(page, 'wide', '96');
	// 저장한 뒤에도 보던 레이아웃과 검사가 그대로다.
	await readyStage(page, 'wide', 11);
	await expect(page.locator('[data-inspect-panel="ready"]')).toContainText('96px', { timeout: WAIT });
});

test('영어 덱에서 후보를 찾아 한 장을 더하고, 고친 후보를 비교해 적용했다가 되돌리고 다시 적용한다', async ({ page, library }) => {
	const { root, git } = library.repo;
	const korean = JSON.parse(await readFile(join(root, 'decks/pages/deck.json'), 'utf8'));
	Object.assign(korean, { theme: PAPER, language: 'ko', segments: korean.segments.slice(0, 2) });
	await writeFile(join(root, 'decks/pages/deck.json'), formatDeck(korean));
	const [cover, part] = korean.segments;
	const english = { ...korean, id: 'talk', title: 'Simple rules', language: 'en', type: { scale: 1.1 }, segments: [
		{ ...cover, props: { title: 'Simple rules make surprising patterns' } },
		{ ...part, props: { index: '01', title: 'One row at a time', subtitle: 'From a 1970 column to a 2004 paper' } }
	] };
	await putDeck(root, 'talk', formatDeck(english));
	await git('add', '--all');
	await git('commit', '--quiet', '-m', '같은 테마를 쓰는 두 덱');
	const hub = await library.start(root, undefined, true);
	const api = hub.url + '/api/decks/talk';
	const read = async () => (await page.request.get(api)).json();
	const etag = (await page.request.get(api)).headers().etag;
	await expect.poll(async () => (await page.request.post(hub.url + '/api/finals', {
		headers: { origin: hub.url }, data: { deck: 'talk', etag, name: '적용 전' }
	})).status(), { timeout: WAIT, intervals: [500] }).toBe(201);
	const untouched = async () => git('ls-tree', '-r', 'HEAD', 'finals', 'decks/pages', 'decks/demo', 'themes/' + NIGHT, 'themes/' + PAPER);
	const kept = await untouched();
	expect(kept).toContain('finals/');

	// 찾기: 거르기와 고른 후보가 덱, 견본, 편집기를 오가는 동안 남는다.
	await page.goto(hub.url);
	await themes(page).click();
	await page.getByLabel('지원 언어로 거르기').selectOption('en');
	await deck(page).selectOption('talk');
	await choose(page, NIGHT).click();
	await button(page, '상세').click();
	await deck(page).selectOption('');
	await page.locator('[data-layout="steps"] button').click();
	await readyStage(page, NIGHT, 13);
	await button(page, '슬라이드 추가').click();
	const dialog = page.getByRole('dialog', { name: '슬라이드 추가' });
	await dialog.getByLabel('대상 덱').selectOption('talk');
	await button(dialog, '미리보기').click();
	await button(dialog, '슬라이드 추가').click();
	await expect.poll(async () => (await read()).segments.length, { timeout: WAIT }).toBe(3);
	await page.getByRole('radio', { name: '덱 설정', exact: true }).click();
	await page.getByRole('link', { name: '이 덱으로 테마 비교' }).click();
	await expect(page.locator(`[data-detail="${NIGHT}"]`)).toBeVisible({ timeout: WAIT });
	await expect(page.getByLabel('지원 언어로 거르기')).toHaveValue('en');
	await expect(target(page)).toContainText('슬라이드 3 / 3');

	// 고치기: 취소하면 원래 값이고, 저장하면 보던 장면에서 그 후보를 연다.
	await button(page, '초안 편집').click();
	const margin = page.getByLabel('왼쪽 여백', { exact: true });
	const before = await margin.inputValue();
	await margin.fill('100');
	await button(page, '초안 취소').click();
	await button(page, '초안 편집').click();
	await expect(margin).toHaveValue(before);
	await saveCandidate(page, 'night-wide', '100');
	await expect(page.locator('[data-stage="ready"]')).toBeVisible({ timeout: WAIT });

	// 적용: 연 후보를 닫지 않고 비교하고 적용한다.
	await button(page, '덱 전체 비교').click();
	await expect(page.locator('[data-diff="done"]')).toBeVisible({ timeout: WAIT });
	const now = await read();
	const apply = page.locator('[data-use="night-wide"]');
	const undo = button(target(page), '테마만 되돌리기');
	await apply.click();
	await expect(undo).toBeVisible({ timeout: WAIT });
	expect(await read()).toEqual({ ...now, theme: 'night-wide' });
	await undo.click();
	await expect(target(page)).toContainText('되돌렸습니다', { timeout: WAIT });
	expect(await read()).toEqual(now);
	await apply.click();
	await expect(undo).toBeVisible({ timeout: WAIT });

	// 편집기에 다녀와도 적용한 후보를 보고 있고 되돌릴 수 있다.
	await page.getByRole('link', { name: '덱 편집 열기' }).click();
	await page.getByRole('link', { name: '이 덱으로 테마 비교' }).click();
	await expect(page.locator('[data-detail="night-wide"] [data-using]')).toBeVisible({ timeout: WAIT });
	await expect(undo).toBeVisible();

	const shown = page.locator('.ph-stage:not([inert]) .ph-theme');
	await page.goto(hub.url + '/decks/talk/present');
	await expect(shown).toHaveAttribute('data-theme', 'night-wide', { timeout: WAIT });
	// 오프라인 파일은 저장한 뒤에 굽는다.
	await expect.poll(async () => (await page.request.get(hub.url + '/decks/talk/offline')).text(), { timeout: WAIT, intervals: [500] })
		.toContain('data-theme="night-wide"');
	expect(await untouched()).toBe(kept);
	expect(await git('status', '--porcelain')).toBe('');
});
