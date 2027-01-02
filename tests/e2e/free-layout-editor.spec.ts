/** 실제 편집기 덮개에서 입력하고 플레이어 그림, 저장 요청, 합성 Git과 발표 문서를 대조한다. */
import { createHash } from 'node:crypto';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test as base, webkit, type Locator, type Page, type TestInfo } from '@playwright/test';
import { repaintInPage } from '../../src/platform/capture-browser.server.ts';
import layout from '../fixtures/free-layout/B.json' with { type: 'json' };
import { bake, ready } from '../helpers/baked-deck.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { putDeck } from '../helpers/decks.ts';
import { startHub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { tabTo } from '../helpers/library-e2e.ts';
import { drawPdf, pixelDifference } from '../helpers/pdf.ts';
import { pixelChange, sampleRgb } from '../helpers/png.ts';

const id = 'overlap';
const file = `decks/${id}/deck.json`;
const back = {
	kind: 'shape', shape: 'rect', x: 280, y: 208, width: 480, height: 352, rotation: 0, group: 0, appear: 0,
	fill: '--color-text-primary', stroke: '--color-text-primary'
};
const front = {
	...back, x: 400, y: 304, width: 240, height: 128, rotation: 90,
	fill: '--color-accent', stroke: '--color-accent'
};
// 돌린 상자의 보이는 위끝이 뒤 상자의 위끝 208에 닿는다. 격자와 이웃이 같은 자리를 가리킨다.
const moved = { ...front, x: 464, y: 264 };
// 90도 회전한 오른쪽 아래 손잡이는 화면 왼쪽 아래다. 반대 모서리 (648, 208)은 고정한다.
const enlarged = { ...moved, x: 416, y: 280, width: 304, height: 160 };
// 원본 크기에서는 출력 전체의 RGBA를, 축소 시에는 자원과 배치·표시를 별도로 검증한다.
const native = { x: 158, y: 168, width: 964, height: 484 };
const scaled = { x: 816, y: 224, width: 400, height: 200 };
const marks = '[data-layout-serial], [data-layout-selection], [data-layout-handle], [data-layout-grid], [data-slot="free-layout-tools"]';

/** 공개 예제의 글·그림·영상을 유지한다. 맨 위 영상은 두 도형과 겹치지만 첫 자리에서는 감춰져 있다. */
function source(h: number, picture: typeof native, upper = front, behind = false) {
	const boxes = [
		layout.boxes[0],
		{ ...layout.boxes[3], ...picture },
		...(behind ? [upper, back] : [back, upper]),
		{ ...layout.boxes[7], x: 320, y: 240, width: 400, height: 224, appear: 1 }
	];
	return {
		v: 1, id, title: '규칙과 무늬', canvas: { w: 1280, h }, theme: 'default',
		segments: [{ id: 'patterns', scene: 'free-layout', sceneVersion: 3, seed: 7, props: { boxes }, beats: [{ at: 1, dur: 500 }] }]
	};
}

/** 저장할 때마다 실제로 검사하는 후보에는 이 덱 하나와 필요한 두 매체만 둔다. */
const test = base.extend<{ canvasHeight: number; picture: typeof native; editor: Awaited<ReturnType<typeof openEditor>> }>({
	canvasHeight: [720, { option: true }],
	picture: [native, { option: true }],
	editor: async ({ page, canvasHeight, picture }, use, info) => {
		const { dir, cleanup } = await tempDir('ph-layout-editor-');
		const root = join(dir, 'live');
		const git = gitIn(root);
		const close = [cleanup];
		try {
			const original = JSON.stringify(source(canvasHeight, picture), null, 2) + '\n';
			await putDeck(root, id, original);
			await writeFile(info.outputPath('original.json'), original);
			const files = ['package.json', 'pnpm-lock.yaml'];
			for (const box of [layout.boxes[3], layout.boxes[7]]) {
				if (!box.src) throw new Error('공개 예제의 매체가 없습니다.');
				const hash = box.src.slice('media:'.length);
				const path = hash.slice(0, 2) + '/' + hash;
				files.push('media/meta/' + path + '.json', 'media/objects/' + path);
			}
			for (const path of files) await cp(join(HUB, 'examples/content', path), join(root, path));
			await writeFile(join(root, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n');
			await git('init', '-q', '-b', 'main');
			await git('add', '-A');
			await git('commit', '-qm', '회전한 도형과 다음에 나타나는 영상');
			const hub = await startHub({ content: root, env: {
				HOME: dir, XDG_CONFIG_HOME: dir, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1',
				PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath())),
				HUB_AUTOSAVE_MS: '120000', pnpm_config_offline: 'true'
			} });
			close.unshift(hub.close, () => writeFile(info.outputPath('hub.log'), hub.output()));
			await use(await openEditor(page, hub.url, root, git, canvasHeight, picture));
		} finally {
			await cleanAll(close);
		}
	}
});

test.use({ viewport: { width: 1441, height: 960 } });
test.describe.configure({ timeout: 90_000 });

/** 클릭이나 임시 그리기가 저장 이력에 섞이면 다음 놓기의 요청 수와 연산 요약이 어긋난다. */
async function openEditor(page: Page, url: string, root: string, git: ReturnType<typeof gitIn>, h: number, picture: typeof native) {
	const requests: string[] = [];
	page.on('request', (request) => {
		if (request.method() === 'PUT' && request.url() === url + '/api/decks/' + id) {
			requests.push(request.headers()['x-deck-operations'] ?? '');
		}
	});
	const address = url + '/decks/' + id;
	const tools = page.getByRole('group', { name: '자유 배치', exact: true });
	const grid = tools.getByRole('button', { name: '격자 맞춤' });
	/** 무대에서 고른 상자의 번호. 고른 것이 없으면 null이다 */
	const picked = (index: number | null) => index === null ? expect(tools).not.toHaveAttribute('data-picked') :
		expect(tools).toHaveAttribute('data-picked', String(index));
	const cover = page.getByRole('application', { name: '편집 화면' });
	const stage = page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])');
	const undo = page.getByRole('button', { name: '되돌리기', exact: true });
	const redo = page.getByRole('button', { name: '다시 실행', exact: true });
	const status = page.locator('[data-save-status]');
	let head = await git('rev-parse', 'HEAD');
	await page.goto(address + '/edit');
	await expect(grid).toBeEnabled({ timeout: 30_000 });
	await expect(undo).toBeDisabled();
	await expect(stage.locator('[data-kind="video"]')).toHaveCount(1);
	await expect(stage.locator('[data-kind="video"]')).toBeHidden();
	await picked(null);

	/** 묶어서 보낸 연산도 한 건씩 대조하고 같은 파일이 디스크와 새 커밋에만 기록됐는지 본다. */
	async function saved(box: typeof front, operation = 'setProps', behind = false) {
		await expect.poll(() => requests.length).toBeGreaterThan(0);
		await expect(status).toHaveText('저장됨', { timeout: 30_000 });
		expect(requests.splice(0)).toEqual([operation]);
		expect(await git('rev-parse', 'HEAD^')).toBe(head);
		head = await git('rev-parse', 'HEAD');
		expect((await git('diff', '--name-only', 'HEAD^', 'HEAD')).trim()).toBe(file);
		const text = await readFile(join(root, file), 'utf8');
		expect(text).toBe(await git('show', 'HEAD:' + file));
		expect(JSON.parse(text)).toEqual(source(h, picture, box, behind));
		await expect(grid).toBeEnabled();
	}
	/** 놓기 전이나 취소 후에는 요청뿐 아니라 미전송 연산과 되돌릴 이력도 없어야 한다. */
	async function unchanged() {
		await expect(status).toHaveAttribute('data-pending', '0');
		await expect(undo).toBeDisabled();
		await expect(redo).toBeDisabled();
		expect(requests).toEqual([]);
		expect(await git('rev-parse', 'HEAD')).toBe(head);
	}
	return { address, root, tools, grid, picked, cover, stage, undo, redo, saved, unchanged };
}

