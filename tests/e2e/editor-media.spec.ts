/** 편집기에서 기기 파일과 공개 원본을 골라 실제 매체·메타·덱이 함께 저장되는지 확인한다. */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Browser, type Page, type Route } from '@playwright/test';
import { PNG } from 'pngjs';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { HUB } from '../helpers/build.ts';
import { button, select, stage, test, type Controls } from '../helpers/editor-controls.ts';
import { loaded } from '../helpers/library-e2e.ts';
import { deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';

test.use({ viewport: { width: 1440, height: 900 }, video: 'on', actionTimeout: 10_000 });
test.setTimeout(150_000);

/**
 * 덱을 쓰는 요청을 놓아 줄 때까지 페이지 안에서 붙잡는다. page.route를 하나라도 걸면 WebKit이 다른 주소로 올리는 파일 조각의 본문도
 * 이따금 잃어, 서버가 빈 전송을 거절한다. 화면을 열기 전에 부른다.
 */
async function holdSave(page: Page) {
	await page.addInitScript(() => {
		const original = window.fetch.bind(window);
		const gate = Promise.withResolvers<void>();
		let held = 0;
		Object.assign(window, { __heldSaves: () => held, __releaseSave: gate.resolve });
		window.fetch = async (input, init) => {
			if (init?.method === 'PUT' && input === '/api/decks/demo') {
				held++;
				await gate.promise;
			}
			return original(input, init);
		};
	});
	return {
		sent: () => expect.poll(() => page.evaluate('window.__heldSaves()'), { timeout: 30_000 }).toBe(1),
		release: () => page.evaluate('window.__releaseSave()')
	};
}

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

test('고른 그림은 저장을 기다리지 않고 무대에 보이고, 저장한 뒤 다시 그릴 때 서버의 매체로 바뀐다', async ({ page, controls }) => {
	const save = await holdSave(page);
	await controls.open();
	await select(page, 'rule-30');
	const picture = stage(page).locator('img');
	await loaded(picture);
	const photo = new PNG({ width: 80, height: 45 });
	for (let i = 0; i < photo.data.length; i += 4) photo.data.set([i % 199, 40, 160, 255], i);
	const buffer = PNG.sync.write(photo);
	const status = page.locator('[data-save-status]');
	const small = page.locator('[data-drop-zone] img');
	try {
		const picker = page.waitForEvent('filechooser');
		await page.locator('[data-drop-zone]').press('Enter');
		await (await picker).setFiles({ name: '무늬.png', mimeType: 'image/png', buffer });
		await expect(picture).toHaveJSProperty('naturalWidth', 80);
		await expect(picture).toHaveAttribute('src', /^blob:/);
		await save.sent();
		// 저장하는 동안 다른 구간에 갔다 와도, 되돌렸다가 다시 실행해도 같은 그림이다.
		await select(page, 'local-rule');
		await select(page, 'rule-30');
		await expect(picture).toHaveJSProperty('naturalWidth', 80);
		await expect(small).toHaveJSProperty('naturalWidth', 80);
		await button(page, '되돌리기').click();
		await expect(picture).toHaveJSProperty('naturalWidth', 964);
		await button(page, '다시 실행').click();
		await expect(picture).toHaveJSProperty('naturalWidth', 80);
		await expect(status).not.toHaveText('저장됨');
	} finally {
		await save.release();
	}
	await expect(status).toHaveText('저장됨', { timeout: 60_000 });
	// 같은 그림이므로 저장이 끝난 때에는 다시 그리지 않는다.
	await expect(picture).toHaveAttribute('src', /^blob:/);
	await select(page, 'local-rule');
	await select(page, 'rule-30');
	await expect(picture).toHaveAttribute('src', '/media/' + sha256(buffer));
	await loaded(picture);
});

test('내용 폴더에 없는 예시 그림 때문에 저장이 거절돼도 고른 파일은 다시 시도를 누르지 않고 저장된다', async ({ page, controls }) => {
	const { root, git } = controls.repo;
	const { image: sample } = JSON.parse(await readFile(join(HUB, 'src/scenes/full-image/preview.json'), 'utf8'));
	// 허브의 예시 그림은 실제 내용 폴더에 없다. 공개 예제에서 그 기록, 그것을 쓰는 덱과 참고 자료, 그 자료를 출처로 적은 테마를 뺀다.
	await controls.open(async () => {
		for (const path of [metaPath(sample.slice(6)), 'decks/pages', 'library', 'themes']) await rm(join(root, path), { recursive: true });
	});
	const status = page.locator('[data-save-status]');
	const api = '/api/decks/demo';
	const inserted = async () => (JSON.parse(await git('show', 'HEAD:decks/demo/deck.json')) as DeckJson).segments
		.filter((segment) => segment.scene === 'full-image').map((segment) => segment.props.image);
	const insert = async () => {
		await button(page, '슬라이드 추가').click();
		await page.locator('[data-scene-id="full-image"]').click();
	};
	/** 색이 다른 그림을 골라 새 원본의 참조를 돌려준다. */
	const pick = async (color: number) => {
		const photo = new PNG({ width: 64, height: 36 });
		for (let i = 0; i < photo.data.length; i += 4) photo.data.set([color, 86, 124, 255], i);
		const buffer = PNG.sync.write(photo);
		const picker = page.waitForEvent('filechooser');
		await page.locator('[data-drop-zone]').press('Enter');
		await (await picker).setFiles({ name: '무늬.png', mimeType: 'image/png', buffer });
		// 이 탭에서 고른 파일이 구간의 값이 되면 저장 전에도 그 파일을 보인다.
		await expect(page.locator('[data-drop-zone] img')).toHaveAttribute('src', /^blob:/, { timeout: 60_000 });
		return 'media:' + sha256(buffer);
	};
	const saved = async (...refs: string[]) => {
		await expect(status).toHaveText('저장됨', { timeout: 60_000 });
		await expect(status).toHaveAttribute('data-pending', '0');
		expect((await inserted()).sort()).toEqual(refs.sort());
	};

	// 넣은 장면의 예시 그림은 허브에서 받아 함께 저장한다. 그 그림을 받지 못하면 저장은 거절된다.
	await page.route('**/' + sample.replace(':', '/'), (route) => route.fulfill({ status: 503 }));

	// 거절을 알린 뒤에 고른다.
	await insert();
	await expect(status).toHaveText('저장 못 함', { timeout: 60_000 });
	const first = await pick(40);
	await saved(first);

	// 거절될 저장이 가는 동안 고른다. 답이 온 때에 이어서 보낸다.
	const release = Promise.withResolvers<void>();
	const answers: number[] = [];
	const hold = async (route: Route) => {
		if (route.request().method() === 'PUT' && !answers.length) await release.promise;
		await route.continue();
	};
	page.on('response', (response) => {
		if (response.request().method() === 'PUT' && new URL(response.url()).pathname === api) answers.push(response.status());
	});
	await page.route('**' + api, hold);
	try {
		const sent = page.waitForRequest((request) => request.method() === 'PUT' && new URL(request.url()).pathname === api);
		await insert();
		await sent;
		const second = await pick(200);
		release.resolve();
		await saved(first, second);
		expect(answers).toEqual([422, 204]);
	} finally {
		release.resolve();
		await page.unroute('**' + api, hold);
	}
});

/** 작업 공간 메뉴에서 새 실험을 만든다. */
/** 색 하나로 된 새 그림. 예제 내용에 없는 해시를 갖는다 */
function plain(red: number) {
	const photo = new PNG({ width: 64, height: 36 });
	for (let i = 0; i < photo.data.length; i += 4) photo.data.set([red, 120, 60, 255], i);
	return PNG.sync.write(photo);
}
/** rule-30의 그림을 새 파일로 바꾸고 그 줄에 초점을 둔다. 저장은 기다리지 않는다 */
async function replaceImage(page: Page, buffer: Buffer) {
	await select(page, 'rule-30');
	const picker = page.waitForEvent('filechooser');
	await page.locator('[data-drop-zone]').press('Enter');
	await (await picker).setFiles({ name: '새 그림.png', mimeType: 'image/png', buffer });
	await expect(stage(page).locator('img')).toHaveJSProperty('naturalWidth', 64);
	await page.locator('[data-segment-id="rule-30"]').focus();
}
const notices = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

test('새 그림을 넣자마자 잘라내면 덱과 클립보드를 두고 알리고, 저장한 뒤 다시 잘라 다른 덱에 붙이면 다시 열어도 그림이 있다', async ({ page, controls }) => {
	const save = await holdSave(page);
	const deck: DeckJson = JSON.parse(await readFile(join(controls.repo.root, 'decks/demo/deck.json'), 'utf8'));
	await controls.open(undefined, { ...deck, id: 'other', title: '받는 덱', segments: deck.segments.slice(0, 2) });
	const url = controls.hub?.url ?? '';
	const { git } = controls.repo;
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
	const held = () => page.evaluate(() => navigator.clipboard.readText());
	const row = page.locator('[data-segment-id="rule-30"]');
	const buffer = plain(201);
	const ref = 'media:' + sha256(buffer);
	await replaceImage(page, buffer);
	await row.press('ControlOrMeta+c');
	const copied = await held();
	expect(copied).toContain(ref);
	await save.sent();

	const other = await page.context().newPage();
	await other.goto(url + '/decks/other/edit');
	await expect(other.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 30_000 });
	const rows = other.locator('[data-segment-id]');
	await rows.last().click();
	await rows.last().press('ControlOrMeta+v');
	await expect(notices(other, '아직 저장되지 않은 그림이나 영상이 1개 있어 붙여넣지 않았습니다.')).toBeVisible();
	await expect(rows).toHaveCount(2);

	// 단축키와 메뉴 모두 저장하기 전에는 아무것도 바꾸지 않는다
	await page.bringToFront();
	await page.evaluate(() => navigator.clipboard.writeText('담아 둔 글'));
	const early = page.getByText('그림을 저장하는 중이라 아직 잘라낼 수 없습니다. 저장이 끝나면 다시 잘라내세요.');
	await row.press('ControlOrMeta+x');
	await expect(early).toBeVisible();
	await page.getByRole('listitem').filter({ has: early }).getByRole('button', { name: '알림 닫기' }).click();
	await expect(early).toHaveCount(0);
	await row.click({ button: 'right' });
	await page.getByRole('menuitem', { name: '잘라내기' }).click();
	await expect(early).toBeVisible();
	await save.release();
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 60_000 });
	await expect(row).toBeVisible();
	expect(await held()).toBe('담아 둔 글');

	await row.press('ControlOrMeta+x');
	await expect(row).toHaveCount(0, { timeout: 1_000 });
	await expect(page.getByText('슬라이드 1장을 잘라냈습니다.')).toBeVisible();
	await other.bringToFront();
	await rows.last().press('ControlOrMeta+v');
	await expect(rows).toHaveCount(3);
	await expect.poll(() => git('show', 'HEAD:decks/other/deck.json'), { timeout: 60_000 }).toContain(ref);
	await expect.poll(() => git('show', 'HEAD:decks/demo/deck.json'), { timeout: 60_000 }).not.toContain('"rule-30"');
	await other.reload();
	await expect(rows).toHaveCount(3, { timeout: 30_000 });
	await rows.last().click();
	await loaded(stage(other).locator('img'));
	await expect(stage(other).locator('img')).toHaveAttribute('src', '/media/' + ref.slice(6));
});

