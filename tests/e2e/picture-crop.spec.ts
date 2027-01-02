/** 그림을 자르는 창에서 정한 구도가 저장한 덱, 다시 연 편집기, 발표, PDF, HTML, ZIP 에서 같은 부분인지 화소의 색으로 확인한다. */
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.ts';
import { bake, ready } from '../helpers/baked-deck.ts';
import { HUB } from '../helpers/build.ts';
import { button, select, stage, test } from '../helpers/editor-controls.ts';
import { sha256 } from '../helpers/media-add.ts';
import { drawPdf } from '../helpers/pdf.ts';
import { differingPixels } from '../helpers/png.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(150_000);

/** 빨강은 가로 자리, 초록은 세로 자리다. 화면의 색만 보고 원본의 어디인지 안다 */
function photo(width: number, height: number, blue = 0): Buffer {
	const png = new PNG({ width, height });
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
		png.data.set([Math.round(255 * x / (width - 1)), Math.round(255 * y / (height - 1)), blue, 255], (y * width + x) * 4);
	}
	return PNG.sync.write(png);
}
const TALL = photo(600, 900), WIDE = photo(1200, 400, 120), OTHER = photo(300, 450, 200);
const ref = (bytes: Buffer) => 'media:' + sha256(bytes);

async function store(root: string, ...pictures: Buffer[]) {
	for (const bytes of pictures) {
		const sha = sha256(bytes), head = sha.slice(0, 2);
		for (const area of ['meta', 'objects']) await mkdir(join(root, 'media', area, head), { recursive: true });
		await writeFile(join(root, 'media/meta', head, sha + '.json'), JSON.stringify({ sha256: sha, size: bytes.length, type: bytes[0] === 60 ? 'image/svg+xml' : 'image/png' }));
		await writeFile(join(root, 'media/objects', head, sha), bytes);
	}
}
const plain = { zoom: 1, centerX: 0.5, centerY: 0.5 };
const large = (id: string, more: object = {}): SegmentJson => ({
	id, scene: 'full-image', sceneVersion: 3, seed: 1, props: { image: ref(TALL), caption: '세로 사진', fit: 'fill', ...plain, ...more }, beats: []
});
const box = { kind: 'image', x: 100, y: 100, width: 480, height: 270, rotation: 0, group: 0, appear: 0, src: ref(TALL), alt: '처음 사진', fit: 'fill', ...plain };
const boxes = (id: string, more: object = {}): SegmentJson => ({
	id, scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes: [{ ...box, ...more }] }, beats: []
});

type Spot = { left: number; top: number; right: number; bottom: number };
/** 세로로 선 네 칸(빨강, 초록, 파랑, 노랑). 크기를 적는 법만 다르다 */
const bars = (size: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900" ${size}>` +
	['#f00', '#0f0', '#00f', '#ff0'].map((fill, i) => `<rect y="${i * 225}" width="600" height="225" fill="${fill}"/>`).join('') + '</svg>');
/** 가운데 세로줄의 위에서 아래까지 네 곳이 어느 칸의 색인지 */
function barsIn(shot: Buffer, area?: { x: number; y: number; width: number; height: number }): string {
	const png = PNG.sync.read(shot), { x, y, width, height } = area ?? { x: 0, y: 0, width: png.width, height: png.height };
	return [0.05, 0.35, 0.65, 0.95].map((at) => {
		const from = (Math.round(y + height * at) * png.width + Math.round(x + width / 2)) * 4;
		return { 'true,false,false': 'R', 'false,true,false': 'G', 'false,false,true': 'B', 'true,true,false': 'Y' }[
			[0, 1, 2].map((channel) => (png.data[from + channel] ?? 0) > 127).join()] ?? '?';
	}).join('');
}
/** 화면에서 그림이 차지한 자리의 네 끝 색을 원본의 자리로 바꾼다. 끝에서 4px 들어온 화소를 읽는다 */
function spotOf(shot: Buffer, area: { x: number; y: number; width: number; height: number }): Spot {
	const png = PNG.sync.read(shot);
	const at = (x: number, y: number, channel: number) => (png.data[(Math.round(y) * png.width + Math.round(x)) * 4 + channel] ?? 0) / 255;
	const midX = area.x + area.width / 2, midY = area.y + area.height / 2;
	return {
		left: at(area.x + 4, midY, 0), right: at(area.x + area.width - 5, midY, 0),
		top: at(midX, area.y + 4, 1), bottom: at(midX, area.y + area.height - 5, 1)
	};
}
function near(got: Spot, want: Spot, label: string, by = 0.02) {
	for (const side of ['left', 'top', 'right', 'bottom'] as const) {
		expect(Math.abs(got[side] - want[side]), `${label} ${side}: ${got[side]} / ${want[side]}`).toBeLessThan(by);
	}
}
/** 틀의 비율로 셈한 보이는 부분 */
function wanted(frame: number, picture: number, zoom: number, x: number, y: number): Spot {
	const w = Math.min(1, frame / picture) / zoom, h = Math.min(1, picture / frame) / zoom;
	const left = Math.min(1 - w, Math.max(0, x - w / 2)), top = Math.min(1 - h, Math.max(0, y - h / 2));
	return { left, top, right: left + w, bottom: top + h };
}