/** 입력칸에 표시한 수가 아니라 플레이어가 실제 그린 논리 좌표를 읽는다. */
async function geometry(stage: Locator, expected: typeof front, index = 3) {
	const { x, y, width, height } = expected;
	const box = stage.locator(`[data-box="${index}"]`);
	await expect.poll(() => box.evaluate((element: HTMLElement) => [
		element.offsetLeft, element.offsetTop, element.offsetWidth, element.offsetHeight, element.style.transform
	]), { timeout: 30_000 }).toEqual([x, y, width, height, 'rotate(90deg)']);
}

/** 문서 전체를 기준으로 보이는 지점을 찾아 바깥 덮개에만 포인터를 보낸다. */
async function bounds(locator: Locator) {
	const value = await locator.boundingBox();
	if (!value) throw new Error('무대에서 해당 상자를 찾을 수 없습니다.');
	return value;
}

/** 회전한 상자를 끌 때 손잡이와 그림이 서로 다른 프레임을 보이는지 기록한다. 거리는 CSS px다. */
async function sampleDrag(stage: Locator) {
	return stage.evaluateHandle((root) => {
		const frames: { at: number; box: string | null; selection: string | null; gap: (number | null)[] }[] = [];
		let next = requestAnimationFrame(record);
		function record(at: number) {
			const box = root.querySelector('[data-box="3"]');
			const selection = root.querySelector('[data-layout-selection="3"]');
			if (box && selection) {
				const { left, top, right, bottom } = box.getBoundingClientRect();
				const corners = { nw: [right, top], ne: [right, bottom], se: [left, bottom], sw: [left, top] };
				const gap = Object.entries(corners).map(([name, [x, y]]) => {
					const handle = selection.querySelector(`[data-layout-handle="${name}"]`);
					if (!handle) return null;
					const r = handle.getBoundingClientRect();
					return Math.hypot(x - r.left - r.width / 2, y - r.top - r.height / 2);
				});
				frames.push({ at, box: box.getAttribute('data-layout-serial'), selection: selection.getAttribute('data-layout-serial'), gap });
			}
			next = requestAnimationFrame(record);
		}
		return () => {
			cancelAnimationFrame(next);
			return frames;
		};
	});
}

