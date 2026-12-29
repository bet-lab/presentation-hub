/**
 * 장면 코드만 달라진 구간을 실제 Chrome 으로 그려 앞뒤가 같은지 본다. 실제 Git 저장소의 두 커밋에서 작은 세대를 짓고, 같은 값의 구간을 두
 * 코드로 넘겨 본다. 무엇을 그려 볼지 고르는 규칙은 former-looks.test.ts 가 본다.
 */
import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { samePlaybacks } from '../../src/slices/capture/index.server.ts';
import { keepFormerLooks, type DeckJson, type DrawnPairJson, type SegmentJson } from '../../src/slices/deck-editing/index.server.ts';
import { createSamePictures, createSceneCodes } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { HUB } from '../helpers/build.ts';
import { pinnedRepo, sceneTs, type PinnedRepo } from '../helpers/pinned.ts';

const run = promisify(execFile);

/** 상자 하나를 그리는 장면. style 은 상자의 자리와 색을 정하는 식이다 */
const box = (script: string, style: string) => `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	${script}
	let { progress, time }: SceneInput = $props();
</script>
<div class="box" style={(void progress, void time, ${style})}></div>
<style>.box { position: absolute; top: 200px; left: 100px; width: 200px; height: 200px; background: #336699; }</style>
`;
/** 창 전체에서 누르기를 듣는 장면. hit 은 처리기의 몸이다 */
const pressed = (hit: string, on = 0.5) => box(
	`let on = $state(false);\n\t$effect(() => { const add = (event: PointerEvent) => { void 0; ${hit} }; window.addEventListener('pointerdown', add); return () => window.removeEventListener('pointerdown', add); });`,
	`'opacity: ' + (on ? ${on} : 1)`
);
/** 조건이 맞을 때만 누르기를 받는 장면. 조건이 맞지 않는 동안 처리기는 아무 일도 하지 않는다 */
const asked = (when: string) => pressed(`if (${when}) show();`).replace('$effect', '\n\tconst show = () => { on = true; };\n\t$effect');
/** 요소 하나가 화면에서 몇 배로 그려지는지(zoom)를 재는 장면 */
const measured = (style: string) => box(
	`let node: HTMLElement;\n\tlet zoom = $state(0);\n\t$effect(() => { void progress; zoom = (node.getBoundingClientRect().width / 200) * devicePixelRatio; });`, style
).replace('<div', '<div bind:this={node}');
const moved = (at: string) => `'transform: translateX(' + (${at}) * 700 + 'px)'`;
const SHADER = `
export function paint(canvas: HTMLCanvasElement, x: number): void {
	const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
	if (!gl) throw new Error('WebGL 을 쓸 수 없다');
	const program = gl.createProgram();
	const add = (kind: number, source: string) => {
		const shader = gl.createShader(kind);
		if (!shader) throw new Error('셰이더를 만들지 못했다');
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		gl.attachShader(program, shader);
	};
	add(gl.VERTEX_SHADER, \`#version 300 es
void main() { vec2 at = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; gl_Position = vec4(at, 0.0, 1.0); }\`);
	add(gl.FRAGMENT_SHADER, \`#version 300 es
precision highp float;
uniform float at;
out vec4 color;
void main() {
	float near = 1.0 - smoothstep(0.0, 1.0, at);
	color = vec4(near, 0.4, 0.6, 1.0);
}\`);
	gl.linkProgram(program);
	gl.useProgram(program);
	gl.uniform1f(gl.getUniformLocation(program, 'at'), x);
	gl.drawArrays(gl.TRIANGLES, 0, 3);
}
`;
// Linux Chrome에서 1.5배로 확대할 때 WebGL 원본이 같아도 그라데이션의 보간 결과가 한 단계씩 달라진다.
// 진행도에 따라 면 전체의 색을 바꿔, 보간 없이 셰이더의 출력을 화소 단위로 비교한다.
const SHADER_SCENE = `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import { paint } from '../_shared/shader.ts';
	let { progress }: SceneInput = $props();
	let canvas: HTMLCanvasElement;
	$effect(() => paint(canvas, progress));
</script>
<canvas bind:this={canvas} width="600" height="300"></canvas>
`;
const SCENES = [
	'spare', 'even', 'shader', 'shader-move', 'between', 'arrive', 'press', 'toggle', 'double', 'spot', 'late', 'flash', 'middle', 'large', 'dense', 'small', 'small-between', 'tool', 'fields', 'broken'
];
/** 창에 물어 누르기를 받는 장면. 글에서 먼저 걸리므로 그려 보는 쪽에 바로 묻는다 */
const BY_WINDOW = ['global', 'alias', 'full', 'focus', 'wide', 'was-wide', 'waiting'];
const files = {
	'scenes/_shared/palette.ts': `export const PALETTE = { box: '#884422', spare: '#111111' };\n`,
	'scenes/_shared/steps.ts': `export function along(progress: number): number {\n\treturn progress * progress;\n}\n`,
	'scenes/_shared/shader.ts': SHADER,
	'scenes/_shared/tool.ts': `export function onTool(pick: (x: number) => void): () => void {
	let held = false;
	const over = (event: PointerEvent) => {
		if (document.documentElement.getAttribute('data-tool') !== 'select') return;
		held = true;
		pick(event.clientX);
	};
	const press = (event: PointerEvent) => {
		over(event);
		if (held && event.button === 0) pick(0);
	};
	addEventListener('pointermove', over, true);
	addEventListener('pointerdown', press, true);
	return () => {
		removeEventListener('pointermove', over, true);
		removeEventListener('pointerdown', press, true);
	};
}
`,
	// 쓰지 않는 값
	'scenes/spare/Scene.svelte': box(`import { PALETTE } from '../_shared/palette.ts';`, `'background: ' + PALETTE.box`),
	// 함수 안의 결과가 같은 줄
	'scenes/even/Scene.svelte': box(`import { along } from '../_shared/steps.ts';`, moved('along(progress)')),
	// 같은 셰이더에 결과가 그대로인 줄을 더한다. 두 번째 장면만 움직이는 도중의 색도 바꾼다
	'scenes/shader/Scene.svelte': SHADER_SCENE,
	'scenes/shader-move/Scene.svelte': SHADER_SCENE,
	// 멈춘 화면은 같고 넘기는 동안의 연출만 다르다
	'scenes/between/Scene.svelte': box('', moved('progress')),
	// 멈춘 뒤의 화면은 같고 들어올 때의 연출만 다르다
	'scenes/arrive/Scene.svelte': box('', `'opacity: ' + Math.min(1, time / 1.5)`),
	// 누르면 달라진다
	'scenes/press/Scene.svelte': box(
		`let on = $state(0);\n\t$effect(() => { const add = () => { on += 1; }; window.addEventListener('pointerdown', add); return () => window.removeEventListener('pointerdown', add); });`,
		`'opacity: ' + (on ? 0.5 : 1)`
	),
	// 누를 때마다 켜지고 꺼진다
	'scenes/toggle/Scene.svelte': pressed('on = !on;'),
	// 짧은 사이에 두 번 눌러야 달라진다
	'scenes/double/Scene.svelte': pressed('if (time - last < 0.2) on = true; last = time;').replace('let on', 'let last = -1;\n\tlet on'),
	// 화면의 작은 자리를 눌러야 달라진다
	'scenes/spot/Scene.svelte': pressed('if (Math.hypot(event.clientX - 333, event.clientY - 111) < 2) on = true;'),
	// 누른 자리를 전역의 event 로 본다
	'scenes/global/Scene.svelte': pressed(`const now = Reflect.get(window, 'event'); if (now && Math.hypot(now.clientX - 333, now.clientY - 111) < 2) on = true;`),
	// 전체 화면일 때만 누르기를 받는다. 그려 보는 창은 전체 화면이 아니다
	'scenes/full/Scene.svelte': asked('document.fullscreenElement'),
	// 어느 요소에 초점이 있을 때만 누르기를 받는다
	'scenes/focus/Scene.svelte': asked(`document.activeElement?.id === 'cue'`),
	// 화면이 넓을 때만 누르기를 받는다. 조건을 미리 만들어 둔 물체에 묻는다
	'scenes/wide/Scene.svelte': asked('wide.matches').replace('let on', `const wide = matchMedia('(min-width: 9000px)');\n\tlet on`),
	// 넓은지를 시작할 때 한 번만 물어 둔다. 누를 때는 아무것도 묻지 않는다
	'scenes/was-wide/Scene.svelte': asked('wide').replace('let on', `const wide = matchMedia('(min-width: 9000px)').matches;\n\tlet on`),
	// 견주는 동안에는 오지 않는 때를 기다린다
	'scenes/waiting/Scene.svelte': asked('ready').replace('let on', `let ready = false;\n\t$effect(() => { if (time > 600) ready = true; });\n\tlet on`),
	// 듣는 함수를 다른 이름으로 부른다
	'scenes/alias/Scene.svelte': box(
		`let on = $state(false);\n\tconst { addEventListener: hear } = window;\n\t$effect(() => hear('keydown', ({ key }) => { if (key === 'q') on = true; }));`, `'opacity: ' + (on ? 0.5 : 1)`
	),
	// 들어오는 전환이 길어야 보인다
	'scenes/late/Scene.svelte': box('', `'opacity: ' + (phase === 'entering' && time > 0.6 ? 0.5 : 1)`).replace('progress, time }', 'progress, time, phase }'),
	// 들어오는 동안과 넘기는 도중에 잠깐만 보인다
	'scenes/flash/Scene.svelte': box('', `'opacity: ' + (phase === 'entering' && time < 0.25 ? 0.5 : 1)`).replace('progress, time }', 'progress, time, phase }'),
	'scenes/middle/Scene.svelte': box('', `'opacity: ' + (progress > 0.45 && progress < 0.65 ? 0.5 : 1)`),
	// 큰 화면에서만 다르다. 요소가 화면에서 차지하는 크기를 잰다
	'scenes/large/Scene.svelte': measured(`'opacity: ' + (zoom / devicePixelRatio > 1.25 ? 0.5 : 1)`),
	// 캔버스 크기의 1배 화면에서만 다르다. 썸네일과 PDF 가 이 화면이다. 뒤의 것은 넘기는 동안만 다르다
	'scenes/small/Scene.svelte': measured(`'opacity: ' + (zoom < 1.2 ? 0.5 : 1)`),
	'scenes/small-between/Scene.svelte': measured(`'opacity: ' + (zoom < 1.2 && progress > 0.2 && progress < 0.8 ? 0.5 : 1)`),
	// 배율이 높은 화면에서만 다르다
	'scenes/dense/Scene.svelte': box('', `'opacity: ' + (devicePixelRatio > 1 ? 0.5 : 1)`),
	// 멈춘 뒤에도 오래 움직인다. 같은 때를 보지 않으면 같은 그림도 다르게 나온다
	'scenes/steady/Scene.svelte': box('', moved('time / 8')),
	// 발표에서는 켜지지 않는 도구가 누르기를 듣는다
	'scenes/tool/Scene.svelte': box(
		`import { onTool } from '../_shared/tool.ts';\n\tlet on = $state(false);\n\t$effect(() => onTool((x) => { on = x > 0; }));`, `'opacity: ' + (on ? 0.5 : 1)`
	),
	// 그림은 같고 칸의 이름만 다르다
	'scenes/fields/Scene.svelte': box('', moved('progress')),
	// 앞 커밋의 코드를 지을 수 없다
	'scenes/broken/Scene.svelte': box(`import { none } from './none.ts';\n\tvoid none;`, moved('progress')),
	...Object.fromEntries([...SCENES, ...BY_WINDOW, 'steady'].map((id) => [`scenes/${id}/scene.ts`, sceneTs(id)]))
};
const swap = (path: keyof typeof files, from: string, to: string) => {
	const text = files[path];
	if (!text.includes(from)) throw new Error(path);
	return { [path]: text.replace(from, () => to) };
};
const edited = {
	...swap('scenes/_shared/palette.ts', '#111111', '#222222'),
	...swap('scenes/_shared/steps.ts', '\treturn', '\tif (progress < 0) return 0;\n\treturn'),
	...swap('scenes/_shared/shader.ts', '\tcolor =', '\tnear = clamp(near, 0.0, 1.0);\n\tcolor ='),
	...swap('scenes/shader-move/Scene.svelte', 'paint(canvas, progress)', 'paint(canvas, progress * progress)'),
	...swap('scenes/between/Scene.svelte', '(progress) *', '(progress * progress) *'),
	...swap('scenes/arrive/Scene.svelte', 'time / 1.5', 'time * time / 2.25'),
	...swap('scenes/press/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/toggle/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/double/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/spot/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/global/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/full/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/focus/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/wide/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/was-wide/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/waiting/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/alias/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/late/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/flash/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/middle/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/large/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/small/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/small-between/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/dense/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/tool/Scene.svelte', '0.5 : 1', '0.4 : 1'),
	...swap('scenes/steady/Scene.svelte', 'time / 8', 'time * 0.125'),
	'scenes/fields/scene.ts': sceneTs('fields').replace('제목', '큰 제목'),
	...swap('scenes/broken/Scene.svelte', `import { none } from './none.ts';\n\tvoid none;`, '')
};

