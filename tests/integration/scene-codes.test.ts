/** 두 커밋에서 장면이 실제로 쓰는 코드가 같은지 본다. 실제 Git 저장소에 새로 지은 장면을 두고, 함께 쓰는 파일을 여러 가지로 고친다. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { runJsonChild } from '../../src/platform/child-json.server.ts';
import { compareSceneBundles, createSceneCodes } from '../../src/slices/stage-build/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { pinnedRepo, sceneSvelte, sceneTs, type PinnedRepo } from '../helpers/pinned.ts';

const SHAPES = `import { SIZE } from './size.ts';
import type { Point } from './types.ts';
/** 점을 옮긴다 */
export function moved(point: Point): number { return point.x * SIZE.wide; }
export function drawn(count: number): string { return helper(count) + '개'; }
function helper(count: number): string { return String(count); }
export const palette = { ink: 'black' };
`;
const FRAME = `<script lang="ts">
	let { label }: { label: string } = $props();
</script>
<p class="frame">{label}</p>
<style>.frame { color: var(--c-ink); }</style>
`;
const files = {
	'scenes/_shared/shapes.ts': SHAPES,
	'scenes/_shared/size.ts': `export const SIZE = { wide: 3 };\nexport const LATER = { wide: 4 };\n`,
	'scenes/_shared/types.ts': 'export type Point = { x: number };\n',
	'scenes/_shared/index.ts': `export { default as Frame } from './Frame.svelte';\nexport { default as Other } from './Other.svelte';\nexport * from './shapes.ts';\n`,
	'scenes/_shared/Frame.svelte': FRAME,
	'scenes/_shared/Other.svelte': FRAME.replaceAll('frame', 'other').replace('\tlet', `\timport './boot.ts';\n\timport './boot.css';\n\timport { quiet } from './quiet.ts';\n\tvoid quiet();\n\tlet`),
	'scenes/_shared/boot.ts': `document.documentElement.dataset.size = 'wide';\n`,
	'scenes/_shared/boot.css': 'p { letter-spacing: 1px; }\n',
	'scenes/_shared/quiet.ts': 'export const quiet = () => 1;\n',
	'scenes/_shared/state.svelte.ts': 'export function counter() { let n = $state(0); return { get n() { return n; }, add() { n += 1; } }; }\n',
	'scenes/_shared/labels.json': JSON.stringify({ title: '제목', other: '다른 글' }),
	'scenes/_shared/paper.css': `@import './base.css';\n.paper { background: url('./grain.svg'); }\n`,
	'scenes/_shared/base.css': ':root { --edge: 1px; }\n',
	'scenes/_shared/grain.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
	'scenes/_shared/loose.svg': '<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>\n',
	'scenes/_shared/late.ts': `export const late = () => 'late';\n`,
	'scenes/plain/scene.ts': sceneTs('plain'), 'scenes/plain/Scene.svelte': sceneSvelte('혼자 쓰는 장면'),
	'scenes/moves/scene.ts': sceneTs('moves'),
	'scenes/moves/Scene.svelte': sceneSvelte('옮기는 장면', `import { moved } from '../_shared/shapes';\n\tconst at = moved({ x: 1 });\n\tvoid at;`),
	'scenes/frames/scene.ts': sceneTs('frames'),
	'scenes/frames/Scene.svelte': `<script lang="ts">
	import { Frame, drawn } from '../_shared/index.ts';
</script>
<Frame label={drawn(2)} />
`,
	'scenes/papers/scene.ts': sceneTs('papers'),
	'scenes/papers/mount.ts': `import '../_shared/paper.css';
import { title } from '../_shared/labels.json';
import { counter } from '../_shared/state.svelte.ts';
export const mount = async () => { const { late } = await import('../_shared/late.ts'); return [title, counter(), late()]; };
`,
	'scenes/located/scene.ts': sceneTs('located'),
	'scenes/located/mount.ts': `import { drawn } from '../_shared/shapes.ts';
