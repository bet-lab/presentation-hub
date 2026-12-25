// 그린 줄의 표시를 실제 컴파일러와 빌드로 본다. 표시는 세대의 청크에만 있고, 사람이 읽는 경고와 오류에는 보이지 않아야 한다.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { compile, type Warning } from 'svelte/compiler';
import { expect, it, onTestFinished } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { asWritten, hasMark, markCode } from '../../src/slices/stage-build/code-place.server.ts';
import { buildGeneration } from '../../src/slices/stage-build/index.server.ts';
import { copyExampleContent, HUB, listFiles, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

/** 경고가 나는 줄 넷: 요소 하나짜리, 앞에 표시가 하나 있는 속성, 한 줄에 표시가 둘 있는 속성, 여러 줄에 걸친 요소 */
const WARNED = [
	'<script lang="ts">',
	"\tconst on = $derived(1 < 2), icon = 'data:,';",
	'</script>',
	'<div>',
	'\t<img src={icon} />',
	'\t<p class:on>하나</p>',
	'\t<p>둘 <b class:on>셋</b></p>',
	'\t<b>넷</b><img',
	'\t\tsrc={icon}',
	'\t\twidth="4"',
	'\t\theight="4"',
	'\t/>',
	'</div>',
	''
].join('\n');

it('표시한 글에서 난 경고의 칸 번호와 인용한 줄이 원본에서 난 경고와 같다', async () => {
	const warnings = (code: string): Warning[] => compile(code, { filename: 'Scene.svelte', runes: true }).warnings;
	const plain = warnings(WARNED);
	expect(plain.map(({ start }) => start?.line)).toEqual([5, 6, 7, 8]);
	const texts = new Map<string, string>();
	const { transform } = await markCode('/build', texts);
	if (typeof transform !== 'object') throw new Error('transform 이 없다');
	await Reflect.apply(transform.handler, {}, [WARNED, '/build/content/scenes/one/Scene.svelte']);
	const text = texts.get('content/scenes/one/Scene.svelte') ?? '';
	const shifted = warnings(text);
	expect(shifted.every(({ frame }) => hasMark(frame ?? ''))).toBe(true);
	const seen = ({ code, message, frame, start }: Warning) => ({ code, message, frame, line: start?.line, column: start?.column });
	expect(shifted.map((warning) => seen(asWritten(warning, text)))).toEqual(plain.map(seen));
});

it('세대의 청크에는 장면 파일의 줄이 있고 곁에 원문을 뺀 소스맵이 있다. 경고와 오류는 원본의 글과 칸 번호로 나온다', async () => {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const cache = await tempDir('ph-code-place-');
	onTestFinished(cache.cleanup);
	const file = join(content.root, 'scenes/sample-card/Scene.svelte');
	const printed: string[] = [];
	const print = console.warn;
	console.warn = (...args) => { printed.push(args.join(' ')); };
	onTestFinished(() => { console.warn = print; });
	const build = () => buildGeneration(
		{ contentRoot: content.root, hubRoot: HUB, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, (text) => printed.push(text)
	);

	await writeFile(file, WARNED);
	const made = await build();
	if (!made.ok) throw new Error(JSON.stringify(made.errors));
	const js = made.manifest.scenes['sample-card']?.js ?? '';
	const code = await readFile(join(made.dir, js), 'utf8');
	for (const line of [4, 5, 6, 7, 8]) expect(code).toContain(`data-code="scenes/sample-card/Scene.svelte:${line}:`);
	expect(code).not.toContain('sourceMappingURL');
	const title = await readFile(join(made.dir, made.manifest.scenes.title?.js ?? ''), 'utf8');
	expect(title).toMatch(/data-code="hub\/src\/scenes\/title\/Scene\.svelte:\d+:\d+"/);
	const { sources, sourcesContent } = JSON.parse(await readFile(join(made.dir, `${js}.map`), 'utf8'));
	expect(sources).toContain('scenes/sample-card/Scene.svelte');
	expect(sourcesContent ?? []).toEqual([]);
	// 소스맵은 브라우저가 받는 파일이므로 이 기기의 경로를 싣지 않는다
	for (const map of (await listFiles(made.dir)).filter((path) => path.endsWith('.map'))) {
		const text = await readFile(join(made.dir, map), 'utf8');
		for (const root of [HUB, content.root, cache.dir]) expect(text.includes(dirname(root)), map).toBe(false);
	}
	const warned = printed.join('\n');
	expect([...warned.matchAll(/scenes\/sample-card\/Scene\.svelte:(\d+:\d+)/g)].map(([, place]) => place)).toEqual(['5:1', '6:4', '7:9', '8:9']);
	expect(warned).toContain('<img src={icon} />');
	expect(warned).not.toContain('data-code');

	// 읽을 수는 있고 컴파일에서 걸리는 글이다
	await writeFile(file, '<div>\n\t<p>하나</p><p>{$state(1)}</p>\n</div>\n');
	const broken = await build();
	if (broken.ok) throw new Error('컴파일되지 않는 장면이 빌드됐다');
	const [error] = broken.errors;
	expect(error?.message).toContain('scenes/sample-card/Scene.svelte:2:14');
	expect(error?.message).toContain('<p>하나</p><p>{$state(1)}</p>');
	expect(error?.message).not.toContain('data-code');
});
