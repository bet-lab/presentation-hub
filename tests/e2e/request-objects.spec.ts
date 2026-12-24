/** 그림 속 물체를 실제로 눌러 고른 요청을 파일까지 대조한다. 발표 화면에서는 T3 Code의 주석 도구가 읽을 요소를 본다. */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { button } from '../helpers/library-e2e.ts';
import { test } from '../helpers/request-pins.ts';

test.use({ viewport: { width: 1440, height: 900 } });
// 라이브 저장 하나마다 허브가 바뀐 판을 빌드하고 모든 장면을 그려 본다.
test.describe.configure({ timeout: 180_000 });
const OPEN = { timeout: 45_000 };

/**
 * 이름을 붙이지 않은 그림. 제목은 글자마다 나눠 담고, 캔버스의 사각형 셋은 한 줄이 그린 뒤 반쯤 지운다. 원은 한 줄에 둘씩 세 번 그리고
 * CSS 로 움직인다. 아직 크기가 없는 캔버스도 있다
 */
const MARKS = `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();
	let picture: HTMLCanvasElement | null = $state(null);
	let unsized: HTMLCanvasElement | null = $state(null);

	$effect(() => {
		unsized?.getContext('2d')?.fillRect(0, 0, 1, 1);
		const context = picture?.getContext('2d');
		if (!context) return;
		context.clearRect(0, 0, 600, 300);
		context.fillStyle = '#0072b2';
		for (const x of [0, 200, 400]) context.fillRect(x, 100, 100, 200);
		context.globalCompositeOperation = 'destination-out';
		context.fillStyle = 'rgb(0 0 0 / 50%)';
		context.fillRect(0, 0, 600, 300);
		context.globalCompositeOperation = 'source-over';
	});
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2>
		{#each String(props.title) as letter, i (i)}<span>{letter}</span>{/each}
	</h2>
	<canvas bind:this={picture} width="600" height="300"></canvas>
	<svg viewBox="0 0 300 100" width="300" height="100">
		{#each [50, 150, 250] as x (x)}<circle cx={x} cy="25" r="20" /><circle cx={x} cy="75" r="20" />{/each}
	</svg>
	<canvas bind:this={unsized} width="0" height="0"></canvas>
</section>

<style>
	section {
		padding: 40px;
	}

	h2 {
		width: max-content;
		margin: 0 0 40px;
		font-size: 40px;
	}

	canvas {
		display: block;
	}

	circle {
		animation: breathe 2s infinite alternate;
	}

	@keyframes breathe {
		to {
			opacity: 0.6;
		}
	}
</style>
`;
/** WebGL 로 그린 판 하나. 그린 것을 버퍼에 남겨도 그 안은 들여다볼 수 없으므로 장면이 제 px 로 답한다 */
const PANEL = `<script lang="ts">
	import { useObjectAt, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();
	let picture: HTMLCanvasElement | null = $state(null);
	const rect = { x: 640, y: 400, width: 320, height: 200 };

	useObjectAt((x, y) => (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height
		? { name: '판', id: 1, data: { 폭: rect.width }, from: '/title', rect } : null));
	$effect(() => {
		const gl = picture?.getContext('webgl', { preserveDrawingBuffer: true });
		if (!gl) return;
		gl.enable(gl.SCISSOR_TEST);
		gl.scissor(rect.x, canvas.height - rect.y - rect.height, rect.width, rect.height);
		gl.clearColor(0, 0.45, 0.7, 1);
		gl.clear(gl.COLOR_BUFFER_BIT);
	});
</script>

<canvas bind:this={picture} aria-label={String(props.title)} width={canvas.width} height={canvas.height}></canvas>

<style>
	canvas {
		display: block;
	}
</style>
`;
/** 그 판 앞에 글보다 넓은 글 상자와 2D 캔버스를 겹친 그림. 캔버스의 네모 셋은 이름을 붙인 것, 붙이지 않은 것, 붙이지 않고 옅게 칠한 것이다 */
const LAYERS = `<script lang="ts">
	import { drawObject, type SceneInput } from '@presentation-hub/scene-kit';
	import Panel from '../gl-panel/Scene.svelte';

	let input: SceneInput = $props();
	let marks: HTMLCanvasElement | null = $state(null);

	$effect(() => {
		const context = marks?.getContext('2d');
		if (!context) return;
		context.fillStyle = '#d55e00';
		drawObject(context, { name: '표시', id: 1 }, () => context.fillRect(660, 420, 40, 40));
		context.fillRect(760, 420, 40, 40);
		context.fillStyle = 'rgb(0 0 0 / 30%)';
		context.fillRect(860, 420, 40, 40);
	});
</script>

<div>
	<Panel {...input} />
	<p>눈금</p>
	<canvas bind:this={marks} width={input.canvas.width} height={input.canvas.height}></canvas>
</div>

<style>
	div {
		position: relative;
	}

	p,
	canvas {
		position: absolute;
		top: 0;
		left: 0;
	}

	p {
		top: 520px;
		left: 700px;
		width: 240px;
		margin: 0;
		font-size: 40px;
	}
</style>
`;
/**
 * 글 셋 가운데 둘을 가린 그림. 하나는 무대를 다 덮은 막이, 하나는 WebGL 로 칠한 판이 가린다. 장면은 물체를 내놓지 않고 그린 것을 버퍼에
 * 남기지도 않아, 화면에 보이는 판을 읽으면 비어 있다. 보이는 글의 앞에는 투명한 사각형과 아직 아무것도 그리지 않은 캔버스가 있다
 */