/** 시작과 끝을 같은 화면 픽셀 격자에 두고 중간 이동도 실제로 여러 번 발생시킨다. */
async function drag(page: Page, stage: Locator, target: Locator, dx: number, dy: number, record?: string) {
	const scale = (await bounds(stage)).width / 1280;
	const rect = await bounds(target);
	const x = Math.round(rect.x + rect.width / 2);
	const y = Math.round(rect.y + rect.height / 2);
	await page.mouse.move(x, y);
	await page.mouse.down();
	const trace = record ? await sampleDrag(stage) : null;
	try {
		await page.mouse.move(x + Math.round(dx * scale), y + Math.round(dy * scale), { steps: 18 });
	} finally {
		if (trace) {
			const frames = await trace.evaluate((finish) => finish());
			await trace.dispose();
			await writeFile(test.info().outputPath(record + '.json'), JSON.stringify({ scale, frames }, null, 2));
		}
	}
}

/** 선택 윤곽과 상자의 실제 면적, 회전한 네 모서리의 손잡이를 확인한다. */
async function selection(stage: Locator, index = 3) {
	const outline = stage.locator(`[data-layout-selection="${index}"]`);
	await expect(outline).toBeVisible();
	const box = stage.locator(`[data-box="${index}"]`);
	await expect(outline.locator('[data-layout-handle]')).toHaveCount(4);
	expect(await bounds(outline)).toEqual(await bounds(box));
}