/** 단추 가운데에서 네 쪽으로 손가락이 눌리는 길이를 재어 짧은 쪽을 준다. 그림은 작고 누르는 자리만 넓은 단추에 쓴다. */
const reach = (node: Element) => {
	const { left, top, width, height } = node.getBoundingClientRect();
	const [x, y] = [left + width / 2, top + height / 2];
	const span = (dx: number, dy: number) => {
		let far = 0;
		while (far < 40 && node.contains(document.elementFromPoint(x + dx * (far + 0.25), y + dy * (far + 0.25)))) far += 0.5;
		return far;
	};
	return Math.min(span(1, 0) + span(-1, 0), span(0, 1) + span(0, -1));
};

/** 손가락으로 쓰는 화면. 그림은 넓은 화면에서 넣고 390×844로 줄여 슬라이드 목록을 본다. */
async function phone(browser: Browser, controls: Controls) {
	await controls.open();
	const url = controls.hub?.url ?? '';
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true, isMobile: true, permissions: ['clipboard-read', 'clipboard-write'] });
	const page = await context.newPage();
	const row = page.locator('[data-segment-id="rule-30"]');
	return {
		page, row, context, url, toasts: page.locator('[data-sonner-toast][data-removed="false"]'),
		async shrink() {
			await page.setViewportSize({ width: 390, height: 844 });
			await row.scrollIntoViewIfNeeded();
		}
	};
}

