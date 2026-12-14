import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { copyExampleContent, HUB, importClosure, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

// 허브 화면 계획 3.5절. 세대의 플레이어 문서가 싣는 CSS 와 스크립트에 허브 화면의 스택(Tailwind, 허브 부품)이 없고,
// 허브 토큰 변수(tokens.css)만 실려 있는지 본다.
//
// 표지(묶어도 글로 남는 이름):
// - Tailwind: 유틸리티와 초기화가 쓰는 사용자 정의 속성의 앞머리 --tw- 다.
// - 허브 부품(shadcn-svelte 의 src/hub-ui/ui/**): 요소를 그리는 부품이 뿌리에 다는 data-slot 속성이다.
// - 허브 공급자(src/hub-ui/parts/HubProviders.svelte)가 싣는 svelte-sonner 의 data-sonner-toaster 와
//   mode-watcher 의 저장 열쇠 mode-watcher-mode 다.
// 표지가 그 코드에 실제로 있는지는 아래 둘째 시험이 소스와 패키지에서 본다.

type Built = Extract<BuildJson, { ok: true }>;

const TOKENS = join(HUB, 'src/hub-ui/styles/tokens.css');
const TAILWIND_MARK = '--tw-';
/** 허브 화면 코드의 표지와, 그 표지가 들어 있어야 하는 소스 폴더 */
const HUB_MARKS: readonly { mark: string; source: string }[] = [
	{ mark: 'data-slot', source: join(HUB, 'src/hub-ui/ui') },
	{ mark: 'data-sonner-toaster', source: join(HUB, 'node_modules/svelte-sonner/dist') },
	{ mark: 'mode-watcher-mode', source: join(HUB, 'node_modules/mode-watcher/dist') }
];

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

let built: Built;
beforeAll(async () => {
	const content = await copyExampleContent();
	cleanups.push(content.cleanup);
	const cache = await tempDir('ph-cache-');
	cleanups.push(cache.cleanup);
	const result = await buildGeneration(
		{ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir },
		scanScenes,
		HUB_THEME_CONTRACT,
		quietLog
	);
	if (!result.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(result.errors, null, 2)}`);
	built = result;
});

/** player.html 의 <script src> 와 <link href>(세대 폴더 기준 경로). data: 로 넣은 아이콘은 세대의 파일이 아니다 */
const documentRefs = (html: string): { scripts: string[]; links: string[] } => {
	const refs = (tag: string, attr: string): string[] =>
		[...html.matchAll(new RegExp(`<${tag}\\b[^>]*\\s${attr}="([^"]+)"`, 'g'))]
			.map((m) => m[1] ?? '')
			.filter((ref) => !ref.startsWith('data:'))
			.map((ref) => relative('.', ref));
	return { scripts: refs('script', 'src'), links: refs('link', 'href') };
};

/** 허브 토큰 파일이 선언하는 변수 이름 */
const tokenNames = async (): Promise<string[]> => {
	const css = await readFile(TOKENS, 'utf8');
	return [...new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1] ?? ''))];
};

/** 폴더 아래 코드 파일(.svelte, .js) 가운데 글을 담은 것의 수 */
const filesContaining = async (dir: string, text: string): Promise<number> => {
	const entries = await readdir(dir, { recursive: true, withFileTypes: true });
	const code = entries.filter((e) => e.isFile() && /\.(svelte|js)$/.test(e.name)).map((e) => join(e.parentPath, e.name));
	let found = 0;
	for (const file of code) if ((await readFile(file, 'utf8')).includes(text)) found += 1;
	return found;
};

describe('플레이어 문서', () => {
	it('세대의 플레이어 문서가 싣는 CSS·JS 에 --tw- 와 hub-ui 코드가 없다', async () => {
		const html = await readFile(join(built.dir, 'player.html'), 'utf8');
		const { scripts, links } = documentRefs(html);
		expect(scripts.length).toBeGreaterThan(0);
		expect(links.length).toBeGreaterThan(0);

		const js: string[] = [];
		for (const script of scripts) js.push(...(await importClosure(built.dir, script)));
		const files = [...new Set([...links, ...js])].sort();
		const texts = new Map<string, string>();
		for (const file of files) texts.set(file, await readFile(join(built.dir, file), 'utf8'));
		// 플레이어 문서가 싣는 것은 플레이어의 진입 청크와 그 CSS 다(세대 목록의 player 와 같다)
		expect(files).toEqual(expect.arrayContaining([built.manifest.player.js, ...built.manifest.player.css]));

		for (const [file, text] of texts) {
			for (const mark of [TAILWIND_MARK, ...HUB_MARKS.map((m) => m.mark)]) {
				expect(text.includes(mark), `${file} 에 ${mark} 가 있다`).toBe(false);
			}
		}

		// 허브 토큰 변수는 실려 있다(발표자 보기와 캡처 화면의 조작부가 쓴다)
		const css = links.map((file) => texts.get(file) ?? '').join('\n');
		const names = await tokenNames();
		expect(names.length).toBeGreaterThan(0);
		const missing = names.filter((name) => !new RegExp(`${name}\\s*:`).test(css));
		expect(missing).toEqual([]);
	});

	it('허브 화면 코드의 표지는 그 코드의 소스에 있다', async () => {
		// 부품이나 패키지가 표지를 버리면 위 시험은 늘 통과하게 된다. 그때는 표지를 다시 고른다
		for (const { mark, source } of HUB_MARKS) {
			expect(await filesContaining(source, mark), `${relative(HUB, source)} 에 ${mark} 가 없다`).toBeGreaterThan(0);
		}
	});
});