const segment = (id: string, scene = id): SegmentJson =>
	({ id, scene, sceneVersion: 1, seed: 1, props: { title: id }, beats: [{ at: 1, dur: 900 }], enter: { kind: 'crossfade', dur: 900 }, notes: '말할 것' });
const deckOf = (...segments: SegmentJson[]): DeckJson =>
	({ v: 1, id: 'talk', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments });

let repo: PinnedRepo;
let before: string;
let after: string;
beforeAll(async () => {
	repo = await pinnedRepo();
	before = await repo.commit(files);
	after = await repo.commit(edited);
}, 60_000);
afterAll(() => repo.cleanup());

const serveMedia = async () => new Response(null, { status: 404 });
const drawer = (limits = { totalMs: 240_000, drawingMs: 200_000 }, hubRoot = HUB) =>
	createSamePictures({ hubRoot, contentRoot: repo.root, testResources: false, limits }, { expandDeck, samePlaybacks, serveMedia });
const pairOf = (deck: DeckJson, { id, scene }: SegmentJson): DrawnPairJson =>
	({ deck, segment: id, before: `${scene}@${before}`, after: `${scene}@${after}` });
const pairsOf = (...scenes: string[]) => {
	const deck = deckOf(...scenes.map((scene) => segment(scene)));
	return deck.segments.map((one) => pairOf(deck, one));
};
/** 이 시험이 띄운 채 남은 프로세스와, 지우지 않은 임시 폴더 */
async function leftovers(): Promise<string[]> {
	const { stdout } = await run('ps', ['-A', '-o', 'pid=,ppid=,command=']);
	const rows = stdout.split('\n').map((row) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row)).filter((row) => row !== null);
	const mine = rows.filter(([, , parent, command]) => Number(parent) === process.pid && /builder\.js|chrome/i.test(command));
	const folders = (await readdir(tmpdir())).filter((name) => name.startsWith(`ph-write-${process.pid}-`));
	return [...mine.map(([, , , command]) => command.slice(0, 80)), ...folders];
}
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