const COVERED = `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();
	let picture: HTMLCanvasElement | null = $state(null);

	$effect(() => {
		const gl = picture?.getContext('webgl');
		gl?.clearColor(0, 0.45, 0.7, 1);
		gl?.clear(gl.COLOR_BUFFER_BIT);
	});
</script>

<div style:width="{canvas.width}px" style:height="{canvas.height}px">
	<p style:top="400px">막이 가린 글</p>
	<svg width={canvas.width} height={canvas.height}></svg>
	<p>판이 가린 글</p>
	<p style:top="200px">{props.title}</p>
	<canvas bind:this={picture} width={canvas.width} height="200"></canvas>
	<svg width={canvas.width} height={canvas.height}><rect width="100%" height="100%" fill="transparent" /></svg>
	<canvas width={canvas.width} height={canvas.height}></canvas>
</div>

<style>
	div {
		position: relative;
	}

	p,
	svg,
	canvas {
		position: absolute;
		top: 0;
		left: 0;
	}

	p {
		margin: 0;
		font-size: 80px;
	}

	svg:first-of-type {
		background: #fff;
	}
</style>
`;
/** 그 글이 적힌 줄 번호 */
const lineOf = (code: string, text: string): number => code.split('\n').findIndex((line) => line.includes(text)) + 1;
const NAMED = join(HUB, 'skills/authoring-scenes/examples/scenes/named-bars');

test.use({
	own: {
		async fill(root: string) {
			for (const [id, name, code] of [['plain-marks', '이름 없는 그림', MARKS], ['gl-panel', '입체 그림', PANEL], ['gl-layers', '겹친 그림', LAYERS],
				['gl-covered', '가린 그림', COVERED]]) {
				const scene = join(root, 'scenes', id);
				await mkdir(scene);
				await writeFile(join(scene, 'scene.ts'),
					`import { defineScene, text } from '@presentation-hub/scene-kit';\n\nexport default defineScene({\n\tid: '${id}', version: 1, name: '${name}', kind: 'slide', props: { title: text({ label: '제목' }) }\n});\n`);
				await writeFile(join(scene, 'Scene.svelte'), code);
			}
			// 미리보기가 없으면 저장할 때 그려 보지 않는다
			await cp(NAMED, join(root, 'scenes/named-bars'), { recursive: true });
			await rm(join(root, 'scenes/named-bars/preview.json'));
			await putDeck(root, 'objects', deckJson({
				id: 'objects', title: '누를 그림', segments: [
					{ id: 'bars', scene: 'named-bars', sceneVersion: 1, seed: 1, beats: [], props: { title: '세션마다 이어진 발표', labels: ['오전', '점심', '오후', '저녁'], values: [2, 6, 8, 3] } },
					{ id: 'marks', scene: 'plain-marks', sceneVersion: 1, seed: 1, beats: [], props: { title: '이름 없는 그림' } },
					{ id: 'panel', scene: 'gl-panel', sceneVersion: 1, seed: 1, beats: [], props: { title: '판 하나' } },
					{ id: 'panel-tall', scene: 'gl-panel', sceneVersion: 1, seed: 1, beats: [], props: { title: '판 하나' }, canvas: { w: 1280, h: 800 } },
					{ id: 'bars-tall', scene: 'named-bars', sceneVersion: 1, seed: 1, beats: [], props: { title: '세션마다 이어진 발표', labels: ['오전', '점심', '오후', '저녁'], values: [2, 6, 8, 3] }, canvas: { w: 1280, h: 800 } },
					{ id: 'layers', scene: 'gl-layers', sceneVersion: 1, seed: 1, beats: [], props: { title: '겹친 판' } },
					{ id: 'covered', scene: 'gl-covered', sceneVersion: 1, seed: 1, beats: [], props: { title: '보이는 글' } }
				]
			}));
		}
	}
});