test('새 그림을 저장하지 못해 잘라내지 않으면 저장 실패 알림에 까닭을 적고, 거기서 다시 시도해 저장한 뒤 잘라낸다', async ({ browser, controls }) => {
	const { page, row, context, url, toasts, shrink } = await phone(browser, controls);
	await page.addInitScript(() => {
		const original = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			const fail = Reflect.get(window, '__fail') ?? 507;
			return fail && init?.method === 'PUT' && input === '/api/decks/demo' ?
				Response.json({ message: '파일 형식을 확인하세요.' }, { status: fail }) : original(input, init);
		};
	});
	const answer = (status: number) => page.evaluate((value) => { Reflect.set(window, '__fail', value); }, status);
	await page.goto(url + '/decks/demo/edit');
	await replaceImage(page, plain(202));
	await expect(page.locator('[data-save-status]')).toHaveText('저장 못 함', { timeout: 30_000 });
	await shrink();

	/** 알림은 한 장이고 오류 아이콘과 다시 시도할 단추가 함께 보인다 */
	const refused = async (message: string) => {
		await row.press('ControlOrMeta+x');
		await expect(toasts).toHaveCount(1);
		await expect(toasts).toContainText(message);
		await expect(toasts).toHaveAttribute('data-type', 'error');
		await expect(toasts.locator('[data-icon] svg')).toBeVisible();
		await expect(button(toasts, '다시 시도')).toBeInViewport({ ratio: 1 });
		await expect(toasts).toBeInViewport({ ratio: 1 });
		await expect(row).toBeAttached();
	};
	await refused('그림 저장 결과를 확인하지 못해 슬라이드를 잘라내지 않았습니다. 서버에 연결된 뒤 다시 시도하세요.');
	await expect.poll(() => button(toasts, '알림 닫기').evaluate(reach)).toBeGreaterThanOrEqual(44);
	await answer(422);
	await button(toasts, '다시 시도').tap();
	await expect(toasts).toHaveText(/^\s*파일 형식을 확인하세요\.\s*다시 시도\s*$/);
	await refused('그림을 저장하지 못해 슬라이드를 잘라내지 않았습니다. 파일 형식을 확인하세요.');

	await answer(0);
	await button(toasts, '다시 시도').tap();
	await expect(toasts).toHaveText('편집 내용을 확인했습니다.', { timeout: 60_000 });
	await expect(toasts).toHaveCount(1);
	await row.press('ControlOrMeta+x');
	await expect(row).toHaveCount(0);
	await context.close();
});

