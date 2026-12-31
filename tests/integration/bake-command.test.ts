// 두 진입점을 실제 프로세스로 실행한다. 빌드한 명령이 쓰는 한 캐시에서 실패와 재시도도 확인한다.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, relative } from 'node:path';
import { unzipSync } from 'fflate';
import postcss from 'postcss';
import valueParser from 'postcss-value-parser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forOutput } from '../../src/slices/deck-editing/index.server.ts';
import { bakeInputHashes } from '../../src/slices/stage-build/index.server.ts';
import { comparisonInput } from '../../src/slices/stage-build/comparison-input.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { withBakeSources } from '../../src/slices/stage-build/builder.server.ts';
import { writeExport } from '../../src/slices/stage-build/bake-output.server.ts';
import { HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { editScene, linkContent } from '../helpers/hub-commands.ts';
import { HUB_THEME_CONTRACT, themeCss } from '../helpers/theme.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup() {
	const tmp = await tempDir('ph-bake-command-');
	cleanups.push(tmp.cleanup);
	const content = await copyExampleContent();
	cleanups.push(content.cleanup);
	const cache = join(tmp.dir, 'cache');
	return { dir: tmp.dir, cache, root: content.root, deck: join(content.root, 'decks/demo/deck.json') };
}

type Run = { code: number | null; out: string; err: string };