it('화면이 모두 같은 구간에만 앞 모습을 남기지 않는다. 멈춘 화면이 같아도 움직임이나 누른 뒤가 다르면 남긴다', async () => {
	const report = quiet();
	const deck = deckOf(
		...SCENES.map((scene) => segment(scene)), segment('again', 'spare')
	);
	const text = JSON.stringify(deck);
	const drawn: string[][] = [];
	const same = drawer();
	const { decks, unkept } = await keepFormerLooks({
		live: before, merged: after, made: '2026-12-25', decks: [{ id: 'talk', before: text, after: text }]
	}, {
		...createSceneCodes(repo.root, join(HUB, 'build/compare-scenes.js')),
		samePictures: async (commit, pairs) => {
			drawn.push(pairs.map(({ segment }) => segment));
			return same(commit, pairs);
		}
	});
	const messages = report.mock.calls.map(([message]) => String(message));
	report.mockRestore();
	expect(messages).toEqual([]);
	// 묶을 수 없던 코드는 코드 견주기에서 이미 다르다고 나온다
	expect(drawn).toEqual([[...SCENES.filter((scene) => scene !== 'broken'), 'again']]);
	expect(unkept).toEqual([]);
	expect(decks.map(({ segments }) => segments.map(({ id }) => id))).toEqual([
		SCENES.filter((scene) => !['spare', 'even', 'shader', 'tool'].includes(scene))
	]);
	expect(await leftovers()).toEqual([]);
}, 300_000);