for (const h of [720, 800]) test.describe(`1280×${h}`, () => {
	test.use({ canvasHeight: h });
	test('겹친 회전 상자를 옮기고 폭을 바꿔 확대한 뒤 순서를 저장하면 발표 그림까지 바뀐다', async ({ page, editor, context, browserName }, info) => {
		test.setTimeout(180_000);
		const { stage, tools, picked, cover, undo, redo, saved, unchanged } = editor;
		const box = stage.locator('[data-box="3"]');
		await tools.getByRole('button', { name: '격자 맞춤' }).click();
		await expect(stage.locator('[data-layout-grid]')).toBeVisible();
		await drag(page, stage, box, 66, -39, 'move');
		await expect(cover).toBeFocused();
		await picked(3);
		await geometry(stage, moved);
		await selection(stage);
		await unchanged();
		await page.mouse.up();
		await saved(moved);
		await undo.click();
		await saved(front, 'undo');
		await expect(undo).toBeDisabled();
		await geometry(stage, front);
		await redo.click();
		await saved(moved, 'redo');
		await geometry(stage, moved);

		const width = (await bounds(stage)).width;
		await page.getByRole('button', { name: '내용 접기' }).click();
		await expect.poll(async () => (await bounds(stage)).width).toBeGreaterThan(width);
		await selection(stage);
		const fixed = stage.locator('[data-layout-handle="nw"]');
		const before = await bounds(fixed);
		await drag(page, stage, stage.locator('[data-layout-handle="se"]'), -32, 64, 'resize');
		await geometry(stage, enlarged);
		await selection(stage);
		expect(await bounds(fixed)).toEqual(before);
		await page.mouse.up();
		await saved(enlarged);
		await geometry(stage, enlarged);
		await tools.getByRole('button', { name: '뒤로 보내기' }).click();
		await saved(enlarged, 'setProps', true);
		await geometry(stage, enlarged, 2);
		await selection(stage, 2);
		await cover.click();
		await picked(3);
		// 덮인 상자도 키보드로 고른다
		await page.keyboard.press('Enter');
		await picked(2);
		await selection(stage, 2);
		await tools.getByRole('button', { name: '앞으로 가져오기' }).click();
		await saved(enlarged);
		await selection(stage);
		await expect(stage.locator('[data-layout-grid]')).toBeVisible();
		await page.screenshot({ path: info.outputPath('editor.png') });

		const output = await context.newPage();
		await output.goto(editor.address + '/edit');
		await geometry(output.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])'), enlarged);
		await expect(output.locator('[data-slot="free-layout-tools"]')).not.toHaveAttribute('data-picked');
		await expect(output.frameLocator('[data-editor-stage] iframe').locator(marks)).toHaveCount(0);
		await outputs(output, editor, h, browserName, info);
	});
});

/** 저장한 덱과 대조하며 각 문서의 첫 정지 자리를 다시 그린다. */
async function outputReader(page: Page, root: string, h: number, info: TestInfo) {
	await page.setViewportSize({ width: 1280, height: h });
	const saved = await readFile(join(root, file), 'utf8');
	await writeFile(info.outputPath('saved.json'), saved);
	/** 장면이 준비된 뒤 편집 전용 표식을 검사하고 저장한 그림 자체를 보관한다. */
	return async function render(name: string, url: string) {
		await page.goto(url);
		await ready(page);
		await page.evaluate(() => window.__deck.seek(0));
		await ready(page);
		await expect(page.locator(marks)).toHaveCount(0);
		await expect(page.locator('[data-media-unread]')).toHaveCount(0);
		const baked = url.startsWith('file:');
		const boot = JSON.parse(await page.locator(baked ? '#ph-data' : '#ph-boot').textContent() ?? '');
		expect(baked ? boot.data.deck : boot.deck).toEqual(JSON.parse(saved));
		const before = await page.screenshot({ path: info.outputPath(name + '-before.png') });
		await page.evaluate(repaintInPage);
		const after = await page.screenshot({ path: info.outputPath(name + '.png') });
		const change = pixelChange(before, after);
		expect.soft(change.pixels, name).toBeLessThanOrEqual(128);
		expect.soft(change.channel, name).toBeLessThanOrEqual(4);
		return after;
	};
}

function expectLayers(present: Buffer) {
	// 이동 전만, 확대 후만, 두 상자 모두 차지하는 세 곳의 실제 채움 색을 구별한다.
	expect(sampleRgb(present, { x: 464, y: 320, w: 12, h: 12 })).toEqual([24, 24, 27]);
	expect(sampleRgb(present, { x: 496, y: 496, w: 12, h: 12 })).toEqual([0, 114, 178]);
	expect(sampleRgb(present, { x: 544, y: 340, w: 12, h: 12 })).toEqual([0, 114, 178]);
}

