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
 * 남기지도 않아, 화면에 보이는 판을 읽으면 비어 있다. 그 판 앞에는 가는 선이, 모든 것의 앞에는 투명한 사각형과 아직 아무것도 그리지 않은
 * 캔버스가 있다. 캔버스에 적은 글은 보이지 않는다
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
	<i></i>
	<svg width={canvas.width} height={canvas.height}><rect width="100%" height="100%" fill="transparent" /></svg>
	<canvas width={canvas.width} height={canvas.height}>그리지 못했다</canvas>
</div>

<style>
	div {
		position: relative;
	}

	p,
	svg,
	canvas,
	i {
		position: absolute;
		top: 0;
		left: 0;
	}

	p {
		margin: 0;
		font-size: 80px;
	}

	i {
		top: 30px;
		width: 600px;
		height: 1px;
		background: #000;
	}

	svg:first-of-type {
		background: #fff;
	}
</style>
`;
/**
 * 겹쳐 놓은 것과 가는 선. 이름 붙인 칸 둘 앞에 캔버스로 이름 붙인 금과 옅은 네모를 그렸고, 그 아래에는 1px 선을 SVG, 캔버스, HTML 로 하나씩
 * 그었다. 원 셋의 앞에는 칠한 상자, 테두리만 있는 상자, 투명하게 칠한 SVG 사각형이 하나씩 있고, 네모 둘로 다 칠한 작은 캔버스는 글을 가린다.
 * 납작하게 줄인 캔버스에는 가로선을 그었고, 첫째 칸 위에는 폭 2000px 짜리를 2px 로 줄인 캔버스가 있다
 */
const THIN = `<script lang="ts">
	import { drawObject, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();
	let marks: HTMLCanvasElement | null = $state(null);
	let lid: HTMLCanvasElement | null = $state(null);
	let flat: HTMLCanvasElement | null = $state(null);
	let tiny: HTMLCanvasElement | null = $state(null);

	$effect(() => {
		flat?.getContext('2d')?.fillRect(0, 60, 100, 4);
		tiny?.getContext('2d')?.fillRect(0, 0, 2000, 60);
		const context = marks?.getContext('2d');
		if (!context) return;
		drawObject(context, { name: '금', id: 1 }, () => context.fillRect(199, 100, 4, 100));
		context.fillRect(100, 320, 200, 1);
		context.fillStyle = 'rgb(0 0 0 / 30%)';
		context.fillRect(500, 100, 100, 100);
		for (const x of [0, 100]) lid?.getContext('2d')?.fillRect(x, 0, 100, 100);
	});
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	<svg width={canvas.width} height={canvas.height}>
		<rect data-object="칸" data-object-id="1" x="100" y="100" width="200" height="100" fill="#999" />
		<rect data-object="칸" data-object-id="2" x="500" y="100" width="100" height="100" fill="#999" />
		<line x1="100" x2="300" y1="280" y2="280" stroke="#000" />
		<circle cx="300" cy="500" r="60" />
		<circle cx="600" cy="500" r="60" />
		<circle cx="1000" cy="500" r="60" />
		<rect x="900" y="400" width="200" height="200" fill="transparent" stroke="#000" stroke-width="4" />
	</svg>
	<i style:width="200px" style:height="1px" style:top="360px" style:left="100px" style:background="#000"></i>
	<i style:left="200px" style:background="#fff"></i>
	<i style:left="500px" style:border="4px solid #000"></i>
	<p>{props.title}</p>
	<canvas bind:this={lid} style:top="100px" style:left="700px" width="200" height="100"></canvas>
	<canvas bind:this={marks} width={canvas.width} height={canvas.height}></canvas>
	<canvas bind:this={flat} style:top="300px" style:left="900px" style:width="100px" style:height="25px" width="100" height="100"></canvas>
	<canvas bind:this={tiny} style:top="120px" style:left="150px" style:width="2px" style:height="60px" width="2000" height="60"></canvas>
</section>

<style>
	section {
		position: relative;
	}

	svg,
	canvas,
	i,
	p {
		position: absolute;
		top: 0;
		left: 0;
	}

	i {
		box-sizing: border-box;
		top: 400px;
		width: 200px;
		height: 200px;
	}

	p {
		top: 100px;
		left: 700px;
		margin: 0;
		font-size: 80px;
	}
</style>
`;
/** 장면이 내놓는 판 셋. 앞의 캔버스가 모두 WebGL 로 칠하고, 그 뒤에는 빈 2D, 칠한 WebGL, 비어 있는 것을 읽을 수 있는 WebGL 이 하나씩 있다 */
const STACKED = `<script lang="ts">
	import { useObjectAt, type SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
	const backs: (HTMLCanvasElement | null)[] = $state([null, null, null]);
	const fronts: (HTMLCanvasElement | null)[] = $state([null, null, null]);

	useObjectAt((x, y) => {
		const i = Math.floor(x / 400);
		return x % 400 < 300 && y < 300 ? { name: '판', id: i + 1, data: { 폭: 300 }, rect: { x: i * 400, y: 0, width: 300, height: 300 } } : null;
	});
	$effect(() => {
		backs[0]?.getContext('2d')?.clearRect(0, 0, 300, 300);
		backs[2]?.getContext('webgl', { preserveDrawingBuffer: true })?.clear(0);
		for (const canvas of [backs[1], ...fronts]) {
			const gl = canvas?.getContext('webgl');
			gl?.clearColor(0, 0.45, 0.7, 1);
			gl?.clear(gl.COLOR_BUFFER_BIT);
		}
	});
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	{#each backs as _, i (i)}
		<canvas bind:this={backs[i]} style:left="{i * 400}px" width="300" height="300"></canvas>
		<canvas class="front" bind:this={fronts[i]} style:left="{i * 400}px" width="300" height="300"></canvas>
	{/each}
</section>

<style>
	section {
		position: relative;
	}

	canvas {
		position: absolute;
	}
</style>
`;
/**
 * 제목의 폭과 글자 크기를 읽어 그리는 캔버스 둘. 덱이 덧씌운 값은 그린 다음에 걸린다. 네모는 폭이 바뀌면 다시 그리지만, 글은 멈춤점을 넘길 때에야
 * 덧씌운 크기로 그린다. 네모의 번호는 멈춤점마다 다르고, ■ 는 글꼴에 없어 브라우저가 대신할 글꼴을 고른다
 */
const FITTED = `<script lang="ts">
	import { drawObject, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas, progress }: SceneInput = $props();
	let title: HTMLElement | null = $state(null);
	let box: HTMLCanvasElement | null = $state(null);
	let words: HTMLCanvasElement | null = $state(null);
	let width = $state(0);

	$effect(() => {
		const context = box?.getContext('2d');
		if (!box || !context || width === 0) return;
		box.width = width;
		drawObject(context, { name: '칸', id: progress > 0 ? 2 : 1 }, () => context.fillRect(width / 2, 0, width / 2, 100));
	});
	$effect(() => {
		const context = words?.getContext('2d');
		if (!words || !context || !title) return;
		words.width = 600 + progress;
		context.font = parseFloat(getComputedStyle(title).fontSize) / 20 + 'em sans-serif';
		context.textBaseline = 'top';
		context.fillText('■■■', 0, 0);
	});
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 bind:this={title} bind:clientWidth={width}>{props.title}</h1>
	<canvas bind:this={box} width="10" height="100"></canvas>
	<canvas bind:this={words} width="600" height="100"></canvas>
</section>

<style>
	h1 {
		width: 900px;
		height: 200px;
		margin: 0;
		font-size: 40px;
	}

	canvas {
		display: block;
		font-size: 20px;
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
				['gl-covered', '가린 그림', COVERED], ['thin-marks', '가는 선', THIN], ['gl-stacked', '앞뒤로 겹친 판', STACKED], ['fitted-marks', '맞춰 그린 그림', FITTED]]) {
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
					{ id: 'covered', scene: 'gl-covered', sceneVersion: 1, seed: 1, beats: [], props: { title: '보이는 글' } },
					{ id: 'thin', scene: 'thin-marks', sceneVersion: 1, seed: 1, beats: [], props: { title: '가린 글' } },
					{ id: 'stacked', scene: 'gl-stacked', sceneVersion: 1, seed: 1, beats: [], props: { title: '판 셋' } }
				]
			}));
			await putDeck(root, 'fitted', deckJson({
				id: 'fitted', title: '덧씌운 그림', segments: [{
					id: 'fitted', scene: 'fitted-marks', sceneVersion: 1, seed: 1, beats: [{ at: 1, dur: 100 }], props: { title: '폭과 글자 크기' },
					adjust: [{ at: '/title', width: 500, size: 90 }]
				}]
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

/** 편집 화면에서 그 구간을 열고 고르기 시작한다 */
async function pick(page: Page, url: string, segment: string) {
	await page.goto(`${url}/decks/objects/edit?segment=${segment}`);
	await expect(entry(page)).toBeEnabled(OPEN);
	await entry(page).click();
}

/** 처음 물을 때는 찾을 채비가 끝나지 않았을 수 있다. 사람이 하듯 마우스를 조금씩 움직이며 둘레를 기다린다. 둘레가 없어야 하면 null 이다 */
async function hover(page: Page, [x, y]: readonly [number, number], name: string | null) {
	await expect(async () => {
		await page.mouse.move(x - 1, y);
		await page.mouse.move(x, y);
		await expect(label(page)).toHaveText(name === null ? [] : [name], { timeout: 1000 });
	}).toPass(OPEN);
}

/** 발표 화면에서 주석 도구를 켜거나(도구의 이름) 끈다(null) */
const tool = (page: Page, value: string | null) => page.evaluate((name) => {
	if (name === null) document.documentElement.removeAttribute('data-t3code-annotation-tool');
	else document.documentElement.setAttribute('data-t3code-annotation-tool', name);
}, value);

/** 주석 도구가 그 점에서 고를 요소 */
const under = (page: Page, spot: readonly [number, number]) => page.evaluate(([x, y]) => {
	const element = document.elementFromPoint(x, y);
	return { tag: element?.localName, id: element?.id, note: element?.getAttribute('data-testid') };
}, spot);

/** 허브가 그 물체의 자리에 요소를 세울 때까지 마우스를 조금씩 움직인다 */
async function stands(page: Page, spot: readonly [number, number], tag: string, id: string) {
	await expect(async () => {
		await page.mouse.move(spot[0] - 1, spot[1]);
		await page.mouse.move(...spot);
		expect(await under(page, spot)).toMatchObject({ tag, id });
	}).toPass(OPEN);
}

test('편집 화면에서 누른 물체의 이름·번호·자료와 그린 줄이 요청 파일에 남고, 끌어서 고르면 영역만 남는다', async ({ page, pins }) => {
	await pick(page, pins.url, 'marks');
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

	await pick(page, pins.url, 'bars');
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
		await pick(page, pins.url, segment);
		const picture = shown(page).locator('canvas');
		await hover(page, await at(picture, 0.6, 0.65), '판 1');
		await hover(page, await at(picture, 0.2, 0.2), null);
		// 둘레를 조금 벗어난 곳을 짚어도 글이나 도형처럼 곁의 것을 고른다
		await hover(page, await at(picture, 638 / 1280, 0.65), '판 1');
		await hover(page, await at(picture, 620 / 1280, 0.65), null);
		await page.mouse.click(...await at(picture, 0.6, 0.65));
		await expect(facts(page)).toContainText(`gl-panel/Scene.svelte ${lineOf(PANEL, '<canvas')}번째 줄`, OPEN);
		await expect(facts(page)).toContainText('320');
		const box = [left + 640 * shrink, 400 * shrink, 320 * shrink, 200 * shrink];
		for (const [i, side] of (await region(page)).entries()) expect(side, `${segment} ${i}`).toBeCloseTo(box[i], 3);
	}

	await pick(page, pins.url, 'bars-tall');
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
	await pick(page, pins.url, 'layers');
	const spot = (x: number, y: number) => at(shown(page).locator('canvas').last(), x / 1280, y / 720);
	for (const [x, y, name] of [[680, 440, '표시 1'], [780, 440, '사각형'], [880, 440, '판 1'], [730, 550, '글'], [900, 550, '판 1']] as const) {
		await hover(page, await spot(x, y), name);
	}
	await page.mouse.click(...await spot(900, 550));
	await expect(facts(page)).toContainText(`gl-panel/Scene.svelte ${lineOf(PANEL, '<canvas')}번째 줄`, OPEN);
});

test('누른 점에 보이는 것부터 고른다. 그 점이 비어 있으면 곁의 가는 선까지 고르고, 이름 없는 것에 비치면 이름 붙인 것을 고른다', async ({ page, pins }) => {
	await pick(page, pins.url, 'thin');
	// 자리는 덱의 캔버스 px 이고, 마지막은 거기서 아래로 더 내려간 화면 px 이다
	for (const [x, y, name, down] of [
		[201, 120, '금 1', 0], [206, 120, '칸 1', 0], [550, 150, '칸 2', 0],
		[200, 280, '선', 2], [200, 280, null, 7], [200, 320, '사각형', 2], [200, 320, null, 7], [200, 360, '선', 2], [200, 360, null, 7],
		// 다 칠한 캔버스의 바로 아래에서는 그 캔버스를 고르고, 거기에 가린 글은 고르지 않는다
		[850, 200, '사각형', 2], [710, 150, '사각형', 0],
		// 칠한 상자는 뒤를 가리고, 테두리만 있는 상자의 안쪽으로는 뒤가 보인다
		[300, 500, '상자', 0], [600, 500, '원', 0], [502, 500, '상자', 0], [600, 500, '원', 0], [520, 420, '상자', 0],
		// 투명하게 칠한 사각형의 안쪽도 비어 있다
		[1000, 500, '원', 0], [901, 500, '사각형', 0], [1000, 500, '원', 0], [920, 420, '사각형', 0],
		// 곁은 화면의 거리로 잰다. 납작하게 줄인 캔버스의 선에서 화면 2px 위다
		[950, 315, '사각형', -2], [950, 315, null, -8],
		// 화면 1px 에 화소가 수백 개씩 든 캔버스는 읽지 않고 곁을 본다
		[151, 150, '칸 1', 0]
	] as const) {
		const [left, top] = await at(shown(page), x / 1280, y / 720);
		// 마우스는 화면의 정수 px 에 놓인다. 소수를 주면 WebKit 은 버리고 Chrome 은 그대로 읽어 다른 자리를 가리킨다
		await test.step(`${x}, ${y} + ${down}px`, () => hover(page, [Math.round(left), Math.round(top + down)], name));
	}
	// 캔버스에 불투명한 바탕을 주면 옅게 칠한 것 너머로도 뒤가 보이지 않는다
	const marks = shown(page).locator('canvas').nth(1);
	await hover(page, await at(marks, 550 / 1280, 150 / 720), '칸 2');
	await marks.evaluate((canvas: HTMLCanvasElement) => { canvas.style.background = '#fff'; });
	await hover(page, await at(marks, 550 / 1280, 150 / 720), '사각형');
});

test('마우스가 그림을 떠난 뒤에 온 답은 물체의 둘레를 다시 그리지 않는다', async ({ page, pins }) => {
	// 붙들기로 하면(late 가 null) 무대의 답을 받아 두기만 한다
	await page.addInitScript(() => window.addEventListener('message', (event) => {
		if (event.data?.type !== 'object-found' || !event.isTrusted || !('late' in window)) return;
		event.stopImmediatePropagation();
		window.late = event;
	}, true));
	await pick(page, pins.url, 'bars');
	const spot = await at(shown(page).locator('canvas'), 5 / 8, 0.8);
	await hover(page, spot, 'bar 3');
	await page.mouse.move(5, 5);
	await expect(label(page)).toHaveCount(0);
	await page.evaluate(() => { Object.assign(window, { late: null }); });
	await page.mouse.move(...spot);
	await page.waitForFunction(() => Reflect.get(window, 'late') !== null);
	await page.mouse.move(5, 5);
	expect(await page.evaluate(async () => {
		const { data, origin, source } = Reflect.get(window, 'late');
		window.dispatchEvent(new MessageEvent('message', { data, origin, source }));
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		return data.object.name;
	})).toBe('bar');
	await expect(label(page)).toHaveCount(0);
});

test('앞뒤로 겹친 캔버스에서 장면이 내놓은 물체에는 그것을 그린 캔버스의 줄을 싣고, 어느 것인지 가를 수 없으면 줄을 싣지 않는다', async ({ page, pins }) => {
	await pick(page, pins.url, 'stacked');
	const front = `gl-stacked/Scene.svelte ${lineOf(STACKED, 'class="front"')}번째 줄`;
	for (const [i, code] of [front, null, front].entries()) {
		await hover(page, await at(shown(page), (i * 400 + 150) / 1280, 150 / 720), `판 ${i + 1}`);
		await page.mouse.down();
		await page.mouse.up();
		await expect(facts(page)).toContainText('300', OPEN);
		if (code === null) await expect(facts(page)).not.toContainText('번째 줄');
		else await expect(facts(page)).toContainText(code);
		await button(page, '영역 조정').click();
	}
});

test('막이나 WebGL 그림이 가린 것은 답하지 않고, 투명한 도형과 빈 캔버스의 뒤에 보이는 것은 고른다', async ({ page, pins }) => {
	await pick(page, pins.url, 'covered');
	const blank = shown(page).locator('canvas').last();
	const spot = (x: number, y: number) => at(shown(page), x / 1280, y / 720);
	const text = await spot(100, 260);
	await hover(page, text, '글');
	// 글을 가린 판은 무엇인지 말하지 못해도, 그 앞의 가는 선은 조금 비켜 짚어도 고른다
	const [x, y] = await spot(100, 30);
	await hover(page, [x, y + 3], '선');
	// 빈 캔버스에 바탕을 주면 그 바탕이 비치는지에 달렸다. 무대를 다 덮지 않으면 바탕이 아니라 상자다
	const dot = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///////yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
	for (const [background, name] of [
		['#fff', null], ['rgb(0 0 0 / 20%)', '글'], ['linear-gradient(#fff, #eee)', null], ['linear-gradient(transparent, #fff)', '글'], [`url("${dot}")`, null]
	] as const) {
		await blank.evaluate((canvas: HTMLCanvasElement, background) => { canvas.style.background = background; }, background);
		await hover(page, text, name);
	}
	await blank.evaluate((canvas: HTMLCanvasElement) => { canvas.style.width = '50%'; });
	await hover(page, text, '상자');
	await blank.evaluate((canvas: HTMLCanvasElement) => canvas.removeAttribute('style'));
	await hover(page, text, '글');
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
	const size = () => page.evaluate(() => document.querySelectorAll('*').length);

	// 확대와 필기는 허브가 옮겨 적은 이름만 보고 손을 뗀다
	const annotating = () => page.evaluate(() => document.documentElement.hasAttribute('data-ph-annotating'));
	const before = await size();
	await page.mouse.move(...spot);
	expect((await under(page, spot)).tag).toBe('canvas');
	// 장면이 캔버스를 위로 올려 두었어도 그 앞에 세운다
	await canvas.evaluate((element: HTMLCanvasElement) => { Object.assign(element.style, { position: 'relative', zIndex: '9' }); });
	await tool(page, 'select');
	await stands(page, spot, 'bar', '3');
	expect(await annotating()).toBe(true);
	expect(JSON.parse((await under(page, spot)).note ?? '')).toMatchObject({
		name: 'bar', id: '3', data: { label: '오후', value: '8' }, from: '/values/2', segment: 'bars', scene: 'named-bars',
		code: { file: 'scenes/named-bars/Scene.svelte' }
	});
	await tool(page, null);
	await expect.poll(async () => (await under(page, spot)).tag).toBe('canvas');
	await expect.poll(size).toBe(before);
	expect(await annotating()).toBe(false);

	// 앞으로 가서 닿은 그림은 도구를 켜 둔 동안 CSS 움직임까지 멈춘다
	const flowing = () => page.locator('.ph-stage:not([inert]) circle').evaluateAll((circles) =>
		circles.flatMap((circle) => circle.getAnimations()).filter(({ playState }) => playState === 'running').length);
	await page.keyboard.press('ArrowRight');
	await expect.poll(flowing).toBe(6);
	await tool(page, 'select');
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
		// 캔버스에 그린 도형은 채비를 마친 뒤에야 찾는다
		await expect.poll(async () => (await under(page, spot2)).tag, OPEN).toBe('사각형');
		await picture.evaluate((element, [name, told]) => {
			const own = document.createElement(name);
			if (told !== null) own.setAttribute('data-testid', told);
			own.append(document.createElement('i'));
			Object.assign(own.style, { position: 'absolute', inset: '0', zIndex: '1' });
			element.parentElement?.append(own);
		}, [name, told] as const);
		await page.mouse.click(...spot2);
		expect((await under(page, spot2)).tag).toBe(name);
		const note = await page.locator(name).getAttribute('data-testid') ?? '';
		if (told !== null) expect(note).toBe(told);
		else expect(JSON.parse(note)).toMatchObject({
			name: '사각형', code: { file: 'scenes/plain-marks/Scene.svelte', line: lineOf(MARKS, 'context.fillRect'), nth: 2, of: 3 }
		});
		await page.locator(name).evaluate((element) => element.remove());
	}
	await tool(page, null);
	await expect.poll(flowing).toBe(6);
	expect(await page.locator('.ph-stage [data-testid]').count()).toBe(0);
});

test('덱이 덧씌운 값을 읽어 그린 캔버스에서도 멈춤점마다 물체를 찾고, 채비를 마치기 전에 누르고 넘긴 자리에는 다음 그림의 물체를 적지 않는다', async ({ page, pins }) => {
	// 물체를 찾을 채비는 소스맵을 받아야 끝난다
	let release = (): void => {};
	const held = new Promise<void>((resolve) => { release = resolve; });
	await page.route('**/*.map', async (route) => {
		await held;
		await route.continue();
	});
	await page.goto(pins.url + '/decks/fitted/present');
	await page.evaluate(() => window.__deck.ready());
	const pictures = page.locator('.ph-stage:not([inert]) canvas');
	await expect.poll(() => pictures.first().evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBe(500);
	const box = await at(pictures.first(), 0.75, 0.5);

	await tool(page, 'select');
	await page.mouse.move(...box);
	await page.mouse.down();
	await page.mouse.up();
	const pressed = page.locator('.ph-stage [data-testid]');
	const told = () => pressed.evaluateAll((elements) => elements.map((element) => JSON.parse(element.getAttribute('data-testid') ?? '')));
	await expect(pressed).toHaveCount(1);
	// 채비하는 동안에도 다른 요소를 이어서 고를 수 있다
	const title = await at(page.locator('.ph-stage:not([inert]) h1'), 0.1, 0.1);
	await page.mouse.move(...title);
	expect((await under(page, title)).tag).toBe('h1');
	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => window.__deck.ready());
	// 앞 그림을 채비하는 동안 다음 그림을 누르고 도구 막대로 갔다. 그 그림은 이어서 채비한다
	await page.mouse.move(...box);
	await page.mouse.down();
	await page.mouse.up();
	await page.evaluate(() => {
		const bar = document.createElement('div');
		bar.setAttribute('data-t3code-annotation-ui', '');
		Object.assign(bar.style, { position: 'fixed', inset: '0 0 auto', height: '10px' });
		document.body.append(bar);
	});
	await page.mouse.move(5, 5);
	release();
	await expect.poll(told, OPEN).toContainEqual(expect.objectContaining({ name: '칸', id: '2' }));
	expect(await told()).toContainEqual({ segment: 'fitted', scene: 'fitted-marks' });
	await stands(page, box, '칸', '2');
	// 셋째 네모의 한가운데다. 글자 크기가 화면과 다르게 다시 그려졌으면 이 자리는 비어 있다
	const [right, middle] = await pictures.last().evaluate((canvas: HTMLCanvasElement) => {
		const drawn = canvas.getContext('2d')?.measureText('■■■');
		return drawn ? [drawn.width * 5 / 6 / canvas.width, (drawn.actualBoundingBoxDescent - drawn.actualBoundingBoxAscent) / 2 / canvas.height] : [0, 0];
	});
	const text = await at(pictures.last(), right, middle);
	await stands(page, text, '글', '');
	await tool(page, null);
	await page.keyboard.press('ArrowLeft');
	await page.evaluate(() => window.__deck.ready());
	await tool(page, 'select');
	await stands(page, box, '칸', '1');
	await stands(page, text, '글', '');
});

test('도구를 끄면 하던 채비를 버린다. 앞 그림의 소스맵이 끝내 오지 않아도 다시 켠 그림에서 물체를 찾는다', async ({ page, pins }) => {
	const map = /named-bars[^/]*\.map$/;
	await page.route(map, () => {});
	await page.goto(pins.url + '/decks/objects/present');
	await page.evaluate(() => window.__deck.ready());
	const asked = page.waitForRequest(map, OPEN);
	await tool(page, 'select');
	await asked;
	await tool(page, null);
	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => window.__deck.ready());
	await tool(page, 'select');
	await stands(page, await at(page.locator('.ph-stage:not([inert]) canvas').first(), 250 / 600, 0.6), '사각형', '');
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
			names.push((await under(page, [x + dx, y])).tag ?? '');
		}
		return names;
	};
	const always = (name: string) => expect(async () => expect(await picked()).toEqual(Array(5).fill(name))).toPass(OPEN);

	await tool(page, 'select');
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