it('지금의 창에서만 조용한 처리기가 있으면 다르다고 한다. 꺼진 도구의 표시를 보고 그만두는 처리기만 지나간다', async () => {
	expect(await drawer()(after, pairsOf(...BY_WINDOW, 'tool'))).toEqual([...BY_WINDOW.map(() => false), true]);
}, 300_000);

it('도착한 뒤에도 움직이는 구간은 두 문서의 같은 때를 견준다', async () => {
	// 프레임의 간격(16ms)으로 나누어떨어지지 않는 길이. 시계가 어긋나 있으면 넘길 때마다 다른 자리에서 드러난다
	const dur = 325;
	const beats = [1, 2, 3, 4, 5, 6].map((step) => ({ at: step / 6, dur }));
	const deck = deckOf(...['one', 'two', 'three'].map((id) => ({ ...segment(id, 'steady'), beats, enter: { kind: 'crossfade', dur } })));
	expect(await drawer()(after, deck.segments.map((one) => pairOf(deck, one)))).toEqual(deck.segments.map(() => true));
}, 300_000);

it('짓지 못한 장면과 세대에 없는 테마의 구간만 다르다고 하고 나머지는 그려 본다', async () => {
	const themed = { ...deckOf(segment('even')), theme: 'nowhere' };
	const pairs = [...pairsOf('broken', 'spare'), pairOf(themed, themed.segments[0]), { ...pairsOf('spare')[0], segment: 'gone' }];
	expect(await drawer()(after, pairs)).toEqual([false, true, false, false]);
	expect(await leftovers()).toEqual([]);
}, 300_000);