test('다른 곳에서 바뀌어 저장하지 못했으면 고를 단추가 있는 배너로 데려가고, 안내의 닫기 단추는 손가락으로 누를 만큼 넓다', async ({ browser, controls }) => {
	const { page, row, context, url, toasts, shrink } = await phone(browser, controls);
	const save = await holdSave(page);
	await page.goto(url + '/decks/demo/edit');
	await replaceImage(page, plain(203));
	await row.press('ControlOrMeta+c');
	const clip = await page.evaluate(() => navigator.clipboard.readText());
	await save.sent();
	const outside = await context.request.get(url + '/api/decks/demo');
	const deck: DeckJson = await outside.json();
	const saved = await context.request.put(url + '/api/decks/demo', {
		headers: { 'content-type': 'application/json', origin: url, 'if-match': outside.headers().etag ?? '' },
		data: JSON.stringify({ ...deck, segments: deck.segments.map((segment) => segment.id === 'rule-30' ? { ...segment, props: { ...segment.props, title: '다른 제목' } } : segment) }, null, '\t') + '\n'
	});
	expect(saved.status(), await saved.text()).toBe(204);
	// 끊겼다 이어지면 복구를 알린 안내가 닫을 때까지 남는다
	await context.setOffline(true);
	await expect(toasts.filter({ hasText: '연결이 끊겼습니다.' })).toBeVisible();
	await context.setOffline(false);
	await save.release();
	const banner = page.locator('[data-save-banner]');
	await expect(banner).toContainText('다른 곳에서 바뀜', { timeout: 30_000 });
	const restored = toasts.filter({ hasText: '연결이 복구됐습니다.' });
	await expect(restored).toBeVisible();
	await shrink();
	await expect(banner).not.toBeInViewport();
	await row.press('ControlOrMeta+x');
	const why = toasts.filter({ hasText: '슬라이드를 잘라내지 않았습니다.' });
	await expect(why).toContainText('그림을 저장하지 못해 슬라이드를 잘라내지 않았습니다. 다른 곳에서 바뀐 내용을 먼저 확인하세요.');
	await expect(why).toHaveAttribute('data-type', 'error');
	await expect(restored).toHaveCount(0);
	await button(why, '확인하기').tap();
	await expect(why).toHaveCount(0);
	await expect(button(banner, '변경 사항 합치기')).toBeInViewport();
	await expect(banner.getByRole('button').first()).toBeFocused();

	// 저장되지 않은 다른 그림이 든 것을 붙이면 무대 위에 안내가 남는다
	await page.evaluate((text) => navigator.clipboard.writeText(text), clip.replaceAll(/media:[0-9a-f]{64}/g, 'media:' + '0'.repeat(64)));
	await row.press('ControlOrMeta+v');
	const close = button(page, '안내 닫기');
	await close.scrollIntoViewIfNeeded();
	expect(await close.evaluate(reach)).toBeGreaterThanOrEqual(44);
	const line = page.locator('p[role=status]').filter({ hasText: '붙여넣지 않았습니다.' });
	// 넓힌 자리가 글과 아래 줄의 단추에 걸치지 않는다
	const [words, x, bar] = await Promise.all([line.boundingBox(), close.boundingBox(), line.locator('..').boundingBox()]);
	expect((words?.x ?? 0) + (words?.width ?? 0)).toBeLessThanOrEqual((x?.x ?? 0) + 0.5);
	expect((x?.y ?? 0) + (x?.height ?? 0)).toBeLessThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0) + 0.5);
	await close.tap();
	await expect(close).toHaveCount(0);
	await context.close();
});