/** 편집기에 그리드와 손잡이를 켜 둔 채 별도 발표·캡처와 실제 내보내기 결과를 대조한다. */
async function outputs(page: Page, editor: Awaited<ReturnType<typeof openEditor>>, h: number, engine: string, info: TestInfo) {
	const render = await outputReader(page, editor.root, h, info);
	const present = await render('present', editor.address + '/present');
	expectLayers(present);
	const capture = await render('capture', editor.address + '/capture');
	expect.soft(pixelChange(present, capture), '발표와 캡처').toEqual({ pixels: 0, channel: 0 });
	if (h === 800) return;

	const dir = dirname(editor.root);
	for (const mode of ['inline', 'folder'] as const) {
		const baked = await bake(dir, id, mode, editor.root);
		const player = await render(mode, baked.url);
		expect.soft(pixelChange(present, player), mode).toEqual({ pixels: 0, channel: 0 });
		// 해시만 바꾸면 이미 열린 발표 문서가 그대로 남으므로 파일을 새로 연다.
		await page.goto('about:blank');
		const still = await render(mode + '-capture', baked.url + '#capture');
		expect.soft(pixelChange(capture, still), mode + ' capture').toEqual({ pixels: 0, channel: 0 });
	}
	const pdf = info.outputPath('saved.pdf');
	const result = await run(process.execPath, ['build/pdf.js', id, '--content', editor.root, '--out', pdf, '--engine', engine], HUB);
	expect(result.code, result.output).toBe(0);
	const pages = await drawPdf(page, await readFile(pdf), 4 / 3);
	expect(pages).toHaveLength(2);
	await writeFile(info.outputPath('printed.png'), pages[0]);
	const diff = pixelDifference(pages[0], capture, 48, 96);
	await writeFile(info.outputPath('pdf-diff.json'), JSON.stringify(diff));
	expect(diff.luma).toBeLessThanOrEqual(0.001);
	expect(diff.color).toBeLessThanOrEqual(0.001);
	expect(diff.area).toBeLessThanOrEqual(16);
	expect(diff.shift).toBeLessThanOrEqual(3);
}

test('끌던 중 Escape, 초점 이탈, 폭 변경은 그림만 되돌리고 이력과 저장을 만들지 않는다', async ({ page, editor }) => {
	const { stage, cover, grid, picked, unchanged } = editor;
	await grid.click();
	await expect(stage.locator('[data-layout-grid]')).toBeVisible();
	const box = stage.locator('[data-box="3"]');
	for (const reason of ['Escape', 'Tab', 'resize']) {
		await drag(page, stage, box, 64, -40);
		await geometry(stage, moved);
		await selection(stage);
		await expect(cover).toBeFocused();
		if (reason === 'resize') {
			const width = (await bounds(stage)).width;
			await page.setViewportSize({ width: 1123, height: 900 });
			await expect.poll(async () => (await bounds(stage)).width).toBeLessThan(width);
		} else if (reason === 'Tab') {
			await tabTo(page, grid, 2);
		} else {
			await page.keyboard.press('Escape');
			await expect(cover).toBeFocused();
		}
		await geometry(stage, front);
		await page.mouse.up();
		await picked(null);
		await expect(stage.locator('[data-layout-selection], [data-layout-handle]')).toHaveCount(0);
		await unchanged();
	}
	// 다음 입력이 실제로 저장될 때까지 감시하므로 늦은 놓기도 잡는다.
	await drag(page, stage, box, 64, -40);
	await page.mouse.up();
	await editor.saved(moved);
});

test('키보드로만 선택·이동·크기 변경·되돌리기가 되고 숫자 입력에서 Escape는 해당 칸만 취소한다', async ({ page, editor }) => {
	const { stage, cover, picked, saved, unchanged } = editor;
	await tabTo(page, cover);
	await page.keyboard.press('Enter');
	await selection(stage);
	await picked(3);
	await unchanged();
	const right = { ...front, x: 401 };
	const up = { ...right, y: 294 };
	const wider = { ...up, width: 250 };
	for (const [key, box, op] of [
		['ArrowRight', right, 'setProps'], ['Shift+ArrowUp', up, 'setProps'],
		['Alt+Shift+ArrowRight', wider, 'setProps'], ['ControlOrMeta+z', up, 'undo']
	] as const) {
		await page.keyboard.press(key);
		await geometry(stage, box);
		await saved(box, op);
		await expect(cover).toBeFocused();
	}
	const input = page.locator('[data-field-group="list"]').getByLabel('폭', { exact: true });
	await input.focus();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('350');
	await expect(input).toHaveValue('350');
	await page.keyboard.press('Escape');
	await expect(input).toHaveValue('240');
	await expect(input).toBeFocused();
	await selection(stage);
	await cover.focus();
	await page.keyboard.press('Escape');
	await expect(stage.locator('[data-layout-selection], [data-layout-handle]')).toHaveCount(0);
	await picked(null);
	await expect(cover).toBeFocused();
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await saved(wider, 'redo');
	await geometry(stage, wider);
});

