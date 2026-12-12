import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { bake, type BuildSingleFile } from '../../src/slices/bake/index.server.ts';
import { tempDir } from '../helpers/build.ts';

// 굽기는 CSS 의 </style 을 문자열·주석·따옴표 없는 url() 안에서만 <\/style 로 가린다. 구운 HTML 을 file:// 로 열어
// 그 <style> 의 규칙들이 원래 CSS 를 DOM 으로 넣은(HTML 파서를 거치지 않은) 규칙들과 글자까지 같은지 본다.

const CSS = [
	'.a::after{content:"</style>"} .b::after{content:\'</STYLE >\'}',
	'/* </style> */ .c{color:red /* </Style */}',
	'.d{background-image:url(</style>.png)} .e{background-image:URL( </style> )}',
	'.f{background-image:url("</style>.png")}',
	'[title="</style>"]{color:red} .g::after{content:"\\</style>"} .h::after{content:"\\\\</style>"}',
	'@font-face{font-family:x;src:url("</style>")}',
	'@media screen{.i{grid-template-areas:"</style>"; font-family:"</style>", serif}}',
	'.j{ &:hover{ content:"</style>" } }'
].join('\n');

const build: BuildSingleFile = async () => ({ ok: true, js: 'globalThis.baked = 1;', css: CSS, leftovers: [] });

let out: { dir: string; cleanup(): Promise<void> } | undefined;

test.afterEach(async () => {
	await out?.cleanup();
	out = undefined;
});

test('문자열·주석·url() 안의 </style 을 가려 구운 <style> 의 규칙이 원래 CSS 의 규칙과 같다', async ({ page }) => {
	out = await tempDir('ph-bake-style-');
	const dir = join(out.dir, 'baked');
	const result = await bake(
		{ entry: '/shell.ts', sceneIds: ['x'], mode: 'inline', inlineVideo: 'data', media: [], data: null, outDir: dir },
		{ build, readMedia: async () => null }
	);
	if (!result.ok) throw new Error(`굽기가 실패했다: ${JSON.stringify(result.errors)}`);
	await page.goto(pathToFileURL(join(dir, result.html)).href);
	const rules = await page.evaluate((css) => {
		const texts = (sheet: CSSStyleSheet | null): string[] => [...(sheet?.cssRules ?? [])].map((rule) => rule.cssText);
		const styles = [...document.querySelectorAll('style')];
		const baked = texts(styles[0]?.sheet ?? null);
		const direct = document.createElement('style');
		direct.textContent = css;
		document.head.append(direct);
		const original = texts(direct.sheet);
		direct.remove();
		return { count: styles.length, baked, original };
	}, CSS);
	expect(rules.count).toBe(1);
	expect(rules.baked.length).toBeGreaterThanOrEqual(10);
	expect(rules.baked).toEqual(rules.original);
});