export const mount = () => [drawn(1), new URL('../_shared/loose.svg', import.meta.url).href];
`
};
const SCENES = ['plain', 'moves', 'frames', 'papers', 'located'];

let repo: PinnedRepo;
let base: string;
beforeAll(async () => {
	repo = await pinnedRepo();
	base = await repo.commit(files);
}, 60_000);
afterAll(() => repo.cleanup());

const pairsWith = (commit: string, scenes = SCENES) => scenes.map((scene) => ({ scene, a: base, b: commit }));
/** base 에서 고친 커밋을 만들어 달라졌다고 답한 장면을 준다. bundled 는 묶어서 견준 것만, 나머지는 파일 거르기까지 거친 것이다 */
async function changed(edit: Record<string, string | null>) {
	const commit = await repo.commit(edit);
	await repo.commit(Object.fromEntries(Object.keys(edit).map((path) => [path, Object.hasOwn(files, path) ? Reflect.get(files, path) : null])));
	const bundled = await compareSceneBundles(repo.root, pairsWith(commit));
	return { commit, scenes: SCENES.filter((_, index) => bundled[index] !== 'same') };
}

// import.meta 로 이웃 파일을 가리키는 장면은 묶어서는 가리지 못한다. 닿을 수 있는 파일이 다르면 늘 달라진 것으로 본다
const UNSURE = ['located'];
const shared = (name: string, from: string, to: string) => {
	const path = 'scenes/_shared/' + name;
	const text: unknown = Reflect.get(files, path);
	if (typeof text !== 'string' || !text.includes(from)) throw new Error(path);
	return { [path]: text.replace(from, () => to) };
};

it.each([
	['아무도 쓰지 않는 함수를 더한다', { 'scenes/_shared/shapes.ts': SHAPES + 'export function extra(n: number) { return helper(n) + n; }\n' }, []],
	['아무도 쓰지 않는 같은 이름의 함수를 더한다', shared('size.ts', 'export const LATER', 'export const helper = (n: number) => n;\nexport const LATER'), []],
	['다른 값을 읽는 안 쓰는 상수를 더한다', { 'scenes/_shared/shapes.ts': SHAPES + 'export const WIDER = SIZE.wide;\n' }, []],
	// 셈과 호출은 부작용이 없다고 할 수 없다. 쓰지 않아도 달라진 것으로 본다
	['셈으로 정한 안 쓰는 상수를 더한다', { 'scenes/_shared/shapes.ts': SHAPES + 'export const WIDER = SIZE.wide + 1;\n' }, ['moves', 'frames']],
	['주석과 띄어쓰기, 타입만 고친다', {
		...shared('shapes.ts', '/** 점을 옮긴다 */', '// 다른 주석\n\n'), ...shared('types.ts', 'x: number', 'x: number; y?: number')
	}, []],
	['쓰지 않는 상수를 고친다', shared('size.ts', 'wide: 4', 'wide: 5'), []],
	['묶음 파일에서 쓰지 않는 컴포넌트를 고친다', shared('Other.svelte', 'color: var(--c-ink)', 'color: var(--c-muted)'), []],
	['부르는 함수가 부르는 함수를 고친다', shared('shapes.ts', 'return String(count)', 'return String(count + 1)'), ['frames']],
	['부르는 함수가 읽는 상수를 고친다', shared('size.ts', 'wide: 3', 'wide: 30'), ['moves']],
	['쓰는 컴포넌트의 마크업을 고친다', shared('Frame.svelte', '<p class="frame">{label}</p>', '<p class="frame">{label}.</p>'), ['frames']],
	['쓰는 컴포넌트의 스타일을 고친다', shared('Frame.svelte', 'color: var(--c-ink)', 'color: var(--c-muted)'), ['frames']],
	['함께 쓰는 파일에 부작용이 있는 문을 더한다', { 'scenes/_shared/shapes.ts': SHAPES + `console.warn('부른다');\n` }, ['moves', 'frames']],
	['쓰지 않는 컴포넌트에 모든 요소에 걸리는 스타일을 더한다', shared('Other.svelte', '.other {', ':global(p) { margin: 0; } .other {'), ['frames']],
	['쓰지 않는 컴포넌트에 모듈 스크립트를 더한다', shared('Other.svelte', '<script', `<script module>console.warn('부른다');</script>\n<script`), ['frames']],
	// 컴포넌트를 쓰지 않아도 빌더는 그 컴포넌트가 부르는 것까지 돌리고 싣는다
	['쓰지 않는 컴포넌트가 부르는 부작용 모듈을 고친다', shared('boot.ts', 'dataset.size', 'dataset.wide'), ['frames']],
	['쓰지 않는 컴포넌트가 부르는 CSS 를 고친다', shared('boot.css', '1px', '2px'), ['frames']],
	['쓰지 않는 컴포넌트가 부르는 부작용 없는 모듈을 고친다', shared('quiet.ts', '=> 1', '=> 2'), []],
	['쓰지 않는 컴포넌트에 부작용 모듈을 더 부르게 한다', {
		...shared('Other.svelte', `import './boot.ts';`, `import './boot.ts';\n\timport './more.ts';`), 'scenes/_shared/more.ts': `console.warn('부른다');\n`
	}, ['frames']],
	['CSS 가 부르는 CSS 를 고친다', shared('base.css', '1px', '2px'), ['papers']],
	['CSS 가 부르는 그림을 고친다', shared('grain.svg', '/>', '><g/></svg>'), ['papers']],
	['아무 묶음에도 없는 그림을 고친다', shared('loose.svg', '<g/>', '<a/>'), []],
	['읽는 JSON 글을 고친다', shared('labels.json', '제목', '새 제목'), ['papers']],
	['runes 모듈을 고친다', shared('state.svelte.ts', 'n += 1', 'n += 2'), ['papers']],
	['나중에 부르는 모듈을 고친다', shared('late.ts', `'late'`, `'later'`), ['papers']],
	['장면의 선언을 고친다', { 'scenes/plain/scene.ts': sceneTs('plain', 'const old = 1; void old;') }, []],
	['장면의 칸을 고친다', { 'scenes/plain/scene.ts': sceneTs('plain').replace('version: 1', 'version: 2') }, ['plain']],
	['장면을 제자리에서 고친다', { 'scenes/plain/Scene.svelte': sceneSvelte('고친 장면') }, ['plain']],
	['묶을 수 없게 고친다', shared('shapes.ts', 'export function moved', 'export function ('), ['moves', 'frames']],
	['부르는 파일을 지운다', { 'scenes/_shared/size.ts': null }, ['moves', 'frames']]
] satisfies [string, Record<string, string | null>, string[]][])('%s', async (_, edit, expected) => {
	expect((await changed(edit)).scenes).toEqual([...expected, ...UNSURE]);
}, 60_000);

it('닿을 수 있는 파일이 같은 장면은 묶지 않고, 나머지만 따로 띄운 프로세스에서 묶는다', async () => {
	const { commit } = await changed({
		'scenes/_shared/shapes.ts': SHAPES.replace('point.x *', 'point.x +'), 'scenes/plain/scene.ts': sceneTs('plain').replace('version: 1', 'version: 2')
	});
	const codes = createSceneCodes(repo.root, join(HUB, 'build/compare-scenes.js'));
	expect(await codes.same(pairsWith(commit))).toEqual([false, false, true, true, false]);
	// 띄울 파일이 없어도 닿을 수 있는 파일이 모두 같은 것은 같다고 답한다. 가리지 못한 것은 다르다고 답하고 던지지 않는다
	const report = vi.spyOn(console, 'error').mockImplementation(() => {});
	const broken = createSceneCodes(repo.root, join(HUB, 'build/none.js'));
	expect(await broken.same([...pairsWith(base), ...pairsWith(commit, ['frames'])])).toEqual([true, true, true, true, true, false]);
	expect(report).toHaveBeenCalledTimes(1);
	report.mockRestore();
	expect(await codes.same([])).toEqual([]);
}, 60_000);

it('코드가 다르면 그려서 가릴 수 있는지도 답한다. 앞이나 뒤의 코드에 그려서 가릴 수 없는 것이 있으면 다르다고만 한다', async () => {
	const { commit } = await changed({
		'scenes/_shared/shapes.ts': SHAPES.replace('point.x *', 'point.x +').replace('return String(count)', 'return String(count + 1)'),
		...shared('Frame.svelte', '<p class="frame">', '<p class="frame" onclick={() => {}}>')
	});
	const codes = createSceneCodes(repo.root, join(HUB, 'build/compare-scenes.js'));
	const scenes = ['plain', 'moves', 'frames'];
	expect(await codes.compare(pairsWith(commit, scenes))).toEqual(['same', 'drawable', 'different']);
	expect(await codes.compare(scenes.map((scene) => ({ scene, a: commit, b: base })))).toEqual(['same', 'drawable', 'different']);
	expect(await codes.same(pairsWith(commit, scenes))).toEqual([true, false, false]);
}, 60_000);

it('기한 안에 견주지 못한 짝만 다르다고 보고, 끝난 짝의 답은 살린다', async () => {
	const { commit } = await changed({ 'scenes/_shared/shapes.ts': SHAPES + 'export function extra(n: number) { return helper(n) + n; }\n' });
	const script = join(repo.root, '../late.mjs');
	await writeFile(script, `let text = ''; for await (const part of process.stdin) text += part;
