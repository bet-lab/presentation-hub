// 덱 검사 명령(hub deck check)을 프로세스로 돌려 실제 화면에서 찾은 문제가 맞는 구간과 멈춤점에 적히는지 본다.
// 명령이 스스로 Chrome을 띄워 그리므로 시험의 page는 쓰지 않는다. 덱의 값과 종료 코드는 통합 시험이 본다.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { DeckCheckJson } from '../../src/slices/stage-build/deck-check.wire.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { putDeck } from '../helpers/decks.ts';
import { run } from '../helpers/hub-commands.ts';
import { themeCss, themeRoot } from '../helpers/theme.ts';

const COMMAND = join(HUB, 'build/hub.js');
let content: { root: string; cleanup(): Promise<void> } | undefined;

/** 준비 약속을 끝내지 않는 장면. 진행도 0.5에서만 멈춘다 */
const STUCK = {
	'scene.ts': `import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: 'stuck-half', version: 1, name: '중간에 멈추는 장면', kind: 'slide', props: {} });\n`,
	'preview.json': '{}\n',
	'Scene.svelte': `<script lang="ts">
	import { useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { canvas, progress }: SceneInput = $props();
	const hold = useHold();
	$effect(() => {
		if (progress === 0.5) hold(new Promise<void>(() => {}));
	});
</script>

<div style:width="{canvas.width}px" style:height="{canvas.height}px">{progress}</div>
`
};

/** 도착 화면(진행도 0)의 준비 약속을 끝내지 않는 장면 */
const STUCK_START = {
	...STUCK,
	'scene.ts': STUCK['scene.ts'].replace("id: 'stuck-half'", "id: 'stuck-start'").replace('중간에', '도착에서'),
	'Scene.svelte': STUCK['Scene.svelte'].replace('progress === 0.5', 'progress === 0')
};

/** 끝 진행도까지 투명한 채로 캔버스 밖에서 기다리다가 들어오는 글이 있는 장면 */
const WAITS = {
	'scene.ts': `import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: 'waits-outside', version: 1, name: '밖에서 기다리는 글', kind: 'slide', props: {} });\n`,
	'preview.json': '{}\n',
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas, progress }: SceneInput = $props();
	const shown = $derived(progress === 1);
</script>

<div style:position="relative" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<p style:position="absolute" style:top="100px" style:width="300px" style:left={shown ? '100px' : '1500px'} style:opacity={shown ? 1 : 0}>들어오는 글</p>
	<div style:position="absolute" style:top="200px" style:width="300px" style:left="1100px" style:opacity={shown ? 1 : 0}><p>걸쳐서 나타나는 글</p></div>
</div>
`
};

/** 낮은 상자에 담아 아래로 넘친 글. clip 이면 상자가 넘친 부분을 자른다 */
const TALL_TEXT = {
	'scene.ts': `import { boolean, defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: 'tall-text', version: 1, name: '넘치는 글', kind: 'slide', props: { clip: boolean({ label: '자르기' }) } });\n`,
	'preview.json': '{ "clip": true }\n',
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas, props }: SceneInput = $props();
</script>

<section style:position="relative" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div style:position="absolute" style:left="80px" style:top="500px" style:width="500px" style:height="100px" style:overflow={props.clip ? 'hidden' : 'visible'}>
		<p style:margin="0" style:font-size="24px" style:line-height="1.4">{'넘친 줄 '.repeat(50)}</p>
	</div>
</section>
`
};

