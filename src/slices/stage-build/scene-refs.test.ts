/** 장면 파일이 다른 파일을 부르는 자리만 찾아 고치고, 나머지 글은 그대로 두는지 본다. */
import { describe, expect, it } from 'vitest';
import { readSceneRefs, renameScene } from './scene-refs.server.ts';

const read = async (path: string, text: string) => {
	const refs = await readSceneRefs(path, text);
	if (refs === null || 'problem' in refs) throw new Error('읽지 못했다');
	return refs;
};
/** 모든 자리를 `!<적힌 글>` 로 바꾼 글 */
const marked = async (path: string, text: string) => (await read(path, text)).rewrite(({ spec }) => '!' + spec);

describe('부르는 자리', () => {
	it.each([
		["import a from './a.ts';", "import a from '!./a.ts';"],
		["import type { A } from \"../_types\";", "import type { A } from \"!../_types\";"],
		["export * from './a'; export { b } from './b';", "export * from '!./a'; export { b } from '!./b';"],
		["const a = await import('./a.ts');", "const a = await import('!./a.ts');"],
		["let a: import('../a.ts').A;", "let a: import('!../a.ts').A;"],
		["const u = new URL('../a.png', import.meta.url).href;", "const u = new URL('!../a.png', import.meta.url).href;"],
		["import shader from './a.glsl?raw';", "import shader from '!./a.glsl?raw';"],
		["// import a from './a.ts'\nconst s = \"from './a.ts'\"; new URL('./a', base);", null]
	])('코드 %s', async (text, wanted) => {
		expect(await marked('card/a.ts', text)).toBe(wanted ?? text);
	});

	it('CSS 는 url, image-set, @import, composes 를 고치고 주석과 바깥 주소는 두며, 앞부분이 같은 이름을 가른다', async () => {
		const css = [
			"@import '../_shared/x.css';", '@import url(./y.css) screen;', '/* url(./a.png) */',
			".a { composes: b from './b.css'; background: url( \"../a.png\" ) , url(./a.png), url(./a.png.webp); }",
			".b { background: image-set('./a.png' 1x, './b.png' 2x), url(data:image/png;base64,AA==), url(https://example.com/a.png); }"
		].join('\n');
		const { refs, rewrite } = await read('card/a.css', css);
		expect(refs.map(({ spec }) => spec)).toEqual([
			'../_shared/x.css', './y.css', './b.css', '../a.png', './a.png', './a.png.webp', './a.png', './b.png'
		]);
		expect(rewrite(({ spec }) => spec === './a.png' ? '../n/a.png' : spec)).toBe(css
			.replace('url(./a.png),', 'url(../n/a.png),').replace("image-set('./a.png'", "image-set('../n/a.png'"));
	});

	it('Svelte 는 두 스크립트, 마크업의 식, 스타일을 모두 본다', async () => {
		const text = [
			"<script module lang=\"ts\">import type { A } from './a.ts';</script>",
			"<script lang=\"ts\">import B from '../B.svelte'; let t: import('./t.ts').T | null = null;</script>",
			"{#await import('./c.ts') then c}<B {c} {t} title=\"한글 './d.ts'\" />{/await}",
			"<style>.x { background: url('./한글.png'); }</style>"
		].join('\n');
		expect(await marked('card/Scene.svelte', text)).toBe(text.replace("from './a.ts'", "from '!./a.ts'").replace("'../B", "'!../B")
			.replace("'./t.ts'", "'!./t.ts'").replace("import('./c.ts')", "import('!./c.ts')").replace("'./한글", "'!./한글"));
	});

	it('빌드가 펼치는 꼴은 고치지 않고 따로 알린다', async () => {
		const text = "import.meta.glob(['./a/*.ts', '!./a/x.ts']); import(`../_shared/${n}.ts`); import.meta.glob('*.ts', { base: '../b' }); new URL(`./p/${n}.png`, import.meta.url);";
		const { refs, patterns } = await read('card/a.ts', text);
		expect(refs).toEqual([]);
		expect(patterns).toEqual(['./a/*.ts', '../_shared/*.ts', '../b/*.ts', './p/*.png']);
	});

	it('다른 파일을 부르지 않는 꼴은 null, 읽지 못하는 글은 까닭이다', async () => {
		expect(await readSceneRefs('card/preview.json', '{}')).toBeNull();
		expect(await readSceneRefs('card/Scene.svelte', '<script>let = ;</script>')).toEqual({ problem: expect.any(String) });
		expect(await readSceneRefs('card/a.css', '.a { color: red')).toEqual({ problem: expect.any(String) });
	});
});

describe('장면의 이름', () => {
	const scene = (inside: string) => `import { defineScene } from '@presentation-hub/scene-kit';\nexport default defineScene({${inside}});\n`;

	it.each([
		["\n\tid: 'card',\n\tversion: 1\n", 'card--two', "\n\tid: 'card--two',\n\tvariantOf: 'card',\n\tversion: 1\n"],
		[" id: \"card\", version: 1 ", 'card--two', " id: \"card--two\", variantOf: 'card', version: 1 "],
		[" id: 'card--one', variantOf: 'card', version: 1 ", 'card--two', " id: 'card--two', variantOf: 'card', version: 1 "],
		[" id: 'card--one', variantOf: 'card', version: 1 ", 'other', " id: 'other', version: 1 "],
		[" variantOf: 'card', id: 'card--one' ", 'other', " id: 'other' "],
		[" ...base, id: 'card--one' ", 'other', " ...base, id: 'other', variantOf: undefined "]
	])('%s 를 %s 로', async (before, id, after) => {
		expect(await renameScene(scene(before), id)).toBe(scene(after));
	});

	it('선언을 읽을 수 없으면 null 이다', async () => {
		expect(await renameScene("export { default } from './real.ts';", 'other')).toBeNull();
		expect(await renameScene(scene(" id: 'card', ...base "), 'other')).toBeNull();
	});
});