const dialog = (page: Page) => page.getByRole('dialog');
const cutter = (page: Page) => button(page.locator('[data-inspector]'), '자르기');
const frameOf = (page: Page) => page.locator('[data-crop-window]');
async function openCrop(page: Page) {
	await cutter(page).click();
	await expect(frameOf(page)).toBeVisible({ timeout: 15_000 });
}
const picture = (root: Locator) => root.locator('img').first();
/** 무대에 그림을 붙인다 */
const paste = (page: Page, bytes: Buffer) => page.getByRole('application', { name: '편집 화면' }).evaluate((node, bytes) => {
	const clipboardData = new DataTransfer();
	clipboardData.items.add(new File([new Uint8Array(bytes)], 'photo.png', { type: 'image/png' }));
	node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
}, [...bytes]);
/** 고른 파일의 크기를 읽는 일을 release 할 때까지 붙들어 둔다 */
const hold = (page: Page) => page.evaluate(() => {
	const decode = HTMLImageElement.prototype.decode, gates: (() => void)[] = [];
	const count = () => { document.documentElement.dataset.held = String(gates.length); };
	HTMLImageElement.prototype.decode = async function () {
		if (this.src.startsWith('blob:') && !this.isConnected) await new Promise<void>((resolve) => { gates.push(resolve); count(); });
		return decode.call(this);
	};
	document.addEventListener('release', function free(event) {
		const some = event instanceof CustomEvent && event.detail;
		if (!some) {
			HTMLImageElement.prototype.decode = decode;
			document.removeEventListener('release', free);
		}
		for (const open of gates.splice(0, some || gates.length)) open();
	});
});
const held = (page: Page, count: number) => expect(page.locator('html')).toHaveAttribute('data-held', String(count));
/** 먼저 붙든 것부터 count 개를 놓는다. 적지 않으면 모두 놓고 더 붙들지 않는다 */
const release = (page: Page, count = 0) => page.evaluate((detail) => { document.dispatchEvent(new CustomEvent('release', { detail })); }, count);
/** 무대의 그림을 그대로 찍어 원본의 어디인지 읽는다 */
async function staged(page: Page): Promise<Spot> {
	const shot = await picture(stage(page)).screenshot({ animations: 'disabled' });
	const { width, height } = PNG.sync.read(shot);
	return spotOf(shot, { x: 0, y: 0, width, height });
}
/** 발표 화면 전체를 찍고 그림의 자리를 함께 준다 */
async function shown(tab: Page) {
	const area = await tab.locator('.ph-stage:not([inert]) img').first().boundingBox();
	if (!area) throw new Error('그림이 보이지 않는다');
	const shot = await tab.screenshot();
	return { shot, area, spot: spotOf(shot, area) };
}
const cropOf = (segment: SegmentJson) => {
	const { fit, zoom, centerX, centerY } = segment.props;
	return { fit, zoom, centerX, centerY };
};