function start(cache: string, args: string[], cwd = HUB, command = process.execPath) {
	const child = spawn(command, args, {
		cwd,
		env: {
			...process.env,
			INIT_CWD: cwd,
			HUB_CACHE_DIR: cache,
			PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`
		},
		stdio: ['ignore', 'pipe', 'pipe']
	});
	let out = '';
	let err = '';
	const done = new Promise<Run>((resolve, reject) => {
		child.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
		child.stderr.setEncoding('utf8').on('data', (text) => { err += text; });
		child.once('error', reject);
		child.once('close', (code) => resolve({ code, out, err }));
	});
	return { child, done };
}

const run = (cache: string, ...args: string[]) => start(cache, ['build/bake.js', ...args]).done;

function phData(html: string) {
	const body = /<script type="application\/json" id="ph-data">(.*?)<\/script>/s.exec(html)?.[1];
	if (!body) throw new Error('ph-data 가 없다');
	return JSON.parse(body);
}

/** CSS 값에서 인용부호를 벗긴 url() 주소를 읽는다. 잘못된 인자는 빈 주소로 남겨 검사한다. */
function styleUrls(value: string): string[] {
	const urls: string[] = [];
	valueParser(value).walk((node) => {
		if (node.type !== 'function' || node.value.toLowerCase() !== 'url') return;
		const [argument] = node.nodes;
		const valid = !node.unclosed && node.nodes.length === 1 && (argument.type === 'word' || argument.type === 'string');
		urls.push(valid ? argument.value : '');
		return false;
	});
	return urls;
}

const SVG_DATA = 'data:image/svg+xml,';

/** 원본 마스크에는 자체 내장 SVG의 경로와 그리기 속성만 있어야 한다. */
function presenterIconUrls(css: string): string[] {
	const icons: string[] = [];
	postcss.parse(css).walkDecls('--ph-icon', ({ value }) => {
		const urls = styleUrls(value);
		expect(urls).toHaveLength(1);
		const [url] = urls;
		expect(url.startsWith(SVG_DATA), '발표자 아이콘의 내장 SVG 주소').toBe(true);
		const svg = decodeURIComponent(url.slice(SVG_DATA.length));
		const shape = /^<svg\s+xmlns=(['"])http:\/\/www\.w3\.org\/2000\/svg\1([^>]*)>([\s\S]*)<\/svg>$/.exec(svg);
		expect(shape?.[2], '발표자 아이콘의 그리기 속성').toMatch(
			/^(?:\s+(?:viewBox|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin)=(['"])[#\w .-]+\1)*\s*$/
		);
		expect(shape?.[3], '발표자 아이콘의 경로').toMatch(
			/^\s*(?:<path\s+d=(['"])[MmLlHhVvCcSsQqTtAaZz\d\s.,+-]+\1\s*\/>\s*)+$/
		);
		icons.push(url);
	});
	expect(icons.length).toBeGreaterThan(0);
	expect(new Set(icons).size).toBe(icons.length);
	return icons.sort();
}

/** 구운 CSS에서 테마 글꼴 셋과 원본에 있는 발표자 아이콘의 주소를 모두 확인한다. */
function checkStyleUrls(html: string, expectedIcons: string[]): void {
	const css = [...html.matchAll(/<style\b[^>]*>(.*?)<\/style>/gis)].map((match) => match[1]).join('\n');
	let fontCount = 0;
	const icons: string[] = [];
	postcss.parse(css).walk((node) => {
		if (node.type !== 'decl' && node.type !== 'atrule') return;
		for (const url of styleUrls(node.type === 'decl' ? node.value : node.params)) {
			const fontSource = node.type === 'decl' && node.prop === 'src' &&
				node.parent?.type === 'atrule' && node.parent.name === 'font-face';
			if (fontSource && url.startsWith('data:font/woff2;base64,d09GMg')) {
				fontCount++;
			} else {
				expect(node.type === 'decl' ? node.prop : '', `허용되지 않는 CSS 주소: ${url.slice(0, 80)}`)
					.toBe('--ph-icon');
				icons.push(url);
			}
		}
	});
	expect(fontCount, '내장 WOFF2 글꼴 수').toBe(3);
	expect(icons.sort(), '발표자 아이콘 주소').toEqual(expectedIcons);
}

/** 허브 밖에서 여는 두 굽기 형식의 셸을 검사한다. */
function checkShell(html: string, root: string, expectedIcons: string[]): void {
	// 그린 줄의 표시(data-code)와 물체를 고르는 코드는 허브가 연 발표에만 있다
	const picking = ['data-code', 'data-t3code-annotation', '__deckObjects', 'elementsFromPoint'];
	for (const mark of ['--tw-', 'data-slot', 'data-sonner-toaster', 'mode-watcher-mode', 'sourceMappingURL', '__PH_', ...picking, HUB, root]) {
		expect(html.includes(mark), mark).toBe(false);
	}
	expect(/<(?:link\b|script[^>]*\bsrc=)|\bimport\s*\(|\bnew (?:Shared)?Worker\b/.test(html)).toBe(false);
	checkStyleUrls(html, expectedIcons);
	expect(html.includes('SIL OPEN FONT LICENSE')).toBe(true);
	expect(html.includes('"--color-accent":"#0072b2"')).toBe(true);
	expect((html.match(/<script type="module">/g) ?? [])).toHaveLength(1);
}

describe('덱을 굽는 명령', { timeout: 120_000 }, () => {
	it('구성 이름만 고치면 그림과 파일의 입력 판을 유지한다', async () => {
		const { deck } = await setup();
		const value = JSON.parse(await readFile(deck, 'utf8'));
		const keys = (name: string) => {
			const runs = [{ id: 'short', name, segments: [value.segments[0].id] }];
			const opened = forOutput({ ok: true, deck: { ...value, runs }, warnings: [] });
			if (!opened.ok) throw new Error('덱을 열 수 없습니다.');
			return [bakeInputHashes(opened.deck, { media: [], aliases: {} }), comparisonInput('demo', opened, [])];
		};
		expect(keys('요약')).toEqual(keys('간단한 보고'));
	});

	it.each([['inline', 'push'], ['folder', 'zoom'], ['inline', 'morph']])('%s 에서 %s 에 필요한 그리기만 묶는다', async (mode, kind) => {
		const { cache, root, deck } = await setup();
		const value = JSON.parse(await readFile(deck, 'utf8'));
		value.segments[1].enter = { kind, params: { keep: 4 } };
		value.runs = [{ id: 'short', name: 'PRIVATE_RUN_NAME', segments: [value.segments[0].id] }];
		await writeFile(deck, JSON.stringify(value));
		const result = await run(cache, 'demo', '--content', root, '--mode', mode);
		expect(result.code, result.err).toBe(0);
		const html = mode === 'inline'
			? await readFile(join(cache, 'exports/demo.html'), 'utf8')
			: new TextDecoder().decode(unzipSync(await readFile(join(cache, 'exports/demo.zip')))['index.html']);
		const script = /<script type="module">(.*?)<\/script>/s.exec(html)?.[1];
		expect(html).not.toContain('PRIVATE_RUN_NAME');
		expect(phData(html).data.deck).not.toHaveProperty('runs');
		expect(script?.includes('ph-morph')).toBe(kind === 'morph');
		expect(script?.includes(' translateX(')).toBe(kind === 'push');
		// 확대는 창 맞춤 뒤에 중심을 옮기는 translate를 덧붙인다. 창 맞춤 자체의 translate 앞에는 공백이 없다.
		expect(script?.includes(' translate(')).toBe(kind === 'zoom');
		expect(phData(html).data.deck.segments[1].enter).toEqual(value.segments[1].enter);
	});

	it('pnpm bake 는 쓴 장면과 테마만 HTML 에 싣고 .hub/bake 는 작업 폴더의 덱을 옆 매체와 묶는다', async () => {
		const { cache, dir, root, deck } = await setup();
		const sheets = await Promise.all(['presenter-desk.css', 'presenter-tools.css'].map((name) => readFile(join(HUB, 'src/apps/player', name), 'utf8')));
		const expectedIcons = presenterIconUrls(sheets.join('\n'));
		await linkContent(root);
		const unused = join(root, 'themes/unused');
		await mkdir(unused, { recursive: true });
		await writeFile(join(unused, 'theme.css'), themeCss('unused', '/* PRIVATE_UNUSED_THEME */'));
		await editScene(root, 'sample-card/Scene.svelte', (source) => source.replace('{title}', 'PRIVATE_UNUSED_SCENE'));
		const first = await start(cache, ['--silent', 'bake', 'demo', '--content', root], HUB, 'pnpm').done;
		expect(first.code, first.err).toBe(0);
		const output = join(cache, 'exports/demo.html');
		expect(first.out).toContain(`${output} (${(await stat(output)).size}바이트)`);
		const before = await readFile(output, 'utf8');
		checkShell(before, root, expectedIcons);
		const missingFont = before.replace(/url\("data:font\/woff2;base64,d09GMg[^"]*"\)/, 'local("Arial")');
		expect(() => checkStyleUrls(missingFont, expectedIcons)).toThrow('내장 WOFF2 글꼴 수');
		const externalIcon = before.replace(expectedIcons[0], 'https://example.invalid/icon.svg');
		expect(() => checkStyleUrls(externalIcon, expectedIcons)).toThrow('발표자 아이콘 주소');
		expect(before.includes('PRIVATE_UNUSED')).toBe(false);
		expect(before.includes('.through(')).toBe(false);
		const { data, media } = phData(before);
		expect(data.sceneMetas.scenes.map((s: { id: string }) => s.id)).toEqual(['pan-board', 'title', 'two-column']);
		expect(data.presenter.stops).toHaveLength(9);
		expect(data.presenter.stops[0].notes).toContain('격자의 칸 하나');
		const clip = data.deck.segments[0].props.clip.slice(6);
		expect(media[data.aliases[clip]].type).toBe('video/mp4');
		expect(Object.keys(media)).toHaveLength(2);

		const title = '고친 제목 </script><style>가림</style>';
		const changed = JSON.parse(await readFile(deck, 'utf8'));
		changed.title = title;
		changed.segments[1].enter = { kind: 'fade' };
		await writeFile(deck, JSON.stringify(changed));
		const out = join(dir, 'exports', 'linked.zip');
		const second = await start(cache, ['demo', '--mode=folder', '--no-notes', '--out', relative(root, out)], root, './.hub/bake').done;
		expect(second.code, second.err).toBe(0);
		expect(second.out).toContain(out);
		const zip = unzipSync(await readFile(out));
		const html = new TextDecoder().decode(zip['index.html']);
		checkShell(html, root, expectedIcons);
		expect(html.includes('.through(')).toBe(true);
		expect(html.includes(title)).toBe(false);
		expect(phData(html).data.deck.title).toBe(title);
		// 노트는 어느 자리에도 남지 않는다. 덱 파일에는 그대로 있다
		expect(html.includes('격자의 칸 하나')).toBe(false);
		expect(phData(html).data.presenter.stops).toHaveLength(9);
		expect(phData(html).data.presenter.baked.revision).toMatch(/^[a-f0-9]{64}$/);
		expect(await readFile(deck, 'utf8')).toContain('격자의 칸 하나');
		expect(Object.keys(zip).sort()).toEqual(['index.html', ...Object.values(phData(html).media).map((entry) => {
			if (!entry || typeof entry !== 'object' || !('url' in entry)) throw new Error('옆 매체가 아니다');
			const name = String(entry.url);
			const hash = createHash('sha256').update(zip[name]).digest('hex');
			expect(name).toMatch(new RegExp(`^media/${hash}\\.(png|mp4)$`));
			return name;
		})].sort());
		expect(await readFile(output, 'utf8') === before).toBe(true);
		expect(await readdir(cache)).toEqual(['exports']);
	});

	it('허브에서 실행한 굽기와 내용 폴더의 .hub/bake 모두 ..로 지정한 바깥 캐시에 쓴다', async () => {
		const { cache, root } = await setup();
		await linkContent(root);
		const direct = await run(HUB + '/' + relative(HUB, cache), 'demo', '--content', root);
		expect(direct.code, direct.err).toBe(0);
		const linked = await start('../cache', ['demo'], root, './.hub/bake').done;
		expect(linked.code, linked.err).toBe(0);
		const html = await readFile(join(cache, 'exports/demo.html'));
		expect(html.length).toBeGreaterThan(0);
		expect(html.equals(await readFile(join(dirname(root), 'cache/exports/demo.html')))).toBe(true);
	});

	it.each(['inline', 'folder'])('차트의 중첩 배열에 든 -0.0 을 %s 덱에서는 0 으로 쓴다', async (mode) => {
		const { cache, root } = await setup();
		const path = join(root, 'decks/pages/deck.json');
		const text = (await readFile(path, 'utf8')).replace('[49.4, 52.7', '[-0.0, 52.7');
		expect(text).toContain('[-0.0, 52.7');
		await writeFile(path, text);
		const result = await run(cache, 'pages', '--content', root, '--mode', mode);
		expect(result.code, result.err).toBe(0);
		const html = mode === 'inline'
			? await readFile(join(cache, 'exports/pages.html'), 'utf8')
			: new TextDecoder().decode(unzipSync(await readFile(join(cache, 'exports/pages.zip')))['index.html']);
		expect(phData(html).data.deck).toEqual(JSON.parse(text.replace('[-0.0, 52.7', '[0, 52.7')));
		expect(await readFile(path, 'utf8')).toBe(text);
	});

	it('선택한 테마의 CSS·토큰 값과 글꼴 고지만 싣는다. theme.json 은 사본을 만들 때도 열지 않는다', async () => {
		const { cache, root, deck, dir } = await setup();
		await writeFile(deck, (await readFile(deck, 'utf8')).replace('"default"', '"special"'));
		const theme = join(root, 'themes/special');
		await mkdir(theme, { recursive: true });
		const face = '@font-face {font-family: special__sans; src: url("./face.woff2") format("woff2")}';
		await writeFile(join(theme, 'theme.css'), themeCss('special', face).replace('--color-accent: #1d1d1f', '--color-accent: #143729'));
		await writeFile(join(theme, 'tokens.ts'), "export const SPECIAL = {'--color-accent': '#143729', private: 'PRIVATE_TOKEN'} as const;");
		await writeFile(join(theme, 'face.woff2'), await readFile(join(HUB, 'src/themes/default/fonts/Pretendard-Regular.subset.woff2')));
		await writeFile(join(theme, 'OFL.txt'), 'font notice');
		await writeFile(join(dir, 'origin.json'), '{"source":"PRIVATE_SOURCE"}');
		// 입력 링크로 따라가거나 스냅샷에 넣으려 하면 테마 뿌리 밖이라 빌드가 거절된다.
		await symlink(join(dir, 'origin.json'), join(theme, 'theme.json'));
		const result = await run(cache, 'demo', '--content', root);
		expect(result.code, result.err).toBe(0);
		const html = await readFile(join(cache, 'exports/demo.html'), 'utf8');
		for (const mark of ['--color-accent: #143729', '"--color-accent":"#143729"', 'font notice', 'data:font/woff2;base64,']) {
			expect(html.includes(mark), mark).toBe(true);
		}
		for (const mark of ['PRIVATE_SOURCE', 'PRIVATE_TOKEN', 'default__pretendard', 'face.woff2']) {
			expect(html.includes(mark), mark).toBe(false);
		}
	});

	it('굽는 동안 원본이 바뀌어도 메타와 코드가 같은 사본에서 나온다', async () => {
		const { cache, root } = await setup();
		const scene = 'sample-card/Scene.svelte';
		await editScene(root, scene, (src) => src.replace('{title}', 'FIRST_SNAPSHOT'));
		const built = await withBakeSources(
			{ hubRoot: HUB, contentRoot: root, cacheDir: cache }, scanScenes, HUB_THEME_CONTRACT,
			async (source) => {
				expect(source.scenes.scenes.map((s) => s.id)).toContain('sample-card');
				await editScene(root, scene, (src) => src.replace('FIRST_SNAPSHOT', 'LATER_EDIT'));
				return source.build({ sceneIds: ['sample-card'], entry: join(HUB, 'src/apps/player/baked.ts') }, ['cut']);
			}
		);
		if (!built.ok) throw new Error(JSON.stringify(built.errors));
		expect(built.js.includes('FIRST_SNAPSHOT')).toBe(true);
		expect(built.js.includes('LATER_EDIT')).toBe(false);
	});

	it('형식이 틀린 인자와 값이 없거나 겹치는 선택 인자는 모두 2다', async () => {
		const { cache } = await setup();
		for (const args of [[], ['demo', 'pages'], ['demo', '--mode', 'zip'], ['demo', '--out', '--mode'], ['demo', '--out='], ['demo', '--unknown'], ['demo', '--mode=folder', '--mode', 'inline']]) {
			const got = await run(cache, ...args);
			expect(got.code, got.err).toBe(2);
			expect(got.err).toContain('쓰는 법');
		}
	});

	it('다른 덱과 형식도 같은 잠금을 쓴다. 강제 종료 뒤에는 다음 실행이 사본과 잠금을 회수한다', async () => {
		const { cache, root } = await setup();
		const first = start(cache, ['build/bake.js', 'demo', '--content', root]);
		try {
			await vi.waitFor(async () => {
				expect(await readdir(join(cache, '.bake.lock'))).toHaveLength(1);
			}, { interval: 10, timeout: 20_000 });
			first.child.kill('SIGSTOP');
			const raced = await run(cache, 'pages', '--mode', 'folder', '--content', root);
			expect(raced.code, raced.err).toBe(1);
			expect(raced.err).toContain('이미 다른 굽기');
		} finally {
			first.child.kill('SIGKILL');
			await first.done;
		}
		const result = await run(cache, 'pages', '--mode', 'folder', '--content', root);
		expect(result.code, result.err).toBe(0);
		expect(await readdir(cache)).toEqual(['exports']);
		expect(await readdir(join(cache, 'exports'))).toEqual(['pages.zip']);
	});

	it('덱·장면·테마·글꼴·매체 거절은 앞 파일을 지키고 원인을 알린다', async () => {
		const { cache, dir, root, deck } = await setup();
		const out = join(dir, 'keep.html');
		await writeFile(out, 'previous');
		const original = await readFile(deck, 'utf8');
		async function refused(text: string, expected: string, id = 'demo') {
			await writeFile(deck, text);
			const result = await run(cache, id, '--content', root, '--out', out);
			expect(result.code, result.err).toBe(1);
			expect(result.err).toContain(expected);
			expect(await readFile(out, 'utf8')).toBe('previous');
			expect(await readdir(cache)).toEqual([]);
		}
		await refused(original, 'deck-not-found', 'unknown');
		await refused(original, 'invalid-deck-id', '../demo');
		await refused('{', 'deck-');
		await refused(original.replaceAll('pan-board', 'unknown-scene'), 'unknown-scene');
		await refused(original.replace('"sceneVersion": 1', '"sceneVersion": 2'), 'scene-version');
		await editScene(root, 'sample-card/scene.ts', (text) => text.replace('version: 1', 'version: 2, migrate: (props) => props'));
		await refused(original.replace('"scene": "title"', '"scene": "sample-card"'), 'scene-version');
		const custom = original.replace('"default"', '"special"');
		await refused(custom, 'theme-missing');
		const theme = join(root, 'themes/special');
		await mkdir(theme, { recursive: true });
		await writeFile(join(theme, 'theme.css'), themeCss('special', '@import "https://example.invalid";'));
		await refused(custom, 'theme-at-rule');
		await writeFile(join(theme, 'theme.css'), themeCss('special', '@font-face {font-family: special__sans; src: url(./bad.woff2)}'));
		await writeFile(join(theme, 'bad.woff2'), 'no font');
		await refused(custom, 'bad.woff2');

		const clip = JSON.parse(original).segments[0].props.clip.slice(6);
		await refused(original.replaceAll(clip, 'e'.repeat(64)), 'media-missing');
		const file = join(root, 'media/objects', clip.slice(0, 2), clip);
		await writeFile(file, Buffer.concat([await readFile(file), Buffer.of(1)]));
		await refused(original, 'media-hash-mismatch');
		await editScene(root, 'sample-card/Scene.svelte', (source) => source.replace('64px', '4rem'));
		await refused(original, 'relative-unit');
	});

	it('캐시 안에는 exports 아래에만 쓴다. 조상의 링크를 풀고 목적지 자체의 링크도 거절한다', async () => {
		const { dir, cache, root } = await setup();
		const baked = { dir, mode: 'inline' as const, files: ['index.html'] };
		await writeFile(join(dir, 'index.html'), 'document');
		const gen = join(cache, 'generations', 'ab');
		await mkdir(gen, { recursive: true });
		const existing = join(gen, 'manifest.json');
		await writeFile(existing, 'previous');
		await symlink(gen, join(dir, 'alias'));
		const cacheLink = join(dir, 'cache-link');
		await symlink(cache, cacheLink);
		const attempt = await run(cacheLink, 'demo', '--content', root, '--out', existing);
		expect(attempt.code, attempt.err).toBe(1);
		expect(attempt.err).toContain('캐시 안에서는 exports');
		await symlink(dir, join(cache, 'exports'));
		await symlink(existing, join(dir, 'link.html'));
		for (const path of [existing, join(dir, 'alias/manifest.json'), join(cache, 'exports/deck.html'), join(dir, 'link.html')]) {
			await expect(writeExport(path, cache, [], baked)).rejects.toThrow(/exports|일반 파일/);
		}
		expect(await readFile(existing, 'utf8')).toBe('previous');
		expect(await readdir(dir)).not.toContain('deck.html');
	});

	it.each([
		['demo', '폴더'], ['demo', '파일'], ['pages', '폴더'], ['pages', '파일']
	])('demo 를 구울 때 %s 덱 원본이 외부 %s 링크여도 링크와 실경로 모두 덮어쓰지 않는다', async (id, link) => {
		const { dir, root, cache } = await setup();
		const deck = join(root, 'decks', id, 'deck.json');
		const text = await readFile(deck, 'utf8');
		const source = link === '폴더' ? dirname(deck) : deck;
		const outside = join(dir, 'external');
		await rename(source, outside);
		await symlink(outside, source);
		const original = link === '폴더' ? join(outside, 'deck.json') : outside;
		for (const target of [original, deck]) {
			const result = await run(cache, 'demo', '--content', root, '--out', target);
			expect(result.code, result.err).toBe(1);
			expect(result.err).toContain('소스·매체');
			expect(await readFile(original, 'utf8')).toBe(text);
			expect(await readFile(deck, 'utf8')).toBe(text);
		}
		if (link === '폴더') {
			const result = await run(join(outside, 'new-cache'), 'demo', '--content', root);
			expect(result.code, result.err).toBe(1);
			expect(result.err).toContain('소스·매체');
			expect(await readdir(outside)).toEqual(['deck.json']);
		}
	});

	it('다른 덱의 잘못된 글과 끊어지거나 순환하는 링크는 선택한 덱의 굽기를 막지 않는다', async () => {
		const { dir, root, cache } = await setup();
		const decks = join(root, 'decks');
		await writeFile(join(decks, 'pages/deck.json'), '{ "title": "PRIVATE_OTHER_DECK"');
		await symlink('missing', join(decks, 'absent'));
		await symlink('loop', join(decks, 'loop'));
		await mkdir(join(decks, 'cycle'));
		await symlink('deck.json', join(decks, 'cycle/deck.json'));
		// 덱 id 가 될 수 없는 이름의 링크는 덱 목록에도, 보호하는 덱 폴더에도 들지 않는다.
		await symlink(dir, join(decks, 'BAD_ID'));
		const result = await run(cache, 'demo', '--content', root);
		expect(result.code, result.err).toBe(0);
		const html = await readFile(join(cache, 'exports/demo.html'), 'utf8');
		expect(html.includes('PRIVATE_OTHER_DECK')).toBe(false);
		expect(phData(html).data.deck.id).toBe('demo');
	});

	it('출력 경로가 링크를 따라 소스 아래를 거쳐 바깥으로 나가도 쓰지 않는다', async () => {
		const { dir, root, cache } = await setup();
		await writeFile(join(dir, 'index.html'), 'document');
		await symlink(root, join(dir, 'source'));
		await symlink(dir, join(root, 'outside'));
		for (const alias of [root, join(dir, 'source')]) {
			const out = join(alias, 'outside/new/deck.html');
			await expect(writeExport(out, cache, [root], { dir, mode: 'inline', files: ['index.html'] })).rejects.toThrow('소스·매체');
			expect(await readdir(dir)).not.toContain('new');
		}
	});

	it.each(['출력', '캐시'])('%s 경로의 링크가 곧바로 소스 안의 링크를 가리키면 바깥으로 이어져도 쓰지 않는다', async (kind) => {
		const { dir, root, cache } = await setup();
		const delivery = join(dir, 'delivery');
		const through = join(dir, 'through');
		const exit = join(root, 'exit');
		await mkdir(delivery);
		await writeFile(join(delivery, 'deck.html'), 'previous');
		await symlink(relative(root, delivery), exit);
		await symlink(kind === '출력' ? exit : relative(dir, exit), through);
		const result = kind === '출력'
			? await run(cache, 'demo', '--content', root, '--out', join(through, 'deck.html'))
			: await run(join(through, 'new-cache'), 'demo', '--content', root);
		expect(result.code, result.err).toBe(1);
		expect(result.err).toContain('소스·매체');
		expect(await readFile(join(delivery, 'deck.html'), 'utf8')).toBe('previous');
		expect(await readdir(delivery)).toEqual(['deck.html']);
	});

	it('링크를 풀다가 캐시 작업 폴더를 통과하거나 exports 밖으로 나가면 거절한다', async () => {
		const { dir, cache } = await setup();
		const baked = { dir, mode: 'inline' as const, files: ['index.html'] };
		await writeFile(join(dir, 'index.html'), 'document');
		const work = join(cache, 'generations');
		const exportsDir = join(cache, 'exports');
		await mkdir(work, { recursive: true });
		await mkdir(exportsDir);
		await symlink(dir, join(work, 'exit'));
		await symlink('cache/generations/exit', join(dir, 'through'));
		await symlink(dir, join(exportsDir, 'exit'));
		await symlink('cache/exports/exit', join(dir, 'outside'));
		for (const link of ['through', 'outside']) {
			await expect(writeExport(join(dir, link, 'new/deck.html'), cache, [], baked)).rejects.toThrow('exports');
		}
		expect(await readdir(dir)).not.toContain('new');
	});

	it('끊긴 링크와 순환 링크는 거절하고 정상적인 링크를 거친 새 출력 폴더는 만든다', async () => {
		const { dir, cache, root } = await setup();
		const baked = { dir, mode: 'inline' as const, files: ['index.html'] };
		await writeFile(join(dir, 'index.html'), 'document');
		await symlink('bad', join(dir, 'loop'));
		await symlink('loop', join(dir, 'bad'));
		await symlink('missing', join(dir, 'absent'));
		for (const link of ['loop', 'absent']) {
			await expect(writeExport(join(dir, link, 'deck.html'), cache, [root], baked)).rejects.toThrow();
		}
		expect(await readdir(dir)).not.toContain('missing');
		await symlink(`${root}/..`, join(dir, 'back'));
		await expect(writeExport(join(dir, 'back/deck.html'), cache, [root], baked)).rejects.toThrow('소스·매체');
		await mkdir(join(dir, 'safe'));
		await symlink(dir, join(dir, 'safe/parent'));
		await symlink('safe/parent/safe', join(dir, 'alias'));
		const { target } = await writeExport(join(dir, 'alias/new/deck.html'), cache, [root], baked);
		expect(target).toBe(join(dir, 'safe/new/deck.html'));
		expect(await readFile(target, 'utf8')).toBe('document');
	});

	it('시스템 임시 폴더의 링크와 캐시 별칭을 거쳐도 실제 exports 아래에 쓸 수 있다', async () => {
		const { dir, root, cache } = await setup();
		// tempDir 은 시스템 임시 폴더의 실제 경로를 돌려준다. 명령에는 링크를 풀기 전의 주소를 준다.
		const raw = join(tmpdir(), basename(dir));
		await mkdir(cache);
		await symlink('cache', join(dir, 'alias'));
		const result = await run(join(raw, 'alias'), 'demo', '--content', root, '--out', join(raw, 'alias/exports/demo.html'));
		expect(result.code, result.err).toBe(0);
		const out = join(cache, 'exports/demo.html');
		expect(result.out).toContain(out);
		expect(phData(await readFile(out, 'utf8')).data.deck.id).toBe('demo');
	});

	it('매체의 파생 관계와 메타 폴더가 링크이면 각 뿌리와 그 안의 폴더 링크도 보호한다', async () => {
		const { root, dir, deck, cache } = await setup();
		const hash = JSON.parse(await readFile(deck, 'utf8')).segments[0].props.clip.slice(6);
		const relations = join(dir, 'relations');
		const linkedRelations = join(dir, 'linked-relations');
		await mkdir(relations);
		await mkdir(linkedRelations);
		await symlink(relations, join(root, 'media/derived'));
		await symlink(linkedRelations, join(relations, hash));
		const meta = join(dir, 'meta');
		const linkedMeta = join(dir, 'linked-meta');
		await rename(join(root, 'media/meta'), meta);
		await symlink(meta, join(root, 'media/meta'));
		await rename(join(meta, hash.slice(0, 2)), linkedMeta);
		await symlink(linkedMeta, join(meta, hash.slice(0, 2)));
		for (const folder of [relations, linkedRelations, meta, linkedMeta]) {
			const result = await run(join(folder, 'new-cache'), 'demo', '--content', root);
			expect(result.code, result.err).toBe(1);
			expect(result.err).toContain('소스·매체');
			expect(await readdir(folder)).not.toContain('new-cache');
		}
		const original = join(linkedMeta, `${hash}.json`);
		const text = await readFile(original, 'utf8');
		const result = await run(cache, 'demo', '--content', root, '--out', original);
		expect(result.code, result.err).toBe(1);
		expect(result.err).toContain('소스·매체');
		expect(await readFile(original, 'utf8')).toBe(text);
	});

	it('내용·허브·공용 git 폴더에 링크를 거쳐서도 쓰지 않는다. ZIP 을 쓰다 실패해도 앞 파일만 남는다', async () => {
		const tmp = await tempDir('ph-bake-target-');
		cleanups.push(tmp.cleanup);
		const repo = await contentRepo();
		cleanups.push(repo.cleanup);
		const root = await repo.addWorktree('draft', 'draft');
		const cache = join(tmp.dir, 'cache');
		const via = join(tmp.dir, 'via');
		await symlink(root, via);
		const tracked = join(dirname(root), 'tracked-media');
		const device = join(tmp.dir, 'device-media');
		const common = join(repo.root, '.git/hub');
		await rename(join(root, 'media'), tracked);
		await mkdir(common, { recursive: true });
		await mkdir(device);
		await symlink(tracked, join(root, 'media'));
		await symlink(device, join(common, 'media'));
		for (const inside of [join(via, 'new-cache'), join(HUB, 'src/invalid-cache'), join(common, 'bad'), join(tracked, 'cache')]) {
			const result = await run(inside, 'demo', '--content', root);
			expect(result.code).toBe(1);
			expect(result.err).toContain('소스·매체');
		}
		const deck = join(root, 'decks/demo/deck.json');
		const text = await readFile(deck, 'utf8');
		for (const target of [join(via, 'decks/demo/deck.json'), join(device, 'direct.html'), join(root, 'media/nested.html')]) {
			const result = await run(cache, 'demo', '--content', root, '--out', target);
			expect(result.code, result.err).toBe(1);
			expect(result.err).toContain('소스·매체');
		}
		expect(await readFile(deck, 'utf8')).toBe(text);
		const out = join(tmp.dir, 'keep.zip');
		await writeFile(out, 'previous');
		await writeFile(join(tmp.dir, 'index.html'), 'index');
		const files = ['index.html', `media/${'a'.repeat(64)}.png`];
		await expect(writeExport(out, cache, [], { dir: tmp.dir, mode: 'folder', files })).rejects.toThrow('ENOENT');
		expect(await readFile(out, 'utf8')).toBe('previous');
		expect((await readdir(tmp.dir)).some((name) => name.endsWith('.partial'))).toBe(false);
	});
});

it('발표에서 제외한 장의 글과 노트, 전용 영상은 HTML과 ZIP에 없고 함께 쓰는 그림은 남는다', async () => {
	const { cache, root, deck } = await setup();
	const value = JSON.parse(await readFile(deck, 'utf8'));
	const [board, first, last] = value.segments;
	board.skip = true;
	board.props.title = 'PRIVATEBOARD';
	board.notes = 'PRIVATENOTE';
	board.beats[0].notes = 'PRIVATEBEAT';
	value.segments = [first, board, { ...last, id: 'not-shown', skip: true }, last];
	await writeFile(deck, JSON.stringify(value));
	for (const mode of ['inline', 'folder']) {
		const ran = await run(cache, 'demo', '--content', root, '--mode', mode);
		expect(ran.code, ran.err).toBe(0);
		const files = mode === 'inline' ? { 'index.html': await readFile(join(cache, 'exports/demo.html')) }
			: unzipSync(await readFile(join(cache, 'exports/demo.zip')));
		const all = Object.entries(files).map(([name, bytes]) => name + new TextDecoder().decode(bytes)).join('\n');
		for (const privateValue of [board.id, board.props.title, board.notes, board.beats[0].notes, board.props.clip.slice(6), 'not-shown']) {
			expect(all.includes(privateValue), privateValue).toBe(false);
		}
		const { data } = phData(new TextDecoder().decode(files['index.html']));
		expect(data.deck.segments.map(({ id }: { id: string }) => id)).toEqual([first.id, last.id]);
		expect(data.presenter.stops).toHaveLength(2);
		expect(all.includes(last.props.image.slice(6))).toBe(true);
	}
}, 180_000);