async function experiment(page: Page, url: string, name: string) {
	await page.goto(url + '/decks');
	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '새 실험', exact: true }).click();
	await page.getByRole('textbox', { name: '실험 이름' }).fill(name);
	await button(page, '실험 만들기').click();
	await expect(page).toHaveURL(url + '/w/' + name + '/decks', { timeout: 60_000 });
}

test('실험에만 있는 그림이 든 구간은 라이브에 붙이지 않고, 같은 덱의 붙여넣기는 묻지 않는다', async ({ page, controls }) => {
	await controls.open();
	const { git } = controls.repo;
	const url = controls.hub?.url ?? '';
	const work = await page.context().newPage();
	await experiment(work, url, 'paper');
	await work.goto(url + '/w/paper/decks/demo/edit');
	await expect(work.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 60_000 });
	await select(work, 'rule-30');
	const photo = new PNG({ width: 64, height: 36 });
	for (let i = 0; i < photo.data.length; i += 4) photo.data.set([12, 86, 124, 255], i);
	const picker = work.waitForEvent('filechooser');
	await work.locator('[data-drop-zone]').press('Enter');
	const uploading = work.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/api/w/paper/decks/demo'), { timeout: 90_000 });
	await (await picker).setFiles({ name: '실험.png', mimeType: 'image/png', buffer: PNG.sync.write(photo) });
	expect((await uploading).status()).toBe(204);
	await work.locator('[data-segment-id="rule-30"]').press('Enter');
	await work.keyboard.press('ControlOrMeta+c');

	const asked: string[] = [];
	page.on('request', (request) => { if (request.url().includes('/media?')) asked.push(request.url()); });
	const rows = page.locator('[data-segment-id]');
	const count = await rows.count();
	const before = await git('rev-parse', 'HEAD');
	await page.bringToFront();
	await select(page, 'rule-30');
	await page.keyboard.press('ControlOrMeta+v');
	await expect(page.getByRole('status').filter({ hasText: '여기에 없는 그림이나 영상이 1개 있어 붙여넣지 않았습니다.' })).toBeVisible();
	expect(asked).toHaveLength(1);
	await expect(rows).toHaveCount(count);
	expect(await git('rev-parse', 'HEAD')).toBe(before);
	// 막힌 뒤의 다른 편집은 그대로 저장된다.
	await page.getByRole('radio', { name: '덱 설정' }).click();
	const title = page.getByRole('textbox', { name: '덱 제목' });
	await title.fill('붙여넣기 뒤의 제목');
	await title.press('Enter');
	await expect.poll(() => git('show', 'HEAD:decks/demo/deck.json'), { timeout: 90_000 }).toContain('붙여넣기 뒤의 제목');
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 30_000 });

	await select(page, 'rule-30');
	await page.locator('[data-segment-id="rule-30"]').press('Enter');
	await page.keyboard.press('ControlOrMeta+c');
	await page.keyboard.press('ControlOrMeta+v');
	await expect(rows).toHaveCount(count + 1);
	expect(asked).toHaveLength(1);
});