test('같은 사진을 쓰는 두 장 가운데 한 장만 구도를 바꾸고, 다시 열기·발표·PDF·HTML·ZIP 이 같은 부분을 보인다', async ({ page, controls }) => {
	await controls.open(async (deck) => {
		await store(controls.repo.root, TALL);
		deck.segments = [large('one'), large('two')];
	});
	await select(page, 'one');
	const start = await staged(page);
	await openCrop(page);
	// 버튼과 화살표로 배율 2, 왼쪽 끝까지 옮긴다
	for (let i = 0; i < 10; i++) await button(dialog(page), '크게').click();
	await frameOf(page).focus();
	for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
	await expect(dialog(page).locator('output')).toHaveText('2배');
	await expect(dialog(page).locator('[data-crop-notice]')).toContainText('잘라 낸 부분도 파일에 남습니다');
	const result = await dialog(page).locator('[data-crop-result] img').screenshot();
	const size = PNG.sync.read(result);
	let after: Spot | undefined;
	await controls.roundTrip('setProps', () => button(dialog(page), '적용').click(), async (tab, deck, changed) => {
		await select(tab, 'one');
		const spot = await staged(tab);
		if (!changed) return near(spot, start, '되돌린 구도');
		expect(cropOf(deck.segments[0])).toEqual({ fit: 'fill', zoom: 2, centerX: 0.25, centerY: 0.5 });
		expect(deck.segments[1]).toEqual(large('two'));
		near(spot, { ...spot, left: 0, right: 0.5 }, '저장하고 다시 연 구도');
		near(spotOf(result, { x: 0, y: 0, width: size.width, height: size.height }), spot, '적용 전에 본 결과', 0.03);
		after = spot;
		await select(tab, 'two');
		near(await staged(tab), start, '다른 장의 구도');
	});
	if (!after) throw new Error('구도를 읽지 못했다');
	const want = after;

	await controls.save('redo', () => button(page, '다시 실행').click(), async () => {});
	const present = await controls.present(0);
	const live = await shown(present);
	near(live.spot, want, '발표');
	const work = dirname(controls.repo.root), out = join(work, 'demo.pdf');
	const [, inline, folder] = await Promise.all([
		promisify(execFile)(process.execPath, [join(HUB, 'build/pdf.js'), 'demo', '--content', controls.repo.root, '--out', out], { cwd: HUB }),
		bake(join(work, 'inline'), 'demo', 'inline', controls.repo.root), bake(join(work, 'folder'), 'demo', 'folder', controls.repo.root)
	]);
	const pdf = await drawPdf(present, new Uint8Array(await readFile(out)), 4 / 3);
	near(spotOf(pdf[0], live.area), want, 'PDF', 0.03);
	near(spotOf(pdf[1], live.area), start, 'PDF 의 다른 장', 0.03);
	await page.setViewportSize({ width: 1280, height: 720 });
	for (const [name, file] of [['HTML', inline], ['ZIP', folder]] as const) {
		await page.goto(file.url);
		await ready(page);
		expect(differingPixels((await shown(page)).shot, live.shot), name).toBe(0);
	}
	// 안내한 대로 원본이 자르지 않은 채 들어 있다
	expect((await readFile(fileURLToPath(inline.url), 'utf8')).includes(TALL.toString('base64'))).toBe(true);
	const media = join(dirname(fileURLToPath(folder.url)), 'media');
	const packed = await Promise.all((await readdir(media)).map((name) => readFile(join(media, name))));
	expect(packed.some((bytes) => bytes.equals(TALL))).toBe(true);
});

test('이전 판의 그림은 화소까지 그대로이고, 16:9 와 16:10 이 저마다의 틀에서 같은 중심을 지킨다', async ({ controls }) => {
	const { image, caption } = large('old').props;
	const list = (canvas: DeckJson['canvas'], id: string): DeckJson => ({
		v: 1, id, title: '구도', canvas, theme: 'default', segments: [
			{ ...large('v1'), sceneVersion: 1, props: { image, caption } }, { ...large('v2'), sceneVersion: 2, props: { image, caption, fit: 'fill' } }, large('v3'),
			large('low', { centerY: 0.9 }), large('near', { zoom: 3, centerX: 0.3, centerY: 0.4 }), boxes('box', { zoom: 2, centerX: 0.1, centerY: 0.6 }),
			{ ...boxes('contain', { fit: 'whole' }) },
			{ ...boxes('old-box'), sceneVersion: 1, props: { boxes: [Object.fromEntries(Object.entries(box).filter(([key]) => !(key in plain) && key !== 'fit' && key !== 'group'))] } },
			// 폭을 따로 바꾼 그림은 그 폭의 틀로 셈한다
			{ ...large('narrow', { zoom: 2, centerX: 0.2, centerY: 0.5 }), adjust: [{ at: '/image', width: 500 }] }
		]
	});
	await controls.open(async (deck) => {
		await store(controls.repo.root, TALL);
		Object.assign(deck, { ...list({ w: 1280, h: 720 }, deck.id) });
	}, list({ w: 1280, h: 800 }, 'taller'));
	for (const [id, height] of [['demo', 720], ['taller', 800]] as const) {
		const tab = await controls.present(0, id);
		await tab.setViewportSize({ width: 1280, height });
		const shots = [];
		for (let at = 0; at < 9; at++) {
			await tab.evaluate((to) => window.__deck.seek(to), at);
			await tab.evaluate(() => window.__deck.ready());
			shots.push(await shown(tab));
		}
		expect(differingPixels(shots[0].shot, shots[2].shot), '판 1').toBe(0);
		expect(differingPixels(shots[1].shot, shots[2].shot), '판 2').toBe(0);
		expect(differingPixels(shots[6].shot, shots[7].shot), '자유 배치 판 1').toBe(0);
		const crops = [[3, 1, 0.5, 0.9], [4, 3, 0.3, 0.4], [5, 2, 0.1, 0.6], [8, 2, 0.2, 0.5]] as const;
		for (const [at, zoom, x, y] of crops) {
			const { area, spot } = shots[at];
			near(spot, wanted(area.width / area.height, 600 / 900, zoom, x, y), `${id} ${at}번`);
		}
		expect(shots[8].area.width).toBe(500);
		await tab.close();
	}
});