const shown = (page: Page): Locator => page.frameLocator('[data-canvas-wrap] iframe').locator('.ph-stage:not([inert])');
const label = (page: Page) => page.locator('[data-pin-object]');
const facts = (page: Page) => page.locator('[data-pin-object-data]');
const entry = (page: Page) => page.locator('[data-pin-entry]');
/** 잡아 둔 사각형. 덱의 캔버스 px 다 */
const region = (page: Page) => page.locator('[data-request-region]')
	.evaluate((element) => ['x', 'y', 'w', 'h'].map((side) => Number(element.getAttribute(`data-${side}`))));

/** 그림 안의 점. 가로와 세로는 0에서 1까지의 비율이다 */
async function at(picture: Locator, x: number, y: number): Promise<[number, number]> {
	const box = await picture.boundingBox();
	if (!box) throw new Error('그림이 없다');
	return [box.x + box.width * x, box.y + box.height * y];
}

/** 처음 물을 때는 찾을 채비가 끝나지 않았을 수 있다. 사람이 하듯 마우스를 조금씩 움직이며 둘레를 기다린다 */
async function hover(page: Page, [x, y]: [number, number], name: string) {
	await expect(async () => {
		await page.mouse.move(x - 1, y);
		await page.mouse.move(x, y);
		await expect(label(page)).toHaveText(name, { timeout: 1000 });
	}).toPass(OPEN);
}

test('편집 화면에서 누른 물체의 이름·번호·자료와 그린 줄이 요청 파일에 남고, 끌어서 고르면 영역만 남는다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/objects/edit?segment=marks');
	await expect(entry(page)).toBeEnabled(OPEN);
	await entry(page).click();
	const [canvas, title] = [shown(page).locator('canvas').first(), shown(page).locator('h2')];
	await expect(canvas).toBeVisible();

	// 이름을 붙이지 않은 그림은 그린 줄과 몇 번째인지로 가리킨다
	await hover(page, await at(canvas, 250 / 600, 0.6), '사각형');
	await page.mouse.down();
	await page.mouse.up();
	await expect(facts(page)).toContainText(`plain-marks/Scene.svelte ${lineOf(MARKS, 'context.fillRect')}번째 줄 (3개 중 2번째)`, OPEN);
	// 다시 잡다가 그만두면 고른 물체로 돌아가고, 끌어서 잡으면 물체가 아니라 그 영역을 가리킨다
	await button(page, '영역 조정').click();
	await expect(facts(page)).toHaveCount(0);
	await button(page, '선택 취소').click();
	await expect(facts(page)).toContainText('(3개 중 2번째)');
	await button(page, '영역 조정').click();
	const [from, to] = [await at(canvas, 0.1, 0.1), await at(canvas, 0.9, 0.9)];
	await page.mouse.move(...from);
	await page.mouse.down();
	await page.mouse.move(...to, { steps: 4 });
	await page.mouse.up();
	await expect(page.getByRole('textbox', { name: '요청 내용' })).toBeFocused();
	await expect(facts(page)).toHaveCount(0);
	await expect(label(page)).not.toBeVisible();
	await button(page, '취소').click();

	await entry(page).click();
	await hover(page, await at(title, 0.5, 0.5), '글');
	await page.mouse.down();
	await page.mouse.up();
	await expect(facts(page)).toContainText('이름 없는 그림', OPEN);
	await expect(facts(page)).toContainText(`plain-marks/Scene.svelte ${lineOf(MARKS, '<h2>')}번째 줄`);
	await expect(facts(page)).not.toContainText('개 중');
	await button(page, '취소').click();

	await page.goto(pins.url + '/decks/objects/edit?segment=bars');
	await expect(entry(page)).toBeEnabled(OPEN);
	await entry(page).click();
	const bars = shown(page).locator('canvas');
	await hover(page, await at(bars, 5 / 8, 0.8), 'bar 3');
	await page.mouse.down();
	await page.mouse.up();
	await expect(facts(page)).toContainText('오후', OPEN);
	const text = '이 막대만 연한 색으로 바꿔 주세요.';
	await page.keyboard.insertText(text);
	const posted = page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/requests');
	await page.keyboard.press('Control+Enter');
	expect((await posted).status()).toBe(201);
	await expect(page.locator('[data-pin-request]')).toContainText(text, OPEN);
	const id = new URL(page.url()).searchParams.get('request');
	const { target } = JSON.parse(await pins.file(`decks/objects/requests/${id}.json`));
	const source = await readFile(join(NAMED, 'Scene.svelte'), 'utf8');
	expect(target).toEqual({
		segment: 'bars', region: { x: expect.any(Number), y: expect.any(Number), w: expect.any(Number), h: expect.any(Number) },
		object: {
			name: 'bar', id: '3', data: { label: '오후', value: '8' }, from: '/values/2',
			code: { file: 'scenes/named-bars/Scene.svelte', line: lineOf(source, 'drawObject(context'), nth: 3, of: 4 }
		}
	});
	// 둘레는 그 막대의 자리다
	const [frame, box, picture] = [await shown(page).boundingBox(), target.region, await bars.boundingBox()];
	if (!frame || !picture) throw new Error('그림이 없다');
	const scale = frame.width / 1280;
	expect(box.x * scale + frame.x).toBeCloseTo(picture.x + picture.width * (2.2 / 4), -1);
	expect(box.w * scale).toBeCloseTo(picture.width * (0.6 / 4), -1);
	expect(box.h * scale).toBeCloseTo(picture.height, -1);

	// 새 탭에서 열어도 같은 물체를 두르고 자료를 보인다
	const second = await page.context().newPage();
	await second.goto(pins.url + '/decks/objects/edit?request=' + id);
	await expect(label(second)).toHaveText('bar 3', OPEN);
	await expect(facts(second)).toContainText('오후');
});