/**
 * 그림을 쓰는 구간을 덱에서 빼고, 다른 작업 공간에서 복사한 그 구간을 실제 클립보드에 담는다. 붙일 때 매체가 있는지 묻는다.
 * paste는 local-rule 뒤에 붙여 넣고 매체 확인을 붙잡은 뒤, 그 확인을 놓아주는 함수를 돌려준다.
 */
async function heldPaste(page: Page, controls: Controls) {
	let pasted: DeckJson['segments'][number] | undefined;
	await controls.open((deck) => { pasted = deck.segments.splice(2, 1)[0]; });
	const rows = page.locator('[data-segment-id]');
	const ids = () => rows.evaluateAll((elements) => elements.map((element) => element.getAttribute('data-segment-id')));
	await page.evaluate((text) => {
		const area = document.body.appendChild(document.createElement('textarea'));
		area.id = 'copied';
		area.value = text;
		area.select();
	}, 'presentation-hub/segments@1\n' + JSON.stringify({
		deckId: 'demo', workspace: 'paper', segments: [pasted]
	}));
	await page.keyboard.press('ControlOrMeta+c');
	await page.locator('#copied').evaluate((element) => element.remove());

	const gates: PromiseWithResolvers<void>[] = [];
	await page.route('**/api/decks/demo/media?*', async (route) => {
		const gate = Promise.withResolvers<void>();
		gates.push(gate);
		await gate.promise;
		await route.continue();
	});
	const paste = async () => {
		const asked = gates.length;
		await select(page, 'local-rule');
		await page.locator('[data-segment-id="local-rule"]').press('ControlOrMeta+v');
		await expect.poll(() => gates.length).toBe(asked + 1);
		return () => gates[asked].resolve();
	};
	return { rows, ids, count: await rows.count(), current: page.locator('[data-segment-id][aria-current="true"]'), paste };
}

