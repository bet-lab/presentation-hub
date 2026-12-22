/** 편집기에서 기기 파일과 공개 원본을 골라 실제 매체·메타·덱이 함께 저장되는지 확인한다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { button, select, stage, test } from '../helpers/editor-controls.ts';
import { loaded } from '../helpers/library-e2e.ts';
import { deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';

test.use({ viewport: { width: 1440, height: 900 }, video: 'on', actionTimeout: 10_000 });
test.setTimeout(150_000);

/** 두 단 장면의 그림만 대상으로 원본 URL과 실제로 해독된 그림을 확인한다. */
async function image(page: Page, ref: string) {
	await select(page, 'rule-30');
	await expect(page.locator('[data-drop-zone] img')).toHaveAttribute('src', '/media/' + ref.slice(6));
	await loaded(stage(page).locator('img'));
}

test('공개 애셋 선택을 취소하고 다시 넣으면 원본 해시만 저장되며 출처와 이용 조건을 볼 수 있다', async ({ page, controls }) => {
	const original = await controls.open();
	const { root, git } = controls.repo;
	const asset = JSON.parse(await readFile(join(root, 'library/items/asset-rule-90.json'), 'utf8'));
	const before = String(original.segments[2].props.image);
	await image(page, before);
	const choose = button(page, '애셋 선택');
	await choose.click();
	const option = page.getByRole('dialog').getByRole('button', { name: /규칙 90의 반복무늬/ });
	await expect(option).toContainText('출처 · 한 칸에서 시작하는 무늬');
	await expect(option).toContainText(asset.rights.note);
	await option.click();
	await button(page, '취소').click();
	await controls.unchanged();
	await controls.roundTrip('setProps', async () => {
		await choose.click();
		await option.click();
		await button(page, '넣기').click();
	}, async (tab, deck, changed) => {
		const ref = changed ? asset.detail.value : before;
		expect(deck.segments[2].props.image).toBe(ref);
		expect((await git('diff', '--name-only', 'HEAD^', 'HEAD')).trim()).toBe('decks/demo/deck.json');
		await image(tab, ref);
	});
});

test('파일 선택과 같은 그림 다시 놓기는 각각 한 번만 저장하고 한 원본과 메타를 공유한다', async ({ page, controls }) => {
	const original = await controls.open();
	const { root, git } = controls.repo;
	const before = String(original.segments[2].props.image);
	await image(page, before);
	const photo = new PNG({ width: 96, height: 48 });
	for (let i = 0; i < photo.data.length; i += 4) photo.data.set([i % 241, 86, 124, 255], i);
	const buffer = PNG.sync.write(photo);
	const hash = sha256(buffer);
	const zone = page.locator('[data-drop-zone]');
	for (const method of ['picker', 'drop']) {
		await controls.roundTrip('setProps', async () => {
			if (method === 'picker') {
				const picker = page.waitForEvent('filechooser');
				await zone.press('Enter');
				await (await picker).setFiles({ name: '무늬.png', mimeType: 'image/png', buffer });
			} else {
				const dataTransfer = await page.evaluateHandle((bytes) => {
					const transfer = new DataTransfer();
					transfer.items.add(new File([new Uint8Array(bytes)], '다시.png', { type: 'image/png' }));
					return transfer;
				}, Array.from(buffer));
				await zone.dispatchEvent('drop', { dataTransfer });
				await dataTransfer.dispose();
			}
		}, async (tab, deck, changed) => {
			const ref = changed ? 'media:' + hash : before;
			expect(deck.segments[2].props.image).toBe(ref);
			const files = (await git('diff', '--name-only', 'HEAD^', 'HEAD')).trim().split('\n');
			const expected = ['decks/demo/deck.json'];
			if (changed && method === 'picker') {
				expected.push(metaPath(hash));
				for (const role of ['avif', 'webp']) {
					const path = files.find((name) => name.startsWith('media/derived/' + hash + '/' + role + '.v'));
					const derived = path?.split('.').at(-2);
					if (!path || !derived) throw new Error(role + ' 관계 파일이 없습니다.');
					expect(JSON.parse(await git('show', 'HEAD:' + path))).toEqual({});
					expect(sha256(await readFile(objectAt(deviceMedia(root), derived)))).toBe(derived);
					expected.push(path, metaPath(derived));
				}
			}
			expect(files).toEqual(expected.sort());
			expect(JSON.parse(await git('show', 'HEAD:' + metaPath(hash)))).toMatchObject({ sha256: hash, size: buffer.length });
			expect(await readFile(objectAt(deviceMedia(root), hash))).toEqual(buffer);
			await image(tab, ref);
			const talk = await controls.present(5);
			const picture = talk.locator('.ph-stage:not([inert]) img');
			await loaded(picture);
			await expect(picture).toHaveJSProperty('naturalWidth', changed ? 96 : 964);
			await talk.close();
		});
	}
});
