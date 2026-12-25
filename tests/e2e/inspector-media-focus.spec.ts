import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { button, test } from '../helpers/library-e2e.ts';

const api = '/api/decks/pages';
test.describe.configure({ timeout: 120_000 });

test('애셋 선택을 마우스와 키보드로 열면 취소와 적용 뒤 모두 열었던 칸으로 초점이 돌아간다', async ({ page, library }) => {
	const hub = await library.start();
	await page.goto(hub.url + '/decks/pages/edit?asset=asset-rule-90');
	await page.locator('[data-segment-id="rule-30"]').click();
	const picker = button(page, '애셋 선택');
	const dialog = page.getByRole('dialog');
	const chosen = dialog.getByRole('button', { name: /규칙 90의 반복무늬/ });
	const closed = async () => {
		await expect(dialog).toHaveCount(0);
		await expect(picker).toBeFocused();
	};

	await picker.click();
	await expect(chosen).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Escape');
	await closed();
	await page.keyboard.press('Enter');
	await button(dialog, '취소').click();
	await closed();
	await expect(button(page, '되돌리기')).toBeDisabled();

	await picker.click();
	await expect(chosen).toHaveAttribute('aria-pressed', 'true');
	const saved = page.waitForResponse((r) => new URL(r.url()).pathname === api && r.request().method() === 'PUT');
	await button(dialog, '넣기').click();
	await closed();
	await expect(button(page, '되돌리기')).toBeEnabled();
	expect((await saved).status()).toBe(204);
	await expect(picker).toBeFocused();
	await page.keyboard.press('Space');
	await expect(chosen).toHaveAttribute('aria-pressed', 'true');
	await button(dialog, '넣기').press('Enter');
	await closed();
});

test('애셋 목록이 늦게 와도 쓰던 상자의 글 칸을 다른 상자로 옮기지 않는다', async ({ page, library }) => {
	const hub = await library.start();
	const current = await page.request.get(hub.url + api);
	const deck: DeckJson = await current.json();
	// 글 둘과 도형 뒤에 그림이 있다
	const { boxes } = JSON.parse(await readFile('src/scenes/free-layout/preview.json', 'utf8'));
	const free = { id: 'free', scene: 'free-layout', sceneVersion: 1, seed: 1, props: { boxes: boxes.slice(0, 4) }, beats: [] };
	const written = await page.request.put(hub.url + api, {
		headers: { origin: hub.url, 'if-match': current.headers().etag }, data: { ...deck, segments: [free, ...deck.segments] }
	});
	expect(written.status()).toBe(204);
	const ready = Promise.withResolvers<void>();
	await page.route('**/api/library', async (route) => {
		await ready.promise;
		await route.continue();
	});
	await page.goto(hub.url + '/decks/pages/edit?asset=asset-rule-90');
	const words = page.locator('[data-at="/boxes/0/text"]');
	await expect(words).toBeEditable({ timeout: 45_000 });
	await words.pressSequentially(' 쓰던 글');
	const loaded = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/library');
	ready.resolve();
	await loaded;
	await words.pressSequentially(' 이어서');
	await expect(words).toBeFocused();
	await expect(words).toHaveValue(/ 쓰던 글 이어서$/);
	await expect(page.locator('[data-draft-lost]')).toHaveCount(0);
});

test('선택 중 바뀐 그림이나 읽기 전용으로 바뀐 칸은 적용하지 않고 초점도 가져가지 않는다', async ({ page, library }) => {
	const hub = await library.start();
	await page.goto(hub.url + '/decks/pages/edit?asset=asset-rule-90');
	await page.locator('[data-segment-id="rule-30"]').click();
	const picker = button(page, '애셋 선택');
	const dialog = page.getByRole('dialog');
	await expect(picker).toBeEnabled();
	await picker.focus();
	await page.keyboard.press('Enter');
	await expect(button(dialog, '넣기')).toBeEnabled();

	// 다른 편집자가 같은 구간의 그림을 교체해도 기존 단추는 그대로 남는다.
	const current = await page.request.get(hub.url + api);
	const deck: DeckJson = await current.json();
	const image = deck.segments.find((row) => row.id === 'rule-90')?.props.image;
	if (typeof image !== 'string') throw new Error('교체할 그림이 없습니다.');
	const segments = deck.segments.map((row) => row.id === 'rule-30' ? { ...row, props: { ...row.props, image } } : row);
	const written = await page.request.put(hub.url + api, {
		headers: { origin: hub.url, 'if-match': current.headers().etag }, data: { ...deck, segments }
	});
	expect(written.status()).toBe(204);
	await expect(page.locator('[data-field-group="media"] img')).toHaveAttribute('src', '/media/' + image.slice(6));
	await expect(button(dialog, '넣기')).toBeDisabled();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(picker).toBeEnabled();
	await expect(picker).not.toBeFocused();

	// 선택한 구간 자체가 교체되면 새 구간의 같은 이름 단추로 초점을 옮기지 않는다.
	await picker.click();
	await expect(button(dialog, '넣기')).toBeEnabled();
	const replaced = await page.request.put(hub.url + api, {
		headers: { origin: hub.url, 'if-match': written.headers().etag },
		data: { ...deck, segments: segments.map((row) => row.id === 'rule-30' ? { ...row, id: 'other-rule' } : row) }
	});
	expect(replaced.status()).toBe(204);
	await expect(page.locator('[data-segment-id="other-rule"]')).toBeVisible({ timeout: 45_000 });
	await expect(dialog).toHaveCount(0);
	await expect(picker).toBeEnabled();
	await expect(picker).not.toBeFocused();

	// 임시 내용 리포에 외부 변경을 남기면 재접속 시 허브가 실제로 쓰기를 잠근다.
	await picker.click();
	await expect(button(dialog, '넣기')).toBeEnabled();
	await writeFile(join(library.repo.root, 'outline.md'), '검토 중인 목차');
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await expect(page.locator('[data-field-group="media"] [data-slot="dialog-trigger"]')).toBeDisabled();
	await expect(button(dialog, '넣기')).toBeDisabled();
	await button(dialog, '취소').click();
	await expect(dialog).toHaveCount(0);
	await expect(picker).toBeDisabled();
	await expect(picker).not.toBeFocused();
	expect((await page.request.get(hub.url + api)).headers().etag).toBe(replaced.headers().etag);
});
