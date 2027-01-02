/** 그림 파일을 무대에 끌어 놓거나 붙여넣는다. 끌기는 운영체제가 보내는 것과 같은 입력으로, 붙여넣기는 실제 클립보드로 확인한다. */
import { writeFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { button, select, stage, test } from '../helpers/editor-controls.ts';
import { drawn } from '../helpers/hub-editing.ts';
import { loaded } from '../helpers/library-e2e.ts';
import { sha256 } from '../helpers/media-add.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

const MANY = '이 슬라이드에는 그림 칸이 여러 개입니다. 바꿀 그림을 먼저 고르세요.';
let old = '';
/** 붙인 그림의 참조. 브라우저가 클립보드의 그림을 다시 인코딩해 해시가 달라진다 */
const fresh = () => expect.stringMatching(new RegExp('^media:(?!' + old.slice(6) + ')[0-9a-f]{64}$'));

test.beforeEach(async ({ page, controls }) => {
	await controls.open((deck) => {
		const row = deck.segments.find(({ id }) => id === 'rule-30');
		if (!row) throw new Error('그림이 든 슬라이드가 없다');
		old = String(row.props.image);
		const image = (caption: string) => ({ kind: 'image', src: old, caption });
		deck.segments = [
			{ id: 'words', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '규칙과 무늬' }, beats: [] }, row,
			{ id: 'grid', scene: 'image-grid', sceneVersion: 1, seed: 2, props: { title: '두 그림', pictures: [image('앞'), image('뒤')] }, beats: [] },
			{ id: 'free', scene: 'free-layout', sceneVersion: 3, seed: 3, props: { boxes: [] }, beats: [] },
			{ id: 'large', scene: 'full-image', sceneVersion: 3, seed: 4, props: { image: old, caption: '무늬', fit: 'fill', zoom: 2, centerX: 0.3, centerY: 0.4 }, beats: [] }
		];
	});
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
});

function png(tint: number, width = 96, height = 54) {
	const photo = new PNG({ width, height });
	for (let i = 0; i < photo.data.length; i += 4) photo.data.set([i % 241, tint, 124, 255], i);
	const buffer = PNG.sync.write(photo);
	return { buffer, ref: 'media:' + sha256(buffer) };
}

/** 캡처한 그림을 클립보드에 담고, 초점이 있는 곳에서 붙인다 */
async function paste(page: Page, buffer: Buffer, texts: Record<string, string> = {}) {
	await page.evaluate(async ({ bytes, texts }) => {
		const parts: Record<string, Blob> = { 'image/png': new Blob([new Uint8Array(bytes)], { type: 'image/png' }) };
		for (const [type, text] of Object.entries(texts)) parts[type] = new Blob([text], { type });
		await navigator.clipboard.write([new ClipboardItem(parts)]);
	}, { bytes: [...buffer], texts });
	await page.keyboard.press('ControlOrMeta+v');
}

/** 파일을 그 상자의 자리(폭과 높이의 비율)로 끌고 온다. 정하지 않으면 무대다. 돌려준 함수가 놓는다 */
async function dragOver(page: Page, files: string[], x = 0.5, y = 0.5, on: Locator = page.locator('[data-canvas-wrap]')) {
	const box = await on.boundingBox();
	if (!box) throw new Error('놓을 곳이 없다');
	const at = { x: box.x + box.width * x, y: box.y + box.height * y };
	const input = await page.context().newCDPSession(page);
	const send = (type: 'dragEnter' | 'dragOver' | 'drop') =>
		input.send('Input.dispatchDragEvent', { type, ...at, data: { items: [], files, dragOperationsMask: 19 } });
	await send('dragEnter');
	await send('dragOver');
	return async () => {
		await send('dragOver');
		await send('drop');
		await input.detach();
	};
}

const hint = (page: Page) => page.locator('[data-picture-drop]');
const cover = (page: Page) => page.getByRole('application', { name: '편집 화면' });
const notice = (page: Page, text: string) => expect(page.getByRole('status').filter({ hasText: text })).toBeVisible();