test('전체를 보이던 그림도 자르고 원래대로 돌린다. 끌기와 모서리, 취소와 Esc 를 지난다', async ({ page, controls }) => {
	const original = await controls.open(async (deck) => {
		await store(controls.repo.root, TALL);
		deck.segments = [large('one', { fit: 'whole' }), boxes('two', { fit: 'whole' })];
	});
	await select(page, 'one');
	await openCrop(page);
	await expect(dialog(page)).toContainText('적용하면 그림 맞춤이 ‘채우기’로 바뀝니다.');
	const window = frameOf(page);
	const before = await window.boundingBox();
	const whole = await dialog(page).locator('[data-crop-picture]').boundingBox();
	if (!before || !whole) throw new Error('자르기 창을 재지 못했다');
	await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
	await page.mouse.down();
	await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2 - 40, { steps: 4 });
	await page.mouse.up();
	const moved = await window.boundingBox();
	expect(Math.abs((moved?.y ?? 0) - (before.y - 40))).toBeLessThan(1);
	await page.mouse.move((moved?.x ?? 0) + 3, (moved?.y ?? 0) + 3);
	await page.mouse.down();
	await page.mouse.move((moved?.x ?? 0) + 3 + whole.width / 2, (moved?.y ?? 0) + 3, { steps: 4 });
	await page.mouse.up();
	const small = await window.boundingBox();
	expect(Math.abs((small?.width ?? 0) - whole.width / 2)).toBeLessThan(2);
	expect(Math.abs((small?.x ?? 0) + (small?.width ?? 0) - whole.x - whole.width)).toBeLessThan(1);
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await expect(cutter(page)).toBeFocused();
	await controls.unchanged();
	// 틀을 재느라 무대에 걸어 본 채우기가 남지 않는다
	await expect(stage(page).locator('.full-image')).toHaveClass(/whole/);

	await select(page, 'two');
	await openCrop(page);
	await frameOf(page).press('+');
	await controls.save('setProps', () => button(dialog(page), '적용').click(), async (_, deck) => {
		expect(deck.segments[0]).toEqual(original.segments[0]);
		expect(deck.segments[1].props.boxes).toMatchObject([{ fit: 'fill', zoom: 1.1, centerX: 0.5, centerY: 0.5 }]);
	});
	await openCrop(page);
	await button(dialog(page), '원래대로').click();
	await controls.save('setProps', () => button(dialog(page), '적용').click(), async (_, deck) => {
		expect(deck.segments).toEqual(original.segments);
	});
});

test('구도를 정한 자리에 비율이 다른 그림을 넣으면 먼저 보이고, 다른 장의 구도와 설명은 그대로다', async ({ page, controls }) => {
	const cropped = { zoom: 2, centerX: 0.3, centerY: 0.2 };
	const original = await controls.open(async (deck) => {
		await store(controls.repo.root, TALL);
		deck.segments = [boxes('one', cropped), boxes('two', { ...cropped, alt: '둘째 장의 설명' })];
	});
	const file = page.locator('[data-inspector] input[type="file"]');
	const pick = (buffer: Buffer) => file.setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer });
	await select(page, 'one');
	await pick(WIDE);
	await expect(dialog(page)).toContainText('바꿀 그림의 구도');
	await expect(frameOf(page)).toBeVisible();
	await button(dialog(page), '취소').click();
	await controls.unchanged();
	await pick(WIDE);
	await expect(frameOf(page)).toBeVisible();
	await button(dialog(page), '원래대로').click();
	await expect(dialog(page)).toContainText('그림 전체가 보입니다.');
	await button(dialog(page), '앞 그림의 구도').click();
	const words = dialog(page).getByRole('textbox', { name: '설명' });
	await expect(words).toHaveValue('처음 사진');
	await words.fill('가로로 긴 사진');
	await controls.roundTrip('setProps', () => button(dialog(page), '적용').click(), async (_, deck, changed) => {
		expect(deck.segments[1]).toEqual(original.segments[1]);
		expect(deck.segments[0].props.boxes).toMatchObject([changed
			? { src: ref(WIDE), alt: '가로로 긴 사진', fit: 'fill', zoom: 2, centerX: 0.3, centerY: 0.25 } : { ...box, ...cropped }]);
	});
	// 1% 도 다르지 않지만 같은 비율은 아니다
	await pick(photo(604, 900, 60));
	await expect(dialog(page)).toContainText('바꿀 그림의 구도');
	await button(dialog(page), '취소').click();
	await controls.unchanged();
	// 비율이 같으면 지금처럼 바로 바꾸고 구도와 설명을 둔다
	await controls.save('setProps', () => pick(OTHER), async (_, deck) => {
		expect(deck.segments[0].props.boxes).toEqual([{ ...box, ...cropped, src: ref(OTHER) }]);
	});
	await expect(dialog(page)).toHaveCount(0);
});