test('WebGL 로 그린 그림에서는 장면이 내놓은 물체를 고르고, 만든 비율로 줄여 놓은 구간에서도 덱의 캔버스로 둘레를 적는다', async ({ page, pins }) => {
	// 1280×800 으로 만든 장면은 0.9 로 줄어 가로 64px 안쪽에 놓인다
	for (const [segment, shrink, left] of [['panel', 1, 0], ['panel-tall', 0.9, 64]] as const) {
		await page.goto(`${pins.url}/decks/objects/edit?segment=${segment}`);
		await expect(entry(page)).toBeEnabled(OPEN);
		await entry(page).click();
		const picture = shown(page).locator('canvas');
		await hover(page, await at(picture, 0.6, 0.65), '판 1');
		await page.mouse.move(...await at(picture, 0.2, 0.2));
		await expect(label(page)).toHaveCount(0);
		// 둘레를 조금 벗어난 곳을 짚어도 글이나 도형처럼 곁의 것을 고른다
		await hover(page, await at(picture, 638 / 1280, 0.65), '판 1');
		await page.mouse.move(...await at(picture, 620 / 1280, 0.65));
		await expect(label(page)).toHaveCount(0);
		await page.mouse.click(...await at(picture, 0.6, 0.65));
		await expect(facts(page)).toContainText(`gl-panel/Scene.svelte ${lineOf(PANEL, '<canvas')}번째 줄`, OPEN);
		await expect(facts(page)).toContainText('320');
		const box = [left + 640 * shrink, 400 * shrink, 320 * shrink, 200 * shrink];
		for (const [i, side] of (await region(page)).entries()) expect(side, `${segment} ${i}`).toBeCloseTo(box[i], 3);
	}

	await page.goto(pins.url + '/decks/objects/edit?segment=bars-tall');
	await expect(entry(page)).toBeEnabled(OPEN);
	await entry(page).click();
	const bars = shown(page).locator('canvas');
	await hover(page, await at(bars, 5 / 8, 0.8), 'bar 3');
	await page.mouse.click(...await at(bars, 5 / 8, 0.8));
	await expect(facts(page)).toContainText('오후', OPEN);
	const [frame, drawn, [x, , w, h]] = [await shown(page).boundingBox(), await bars.boundingBox(), await region(page)];
	if (!frame || !drawn) throw new Error('그림이 없다');
	const scale = frame.width / 1280;
	expect(x * scale + frame.x).toBeCloseTo(drawn.x + drawn.width * (2.2 / 4), -1);
	expect(w * scale).toBeCloseTo(drawn.width * (0.6 / 4), -1);
	expect(h * scale).toBeCloseTo(drawn.height, -1);
});