test('전체 보기를 연 동안 붙여넣은 그림은 덮인 슬라이드에 들어가지 않는다', async ({ page }) => {
	await select(page, 'rule-30');
	await button(page, '전체 보기').click();
	const panel = page.locator('[data-slide-grid]');
	await expect(panel.locator('[data-segment-id="rule-30"]')).toBeFocused();
	await paste(page, png(12).buffer);
	await expect(panel.getByRole('status').filter({ hasText: '전체 보기를 닫은 뒤 그림을 붙여넣으세요.' })).toBeVisible();
	await expect(button(page, '되돌리기')).toBeDisabled();
});

test('그림 칸이 하나면 놓거나 붙인 그림으로 바꾸고, 저장한 뒤 다시 열어도 보이며 되돌리기 한 번으로 돌아온다', async ({ page, controls }, info) => {
	await select(page, 'rule-30');
	const file = info.outputPath('무늬.png');
	const dropped = png(86);
	await writeFile(file, dropped.buffer);
	for (const [want, put] of [
		[dropped.ref, async () => {
			const drop = await dragOver(page, [file]);
			await expect(hint(page)).toHaveText('여기에 놓으면 그림을 바꿉니다.');
			await drop();
			await expect(hint(page)).toHaveCount(0);
		}],
		[fresh(), async () => {
			await cover(page).focus();
			await paste(page, png(170).buffer);
		}]
	] as const) {
		await controls.roundTrip('setProps', put, async (tab, deck, changed) => {
			expect(deck.segments[1].props.image).toEqual(changed ? want : old);
			await select(tab, 'rule-30');
			const picture = stage(tab).locator('img');
			await loaded(picture);
			await expect(picture).toHaveJSProperty('naturalWidth', changed ? 96 : 964);
		});
	}
});

test('구도를 정해 둔 큰 그림에 비율이 다른 그림을 놓거나 붙이면, 속성에서 바꿀 때처럼 자르기 창이 먼저 보인다', async ({ page, controls }, info) => {
	await select(page, 'large');
	const dialog = page.getByRole('dialog');
	const files = [info.outputPath('무늬.png'), info.outputPath('다른 무늬.png')], dropped = [png(140), png(20)];
	for (const [at, path] of files.entries()) await writeFile(path, dropped[at].buffer);
	// 속성이 다른 탭을 보이는 동안에도 거친다
	await page.locator('[data-inspector]').getByRole('radio', { name: '노트' }).click();
	const seen = async () => {
		await expect(dialog).toContainText('바꿀 그림의 구도');
		await expect(dialog.locator('[data-crop-window]')).toBeVisible({ timeout: 15_000 });
	};
	await (await dragOver(page, [files[0]]))();
	await seen();
	await button(dialog, '취소').click();
	await expect(cover(page)).toBeFocused();
	await paste(page, png(170).buffer);
	await seen();
	await controls.save('setProps', () => button(dialog, '적용').click(), async (_, deck) => {
		expect(deck.segments[4].props).toMatchObject({ image: fresh(), fit: 'fill', zoom: 2 });
	});
	// 비율이 같으면 바로 바꾼다
	await controls.save('setProps', async () => { await (await dragOver(page, [files[1]]))(); }, async (_, deck) => {
		expect(deck.segments[4].props).toMatchObject({ image: dropped[1].ref, zoom: 2 });
	});
	await expect(dialog).toHaveCount(0);
});

test('무대에 그림을 잇달아 넣으면 앞 그림의 자르기 창은 닫히고 나중 그림만 남는다', async ({ page, controls }) => {
	await select(page, 'large');
	const picture = stage(page).locator('img');
	await loaded(picture);
	const [width, height] = await picture.evaluate((node: HTMLImageElement) => [node.naturalWidth, node.naturalHeight]);
	const dialog = page.getByRole('dialog');
	// 창이 뜨면 더 넣을 수 없으니 뜨기 전에 함께 넣는다
	const both = (first: Buffer, second: Buffer) => cover(page).evaluate((node, files) => {
		for (const bytes of files) {
			const clipboardData = new DataTransfer();
			clipboardData.items.add(new File([new Uint8Array(bytes)], '무늬.png', { type: 'image/png' }));
			node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
		}
	}, [[...first], [...second]]);
	const other = png(40), same = png(90, width, height), last = png(200, 60, 90);
	await controls.save('setProps', () => both(other.buffer, same.buffer), async (_, deck) => {
		expect(deck.segments[4].props).toMatchObject({ image: same.ref, zoom: 2 });
	});
	await expect(dialog).toHaveCount(0);
	await both(other.buffer, last.buffer);
	await expect(dialog.locator('[data-crop-window]')).toBeVisible({ timeout: 15_000 });
	await expect(dialog.locator('img').first()).toHaveJSProperty('naturalWidth', 60);
	await controls.save('setProps', () => button(dialog, '적용').click(), async (_, deck) => {
		expect(deck.segments[4].props).toMatchObject({ image: last.ref, fit: 'fill' });
	});
	// 이미 든 그림을 나중에 넣어도 앞 그림의 창은 남지 않는다
	await both(other.buffer, last.buffer);
	await notice(page, '이미 들어 있는 그림입니다.');
	await expect(dialog).toHaveCount(0);
});