test('자유 배치에서 폭을 따로 바꾼 그림도 창에서 본 결과와 발표가 같은 부분이다', async ({ page, controls }) => {
	const crop = { zoom: 2, centerX: 0.3, centerY: 0.4 };
	// 폭은 상자의 칸으로도 화면의 자식 차례로도 적힌다. 돌린 상자는 돌리기 전의 폭으로 셈한다
	const field = { at: '/boxes/0', width: 200 }, child = { at: '1/1/1', tag: 'img', of: 1, width: 200 };
	await controls.open(async (deck) => {
		await store(controls.repo.root, TALL);
		deck.segments = [
			{ ...boxes('field', crop), adjust: [field] }, { ...boxes('child', crop), adjust: [child] }, boxes('plain', crop),
			{ ...boxes('turned', { ...crop, rotation: 90 }), adjust: [field] }
		];
	});
	const previews: Spot[] = [];
	for (const [id, width] of [['field', 200], ['child', 200], ['plain', 480], ['turned', 200]] as const) {
		await select(page, id);
		await openCrop(page);
		const result = await dialog(page).locator('[data-crop-result] img').screenshot();
		const size = PNG.sync.read(result);
		const spot = spotOf(result, { x: 0, y: 0, width: size.width, height: size.height });
		near(spot, wanted(width / box.height, 600 / 900, crop.zoom, crop.centerX, crop.centerY), id + ' 의 결과', 0.03);
		previews.push(spot);
		await button(dialog(page), '취소').click();
	}
	await controls.unchanged();
	const tab = await controls.present(0);
	for (const [at, preview] of previews.slice(0, 3).entries()) {
		await tab.evaluate((to) => window.__deck.seek(to), at);
		await tab.evaluate(() => window.__deck.ready());
		near((await shown(tab)).spot, preview, `${at}번 발표`, 0.03);
	}
});

test('폭이나 높이를 적지 않은 SVG 도 창과 발표, PDF, HTML 이 같은 부분을 보인다', async ({ page, controls }) => {
	const pictures = [bars(''), bars('width="600"'), bars('width="100%" height="100%"'), bars('width="600" height="900"')];
	const crop = { zoom: 2, centerX: 0.5, centerY: 0.25 };
	await controls.open(async (deck) => {
		await store(controls.repo.root, ...pictures);
		deck.segments = pictures.flatMap((bytes, i) => [large('full' + i, { ...crop, image: ref(bytes) }), boxes('box' + i, { ...crop, src: ref(bytes) })]);
	});
	const tab = await controls.present(0), work = dirname(controls.repo.root), out = join(work, 'bars.pdf');
	const lives: { bars: string; area: { x: number; y: number; width: number; height: number } }[] = [];
	for (let at = 0; at < 8; at++) {
		await tab.evaluate((to) => window.__deck.seek(to), at);
		await tab.evaluate(() => window.__deck.ready());
		const { shot, area } = await shown(tab);
		lives.push({ bars: barsIn(shot, area), area });
	}
	// 고유 크기를 적은 SVG 의 구도가 기준이다
	const [full, inBox] = [lives[6].bars, lives[7].bars];
	expect(new Set(full).size).toBeLessThan(4);
	expect(lives.map((live) => live.bars)).toEqual([0, 1, 2, 3].flatMap(() => [full, inBox]));
	for (const id of ['full0', 'box0', 'box1', 'full2']) {
		await select(page, id);
		await openCrop(page);
		const want = id.startsWith('full') ? full : inBox;
		expect(barsIn(await dialog(page).locator('[data-crop-result] img').screenshot()), id + ' 의 결과').toBe(want);
		await button(dialog(page), '취소').click();
	}
	const [, inline] = await Promise.all([
		promisify(execFile)(process.execPath, [join(HUB, 'build/pdf.js'), 'demo', '--content', controls.repo.root, '--out', out], { cwd: HUB }),
		bake(join(work, 'bars'), 'demo', 'inline', controls.repo.root)
	]);
	const pdf = await drawPdf(tab, new Uint8Array(await readFile(out)), 4 / 3);
	expect(pdf.map((shot, i) => barsIn(shot, lives[i].area))).toEqual(lives.map((live) => live.bars));
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto(inline.url);
	for (let at = 0; at < 2; at++) {
		await page.evaluate((to) => window.__deck.seek(to), at);
		await ready(page);
		const { shot, area } = await shown(page);
		expect(barsIn(shot, area), `HTML ${at}번`).toBe(lives[at].bars);
	}
});