test('무대에서 지우기 키는 고른 상자만 지우고 되돌릴 수 있으며 구간은 지우지 않는다', async ({ page, editor }) => {
	const { root, stage, cover, picked, undo } = editor;
	const status = page.locator('[data-save-status]');
	const boxes = async () => JSON.parse(await readFile(join(root, file), 'utf8')).segments.map((row: { props: { boxes: unknown[] } }) => row.props.boxes.length);
	await tabTo(page, cover);
	await page.keyboard.press('Delete');
	await editor.unchanged();
	await page.keyboard.press('Enter');
	await selection(stage);
	await page.keyboard.press('Delete');
	await picked(null);
	await expect(stage.locator('[data-box]')).toHaveCount(4);
	await expect(cover).toBeFocused();
	await page.keyboard.press('Backspace');
	await expect(page.locator('[data-segment-id]')).toHaveCount(1);
	await expect.poll(boxes, { timeout: 30_000 }).toEqual([4]);
	await expect(status).toHaveText('저장됨', { timeout: 30_000 });
	await undo.click();
	await geometry(stage, front);
	await expect.poll(boxes, { timeout: 30_000 }).toEqual([5]);
	await expect(undo).toBeDisabled();
});

test('무대와 속성의 상자 목록은 같은 상자를 고르고 속성은 그 상자만 바꾼다', async ({ page, editor }) => {
	const { stage, cover, picked, saved, unchanged } = editor;
	const list = page.locator('[data-field-group="list"]');
	const order = list.getByLabel('상자 순서');
	const angle = list.getByLabel('회전각');
	/** 목록에는 지금 자리에 아직 나타나지 않은 상자도 있다. */
	async function pick(index: number) {
		await order.click();
		await page.getByRole('listbox').getByRole('option', { name: new RegExp(`^${index + 1}\\.`) }).click();
		await expect(order).toHaveText(new RegExp(`^${index + 1}\\.`));
	}
	await expect(order).toHaveText(/^1\./);
	await tabTo(page, cover);
	await page.keyboard.press('Enter');
	await selection(stage);
	await expect(order).toHaveText(/^4\./);
	await expect(angle).toHaveValue('90');

	await pick(2);
	await picked(2);
	await selection(stage, 2);
	await expect(stage.locator('[data-layout-selection]')).toHaveCount(1);
	await expect(angle).toHaveValue('0');

	// 뒤에 나타날 영상은 속성에서만 고른다. 무대에는 앞서 고른 상자의 윤곽을 남기지 않는다.
	await pick(4);
	await picked(null);
	await expect(stage.locator('[data-layout-selection]')).toHaveCount(0);
	await expect(order).toHaveText(/^5\./);

	await cover.focus();
	await page.keyboard.press('Enter');
	await expect(order).toHaveText(/^4\./);
	await expect(angle).toHaveValue('90');
	await unchanged();
	await list.getByLabel('가로 위치').fill('464');
	await page.keyboard.press('Enter');
	const right = { ...front, x: 464 };
	await geometry(stage, right);
	await saved(right);
	await picked(3);
	await selection(stage);
	await expect(order).toHaveText(/^4\./);

	// 맨 끝 상자를 지우면 남은 끝 상자로 넘어가고 무대도 그 상자를 고른다.
	await pick(4);
	await list.getByRole('button', { name: '삭제' }).click();
	await expect(order).toHaveText(/^4\./);
	await picked(3);
	await selection(stage);

	// 새 상자는 고른 상자에서 조금 비켜 놓이고 곧바로 골라진다. 보기의 첫 상자와 겹쳐 묻히지 않는다.
	async function add(kind: string) {
		await list.getByRole('button', { name: '추가', exact: true }).click();
		await page.getByRole('menuitem', { name: kind, exact: true }).click();
	}
	async function sized(...values: [number, number, number, number]) {
		for (const [at, label] of ['가로 위치', '세로 위치', '폭', '높이'].entries()) {
			await expect(list.getByLabel(label, { exact: true })).toHaveValue(String(values[at]));
		}
	}
	await add('글');
	await expect(order).toHaveText('5. 글');
	await picked(4);
	await selection(stage, 4);
	await expect(stage.locator('[data-box="4"]')).toHaveText('글');
	await sized(right.x + 24, right.y + 24, 480, 80);
	// 글 칸이 모두 골라진 채라 그대로 적으면 바뀐다
	const text = list.getByLabel('글', { exact: true });
	await expect(text).toBeFocused();
	await page.keyboard.type('더한 글');
	await expect(text).toHaveValue('더한 글');
	await page.keyboard.press('Escape');
	await expect(order).toHaveText('5. 더한 글');

	await add('도형');
	await expect(order).toHaveText('6. 도형');
	await sized(right.x + 48, right.y + 48, 320, 180);
	await expect(list.getByRole('button', { name: '추가', exact: true })).toBeFocused();

	// 그림은 매체를 고르기 전에는 상자도 저장도 없다. 그만두면 「추가」로 돌아온다
	await add('그림');
	await expect(list.getByRole('button', { name: /^그림 추가/ })).toBeFocused();
	await expect(order).toHaveText('6. 도형');
	await expect(stage.locator('[data-box="6"]')).toHaveCount(0);
	await list.getByRole('button', { name: '취소', exact: true }).click();
	await expect(list.getByRole('button', { name: '추가', exact: true })).toBeFocused();
	await expect(order).toHaveText('6. 도형');
});

