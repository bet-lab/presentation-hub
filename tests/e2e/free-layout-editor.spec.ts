/** 실제 편집기 덮개에서 입력하고 플레이어 그림, 저장 요청, 합성 Git과 발표 문서를 대조한다. */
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
	kind: 'shape', shape: 'rect', x: 280, y: 208, width: 480, height: 352, rotation: 0, appear: 0,
	fill: '--color-text-primary', stroke: '--color-text-primary'
};
const front = {
	...back, x: 400, y: 304, width: 240, height: 128, rotation: 90,
	fill: '--color-accent', stroke: '--color-accent'
};
const moved = { ...front, x: 464, y: 272 };
// 90도 회전한 오른쪽 아래 손잡이는 화면 왼쪽 아래다. 반대 모서리 (648, 216)는 고정한다.
const enlarged = { ...moved, x: 416, y: 288, width: 304, height: 160 };
const marks = '[data-layout-serial], [data-layout-selection], [data-layout-handle], [data-layout-grid], [data-slot="free-layout-tools"]';

/** 공개 예제의 글·그림·영상을 유지한다. 맨 위 영상은 두 도형과 겹치지만 첫 자리에서는 감춰져 있다. */
function source(h: number, upper = front, behind = false) {
	const boxes = [
		layout.boxes[0],
		// 원본 크기로 깔아 두면 브라우저의 그림 축소 방식에 기대지 않고 화면 전체를 대조할 수 있다.
		{ ...layout.boxes[3], x: 158, y: 168, width: 964, height: 484 },
		...(behind ? [upper, back] : [back, upper]),
		{ ...layout.boxes[7], x: 320, y: 240, width: 400, height: 224, appear: 1 }
	];
	return {
		v: 1, id, title: '규칙과 무늬', canvas: { w: 1280, h }, theme: 'default',
		segments: [{ id: 'patterns', scene: 'free-layout', sceneVersion: 1, seed: 7, props: { boxes }, beats: [{ at: 1, dur: 500 }] }]
	};
}

/** 저장할 때마다 실제로 검사하는 후보에는 이 덱 하나와 필요한 두 매체만 둔다. */
const test = base.extend<{ canvasHeight: number; editor: Awaited<ReturnType<typeof openEditor>> }>({
	canvasHeight: [720, { option: true }],
	editor: async ({ page, canvasHeight }, use, info) => {
		const { dir, cleanup } = await tempDir('ph-layout-editor-');
		const root = join(dir, 'live');
		const git = gitIn(root);
		const close = [cleanup];
		try {
			const original = JSON.stringify(source(canvasHeight), null, 2) + '\n';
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
			await use(await openEditor(page, hub.url, root, git, canvasHeight));
		} finally {
			await cleanAll(close);
		}
	}
});

test.use({ viewport: { width: 1441, height: 960 } });
test.describe.configure({ timeout: 90_000 });

/** 클릭이나 임시 그리기가 저장 이력에 섞이면 다음 놓기의 요청 수와 연산 요약이 어긋난다. */
async function openEditor(page: Page, url: string, root: string, git: ReturnType<typeof gitIn>, h: number) {
	const requests: string[] = [];
	page.on('request', (request) => {
		if (request.method() === 'PUT' && request.url() === url + '/api/decks/' + id) {
			requests.push(request.headers()['x-deck-operations'] ?? '');
		}
	});
	const address = url + '/decks/' + id;
	const tools = page.getByRole('group', { name: '자유 배치', exact: true });
	const select = tools.getByRole('combobox', { name: '상자 선택' });
	const cover = page.getByRole('application', { name: '편집 무대' });
	const stage = page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])');
	const undo = page.getByRole('button', { name: '되돌리기', exact: true });
	const redo = page.getByRole('button', { name: '다시 실행', exact: true });
	const status = page.locator('[data-save-status]');
	let head = await git('rev-parse', 'HEAD');
	await page.goto(address + '/edit');
	await expect(select).toBeEnabled({ timeout: 30_000 });
	await expect(undo).toBeDisabled();
	await expect(stage.locator('[data-kind="video"]')).toHaveCount(1);
	await expect(stage.locator('[data-kind="video"]')).toBeHidden();
	await expect(select.locator('option')).toHaveCount(5);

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
		expect(JSON.parse(text)).toEqual(source(h, box, behind));
		await expect(select).toBeEnabled();
	}
	/** 놓기 전이나 취소 후에는 요청뿐 아니라 미전송 연산과 되돌릴 이력도 없어야 한다. */
	async function unchanged() {
		await expect(status).toHaveAttribute('data-pending', '0');
		await expect(undo).toBeDisabled();
		await expect(redo).toBeDisabled();
		expect(requests).toEqual([]);
		expect(await git('rev-parse', 'HEAD')).toBe(head);
	}
	return { address, root, tools, select, cover, stage, undo, redo, saved, unchanged };
}