test('그림을 바꾸며 설명을 늘려도 창에서 본 결과가 발표와 같고, 잇달아 고르면 나중 그림만 남는다', async ({ page, controls }) => {
	await controls.open(async (deck) => {
		await store(controls.repo.root, TALL);
		deck.segments = [large('one', { zoom: 2, centerX: 0.32, centerY: 0.25 })];
	});
	await select(page, 'one');
	// 먼저 고른 파일의 크기를 늦게 읽는다
	await page.evaluate(() => {
		const decode = HTMLImageElement.prototype.decode, gate = { open: () => {} };
		let held = false;
		HTMLImageElement.prototype.decode = async function () {
			if (!held && this.src.startsWith('blob:') && !this.isConnected) {
				held = true;
				await new Promise<void>((resolve) => { gate.open = resolve; });
				document.documentElement.dataset.released = '1';
			}
			return decode.call(this);
		};
		document.addEventListener('release', () => gate.open());
	});
	const file = page.locator('[data-inspector] input[type="file"]');
	const pick = (buffer: Buffer) => file.setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer });
	await pick(photo(480, 480, 30));
	await expect.poll(() => page.locator('[data-inspector]').getByText('파일 확인 중').count()).toBe(0);
	await pick(WIDE);
	const result = dialog(page).locator('[data-crop-result] img');
	await expect(result).toHaveJSProperty('naturalWidth', 1200);
	const short = await result.boundingBox();
	const words = dialog(page).getByRole('textbox', { name: '그림 설명' });
	await words.fill('설명 문장을 충분히 길게 늘립니다. '.repeat(18));
	await expect(button(dialog(page), '적용')).toBeDisabled();
	await page.evaluate(() => document.dispatchEvent(new Event('release')));
	await expect(page.locator('html')).toHaveAttribute('data-released', '1');
	await expect(button(dialog(page), '적용')).toBeEnabled({ timeout: 15_000 });
	await expect(result).toHaveJSProperty('naturalWidth', 1200);
	await expect(words).toHaveValue(/^설명 문장을/);
	const long = await result.boundingBox();
	if (!short || !long) throw new Error('결과를 재지 못했다');
	expect(long.width / long.height, '설명이 길어지면 틀이 낮아진다').toBeGreaterThan(short.width / short.height + 0.1);
	const shot = await result.screenshot(), size = PNG.sync.read(shot);
	const seen = spotOf(shot, { x: 0, y: 0, width: size.width, height: size.height });
	await controls.save('setProps', () => button(dialog(page), '적용').click(), async (_, deck) => {
		expect(deck.segments[0].props).toMatchObject({ image: ref(WIDE), zoom: 2 });
	});
	near((await shown(await controls.present(0))).spot, seen, '발표', 0.03);
});