test('WebGL 그림 앞에 2D 캔버스를 겹치면 앞에 보이는 것부터 고르고, 뒤의 물체에는 그것을 그린 캔버스의 줄을 싣는다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/objects/edit?segment=layers');
	await expect(entry(page)).toBeEnabled(OPEN);
	await entry(page).click();
	const spot = (x: number, y: number) => at(shown(page).locator('canvas').last(), x / 1280, y / 720);
	for (const [x, y, name] of [[680, 440, '표시 1'], [780, 440, '사각형'], [880, 440, '판 1'], [730, 550, '글'], [900, 550, '판 1']] as const) {
		await hover(page, await spot(x, y), name);
	}
	await page.mouse.click(...await spot(900, 550));
	await expect(facts(page)).toContainText(`gl-panel/Scene.svelte ${lineOf(PANEL, '<canvas')}번째 줄`, OPEN);
});

test('막이나 WebGL 그림이 가린 것은 답하지 않고, 투명한 도형과 빈 캔버스의 뒤에 보이는 것은 고른다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/objects/edit?segment=covered');
	await expect(entry(page)).toBeEnabled(OPEN);
	await entry(page).click();
	const blank = shown(page).locator('canvas').last();
	const spot = (x: number, y: number) => at(blank, x / 1280, y / 720);
	await hover(page, await spot(100, 260), '글');
	for (const y of [460, 60]) {
		await page.mouse.click(...await spot(100, y));
		await expect(page.getByRole('textbox', { name: '요청 내용' })).toBeFocused(OPEN);
		await expect(facts(page)).toHaveCount(0);
		await button(page, '영역 조정').click();
	}
	// 장면은 그 캔버스에 나중에 WebGL 로도 그릴 수 있다
	expect(await blank.evaluate((canvas: HTMLCanvasElement) => canvas.getContext('webgl') !== null)).toBe(true);
});

test('발표 화면은 주석 도구가 켜져 있는 동안에만 물체의 자리에 요소를 세우고, 끄면 남기지 않는다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/objects/present');
	await page.evaluate(() => window.__deck.ready());
	const canvas = page.locator('.ph-stage:not([inert]) canvas');
	const spot = await at(canvas, 5 / 8, 0.8);
	const under = () => page.evaluate(([x, y]) => {
		const element = document.elementFromPoint(x, y);
		return { tag: element?.localName, id: element?.id, note: element?.getAttribute('data-testid') };
	}, spot);
	const tool = (value: string | null) => page.evaluate((name) => {
		if (name === null) document.documentElement.removeAttribute('data-t3code-annotation-tool');
		else document.documentElement.setAttribute('data-t3code-annotation-tool', name);
	}, value);
	const size = () => page.evaluate(() => document.querySelectorAll('*').length);

	const before = await size();
	await page.mouse.move(...spot);
	expect((await under()).tag).toBe('canvas');
	await tool('select');
	await expect(async () => {
		await page.mouse.move(spot[0] - 1, spot[1]);
		await page.mouse.move(...spot);
		expect(await under()).toMatchObject({ tag: 'bar', id: '3' });
	}).toPass(OPEN);
	expect(JSON.parse((await under()).note ?? '')).toMatchObject({
		name: 'bar', id: '3', data: { label: '오후', value: '8' }, from: '/values/2', segment: 'bars', scene: 'named-bars',
		code: { file: 'scenes/named-bars/Scene.svelte' }
	});
	await tool(null);
	await expect.poll(async () => (await under()).tag).toBe('canvas');
	await expect.poll(size).toBe(before);

	// 앞으로 가서 닿은 그림은 도구를 켜 둔 동안 CSS 움직임까지 멈춘다
	const flowing = () => page.locator('.ph-stage:not([inert]) circle').evaluateAll((circles) =>
		circles.flatMap((circle) => circle.getAnimations()).filter(({ playState }) => playState === 'running').length);
	await page.keyboard.press('ArrowRight');
	await expect.poll(flowing).toBe(6);
	await tool('select');
	await expect.poll(flowing, OPEN).toBe(0);
	// 도구가 직접 고르는 요소에는 누른 물체를 적고, 그 뒤 빈 곳을 눌러도 남긴다
	const circles = page.locator('.ph-stage:not([inert]) circle');
	await page.mouse.click(...await at(circles.nth(3), 0.5, 0.5));
	const pressed = await circles.nth(3).getAttribute('data-testid');
	expect(JSON.parse(pressed ?? '')).toEqual({
		name: '원', code: { file: 'scenes/plain-marks/Scene.svelte', line: lineOf(MARKS, '<circle'), nth: 2, of: 3 }, segment: 'marks', scene: 'plain-marks'
	});
	await page.mouse.click(...await at(page.locator('.ph-stage:not([inert]) section'), 0.98, 0.98));
	expect(await circles.nth(1).getAttribute('data-testid')).toMatch(/plain-marks\/Scene\.svelte:\d+/);
	expect(await circles.nth(3).getAttribute('data-testid')).toBe(pressed);
	// 장면이 도구를 위해 제 이름으로 세운 요소가 있으면 그 요소를 고르게 둔다. 자료를 적어 두지 않았으면 그 아래를 그린 줄을 적는다
	const picture = page.locator('.ph-stage:not([inert]) canvas').first();
	const spot2 = await at(picture, 250 / 600, 0.6);
	for (const [name, told] of [['창문', null], ['window-2', '2층 창문']] as const) {
		await page.mouse.move(...spot2);
		expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.localName, spot2)).toBe('사각형');
		await picture.evaluate((element, [name, told]) => {
			const own = document.createElement(name);
			if (told !== null) own.setAttribute('data-testid', told);
			own.append(document.createElement('i'));
			Object.assign(own.style, { position: 'absolute', inset: '0', zIndex: '1' });
			element.parentElement?.append(own);
		}, [name, told] as const);
		await page.mouse.click(...spot2);
		expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.localName, spot2)).toBe(name);
		const note = await page.locator(name).getAttribute('data-testid') ?? '';
		if (told !== null) expect(note).toBe(told);
		else expect(JSON.parse(note)).toMatchObject({
			name: '사각형', code: { file: 'scenes/plain-marks/Scene.svelte', line: lineOf(MARKS, 'context.fillRect'), nth: 2, of: 3 }
		});
		await page.locator(name).evaluate((element) => element.remove());
	}
	await tool(null);
	await expect.poll(flowing).toBe(6);
	expect(await page.locator('.ph-stage [data-testid]').count()).toBe(0);
});