/** 실제로 선택된 매체를 읽는다. 압축을 푼 ZIP의 옆 파일은 문서의 fetch로 읽을 수 없다. */
async function mediaRef(locator: Locator) {
	const src = await locator.evaluate((element: HTMLImageElement | HTMLVideoElement) => element.currentSrc);
	const url = new URL(src);
	const hash = url.protocol === 'file:'
		? createHash('sha256').update(await readFile(url)).digest('hex')
		: await locator.evaluate(async (element: HTMLImageElement | HTMLVideoElement) => {
			const bytes = await (await fetch(element.currentSrc)).arrayBuffer();
			const digest = await crypto.subtle.digest('SHA-256', bytes);
			return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
		});
	return { protocol: url.protocol, ref: 'media:' + hash };
}

test.describe('400×200 축소 그림', () => {
	test.use({ picture: scaled });
	test('같은 정지 자리에서 매체와 실제 그림 위치·크기·겹침 순서가 발표와 내보내기에 남는다', async ({ page, editor, context }, info) => {
		const { stage, tools, saved, root, address } = editor;
		await tools.getByRole('button', { name: '격자 맞춤' }).click();
		await drag(page, stage, stage.locator('[data-box="3"]'), 64, -40);
		await page.mouse.up();
		await saved(moved);
		await selection(stage);
		await drag(page, stage, stage.locator('[data-layout-handle="se"]'), -32, 64);
		await page.mouse.up();
		await saved(enlarged);
		await selection(stage);

		const output = await context.newPage();
		const render = await outputReader(output, root, 720, info);
		async function check(name: string, url: string) {
			const png = await render(name, url);
			const scene = output.locator('.ph-stage:not([inert])');
			const image = scene.locator('[data-box="1"] img');
			const clip = scene.locator('video');
			await expect(image).toBeVisible();
			await expect(clip).toBeHidden();
			const actual = {
				stops: await output.evaluate(() => window.__deck.stops()),
				video: await clip.evaluate((v: HTMLVideoElement) => ({ time: v.currentTime, paused: v.paused, seeking: v.seeking })),
				image: await image.evaluate((img: HTMLImageElement) => ({
					complete: img.complete, width: img.naturalWidth, height: img.naturalHeight,
					fit: getComputedStyle(img).objectFit, opacity: getComputedStyle(img).opacity
				})),
				imageSource: await mediaRef(image), videoSource: await mediaRef(clip),
				picture: await bounds(image),
				back: await bounds(scene.locator('[data-box="2"]')),
				front: await bounds(scene.locator('[data-box="3"]'))
			};
			await writeFile(info.outputPath(name + '.json'), JSON.stringify(actual, null, 2));
			expect(actual, name).toMatchObject({
				stops: 2, video: { time: 0, paused: true, seeking: false },
				image: { complete: true, width: 964, height: 484, fit: 'contain', opacity: '1' },
				imageSource: { ref: layout.boxes[3].src }, videoSource: { ref: layout.boxes[7].src },
				picture: scaled,
				back: { x: 280, y: 208, width: 480, height: 352 },
				front: { x: 488, y: 208, width: 160, height: 304 }
			});
			expectLayers(png);
			// 같은 원본을 읽고도 화면에서 가려진 그림을 잡기 위해 무늬와 빈 곳을 구분한다.
			const empty = sampleRgb(png, { x: 828, y: 232, w: 12, h: 12 });
			expect(empty).toEqual([244, 244, 245]);
			expect(sampleRgb(png, { x: 978, y: 322, w: 12, h: 12 })).not.toEqual(empty);
		}
		await check('present', address + '/present');
		await check('capture', address + '/capture');
		for (const mode of ['inline', 'folder'] as const) {
			const baked = await bake(dirname(root), id, mode, root);
			await check(mode, baked.url);
			await output.goto('about:blank');
			await check(mode + '-capture', baked.url + '#capture');
		}
	});
});