/** 판 1로 적은 구간의 값을 옮기다가 던지는 장면 */
const BAD_MIGRATE = {
	'scene.ts': `import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({\n\tid: 'bad-migrate', version: 2, name: '옮기지 못하는 장면', kind: 'slide', props: {},\n\tmigrate: () => { throw new Error('옛 값을 읽을 수 없다'); }\n});\n`,
	'preview.json': '{}\n',
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<div style:width="{canvas.width}px" style:height="{canvas.height}px"></div>
`
};

/** 제목 아래의 네모 하나. framed 면 공용 틀에 넣어 가운데에서 shift 만큼 옮기고, 아니면 top 에 놓는다 */
const PLACED = {
	'scene.ts': `import { boolean, defineScene, number, text } from '@presentation-hub/scene-kit';\n\nexport default defineScene({
	id: 'placed', version: 1, name: '네모 하나', kind: 'slide', continuable: true,
	props: {
		title: text({ label: '제목' }), subtitle: text({ label: '부제' }), heading: boolean({ label: '제목 요소' }), ruled: boolean({ label: '머리말과 밑줄' }),
		framed: boolean({ label: '공용 틀' }), free: boolean({ label: '일부러 치우치게 둠' }), overlap: boolean({ label: '일부러 겹침' }),
		top: number({ label: '위' }), height: number({ label: '높이' }), shift: number({ label: '옮긴 거리' }), late: number({ label: '끝에서 늘어나는 높이' })
	}
});\n`,
	'preview.json': '{}\n',
	'Scene.svelte': `<script lang="ts">
	import { centeredBody, type SceneInput } from '@presentation-hub/scene-kit';

	let { canvas, props, progress }: SceneInput = $props();
	const height = $derived(Number(props.height) + (progress === 1 ? Number(props.late) : 0));
	const top = $derived(props.framed ? props.shift : Number(props.top) + (progress === 0.5 ? Number(props.shift) : 0));
</script>

<section
	style={props.framed ? centeredBody(canvas) : undefined} style:position="relative"
	style:width="{canvas.width}px" style:height="{canvas.height}px" data-off-center={props.free} data-subtitle-overlap={props.overlap}
>
	<header class:loose={!props.framed}>
		{#if props.ruled}<h2>머리말</h2>{/if}
		<svelte:element this={props.heading ? 'h1' : 'div'} class="title">{props.title}</svelte:element>
		{#if props.subtitle}<p>{props.subtitle}</p>{/if}
		{#if props.ruled}<div class="rule"></div>{/if}
	</header>
	<div class="box" class:loose={!props.framed} style:top="{top}px" style:height="{height}px"></div>
</section>

<style>
	section { background: var(--color-slide-bg); }
	.loose { position: absolute; left: 80px; top: 56px; }
	.title { margin: 0; white-space: pre-line; font-size: 40px; line-height: 1.2; }
	h2 { margin: 0 0 12px; font-size: 20px; line-height: 1.2; }
	p { margin: 8px 0 0; font-size: 24px; line-height: 1.4; }
	.rule { margin-top: 12px; width: 600px; height: 2px; background: var(--color-accent); }
	.box { position: relative; width: 600px; background: var(--color-accent); }
	.box.loose { position: absolute; }
	section[data-off-center="true"] .box { transform: perspective(900px) rotateY(12deg); transform-origin: top left; }
</style>
`
};

/** 글자 크기의 경우 하나씩. 기본 테마의 단계는 16, 20, 24, 28, 32, 36, 40, 48, 56, 64다 */
const LETTERS = {
	'scene.ts': `import { defineScene, text } from '@presentation-hub/scene-kit';\n\nexport default defineScene({
	id: 'letters', version: 1, name: '글자 크기', kind: 'slide', props: { show: text({ label: '경우' }) }
});\n`,
	'preview.json': '{}\n',
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas, props, progress }: SceneInput = $props();
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px" data-off-center>
	{#if props.show === 'small'}
		<p style:font-size="24px">읽을 글</p>
		{#if progress === 1}<p style:font-size="11px">너무 작은 글</p>{/if}
		<svg width="300" height="100" viewBox="0 0 600 200"><text x="0" y="40" font-size="20">줄여 넣은 그림의 이름</text></svg>
	{:else if props.show === 'off'}
		<div style:transform="scale(0.75)"><p style:font-size="40px">줄여 놓은 글</p></div>
		<svg width="600" height="100" viewBox="0 0 300 50"><foreignObject width="300" height="50"><p style:font-size="13px">그림 안의 문단</p></foreignObject></svg>
	{:else if props.show === 'zoomed'}
		<div style:zoom="0.5" style:transform="scale(0.5)">
			<p style:font-size="40px">두 번 줄인 글</p>
			<svg width="600" height="120"><text x="0" y="60" font-size="44">두 번 줄인 그림</text></svg>
		</div>
	{:else if props.show === 'broken'}
		<svg {@attach () => { Reflect.set(SVGGraphicsElement.prototype, 'getScreenCTM', null); }}><text y="40" font-size="9">읽지 못할 글</text></svg>
	{:else if props.show === 'many'}
		{#each [16, 20, 24, 28, 32, 36, 40, 96] as size (size)}<p style:font-size="{size}px">크기 {size}</p>{/each}
	{:else if props.show === 'fits'}
		<svg width="300" height="100" viewBox="0 0 600 200"><text x="0" y="60" font-size="48">절반으로 줄인 글 24</text></svg>
		<p style:font-size="24px">10<sup style:font-size="12px">27</sup> 그리고 <i style:font-size="22px">x</i>와 → <span style:font-size="9px">→</span></p>
		<svg width="600" height="100"><text x="0" y="60" font-size="48">1,204<tspan font-size="26" dx="2">kW</tspan></text></svg>
		<p style:font-size="40px">3.1 <span style:font-size="22px">MB</span></p>
		<p style:font-size="150px" style:margin="0">0.20</p>
	{:else if props.show === 'apart'}
		<div style:transform="perspective(900px) rotateX(50deg)"><p style:font-size="30px">눕힌 바닥에 그린 글</p></div>
		<svg width="600" height="100"><text transform="matrix(0.8 0.3 -0.8 0.3 60 10)" font-size="30">기울어진 면의 글</text></svg>
		<p style:font-size="11px" style:opacity="0.2">아직 흐린 글</p>
		<div style:opacity="0.6"><p style:font-size="11px" style:opacity="0.6">겹쳐서 흐린 글</p></div>
		<p style:font-size="11px" style:position="absolute" style:left="2000px">화면 밖의 글</p>
		<div style:height="0" style:overflow="hidden"><p style:font-size="11px">접어 둔 상자의 글</p></div>
		<p style:font-size="24px">줄 안의 <span style:font-size="24px" style:transform="scale(0.4)">변형은 걸리지 않는다</span></p>
	{:else if props.show === 'plot-loud'}
		<svg width="600" height="60"><text class="axis" y="30" data-plot-text="axis-name">열수요 (kW)</text></svg>
		<ul data-plot-text="legend"><li class="strong">측정</li><li class="ink">예측</li><li class="large">큰 이름</li><li>{#if progress === 1}<b>기준</b>{/if}</li></ul>
		<p data-plot-text="legends">잘못 적은 역할</p>
	{:else if props.show === 'plot-moved'}
		<!-- 그래프를 담은 상자를 편집기에서 옮겨도, 작은 그래프의 크기를 일부러 다르게 두어도 강약은 본다 -->
		<div data-free-size>
			<p style:font-size="12px" data-plot-text="axis-name">작은 축 이름</p>
			<p style:font-size="16px" data-plot-text="legend">더 큰 범례</p>
			<p class="strong" style:font-size="12px" data-plot-text="tick">사람이 굵게 둔 눈금</p>
		</div>
	{:else if props.show === 'plot-quiet'}
		<svg width="600" height="60"><text class="axis" y="30" data-plot-text="axis-name">열수요 (kW)</text></svg>
		<ul data-plot-text="legend"><li class="soft">측정</li><li class="ink" style:opacity="0.5">흐린 예측</li></ul>
		<p class="series" data-plot-text="name">계열의 색으로 쓴 이름</p>
		<p class="ink" style:background="linear-gradient(#fff, #ddd)" data-plot-text="name">그림 위의 이름</p>
		<p class="strong ink" data-plot-text="value-strong">6.2</p>
		<svg width="600" height="60"><g data-plot-text="name">
			<text class="ink" y="30" fill-opacity="0.55">절반쯤 비치는 이름</text>
			<text y="55" fill="none" stroke="#52525b" stroke-width="0.8">색을 채우지 않은 이름</text>
		</g></svg>
		<!-- 그래프 글자의 세 크기는 본문의 가짓수에 들지 않는다 -->
		<p style:font-size="var(--chart-tick-font-size)" data-plot-text="tick">80</p>
		<p style:font-size="var(--chart-legend-font-size)" style:color="var(--chart-legend-color)" data-plot-text="legend">기준</p>
		{#each [24, 28, 32, 36, 40] as size (size)}<p style:font-size="{size}px" style:margin="0">본문 {size}</p>{/each}
	{:else if props.show === 'picture'}
		<!-- 도식이다. 물체의 이름은 굵고 짙어도 된다 -->
		<svg width="600" height="160"><rect width="160" height="100" fill="#dddddd" /><text class="strong ink" x="20" y="130">건물 4</text></svg>
		<svg width="600" height="60"><text class="axis" y="30" data-plot-text="axis-name">열수요 (kW)</text></svg>
	{:else}
		<div data-free-size={props.show === 'marked'}><p style:font-size="11px">일부러 작게 둔 글</p></div>
	{/if}
</section>

<style>
	section { box-sizing: border-box; padding: 40px 80px; overflow: hidden; }
	p { width: max-content; margin: 8px 0; line-height: 1.3; }
	svg { display: block; }
	ul { margin: 0; padding: 0; list-style: none; font-size: 20px; color: var(--chart-legend-color); }
	[data-plot-text] { font-size: 20px; }
	.axis { fill: var(--chart-label-color); }
	.ink { color: var(--color-text-primary); fill: var(--color-text-primary); }
	.soft { font-weight: var(--chart-legend-font-weight); }
	.strong { font-weight: 600; font-size: 20px; }
	.large { font-size: 28px; }
	.series { color: var(--chart-series-4); }
</style>
`
};

/** 제목과 부제의 정렬, 소수점 좌표, 옆 단과 제목 장식을 함께 검사한다. */
const SPACING = {
	...LETTERS,
	'scene.ts': LETTERS['scene.ts'].replace("id: 'letters'", "id: 'spacing-case'").replace('글자 크기', '부제 간격'),
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	let { props, progress }: SceneInput = $props();
	const show = $derived(String(props.show));
</script>

<section class={show} data-off-center={show !== 'band'}>
	<div class="heading">
		<h1>제목</h1>
		{#if show === 'legend'}
			<h2>범례</h2>
		{:else if show === 'axis'}
			<p class="unit">단위</p><span class="tick">10</span>
		{:else if show === 'diagonal'}
			<div class="corner"><p>부제 한 줄</p></div>
		{:else}
			<p>부제 한 줄</p>
		{/if}
		{#if show !== 'appear' || progress > 0}
			<div class="figure" style:margin-top={(Number(show) || 80) + 'px'}></div>
		{/if}
	</div>
	{#if show === 'side'}<aside>옆 단의 글</aside>{/if}
	{#if show === 'stripe' || show === 'band' || show === 'rule'}<div class="decoration"></div>{/if}
</section>

<style>
	section { position: relative; width: 100%; height: 100%; }
	.heading { position: absolute; top: 56px; left: 80px; width: 900px; z-index: 1; }
	h1 { margin: 0; font-size: 40px; line-height: 1.2; }
	p, h2 { margin: 8.3px 0 0; font-size: 24px; line-height: normal; }
	.figure { height: 240px; background: #c44; }
	aside { position: absolute; right: 0; top: 0; width: 260px; height: 450px; background: #444; }
	.decoration { position: absolute; top: 0; left: 0; background: #aac; }
	.stripe .decoration { width: 8px; height: 100%; }
	.band .decoration { width: 100%; height: 152px; }
	.rule .decoration { top: 152px; width: 100%; height: 2px; }
	.gradient { background: linear-gradient(90deg, white, #ccd); }
	.corner { position: relative; width: max-content; }
	.corner::after { content: ''; position: absolute; left: calc(100% + 12px); top: calc(100% + 9px); width: 40px; height: 60px; background: #444; }
	.small p { font-size: 16px; }
	.offset p { margin-left: 8px; }
	.distant p { margin-top: 24px; }
	.right .heading { left: auto; right: 80px; text-align: right; }
	.low .heading { top: 170px; }
	.center .heading { left: 190px; top: 290px; text-align: center; }
</style>
`
};

/** 부제에 닿은 그림과, 그림을 가리도록 부제를 나중에 그린 경우. */
const TOUCHING = {
	...SPACING,
	'scene.ts': SPACING['scene.ts'].replace("id: 'spacing-case'", "id: 'touching'"),
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	let { props }: SceneInput = $props();
	const show = $derived(String(props.show));
</script>

<section data-off-center>
	{#if show.startsWith('frame')}
		<div style="--centered-body: 1; position: absolute; inset: 56px 80px 60px">
			<header>
				<h1>제목</h1><p style:margin-top="8px">부제 한 줄</p>
				{#if show === 'frame-rule'}<div class="rule"></div>{/if}
			</header>
			<div class="box" style:margin-top={show === 'frame-negative' ? '-6px' : '0px'}></div>
		</div>
	{:else}
		<h1 class="placed">제목</h1>
		{#if show === 'bars'}
			<svg width="600" height="300" style="position:absolute; left:90px; top:138px">
				{#each [0, 50, 100] as x (x)}<rect {x} width="30" height="300" fill="#c44" />{/each}
			</svg>
		{:else if show === 'grid'}
			{#each [149, 229, 309, 389] as y (y)}<div class="placed rule" style:top={y+'px'}></div>{/each}
		{:else if show === 'wide'}
			<div class="placed box" style="left:0; top:135px; width:100%"></div>
		{:else if show === 'paragraphs'}
			<div class="placed box" style="left:300px; top:146px"></div>
		{:else}
			<div class="placed box" style:top={(Number(show) || 147)+'px'}></div>
		{/if}
		{#if show === 'paragraphs'}
			<p class="placed">그림의 왼쪽 끝보다 길게 이어지는 부제의 첫 문단</p>
			<p class="placed" style:top="146px">둘째</p>
		{:else}
			<svelte:element this={show === 'h2' || show === 'h3' ? show : 'p'} class="placed sub">부제 한 줄</svelte:element>
		{/if}
	{/if}
</section>

<style>
	section { position: relative; width: 1280px; height: 720px; }
	.placed { position: absolute; left: 80px; top: 112px; }
	h1 { margin: 0; font-size: 40px; line-height: 1.2; }
	h1.placed { top: 56px; }
	p, .sub { margin: 0; font-size: 24px; line-height: 1.4; }
	.box { width: 800px; height: 300px; background: #c44; }
	.rule { width: 1000px; height: 2px; background: #888; }
	header .rule { margin-top: 8px; }
</style>
`
};

const text = (value: string, over: object = {}) =>
	({ kind: 'text', x: 80, y: 80, width: 600, height: 120, rotation: 0, group: 0, appear: 0, text: value, font: '--font-sans', color: '--color-text-primary', ...over });
const segment = (id: string, scene: string, props: object, over: object = {}) => ({ id, scene, sceneVersion: scene === 'free-layout' ? 3 : 1, seed: 1, props, beats: [], ...over });
const title = (id: string, over: object = {}) => segment(id, 'title', { title: id }, over);
const put = (root: string, id: string, segments: unknown[]) =>
	putDeck(root, id, JSON.stringify({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments }));

const check = async (deck: string) => {
	const ran = await run(process.execPath, [COMMAND, 'deck', 'check', deck, '--json', '--content', content!.root], HUB);
	return { code: ran.code, report: JSON.parse(ran.output) as DeckCheckJson };
};
const places = (report: DeckCheckJson) => report.issues.map(({ level, rule, segment: at, stop, path }) => [level, rule, at?.number, stop, path]);

test.beforeAll(async ({ browserName }, info) => {
	test.skip(info.project.name !== 'chrome', `덱 검사는 Chrome으로 그린다(${browserName} 프로젝트에서는 돌리지 않는다)`);
	content = await copyExampleContent();
	for (const [id, files] of [['stuck-half', STUCK], ['stuck-start', STUCK_START], ['waits-outside', WAITS], ['bad-migrate', BAD_MIGRATE], ['tall-text', TALL_TEXT], ['placed', PLACED], ['spacing-case', SPACING], ['touching', TOUCHING], ['labelled', LABELLED], ['letters', LETTERS]] as const) {
		const scene = join(content.root, 'scenes', id);
		await mkdir(scene, { recursive: true });
		for (const [name, source] of Object.entries(files)) await writeFile(join(scene, name), source);
	}
});
test.beforeEach(() => test.setTimeout(180_000));
test.afterAll(() => content?.cleanup());

for (const [deck, stops] of [['demo', 9], ['pages', 11]] as const) {
	test(`넘치지 않는 예제 덱 ${deck}은 모든 멈춤점을 그려 보고 경고 없이 끝난다`, async () => {
		const { code, report } = await check(deck);
		expect(report).toMatchObject({ stops, drawn: stops, issues: [] });
		expect(code).toBe(0);
	});
}

test('긴 바닥글이 본문에 닿은 장만 넘침으로 알린다', async () => {
	const boxes = [text('아래쪽 본문', { y: 610, height: 72 })];
	await putDeck(content!.root, 'footer', JSON.stringify({
		v: 1, id: 'footer', title: '공통 바닥글', canvas: { w: 1280, h: 720 }, theme: 'default',
		pageFrame: true, footer: { text: '강의 안내 '.repeat(50), date: '겨울' },
		segments: [
			segment('hidden', 'free-layout', { boxes }, { pageFrame: false }),
			segment('shown', 'free-layout', { boxes }, { source: '장별 출처' })
		]
	}));
	const { report } = await check('footer');
	expect(report.issues.filter(({ rule }) => rule === 'overflow')).toMatchObject([
		{ segment: { number: 2 }, stop: 0, message: expect.stringContaining('바닥글이 본문과 겹칩니다') }
	]);
});

test('바닥글 옆의 빈 자리와 잘려서 보이지 않는 글은 두고, 부모 상자 밖으로 넘쳐서 겹친 글은 알린다', async () => {
	await putDeck(content!.root, 'footer-ink', JSON.stringify({
		v: 1, id: 'footer-ink', title: '바닥글 위치', canvas: { w: 1280, h: 720 }, theme: 'default',
		pageFrame: true, footer: { text: '강의' },
		segments: [
			segment('next', 'free-layout', { boxes: [text('오른쪽 글', { x: 700, y: 676, width: 200, height: 24 })] }),
			segment('clipped', 'tall-text', { clip: true }, { source: '출처' }),
			segment('spill', 'tall-text', { clip: false }, { source: '출처' })
		]
	}));
	const { report } = await check('footer-ink');
	expect(report.issues.filter(({ message }) => message.includes('바닥글이 본문과 겹칩니다')).map(i => i.segment?.id)).toEqual(['spill']);
});

test('넘친 글과 걸지 못한 값을 맞는 구간, 멈춤점과 칸에 적는다', async () => {
	// 둘째 구간의 글은 첫 멈춤점에서 나타난다. 셋째 구간은 16:10으로 만들어 줄여 놓았고, 만든 비율의 아래쪽(720~800)은 안에 든다
	await put(content!.root, 'spills', [
		title('첫 장'),
		segment('boxes', 'free-layout', { boxes: [text('안에 있는 글'), text('밖으로 나간 글', { x: 1200, appear: 1 })] }, { beats: [{ at: 1 }] }),
		segment('tall', 'free-layout', { boxes: [text('안에 드는 글', { y: 705 }), text('아래로 나간 글', { y: 780 })] }, { canvas: { w: 1280, h: 800 } }),
		title('넷째', { adjust: [{ at: '/title', size: 60 }, { at: '9', tag: 'img', width: 200 }] })
	]);
	const { code, report } = await check('spills');
	expect(places(report), JSON.stringify(report.issues)).toEqual([
		['warning', 'overflow', 2, 1, '/props/boxes/1/text'],
		['warning', 'overflow', 3, 0, '/props/boxes/1/text'],
		['warning', 'adjust-not-applied', 4, null, '/adjust/1']
	]);
	expect(report.issues[0]?.message).toContain('캔버스(1280×720)');
	expect(report.issues[1]?.message).toContain('캔버스(1280×800)');
	expect(report).toMatchObject({ stops: 5, drawn: 5 });
	expect(code).toBe(0);
});

/** 제목 아래의 네모. 기본값은 위로 크게 쏠린 자리다 */
const placed = (id: string, props: object = {}, over: object = {}) => segment(id, 'placed', {
	title: `제목 ${id}`, subtitle: '', heading: true, ruled: false, framed: false, free: false, overlap: false, top: 150, height: 200, shift: 0, late: 0, ...props
}, over);
/** 부제 바로 아래에서 시작하는 이름표. 부제로 읽으면 본문 자리가 줄어 쏠림을 놓친다 */
const LABELLED = {
	...PLACED,
	'scene.ts': PLACED['scene.ts'].replace("id: 'placed'", "id: 'labelled'").replace('네모 하나', '이름표가 붙은 네모'),
	'Scene.svelte': PLACED['Scene.svelte'].replace('<div class="box"', '<span class="loose label">왼쪽을 맞춘 이름표</span>\n\t<div class="box"')
		.replace('.box {', '.label { top: 151px; font-size: 20px; line-height: 1.2; }\n\t.box {')
};
const balance = (report: DeckCheckJson) => report.issues.filter(({ rule }) => rule === 'body-off-center');

test('다 든 화면에서 그림이 쏠린 장은 경고하고 종료 코드는 0이다', async () => {
	await put(content!.root, 'uneven', [
		placed('high'),
		placed('low', { top: 460 }),
		// 제목을 h1으로 적지 않은 장면은 위쪽의 가장 큰 글로 찾는다
		placed('plain', { heading: false }),
		// 도착에서는 치우쳤고 끝에서 가운데에 선다. 그다음 장은 반대다
		placed('ends-even', { top: 209, late: 160 }, { beats: [{ at: 1 }] }),
		placed('ends-low', { top: 300, height: 160, late: 200 }, { beats: [{ at: 0.5 }, { at: 1 }] }),
		// 출처 줄과 쪽 번호는 그림으로 세지 않는다. 여러 줄이면 출처가 본문 자리까지 올라온다
		placed('sourced', {}, { source: '여러 줄로 넘어가는 긴 출처 '.repeat(24).trim() }),
		segment('labelled', 'labelled', {
			...placed('labelled').props, subtitle: '부제는 한 줄이고 그 아래의 글은 그림의 이름표다', top: 190, height: 300
		}),
		title('기본 장면')
	]);
	const file = join(content!.root, 'decks', 'uneven', 'deck.json');
	await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), pageFrame: true }));
	const { code, report } = await check('uneven');
	expect(places(report), JSON.stringify(report.issues)).toEqual([
		['warning', 'body-off-center', 1, 0, null],
		['warning', 'body-off-center', 2, 0, null],
		['warning', 'body-off-center', 3, 0, null],
		['warning', 'body-off-center', 5, 2, null],
		['warning', 'body-off-center', 6, 0, null],
		['warning', 'subtitle-gap', 7, 0, null],
		['warning', 'body-off-center', 7, 0, null]
	]);
	expect(report.issues[0]?.message).toMatch(/위로 \d+px 쏠렸습니다\. 의도한 배치면 그대로 두세요\./);
	expect(report.issues[1]?.message).toContain('아래로');
	expect(report.issues[2]?.message).toBe(report.issues[0]?.message);
	expect(report.issues[4]?.message).toBe(report.issues[0]?.message);
	expect(code).toBe(0);
});

test('부제와 그림 사이가 좁은 중간 멈춤도 재고 일부러 겹친 장과 그림 없는 장을 가른다', async () => {
	const props = { free: true, subtitle: '부제', top: 200 };
	const steps = { beats: [{ at: 0.5 }, { at: 1 }] };
	await put(content!.root, 'gaps', [
		placed('middle', { ...props, shift: -55 }, steps),
		placed('overlap', { ...props, top: 145, overlap: true }),
		placed('missing', { ...props, height: 0 }),
		placed('plain', { ...props, subtitle: '' }),
		placed('filled', { ...props, top: 145, height: 550, free: false }),
		placed('twice', { ...props, top: 154, shift: -7 }, steps),
		placed('two-lines', { ...props, title: '첫 줄\n둘째 줄', top: 193 })
	]);
	const { code, report } = await check('gaps');
	expect(code).toBe(0);
	expect(report.clearance).toHaveLength(report.stops);
	expect(report.clearance.slice(0, 7)).toMatchObject([
		{ status: 'pass' }, { status: 'warning', minimum: 16 }, { status: 'pass' },
		{ status: 'not-applicable', reason: 'intentional-overlap' }, { status: 'not-applicable', reason: 'no-figure' },
		{ status: 'not-applicable', reason: 'no-subtitle' }, { status: 'warning' }
	]);
	expect(places(report).filter(([, rule]) => String(rule).startsWith('subtitle-gap'))).toEqual([
		['warning', 'subtitle-gap', 1, 1, null],
		['warning', 'subtitle-gap', 5, 0, null],
		['warning', 'subtitle-gap', 6, 1, null],
		['warning', 'subtitle-gap', 7, 0, null]
	]);
	expect(report.issues.find(({ segment: at }) => at?.number === 6)?.message).toContain('3곳');
});

test('부제 아래만 재고 제목 장식과 범례를 구별하며 부제 후보를 구별한다', async () => {
	const cases = ['side', 'stripe', 'gradient', 'band', 'rule', '15', '16', '17', 'legend', 'small', 'offset', 'distant', 'right', 'low', 'center'];
	await put(content!.root, 'clearance', [
		...cases.map((show) => segment('case-' + show, 'spacing-case', { show })),
		segment('appear', 'spacing-case', { show: 'appear' }, { beats: [{ at: 1 }] }),
		placed('framed-rule', { framed: true, ruled: true, subtitle: '부제' }),
		segment('free', 'free-layout', { boxes: [
			text('제목', { y: 56, height: 56 }), text('부제 한 줄', { y: 116, height: 36 }),
			text('이름표', { y: 150, height: 30 })
		] }, { adjust: [40, 24, 18].map((size, i) => ({ at: '/boxes/' + i, size })) }),
		segment('diagonal', 'spacing-case', { show: 'diagonal' }),
		segment('section', 'section', { index: '1', title: '제목', subtitle: '부제' }),
		segment('axis', 'spacing-case', { show: 'axis' })
	]);
	const { code, report } = await check('clearance');
	expect(code, JSON.stringify(report.issues)).toBe(0);
	expect(report.clearance).toMatchObject([
		...Array(5).fill({ status: 'pass', gap: 80 }),
		{ status: 'warning', gap: 15 }, { status: 'pass', gap: 16 }, { status: 'pass', gap: 17 },
		{ status: 'not-applicable', reason: 'no-subtitle' },
		...Array(6).fill({ status: 'unmeasured', reason: 'uncertain-subtitle' }),
		{ status: 'not-applicable', reason: 'no-figure' }, { status: 'pass', gap: 80 },
		{ status: 'pass' }, { status: 'warning' }, { status: 'warning', gap: 9 },
		{ status: 'unmeasured', reason: 'uncertain-subtitle' }, { status: 'not-applicable', reason: 'no-subtitle' }
	]);
	const warnings = report.issues.filter(({ rule }) => rule.startsWith('subtitle-gap'));
	expect(warnings.map(({ segment: at }) => at?.number)).toEqual([6, 18, 19]);
	expect(warnings[0]?.message).toContain('data-subtitle-overlap');
	expect(warnings[1]?.message).not.toContain('data-subtitle-overlap');
	expect(warnings[1]?.message).toContain('편집기');
});

test('부제에 겹친 단색 그림, 공용 틀에 붙은 그림과 반복되는 첫 격자선을 놓치지 않는다', async () => {
	const cases = ['142', '130', 'bars', 'wide', 'frame', 'frame-negative', 'frame-rule', 'paragraphs', 'grid', 'h2', 'h3'];
	await put(content!.root, 'touching', cases.map((show) => segment('case-' + show, 'touching', { show })));
	const { code, report } = await check('touching');
	expect(code, JSON.stringify(report.issues)).toBe(0);
	expect(report.clearance).toMatchObject([
		...Array(8).fill({ status: 'warning', gap: 0 }),
		{ status: 'warning', gap: 6 },
		...Array(2).fill({ status: 'unmeasured', reason: 'uncertain-subtitle' })
	]);
	expect(report.issues.filter(({ rule }) => rule.startsWith('subtitle-gap'))).toHaveLength(9);
});

test('테마가 최솟값을 0으로 두면 간격 검사를 끈다', async () => {
	const dir = join(content!.root, 'themes', 'disabled');
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, 'theme.css'), themeCss('disabled', `${themeRoot('disabled')} { --layout-title-clearance: 0px; }`));
	await putDeck(content!.root, 'disabled', JSON.stringify({
		v: 1, id: 'disabled', title: '간격', canvas: { w: 1280, h: 720 }, theme: 'disabled',
		segments: [placed('close', { subtitle: '부제', top: 145 }), segment('low', 'spacing-case', { show: 'low' })]
	}));
	const { report } = await check('disabled');
	expect(report.clearance).toMatchObject(Array(2).fill({ status: 'not-applicable', reason: 'disabled' }));
	expect(report.issues.some(({ rule }) => rule.startsWith('subtitle-gap'))).toBe(false);
});

test('두 캔버스에서 배치 간격과 별개인 테마 최솟값을 적용한다', async () => {
	const theme = join(content!.root, 'themes', 'spacing');
	await mkdir(theme, { recursive: true });
	await writeFile(join(theme, 'theme.css'), themeCss('spacing', `${themeRoot('spacing')} {
		--layout-title-clearance: calc(20px + 4px);
		--color-accent: #cc4444;
	}`));
	for (const h of [720, 800]) {
		const id = `spacing-${h}`;
		await putDeck(content!.root, id, JSON.stringify({
			v: 1, id, title: id, canvas: { w: 1280, h }, theme: 'spacing',
			segments: [placed('first', { subtitle: '부제', top: 163, free: true })]
		}));
		const { code, report } = await check(id);
		expect(code).toBe(0);
		expect(report.clearance).toMatchObject([{ status: 'warning', minimum: 24 }]);
		expect(report.issues.find(({ rule }) => rule === 'subtitle-gap')?.message).toContain('24px');
	}
});

test('틀을 벗어난 장은 경고하지 않는다', async () => {
	await put(content!.root, 'free', [
		placed('no-title', { title: '' }),
		placed('title-only', { height: 0 }),
		placed('fills', { height: 570 }),
		placed('marked', { free: true }),
		// 제목 위의 머리말은 제목이 아니고, 제목 바로 아래의 선은 그림이 아니다
		placed('ruled', { ruled: true, top: 264, height: 300 }),
		// 뒤 구간이 이어 그리는 장면은 아직 다 들지 않았다. 다 든 그림(높이 360)은 가운데에 선다
		placed('first-half', { top: 209, late: 160 }, { part: 'halves', range: [0, 0.5], beats: [{ at: 0.5 }] }),
		placed('second-half', { top: 209, late: 160 }, { part: 'halves', range: [0.5, 1], beats: [{ at: 1 }], enter: { kind: 'continue' } })
	]);
	const { code, report } = await check('free');
	expect(report.issues).toEqual([]);
	expect(report.drawn).toBe(report.stops);
	expect(code).toBe(0);
});

test('공용 틀에 넣은 그림은 제목의 줄 수, 부제, 캔버스가 달라도 본문의 가운데에 선다', async () => {
	const long = '제목이 길어져 두 줄로 넘어가는 장에서도 그림은 남은 자리의 가운데에 서야 한다는 것을 보는 제목';
	const moved = { framed: true, shift: 60 };
	await put(content!.root, 'framed', [
		placed('one', { framed: true }),
		placed('ruled', { framed: true, ruled: true, subtitle: '밑줄이 있는 장' }),
		placed('two', { framed: true, title: long, subtitle: '부제가 있는 장이고 폭이 이백 픽셀보다 넓다' }),
		placed('tall', { framed: true }, { canvas: { w: 1280, h: 800 } }),
		placed('one-moved', moved),
		placed('ruled-moved', { ...moved, ruled: true, subtitle: '밑줄이 있는 장' }),
		placed('two-moved', { ...moved, title: long, subtitle: '부제가 있는 장이고 폭이 이백 픽셀보다 넓다' }),
		placed('tall-moved', moved, { canvas: { w: 1280, h: 800 } })
	]);
	const { report } = await check('framed');
	expect(balance(report).map(({ segment: at }) => at?.number), JSON.stringify(report.issues)).toEqual([5, 6, 7, 8]);
	// 틀의 가운데와 검사의 가운데가 같으면 옮긴 60px이 그대로 읽힌다
	for (const { message } of balance(report)) {
		const by = Number(/아래로 (\d+)px 쏠렸습니다/.exec(message)?.[1]);
		expect(Math.abs(by - 60), message).toBeLessThanOrEqual(4);
	}
});

const letters = (show: string, over: object = {}) => segment(show, 'letters', { show }, over);

test('화면에서 보이는 크기로 작은 글, 테마에 없는 크기와 너무 많은 가짓수를 알리고 종료 코드는 0이다', async () => {
	await put(content!.root, 'letters-odd', [
		letters('small', { beats: [{ at: 1 }] }), letters('off'), letters('many'),
		// 만든 비율이 달라 줄여 놓은 구간은 만든 캔버스의 크기로 읽는다
		letters('unmarked', { canvas: { w: 1280, h: 800 } }),
		letters('zoomed')
	]);
	const { code, report } = await check('letters-odd');
	expect(places(report), JSON.stringify(report.issues)).toEqual([
		['warning', 'text-too-small', 1, 0, null],
		['warning', 'font-size-off-scale', 2, 0, null],
		['warning', 'too-many-font-sizes', 3, 0, null],
		['warning', 'text-too-small', 4, 0, null],
		['warning', 'text-too-small', 5, 0, null]
	]);
	// SVG는 viewBox가 줄인 만큼, 줄여 놓은 상자는 줄인 만큼 읽는다
	expect(report.issues[0]?.message).toContain('10px 「줄여 넣은 그림의 이름」, 11px 「너무 작은 글」.');
	expect(report.issues[1]?.message).toContain('26px 「그림 안의 문단」');
	expect(report.issues[1]?.message).toContain('30px 「줄여 놓은 글」');
	expect(report.issues[2]?.message).toContain('6가지입니다(20, 24, 28, 32, 36, 40px)');
	expect(report.issues[3]?.message).toContain('11px 「일부러 작게 둔 글」');
	expect(report.issues[4]?.message).toContain('10px 「두 번 줄인 글」, 11px 「두 번 줄인 그림」');
	expect(code).toBe(0);
});

test('크기를 맞출 까닭이 없는 글은 알리지 않는다', async () => {
	await put(content!.root, 'letters-fine', [
		letters('fits'),
		letters('apart'),
		letters('marked'),
		// 편집기에서 사람이 정한 크기다
		letters('unmarked', { id: 'worn', adjust: [{ at: '1/1/1', text: '일부러 작게 둔 글', tag: 'p', size: 12 }] }),
		letters('fits', { id: 'tall', canvas: { w: 1280, h: 800 } }),
		// 크기를 읽다가 실패해도 덱의 잘못이 아니다
		letters('broken')
	]);
	const { code, report } = await check('letters-fine');
	expect(report.issues).toEqual([]);
	expect(code).toBe(0);
	expect(report.drawn).toBe(report.stops);
});

test('허브의 차트 장면은 정한 강약대로 그리고, 테마가 범례를 굵게 정하면 알린다', async () => {
	const theme = join(content!.root, 'themes', 'loud');
	await mkdir(theme, { recursive: true });
	await writeFile(join(theme, 'theme.css'), themeCss('loud', `${themeRoot('loud')} {\n\t--layout-title-max-width: 900px;\n\t--font-weight-semibold: 600;\n\t--chart-legend-font-weight: 700;\n}\n`));
	const props = {
		title: '굵은 범례', form: 'line', categories: ['1월', '2월', '3월'], series: ['측정', '예측'], values: [[1, 2, 3], [2, 3, 4]],
		showValues: false, focus: 0, xName: '', yName: '열수요', unit: 'kW', yNamePlace: 'auto', legendPlace: 'top'
	};
	for (const id of ['default', 'loud']) {
		await putDeck(content!.root, `chart-${id}`, JSON.stringify({
			v: 1, id: `chart-${id}`, title: id, canvas: { w: 1280, h: 720 }, theme: id, segments: [segment('chart', 'chart', props, { sceneVersion: 3 })]
		}));
	}
	expect((await check('chart-default')).report.issues).toEqual([]);
	const { code, report } = await check('chart-loud');
	expect(places(report), JSON.stringify(report.issues)).toEqual([['warning', 'plot-text-bold', 1, 0, null]]);
	expect(report.issues[0]?.message).toContain('범례 「측정」, 범례 「예측」.');
	expect(code).toBe(0);
});

test('장면이 그래프 글자라고 밝힌 글만 강약을 보고, 도식의 굵은 이름은 알리지 않는다', async () => {
	await put(content!.root, 'plots', [
		letters('plot-loud', { beats: [{ at: 1 }] }), letters('plot-quiet'), letters('picture')
	]);
	const { code, report } = await check('plots');
	expect(report.clearance.slice(0, 2)).toMatchObject([
		{ status: 'not-applicable', reason: 'no-subtitle' }, { status: 'not-applicable', reason: 'no-subtitle' }
	]);
	expect(places(report), JSON.stringify(report.issues)).toEqual([
		['warning', 'plot-text-bold', 1, 0, null],
		['warning', 'plot-legend-over-axis', 1, 0, null],
		['warning', 'plot-text-role', 1, 0, null]
	]);
	expect(report.issues[0]?.message).toContain('범례 「측정」, 범례 「기준」.');
	expect(report.issues[1]?.message).toContain('짙습니다: 범례 「예측」, 범례 「큰 이름」.');
	expect(report.issues[2]?.message).toContain('legends 「잘못 적은 역할」.');
	expect(code).toBe(0);
	expect(report.drawn).toBe(report.stops);
});

test('담은 상자를 옮기거나 크기를 일부러 다르게 둔 그래프도 강약을 보고, 사람이 고친 글은 알리지 않는다', async () => {
	await put(content!.root, 'plots-moved', [letters('plot-moved', {
		adjust: [{ at: '1/1', tag: 'div', move: [20, 0] }, { at: '1/1/3', text: '사람이 굵게 둔 눈금', tag: 'p', weight: 700 }]
	})]);
	const { report } = await check('plots-moved');
	expect(places(report), JSON.stringify(report.issues)).toEqual([['warning', 'plot-legend-over-axis', 1, 0, null]]);
	expect(report.issues[0]?.message).toContain('범례 「더 큰 범례」.');
});

test('투명한 채로 밖에서 기다리는 글은 알리지 않고, 나타난 멈춤점에서 나간 글은 담은 상자 말고 그 글만 알린다', async () => {
	await put(content!.root, 'waits', [segment('waits', 'waits-outside', {}, { beats: [{ at: 0.5 }, { at: 1 }] })]);
	const { report } = await check('waits');
	expect(places(report), JSON.stringify(report.issues)).toEqual([['warning', 'overflow', 1, 2, null]]);
	expect(report.issues[0]?.message).toContain('걸쳐서 나타나는 글');
});

test('준비하지 못한 멈춤점만 오류로 적고 그 뒤와 이웃 구간은 이어서 그려 본다', async () => {
	await put(content!.root, 'stuck', [
		title('첫 장'),
		segment('stuck', 'stuck-half', {}, { beats: [{ at: 0.5 }, { at: 1 }] }),
		segment('last', 'free-layout', { boxes: [text('밖으로 나간 글', { x: 1200 })] })
	]);
	const { code, report } = await check('stuck');
	expect(places(report), JSON.stringify(report.issues)).toEqual([
		['error', 'stop-not-ready', 2, 1, null],
		['warning', 'overflow', 3, 0, '/props/boxes/0/text']
	]);
	expect(report).toMatchObject({ stops: 5, drawn: 4 });
	expect(report.clearance[2]).toEqual({ segment: 2, stop: 1, status: 'unmeasured' });
	expect(code).toBe(1);
});

test('장면 대신 안내 상자가 그려지는 구간은 오류로 적고 이웃 구간은 그려 본다', async () => {
	const spill = segment('after', 'free-layout', { boxes: [text('밖으로 나간 글', { x: 1200 })] });
	await put(content!.root, 'older', [
		segment('before', 'free-layout', { boxes: [text('밖으로 나간 글', { x: 1200 })] }),
		segment('old', 'bad-migrate', {}, { beats: [{ at: 1 }] }),
		spill
	]);
	const { code, report } = await check('older');
	expect(places(report), JSON.stringify(report.issues)).toEqual([
		['warning', 'overflow', 1, 0, '/props/boxes/0/text'],
		['error', 'scene-not-migrated', 2, null, '/props'],
		['warning', 'overflow', 3, 0, '/props/boxes/0/text']
	]);
	expect(report.issues[1]?.message).toBe('슬라이드를 그리지 못했습니다: bad-migrate. 옮기는 함수(migrate)가 던졌다: 옛 값을 읽을 수 없다');
	expect(report).toMatchObject({ stops: 4, drawn: 2 });
	expect(code).toBe(1);
});

// 문서는 늘 자리 0에서 열리고 둘째 구간도 미리 그려, 첫째와 둘째 구간의 도착은 문서를 새로 열 때마다 다시 실패한다
for (const number of [1, 2]) {
	test(`${number}번 구간의 도착이 준비되지 않으면 그 도착만 준비 실패로 적고 뒤 구간까지 그려 본다`, async () => {
		const segments: unknown[] = [title('첫 장'), segment('last', 'free-layout', { boxes: [text('밖으로 나간 글', { x: 1200 })] })];
		segments.splice(number - 1, 0, segment('stuck', 'stuck-start', {}, { beats: [{ at: 0.5 }, { at: 1 }] }));
		await put(content!.root, `stuck-${number}`, segments);
		const { code, report } = await check(`stuck-${number}`);
		expect(places(report), JSON.stringify(report.issues)).toEqual([
			['error', 'stop-not-ready', number, 0, null],
			['error', 'stops-not-drawn', number, null, null],
			['warning', 'overflow', 3, 0, '/props/boxes/0/text']
		]);
		expect(report.issues[1]?.message).toContain('이 구간의 정지 자리 2개를 그려 보지 못했습니다.');
		expect(report).toMatchObject({ stops: 5, drawn: 2 });
		expect(code).toBe(1);
	});
}

test('그리다가 중단해도 브라우저와 임시 폴더를 남기지 않는다', async () => {
	// 함께 도는 다른 시험의 브라우저 폴더와 섞이지 않게 임시 폴더를 따로 준다
	const temp = await mkdtemp(join(tmpdir(), 'deck-check-spec-'));
	try {
		const child = spawn(process.execPath, [COMMAND, 'deck', 'check', 'pages', '--content', content!.root], {
			cwd: HUB, stdio: 'ignore', env: { ...process.env, TMPDIR: temp }
		});
		const ended = new Promise<number | null>((resolve) => child.once('close', resolve));
		const browser = async () => (await readdir(temp)).some((name) => name.startsWith('playwright_chromiumdev_profile-'));
		// 브라우저가 뜬 뒤에 끊는다
		await expect.poll(browser, { timeout: 60_000 }).toBe(true);
		expect((await readdir(temp)).some((name) => name.startsWith('ph-deck-check-'))).toBe(true);
		child.kill('SIGINT');
		expect(await ended).toBe(130);
		// Linux에서는 강제로 끝낸 Chrome의 소켓 폴더와 Node의 node-compile-cache가 남는다. 명령의 결함이 아니므로 명령이 만든 것만 본다
		const made = async () => (await readdir(temp)).filter((name) => /^(ph-deck-check-|playwright_chromiumdev_profile-)/.test(name));
		await expect.poll(made, { timeout: 10_000 }).toEqual([]);
		const { output } = await run('ps', ['-axo', 'command='], HUB);
		expect(output.split('\n').filter((line) => line.includes(temp))).toEqual([]);
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
});