test('매체를 확인하는 동안 노트를 쓰고 있으면 구간만 넣고, 가만히 기다렸으면 넣은 구간을 고른다', async ({ page, controls }) => {
	const { rows, ids, count, current, paste } = await heldPaste(page, controls);
	const { git } = controls.repo;

	let release = await paste();
	release();
	await expect(rows).toHaveCount(count + 1);
	const added = (await ids())[2] ?? '';
	await expect(current).toHaveAttribute('data-segment-id', added);
	await expect(page.locator('[data-segment-id="' + added + '"]')).toBeFocused();
	await button(page, '되돌리기').click();
	await expect(rows).toHaveCount(count);
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 60_000 });

	release = await paste();
	await page.getByRole('radio', { name: '노트', exact: true }).click();
	const note = page.getByRole('textbox', { name: '슬라이드 노트', exact: true });
	await note.fill('확인을 기다리며 쓰는 글');
	release();
	await expect(rows).toHaveCount(count + 1);
	await expect(current).toHaveAttribute('data-segment-id', 'local-rule');
	await expect(note).toBeFocused();
	await expect(note).toHaveValue('확인을 기다리며 쓰는 글');
	// 이어서 누른 ⌫와 B는 쓰던 칸의 것이다.
	await note.press('Backspace');
	await note.press('b');
	await expect(rows).toHaveCount(count + 1);
	await note.press('Tab');
	await expect.poll(async () => (JSON.parse(await git('show', 'HEAD:decks/demo/deck.json')) as DeckJson).segments
		.map(({ scene, notes }) => [scene, notes?.startsWith('확인을 기다리며') ?? false]), { timeout: 60_000 }
	).toEqual([['pan-board', false], ['title', true], ['two-column', false], ['pan-board', false]]);
});

test('매체를 확인하는 동안 연 설정 창과 새로 고른 구간은 두고, 집은 구간은 내려놓는다', async ({ page, controls }) => {
	const { rows, count, current, paste } = await heldPaste(page, controls);
	/** 덱에 든 그림은 다시 묻지 않으므로 넣은 구간을 되돌린다. 매체 확인은 저장이 끝나야 답하므로 저장도 기다린다. */
	const undo = async (steps: number) => {
		for (let step = 0; step < steps; step++) await button(page, '되돌리기').click();
		await expect(rows).toHaveCount(count);
		await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 60_000 });
	};

	let release = await paste();
	await button(page, '슬라이드 설정').click();
	const settings = page.getByRole('dialog', { name: '슬라이드 설정' });
	const from = settings.getByLabel('범위 시작');
	await from.fill('25');
	release();
	await expect(rows).toHaveCount(count + 1);
	await expect(from).toHaveValue('25');
	await button(page, '범위 적용').click();
	await expect(settings).toBeHidden();
	await button(page, '슬라이드 설정').click();
	await expect(from).toHaveValue('25');
	await page.keyboard.press('Escape');
	await undo(2);

	release = await paste();
	await select(page, 'board-rules');
	release();
	await expect(rows).toHaveCount(count + 1);
	await expect(current).toHaveAttribute('data-segment-id', 'board-rules');
	await undo(1);

	release = await paste();
	await page.locator('[data-segment-id="local-rule"]').press('Space');
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[data-drop]')).toHaveCount(1);
	release();
	await expect(rows).toHaveCount(count + 1);
	await expect(page.locator('[data-drop]')).toHaveCount(0);
	await expect(page.getByText('이동을 취소했습니다.')).toBeAttached();
	await expect(current).toHaveAttribute('data-segment-id', 'local-rule');
});