const { pairs, withinMs } = JSON.parse(text);
console.log(JSON.stringify({ answers: pairs.map((_, index) => (withinMs > 0 && index === 0 ? 'same' : null)) }));
`);
	const report = vi.spyOn(console, 'error').mockImplementation(() => {});
	expect(await createSceneCodes(repo.root, script).same(pairsWith(commit, ['plain', 'moves', 'frames']))).toEqual([true, true, false]);
	expect(report.mock.calls).toEqual([[expect.stringContaining('1짝을 시간 안에')]]);
	report.mockRestore();
	// 실제 프로세스도 기한이 지나면 남은 일을 기다리지 않고 답하고 끝난다
	const input = { repository: repo.root, pairs: pairsWith(commit), withinMs: 1 };
	const reply = await runJsonChild({ command: process.execPath, args: [join(HUB, 'build/compare-scenes.js')], input, timeoutMs: 30_000 });
	expect(reply).toEqual({ ok: true, value: { answers: SCENES.map(() => null) } });
}, 60_000);

it('허브의 장면은 내용의 커밋에 없어도 같고, 한쪽에만 있거나 커밋이 없으면 다르다', async () => {
	const { commit } = await changed({ 'scenes/plain/scene.ts': null, 'scenes/plain/Scene.svelte': null });
	const codes = createSceneCodes(repo.root, join(HUB, 'build/none.js'));
	expect(await codes.same([
		{ scene: 'title', a: base, b: commit }, { scene: 'plain', a: base, b: commit },
		{ scene: 'plain', a: base, b: 'e'.repeat(40) }, { scene: 'moves', a: base, b: commit }
	])).toEqual([true, false, false, true]);
});

it('버전에 적을 커밋은 그 커밋에서 닿는, 장면 폴더를 마지막으로 바꾼 커밋이다', async () => {
	const codes = createSceneCodes(repo.root, '');
	const scenes = await repo.commit({ 'scenes/plain/Scene.svelte': sceneSvelte('다시 고친 장면') });
	const later = await repo.commit({ 'decks/talk/deck.json': '{}' });
	await repo.commit({ 'scenes/plain/Scene.svelte': sceneSvelte('더 뒤에 고친 장면') });
	expect(await codes.commitOf(later)).toBe(scenes);
	expect(await codes.commitOf('e'.repeat(40))).toBeNull();
});