for (const [name, slow] of [['먼저', 0], ['나중에', 1500]] as const) {
	test(`속성에서 고른 그림이 ${name} 읽혀도, 뒤이어 이미 든 그림을 무대에 붙이면 자르기 창이 남지 않는다`, async ({ page }) => {
		await select(page, 'large');
		await loaded(stage(page).locator('img'));
		const input = page.locator('[data-inspector] [data-field-group="media"] input[type="file"]');
		await cover(page).evaluate(async (node, { bytes, slow, old }) => {
			const now = await (await fetch('/media/' + old.slice(6))).blob();
			const file = new File([new Uint8Array(bytes)], '다른 무늬.png', { type: 'image/png' });
			const read = file.arrayBuffer.bind(file);
			file.arrayBuffer = async () => { await new Promise((done) => setTimeout(done, slow)); return read(); };
			const input = document.querySelector<HTMLInputElement>('[data-inspector] [data-field-group="media"] input[type="file"]');
			if (!input) throw new Error('그림 칸이 없다');
			Object.defineProperty(input, 'files', { configurable: true, value: [file] });
			input.dispatchEvent(new Event('change', { bubbles: true }));
			const clipboardData = new DataTransfer();
			clipboardData.items.add(new File([now], '무늬.png', { type: 'image/png' }));
			node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
		}, { bytes: [...png(40).buffer], slow, old });
		await notice(page, '이미 들어 있는 그림입니다.');
		await expect(input).toBeEnabled();
		// 늦게 읽힌 그림이 창을 여는지까지 본다
		await page.waitForTimeout(slow + 1500);
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(button(page, '되돌리기')).toBeDisabled();
	});
}

test('속성에서 고른 그림은 읽는 동안 그 칸이 사라져도 고른 항목에 들어가고, 넣지 못하면 무대에 까닭을 알린다', async ({ page, controls }) => {
	const inspector = page.locator('[data-inspector]');
	/** 놓아줄 때까지 다 읽히지 않는 파일을 속성의 첫 매체 칸에서 고른다 */
	const pick = (buffer: Buffer) => page.evaluate((bytes) => {
		const input = document.querySelector<HTMLInputElement>('[data-inspector] [data-field-group="media"] input[type="file"]');
		if (!input) throw new Error('그림 칸이 없다');
		const file = new File([new Uint8Array(bytes)], '무늬.png', { type: 'image/png' }), read = file.arrayBuffer.bind(file);
		file.arrayBuffer = async () => {
			await new Promise((done) => document.addEventListener('release', done, { once: true }));
			return read();
		};
		Object.defineProperty(input, 'files', { configurable: true, value: [file] });
		input.dispatchEvent(new Event('change', { bubbles: true }));
	}, [...buffer]);
	const release = () => page.evaluate(() => { document.dispatchEvent(new Event('release')); });
	const reading = inspector.getByText('파일 확인 중');
	await select(page, 'grid');
	await pick(png(70).buffer);
	await expect(reading).toBeVisible();
	await select(page, 'words');
	await release();
	await notice(page, '그사이 편집 내용이 바뀌어 그림을 넣지 않았습니다. 다시 넣으세요.');
	await controls.unchanged();
	await select(page, 'grid');
	const first = png(40);
	await pick(first.buffer);
	await expect(reading).toBeVisible();
	await inspector.getByRole('combobox', { name: '그림 순서' }).click();
	await page.getByRole('option', { name: /^2\./ }).click();
	await expect(reading).toHaveCount(0);
	await controls.save('setProps', release, async (_, deck) => {
		expect(deck.segments[2].props.pictures).toMatchObject([{ src: first.ref }, { src: old }]);
	});
});

