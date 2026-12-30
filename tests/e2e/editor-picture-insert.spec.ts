/** 그림 파일을 무대에 끌어 놓거나 붙여넣는다. 끌기는 운영체제가 보내는 것과 같은 입력으로, 붙여넣기는 실제 클립보드로 확인한다. */
import { writeFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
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
			{ id: 'free', scene: 'free-layout', sceneVersion: 1, seed: 3, props: { boxes: [] }, beats: [] }
		];
	});
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
});

function png(tint: number) {
	const photo = new PNG({ width: 96, height: 54 });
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

/** 파일을 무대의 그 자리(폭과 높이의 비율)로 끌고 온다. 돌려준 함수가 놓는다 */
async function dragOver(page: Page, files: string[], x = 0.5, y = 0.5) {
	const box = await page.locator('[data-canvas-wrap]').boundingBox();
	if (!box) throw new Error('무대가 없다');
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
	await button(page, '조작 종료').click();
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