test('장면이 주석 도구를 위해 스스로 물체를 찾으면, 허브가 세운 요소를 보지 않은 채 찾아 둘레가 깜빡이지 않는다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/objects/present');
	await page.evaluate(() => window.__deck.ready());
	// 장면의 코드처럼 도구보다 먼저 듣고, 맨 앞이 글이면 제 요소를 거둔다
	await page.evaluate(() => {
		let own: HTMLElement | null = null;
		window.addEventListener('pointermove', ({ clientX, clientY }) => {
			const [top] = document.elementsFromPoint(clientX, clientY).filter((element) => element !== own);
			own?.remove();
			if (!document.documentElement.hasAttribute('data-t3code-annotation-tool') || top.localName === 'p') return;
			own = document.createElement('창문');
			own.append(document.createElement('i'));
			Object.assign(own.style, { position: 'fixed', inset: '0', zIndex: '1' });
			document.querySelector('.ph-stage:not([inert]) section')?.append(own);
		}, true);
	});
	await page.keyboard.press('ArrowRight');
	const picture = page.locator('.ph-stage:not([inert]) section canvas').first();
	await expect(picture).toBeVisible(OPEN);
	await page.evaluate(() => window.__deck.ready());
	const [x, y] = await at(picture, 250 / 600, 0.6);
	/** 마우스를 조금씩 움직이는 동안 도구가 고를 요소 */
	const picked = async (): Promise<string[]> => {
		const names: string[] = [];
		for (const dx of [0, 1, 2, 3, 4]) {
			await page.mouse.move(x + dx, y);
			names.push(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.localName ?? '', [x + dx, y]));
		}
		return names;
	};
	const always = (name: string) => expect(async () => expect(await picked()).toEqual(Array(5).fill(name))).toPass(OPEN);

	await page.evaluate(() => document.documentElement.setAttribute('data-t3code-annotation-tool', 'select'));
	// 보이지 않는 글이 덮은 자리에서 장면은 아무것도 내놓지 않는다. 허브가 찾은 것이 그대로 있어야 한다
	const cover = await picture.evaluateHandle((canvas) => {
		const text = document.createElement('p');
		text.textContent = '지난 제목';
		Object.assign(text.style, { position: 'fixed', inset: '0', opacity: '0' });
		canvas.parentElement?.append(text);
		return text;
	});
	await always('사각형');
	await cover.evaluate((text) => text.remove());
	await always('창문');
});