test('그림 칸이 여럿이면 고른 그림만 바꾸고, 없거나 정할 수 없으면 받는다는 표시 없이 까닭을 알린다', async ({ page, controls }, info) => {
	const { buffer } = png(30);
	const file = info.outputPath('무늬.png'), movie = info.outputPath('영상.mp4');
	await writeFile(file, buffer);
	await writeFile(movie, '영상');
	for (const [id, files, why] of [
		['words', [file], '이 슬라이드에는 그림을 넣을 칸이 없습니다.'], ['grid', [file], MANY],
		['rule-30', [file, file], '그림 파일을 하나씩 넣으세요.'], ['rule-30', [movie], '영상은 여기에 넣을 수 없습니다.']
	] as const) {
		await select(page, id);
		const drop = await dragOver(page, [...files]);
		await expect(hint(page)).toHaveAttribute('data-picture-drop', 'no');
		await expect(hint(page)).toContainText(why);
		// 색을 못 가려도 받지 않는 자리인 줄 알게 선의 모양과 아이콘이 다르다
		await expect(hint(page)).toHaveCSS('outline-style', 'dashed');
		await expect(hint(page).locator('svg.lucide-ban')).toBeVisible();
		await drop();
		await expect(hint(page)).toHaveCount(0);
		await notice(page, why);
		await button(page, '안내 닫기').click();
	}
	await select(page, 'grid');
	await cover(page).focus();
	await paste(page, buffer);
	await notice(page, MANY);
	await controls.unchanged();
	await stage(page).locator('img').nth(1).hover({ force: true });
	const box = await stage(page).locator('img').nth(1).boundingBox();
	if (!box) throw new Error('둘째 그림이 없다');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await expect(page.locator('[data-editor-stage] [data-picked]')).toHaveCount(1);
	await controls.save('setProps', () => paste(page, buffer), async (tab, deck) => {
		expect(deck.segments[2].props.pictures).toMatchObject([{ src: old }, { src: fresh() }]);
		await select(tab, 'grid');
		await expect(stage(tab).locator('img').nth(1)).toHaveJSProperty('naturalWidth', 96);
	});
});

test('자유 배치에서는 놓은 자리에 새 그림 상자를 만들어 고르고, 캡처를 붙이면 비켜서 하나 더 만든다', async ({ page, controls }, info) => {
	await select(page, 'free');
	const first = png(200);
	const file = info.outputPath('무늬.png');
	await writeFile(file, first.buffer);
	const tools = page.locator('[data-slot="free-layout-tools"]');
	await expect(tools.getByRole('button', { name: '격자 맞춤' })).toBeEnabled();
	await controls.save('setProps', async () => {
		const drop = await dragOver(page, [file], 0.25, 0.75);
		await expect(hint(page)).toHaveText('여기에 놓으면 그림 상자를 만듭니다.');
		await drop();
		await expect(tools).toHaveAttribute('data-picked', '0');
	}, async (tab, deck) => {
		await select(tab, 'free');
		const { boxes } = deck.segments[3].props;
		expect(boxes).toMatchObject([{ kind: 'image', src: first.ref, width: 480, height: 270 }]);
		const [x, y] = await stage(tab).locator('[data-box="0"]').evaluate((box: HTMLElement) => [box.offsetLeft, box.offsetTop]);
		// 화면의 1px은 장면의 두 px 남짓이고, 끌기의 자리는 정수로 온다.
		expect(Math.abs(x - 80)).toBeLessThanOrEqual(4);
		expect(Math.abs(y - 405)).toBeLessThanOrEqual(4);
		await loaded(stage(tab).locator('img'));
	});
	await controls.roundTrip('setProps', async () => {
		await paste(page, png(12).buffer);
		await expect(tools).toHaveAttribute('data-picked', '1');
	}, async (tab, deck, changed) => {
		expect(deck.segments[3].props.boxes).toHaveLength(changed ? 2 : 1);
		await select(tab, 'free');
		await loaded(stage(tab).locator('img'), changed ? 2 : 1);
	});
});