test('⌘X와 ⌘D는 고른 상자의 일이고, 고른 상자가 없거나 시간축에 초점이 있으면 구간을 대신 잘라 내거나 복제하지 않는다', async ({ page, editor }) => {
	const { stage, cover, picked, undo, unchanged } = editor;
	const rows = page.locator('[data-segment-id]');
	const boxes = stage.locator('[data-box]');
	const keys = async () => {
		for (const key of ['ControlOrMeta+x', 'ControlOrMeta+d']) {
			await page.keyboard.press(key);
			await expect(rows).toHaveCount(1);
			await unchanged();
		}
	};
	/** 고른 맨 위의 상자를 복제하고 잘라낸다. 구간은 그대로다 */
	const boxed = async () => {
		await page.keyboard.press('ControlOrMeta+d');
		await expect(boxes).toHaveCount(6);
		await picked(4);
		await undo.click();
		await expect(boxes).toHaveCount(5);
	};
	await tabTo(page, cover);
	await keys();
	await page.keyboard.press('Enter');
	await selection(stage);
	await expect(boxes).toHaveCount(5);
	await boxed();
	await cover.focus();
	await expect(page.getByRole('button', { name: '격자 맞춤' })).toBeEnabled();
	await page.keyboard.press('Escape');
	await picked(null);
	await page.keyboard.press('Enter');
	await picked(3);
	// 도구 단추를 누른 뒤에도 상자를 고른 채다
	await page.getByRole('button', { name: '격자 맞춤' }).click();
	await boxed();
	await cover.focus();
	await page.keyboard.press('Escape');
	await picked(null);
	for (const place of [page.locator('[data-beat="1"]'), page.getByRole('slider', { name: '진행도' })]) {
		await place.focus();
		for (const key of ['ControlOrMeta+x', 'ControlOrMeta+d']) {
			await page.keyboard.press(key);
			await expect(rows).toHaveCount(1);
			await expect(boxes).toHaveCount(5);
		}
	}
	// 목록의 줄에서는 구간을 복제하고 잘라 낸다
	await rows.click();
	await expect(rows).toBeFocused();
	await page.keyboard.press('ControlOrMeta+d');
	await expect(rows).toHaveCount(2);
	await undo.click();
	await expect(rows).toHaveCount(1);
	await rows.focus();
	await page.keyboard.press('ControlOrMeta+x');
	await expect(rows).toHaveCount(0);
	await undo.click();
	await expect(rows).toHaveCount(1);
});