/** 입력칸에 표시한 수가 아니라 플레이어가 실제 그린 논리 좌표를 읽는다. */
async function geometry(stage: Locator, expected: typeof front, index = 3) {
	const { x, y, width, height } = expected;
	const box = stage.locator(`[data-box="${index}"]`);
	await expect.poll(() => box.evaluate((element: HTMLElement) => [
		element.offsetLeft, element.offsetTop, element.offsetWidth, element.offsetHeight, element.style.transform
	])).toEqual([x, y, width, height, 'rotate(90deg)']);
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
		test.setTimeout(120_000);
		const { stage, tools, select, cover, undo, redo, saved, unchanged } = editor;
		const box = stage.locator('[data-box="3"]');
		await tools.getByRole('button', { name: '격자 맞춤' }).click();
		await expect(stage.locator('[data-layout-grid]')).toBeVisible();
		await drag(page, stage, box, 66, -31, 'move');
		await expect(cover).toBeFocused();
		await expect(select).toHaveValue('3');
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
		await expect(select).toHaveValue('3');
		await select.selectOption('2');
		await selection(stage, 2);
		await tools.getByRole('button', { name: '앞으로 가져오기' }).click();
		await saved(enlarged);
		await selection(stage);
		await expect(stage.locator('[data-layout-grid]')).toBeVisible();
		await page.screenshot({ path: info.outputPath('editor.png') });

		const output = await context.newPage();
		await output.goto(editor.address + '/edit');
		await geometry(output.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert])'), enlarged);
		await expect(output.getByRole('combobox', { name: '상자 선택' })).toHaveValue('');
		await expect(output.frameLocator('[data-editor-stage] iframe').locator(marks)).toHaveCount(0);
		await outputs(output, editor, h, browserName, info);
	});
});

/** 편집기에 그리드와 손잡이를 켜 둔 채 별도 발표·캡처와 실제 내보내기 결과를 대조한다. */
async function outputs(page: Page, editor: Awaited<ReturnType<typeof openEditor>>, h: number, engine: string, info: TestInfo) {
	await page.setViewportSize({ width: 1280, height: h });
	const saved = await readFile(join(editor.root, file), 'utf8');
	await writeFile(info.outputPath('saved.json'), saved);
	/** 장면이 준비된 뒤 편집 전용 표식을 검사하고 저장한 그림 자체를 보관한다. */
	async function render(name: string, url: string) {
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
	}
	const present = await render('present', editor.address + '/present');
	// 이동 전만, 확대 후만, 두 상자 모두 차지하는 세 곳의 실제 채움 색을 구별한다.
	expect(sampleRgb(present, { x: 464, y: 320, w: 12, h: 12 })).toEqual([24, 24, 27]);
	expect(sampleRgb(present, { x: 496, y: 496, w: 12, h: 12 })).toEqual([0, 114, 178]);
	expect(sampleRgb(present, { x: 544, y: 340, w: 12, h: 12 })).toEqual([0, 114, 178]);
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
	const { stage, cover, tools, select, unchanged } = editor;
	await tools.getByRole('button', { name: '격자 맞춤' }).click();
	await expect(stage.locator('[data-layout-grid]')).toBeVisible();
	const box = stage.locator('[data-box="3"]');
	for (const reason of ['Escape', 'Tab', 'resize']) {
		await drag(page, stage, box, 64, -32);
		await geometry(stage, moved);
		await selection(stage);
		await expect(cover).toBeFocused();
		if (reason === 'resize') {
			const width = (await bounds(stage)).width;
			await page.setViewportSize({ width: 1123, height: 900 });
			await expect.poll(async () => (await bounds(stage)).width).toBeLessThan(width);
		} else if (reason === 'Tab') {
			await tabTo(page, select, 2);
		} else {
			await page.keyboard.press('Escape');
			await expect(cover).toBeFocused();
		}
		await geometry(stage, front);
		await page.mouse.up();
		await expect(select).toHaveValue('');
		await expect(stage.locator('[data-layout-selection], [data-layout-handle]')).toHaveCount(0);
		await unchanged();
	}
	// 다음 입력이 실제로 저장될 때까지 감시하므로 늦은 놓기도 잡는다.
	await drag(page, stage, box, 64, -32);
	await page.mouse.up();
	await editor.saved(moved);
});

test('키보드로만 선택·이동·크기 변경·되돌리기가 되고 숫자 입력에서 Escape는 해당 칸만 취소한다', async ({ page, editor }) => {
	const { stage, cover, tools, select, saved, unchanged } = editor;
	await tabTo(page, cover);
	await page.keyboard.press('Enter');
	await selection(stage);
	await expect(select).toHaveValue('3');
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
	const input = tools.getByRole('spinbutton', { name: '폭' });
	await tabTo(page, input, 8);
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('350');
	await expect(input).toHaveValue('350');
	await page.keyboard.press('Escape');
	await expect(input).toHaveValue('240');
	await expect(input).toBeFocused();
	await selection(stage);
	await tabTo(page, cover, 8, true);
	await page.keyboard.press('Escape');
	await expect(stage.locator('[data-layout-selection], [data-layout-handle]')).toHaveCount(0);
	await expect(select).toHaveValue('');
	await expect(cover).toBeFocused();
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await saved(wider, 'redo');
	await geometry(stage, wider);
});