test('구도가 있는 두 칸의 그림을 겹쳐 바꿔도 자르기 창은 하나고, 읽는 데 걸린 시간과 상관없이 나중에 고른 칸의 것이다', async ({ page, controls }) => {
	const side = { image: ref(TALL), fit: 'fill', ...plain, zoom: 2 };
	const props = { left: { kind: 'picture', ...side }, right: { kind: 'picture', ...side } };
	await controls.open(async (deck) => {
		await store(controls.repo.root, TALL);
		const scene = join(controls.repo.root, 'scenes/two-pictures');
		await mkdir(scene, { recursive: true });
		await writeFile(join(scene, 'scene.ts'), `import { defineScene, media, number, select, variant } from '@presentation-hub/scene-kit';

const picture = (label: string) => variant({ label, tag: 'kind', cases: { picture: {
	image: media({ label }), fit: select({ label: '맞춤', options: ['fill', 'whole'] }),
	zoom: number({ label: '배율', min: 1, max: 8 }), centerX: number({ label: '가로', min: 0, max: 1 }), centerY: number({ label: '세로', min: 0, max: 1 })
} } });
export default defineScene({ id: 'two-pictures', version: 1, name: '두 그림', kind: 'slide', props: { left: picture('왼쪽'), right: picture('오른쪽') } });
`);
		await writeFile(join(scene, 'preview.json'), JSON.stringify(props) + '\n');
		await writeFile(join(scene, 'Scene.svelte'), `<script lang="ts">
	import { mediaUrl, type SceneInput } from '@presentation-hub/scene-kit';
	let { props }: SceneInput = $props();
	const address = (side: unknown) => side && typeof side === 'object' && 'image' in side ? mediaUrl(String(side.image)) : '';
</script>

<div><img src={address(props.left)} alt="" data-object-from="/left/image" /><img src={address(props.right)} alt="" data-object-from="/right/image" /></div>

<style>
	div { display: flex; gap: 40px; padding: 60px; }
	img { width: 400px; height: 300px; object-fit: cover; }
</style>
`);
		deck.segments = [{ id: 'pair', scene: 'two-pictures', sceneVersion: 1, seed: 1, props, beats: [] }];
	});
	await expect(cutter(page)).toHaveCount(2);
	const first = photo(480, 480, 30), window = frameOf(page);
	for (const [slow, late] of [[0, 0], [0, 1200], [1200, 0]]) {
		await page.evaluate((files) => {
			for (const [at, input] of document.querySelectorAll<HTMLInputElement>('[data-inspector] input[type="file"]').entries()) {
				const file = new File([new Uint8Array(files[at].bytes)], 'photo.png', { type: 'image/png' }), read = file.arrayBuffer.bind(file);
				file.arrayBuffer = async () => { await new Promise((done) => setTimeout(done, files[at].wait)); return read(); };
				Object.defineProperty(input, 'files', { configurable: true, value: [file] });
				input.dispatchEvent(new Event('change', { bubbles: true }));
			}
		}, [{ bytes: [...first], wait: slow }, { bytes: [...WIDE], wait: late }]);
		await expect(page.locator('[data-inspector]').getByText('파일 확인 중')).toHaveCount(0);
		await page.waitForTimeout(1000);
		await expect(dialog(page)).toHaveCount(1);
		await expect(window).toBeVisible({ timeout: 15_000 });
		await expect(dialog(page).locator('[data-crop-result] img')).toHaveJSProperty('naturalWidth', 1200);
		await button(dialog(page), '취소').click();
		await expect(dialog(page)).toHaveCount(0);
	}
	// 읽는 동안 다른 칸의 창을 직접 열었으면 그 창이 남고, 늦게 읽힌 그림은 까닭을 남긴다
	await page.evaluate((bytes) => {
		const input = document.querySelector<HTMLInputElement>('[data-inspector] input[type="file"]');
		if (!input) throw new Error('그림 칸이 없다');
		const file = new File([new Uint8Array(bytes)], 'photo.png', { type: 'image/png' }), read = file.arrayBuffer.bind(file);
		file.arrayBuffer = async () => { await new Promise((done) => setTimeout(done, 1500)); return read(); };
		Object.defineProperty(input, 'files', { configurable: true, value: [file] });
		input.dispatchEvent(new Event('change', { bubbles: true }));
	}, [...first]);
	await cutter(page).nth(1).click();
	await expect(window).toBeVisible({ timeout: 15_000 });
	await expect(page.locator('[data-inspector]').getByText('이 그림은 넣지 않았습니다')).toHaveCount(1);
	await expect(dialog(page)).toHaveCount(1);
	await expect(dialog(page)).toContainText('그림 자르기');
	await button(dialog(page), '취소').click();
	await expect(dialog(page)).toHaveCount(0);
	await controls.unchanged();

	// 나중에 고른 칸의 창을 닫은 뒤에 앞 그림이 읽혀도 창이 다시 뜨지 않는다
	await hold(page);
	const file = page.locator('[data-inspector] input[type="file"]');
	await file.nth(0).setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: first });
	await held(page, 1);
	await cutter(page).nth(1).click();
	await expect(window).toBeVisible({ timeout: 15_000 });
	await button(dialog(page), '취소').click();
	await expect(dialog(page)).toHaveCount(0);
	await release(page);
	await expect(page.locator('[data-inspector]').getByText('이 그림은 넣지 않았습니다')).toHaveCount(1);
	await page.waitForTimeout(500);
	await expect(dialog(page)).toHaveCount(0);
	await controls.unchanged();

	// 무대에서 왼쪽, 속성에서 오른쪽을 바꾸고 둘 다 크기를 읽는 중이다. 왼쪽이 먼저 들어가도 오른쪽은 제 창을 연다
	await stage(page).locator('img').first().click({ force: true });
	await expect(page.locator('[data-editor-stage] [data-picked]')).toHaveCount(1);
	await hold(page);
	await paste(page, OTHER);
	await held(page, 1);
	await page.locator('[data-inspector] input[type="file"]').nth(1).setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: WIDE });
	await held(page, 2);
	await controls.save('setProps', () => release(page, 1), async (_, deck) => {
		expect(deck.segments[0].props).toEqual({ ...props, left: { ...props.left, image: ref(OTHER) } });
	});
	await release(page);
	await expect(window).toBeVisible({ timeout: 15_000 });
	await controls.save('setProps', () => button(dialog(page), '적용').click(), async (_, deck) => {
		expect(deck.segments[0].props).toMatchObject({ left: { image: ref(OTHER) }, right: { image: ref(WIDE), zoom: 2 } });
	});
});