test('요소 고르기와 요청 핀을 번갈아 쓴다. 핀은 고친 요소의 자리를 두르고, 핀을 그만두면 다시 요소를 고르고 끈다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/objects/edit?segment=bars');
	await expect(entry(page)).toBeEnabled(OPEN);
	const [title, bars] = [shown(page).locator('h2'), shown(page).locator('canvas')];
	const [panel, outline, size] = [page.locator('[data-element-panel]'), page.locator('[data-element-box]'), page.locator('[data-field="element-size"]')];
	const adjust = async () => JSON.parse(await pins.file('decks/objects/deck.json')).segments[0].adjust;
	await expect(title).toBeVisible(OPEN);
	const small = await title.boundingBox();

	await page.mouse.click(...await at(title, 0.2, 0.5));
	await expect(panel).toContainText('세션마다 이어진 발표');
	await expect(outline).toBeVisible();
	await size.fill('90');
	await size.press('Enter');
	await expect.poll(adjust, OPEN).toEqual([{ at: '/title', size: 90 }]);
	await expect(title).toHaveCSS('font-size', '90px');

	// 핀을 놓는 동안에는 고른 요소의 윤곽선이 없고, 누른 물체의 둘레는 커진 제목의 자리다
	await entry(page).click();
	await expect(outline).toHaveCount(0);
	await hover(page, await at(title, 0.2, 0.5), '글');
	await page.mouse.down();
	await page.mouse.up();
	await expect(facts(page)).toContainText('named-bars/Scene.svelte', OPEN);
	const [frame, large, pin] = [await shown(page).boundingBox(), await title.boundingBox(), await region(page)];
	if (!frame || !small || !large) throw new Error('그림이 없다');
	expect(large.height).toBeGreaterThan(small.height * 1.2);
	expect((pin[3] ?? 0) * frame.width / 1280).toBeGreaterThan(small.height * 1.1);
	expect(await adjust()).toEqual([{ at: '/title', size: 90 }]);
	await button(page, '취소').click();

	// 핀을 그만두면 다시 요소를 고르고 끈다
	await page.waitForTimeout(600);
	const from = await at(title, 0.2, 0.5);
	await page.mouse.click(...from);
	await expect(outline).toBeVisible();
	await page.waitForTimeout(600);
	await page.mouse.move(...from);
	await page.mouse.down();
	await page.mouse.move(from[0] + 20, from[1] + 10, { steps: 4 });
	await page.mouse.move(from[0] + 40, from[1] + 20, { steps: 4 });
	await page.mouse.up();
	await expect.poll(adjust, OPEN).toEqual([{ at: '/title', size: 90, move: [expect.any(Number), expect.any(Number)] }]);

	// 같은 그림을 요소로는 통째로, 핀으로는 막대 하나로 고른다
	await page.mouse.click(...await at(bars, 5 / 8, 0.8));
	await expect(panel).not.toContainText('세션마다 이어진 발표');
	await entry(page).click();
	await hover(page, await at(bars, 5 / 8, 0.8), 'bar 3');
	await page.mouse.down();
	await page.mouse.up();
	await expect(facts(page)).toContainText('오후', OPEN);
	await page.keyboard.insertText('이 막대만 연한 색으로 바꿔 주세요.');
	const posted = page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/requests');
	await page.keyboard.press('Control+Enter');
	expect((await posted).status()).toBe(201);

	// 요청을 남긴 뒤에도 되돌리기는 마지막 편집인 끌기를 되돌린다
	await expect(page.locator('[data-pin-request]')).toBeVisible(OPEN);
	await button(page, '되돌리기').first().click();
	await expect.poll(adjust, OPEN).toEqual([{ at: '/title', size: 90 }]);
});