it('앞뒤 장에 기대는 전환이나 저절로 넘어가는 자리가 있는 구간은 그리지 않고 다르다고 한다', async () => {
	const spare = segment('spare');
	const next = { ...segment('next', 'even'), enter: { kind: 'crossfade', dur: 320 } };
	const among = (...segments: [SegmentJson, SegmentJson?]) => pairOf(deckOf(segment('lead', 'even'), ...segments.filter((one) => one !== undefined)), segments[0]);
	expect(await drawer()(after, [
		among(spare, next),
		among({ ...spare, enter: undefined }),
		among({ ...spare, enter: { kind: 'morph' } }, next),
		among(spare, { ...next, enter: { kind: 'continue' } }),
		among({ ...spare, enter: { kind: 'spin', dur: 300 } }, next),
		among({ ...spare, beats: [{ at: 1, dur: 900, auto: 0 }] }, next)
	])).toEqual([true, true, false, false, false, false]);
}, 300_000);

it.each([
	['세대를 짓는 동안', { totalMs: 1500, drawingMs: 1500 }, /견주지 못해 달라진 것으로 봅니다: 시간이 모자랍니다\.$/],
	['그리는 동안', { totalMs: 240_000, drawingMs: 600 }, /견줄 2짝 가운데 2짝을 끝까지 보지 못해/]
])('%s 시간이 다 되면 못 본 구간을 다르다고 하고, 띄운 프로세스와 임시 폴더를 남기지 않는다', async (_, limits, said) => {
	const report = quiet();
	expect(await drawer(limits)(after, pairsOf('spare', 'even'))).toEqual([false, false]);
	// 빌더가 막 끝난 순간에 끊으면 프로세스를 다루는 쪽도 한 줄을 남긴다. 여기서는 이 일의 것만 센다
	const messages = report.mock.calls.map((words) => words.join(' ')).filter((message) => message.startsWith('앞뒤 모습을'));
	report.mockRestore();
	expect(messages).toEqual([expect.stringMatching(said)]);
	expect(await leftovers()).toEqual([]);
}, 300_000);

it('짓지 못하거나 물을 수 없는 커밋이면 던지지 않고 다르다고 한다', async () => {
	const report = quiet();
	expect(await drawer(undefined, repo.dir)(after, pairsOf('spare'))).toEqual([false]);
	expect(await drawer()('e'.repeat(40), pairsOf('spare'))).toEqual([false]);
	expect(report).toHaveBeenCalledTimes(2);
	report.mockRestore();
	expect(await leftovers()).toEqual([]);
}, 120_000);