test('그림의 크기를 읽는 동안 다른 일을 하면 다른 장과 버전을 바꾸지 않고 까닭을 알린다', async ({ page, controls }) => {
	const crop = { zoom: 2, centerX: 0.32, centerY: 0.25 };
	await controls.open(async (deck) => {
		await store(controls.repo.root, TALL);
		deck.segments = [{ ...large('one', crop), takes: [
			{ id: 'a', name: '쓰는 버전', use: true }, { ...large('b', { ...crop, caption: '다른 사진' }), name: '다른 버전' }
		] }, large('two', { caption: '둘째' })];
	});
	const other = page.locator('[data-takes] [data-take="b"]'), use = button(page, '이걸로 쓰기');
	const changed = '그사이 편집 내용이 바뀌어 그림을 넣지 않았습니다. 다시 넣으세요.';
	const after = async (doing: () => Promise<unknown>, reason: string) => {
		await select(page, 'one');
		await expect(cutter(page)).toBeEnabled();
		await hold(page);
		await paste(page, WIDE);
		await held(page, 1);
		await paste(page, OTHER);
		await held(page, 2);
		await doing();
		await release(page);
		await expect(page.getByRole('status').filter({ hasText: reason })).toBeVisible();
		await expect(dialog(page)).toHaveCount(0);
		await button(page, '안내 닫기').click();
	};
	await after(() => select(page, 'two'), changed);
	await after(async () => {
		await other.click();
		await expect(use).toBeVisible();
	}, '버전 미리보기를 끝낸 뒤 그림을 넣으세요.');
	await expect(use).toBeVisible();
	await page.locator('[data-takes] [data-take="a"]').click();
	await after(() => button(page, '직접 조작').click(), '직접 조작을 끝낸 뒤 그림을 넣으세요.');
	await button(page, '직접 조작 끝내기').click();
	await after(async () => {
		await openCrop(page);
		await button(dialog(page), '취소').click();
	}, '자르기 창에서 구도를 정하는 중이라 이 그림은 넣지 않았습니다. 다시 넣으세요.');
	await expect(button(page, '되돌리기')).toBeDisabled();
	await controls.unchanged();
	// 되돌린 뒤에 새 그림이 들어가면 「다시 실행」이 사라진다
	await openCrop(page);
	await frameOf(page).press('+');
	await controls.save('setProps', () => button(dialog(page), '적용').click(), async () => {});
	await after(() => controls.save('undo', () => button(page, '되돌리기').click(), async () => {}), changed);
	await expect(button(page, '다시 실행')).toBeEnabled();
	await controls.unchanged();
});

test.describe('휴대폰', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	test('크게 확대해 보이는 부분이 작아도 가운데를 끌면 옮기고, 모서리는 바깥에서 44px 로 잡힌다', async ({ page, controls }) => {
		await controls.open(async (deck) => {
			await store(controls.repo.root, TALL);
			deck.segments = [large('one', { zoom: 5, centerX: 0.4, centerY: 0.4 })];
		});
		await cutter(page).tap();
		const window = frameOf(page), times = dialog(page).locator('output');
		await expect(window).toBeVisible({ timeout: 15_000 });
		const input = await page.context().newCDPSession(page);
		const drag = async (x: number, y: number, dx: number, dy: number) => {
			for (const [type, by] of [['touchStart', 0], ['touchMove', 0.5], ['touchMove', 1], ['touchEnd', 0]] as const) {
				await input.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx * by, y: y + dy * by }] });
			}
		};
		const box = async () => {
			const found = await window.boundingBox();
			if (!found) throw new Error('보이는 부분이 없다');
			return found;
		};
		// 창이 커지며 열리는 동안에는 자리가 움직인다
		await window.tap({ trial: true });
		const before = await box();
		expect(before.height).toBeLessThan(20);
		await drag(before.x + before.width / 2, before.y + before.height / 2, 0, 35);
		const moved = await box();
		expect(Math.abs(moved.y - before.y - 35)).toBeLessThan(1);
		await expect(times).toHaveText('5배');
		const corner = dialog(page).locator('[data-crop-corner="1,1"]');
		const hit = await corner.boundingBox();
		expect(hit).toMatchObject({ width: 44, height: 44 });
		if (!hit) return;
		// 다른 것이 덮지 않아 잡는 자리의 네 끝이 모두 그 모서리다
		for (const [x, y] of [[1, 1], [43, 1], [1, 43], [43, 43]] as const) {
			expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('data-crop-corner'), [hit.x + x, hit.y + y])).toBe('1,1');
		}
		await drag(hit.x + 40, hit.y + 40, 30, 10);
		const grown = await box();
		expect(grown.width).toBeGreaterThan(moved.width + 20);
		expect(Math.abs(grown.x - moved.x)).toBeLessThan(1);
		await expect(times).not.toHaveText('5배');
		await button(dialog(page), '취소').tap();
		await controls.unchanged();
	});
});