test('직접 조작하는 동안에는 받지 않고, 엑셀의 표는 그림으로 받지 않으며, 그림 칸에 초점이 있으면 그 칸에 넣는다', async ({ page, controls }, info) => {
	const { buffer } = png(60);
	const file = info.outputPath('무늬.png');
	await writeFile(file, buffer);
	await select(page, 'rule-30');
	await button(page, '직접 조작').click();
	const drop = await dragOver(page, [file]);
	await expect(hint(page)).toHaveText('직접 조작을 끝낸 뒤 그림을 넣으세요.');
	await drop();
	await notice(page, '직접 조작을 끝낸 뒤 그림을 넣으세요.');
	await button(page, '직접 조작 끝내기').click();
	await cover(page).focus();
	await paste(page, buffer, { 'text/plain': '봄\t12', 'text/html': '<table><tr><td>봄</td><td>12</td></tr></table>' });
	await controls.unchanged();
	await select(page, 'grid');
	await controls.save('setProps', async () => {
		await page.locator('[data-drop-zone]').first().focus();
		await paste(page, buffer);
	}, async (tab, deck) => {
		expect(deck.segments[2].props.pictures).toMatchObject([{ src: fresh() }, { src: old }]);
		await drawn(tab, 'words');
	});
});

test('전환을 보는 중에는 놓은 자리를 알 수 없어 자유 배치에 받지 않는다', async ({ page, controls }, info) => {
	const file = info.outputPath('무늬.png');
	await writeFile(file, png(90).buffer);
	await select(page, 'free');
	await page.locator('[data-look]').click();
	await expect(page.locator('[data-look]')).toHaveAttribute('aria-pressed', 'true');
	const why = '전환을 보는 중에는 놓을 자리를 알 수 없습니다. 멈춤 지점으로 옮긴 뒤 놓으세요.';
	const drop = await dragOver(page, [file], 0.25, 0.75);
	await expect(hint(page)).toHaveText(why);
	await drop();
	await notice(page, why);
	await controls.unchanged();
});

test('허브가 받지 않는 형식은 무대와 속성의 그림 칸 모두 덱을 바꾸기 전에 거절하고 받는 형식을 알린다', async ({ page, controls }, info) => {
	const why = '그림은 PNG, JPG, WebP, AVIF, GIF, SVG 형식으로 넣으세요.';
	const bmp = info.outputPath('그림판.bmp'), named = info.outputPath('이름만.png');
	// 이름만 바꾼 파일은 내용의 머리를 읽어야 가려진다.
	for (const path of [bmp, named]) await writeFile(path, Buffer.from('BM\xf6\xa8\0\0', 'latin1'));
	await select(page, 'rule-30');
	for (const path of [bmp, named]) {
		await (await dragOver(page, [path]))();
		await notice(page, why);
		await button(page, '안내 닫기').click();
		await (await dragOver(page, [path], 0.5, 0.5, page.locator('[data-drop-zone]').first()))();
		await expect(page.locator('[data-inspector]').getByText(why)).toBeVisible();
		await select(page, 'words');
		await select(page, 'rule-30');
		await expect(page.getByText(why)).toHaveCount(0);
	}
	await controls.unchanged();
});

test('받는 자리가 아닌 데 놓은 파일은 편집 화면을 떠나지 않게 막고 놓을 곳을 알린다', async ({ page, controls }, info) => {
	const file = info.outputPath('무늬.png');
	await writeFile(file, png(140).buffer);
	// 낮은 창에서는 슬라이드가 무대의 칸보다 좁아져 양옆이 남는다.
	await page.setViewportSize({ width: 1440, height: 560 });
	await select(page, 'rule-30');
	const address = page.url();
	const slide = await page.locator('[data-canvas-wrap]').boundingBox();
	const room = await page.locator('[data-editor-stage] .room').boundingBox();
	if (!slide || !room) throw new Error('무대가 없다');
	expect(slide.x - room.x, '슬라이드 왼쪽의 여백').toBeGreaterThan(8);
	for (const [on, x, y] of [
		[page.locator('[data-editor-stage] .room'), 4 / room.width, 0.5], [page.locator('[data-segment-id="words"]'), 0.5, 0.5], [page.locator('[data-scrub]'), 0.5, 0.5]
	] as const) {
		const drop = await dragOver(page, [file], x, y, on);
		await expect(hint(page)).toHaveCount(0);
		await drop();
		await notice(page, '파일은 슬라이드 위나 속성의 그림 칸, 영상 칸에 놓으세요.');
		await button(page, '안내 닫기').click();
	}
	expect(page.url()).toBe(address);
	await controls.unchanged();
});
