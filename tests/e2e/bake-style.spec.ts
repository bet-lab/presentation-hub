import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { bakeProbe, type BakedProbe } from '../helpers/bake-probe.ts';

// 굽기는 CSS 를 바꾸지 않고, </style 이 있으면 굽기를 멈추고 같은 값을 </style 없이 적는 꼴을 알린다.
// 그 말이 권하는 두 꼴(content 의 문자열 나누기, url() 의 < 를 %3C 로)을 실제 빌드(Svelte, Vite, lightningcss)로
// 구워, 빌드가 그 꼴을 </style 로 되돌리지 않고 Chrome 과 WebKit 에서 원래 값과 같은 결과를 내는지 본다.

/** <style> 이 든 SVG. 그 <style> 이 사각형을 초록으로 칠한다. close 는 그 요소를 닫는 글이다 */
const svg = (close: string): string =>
	`<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4'><style>rect{fill:%2300ff00}${close}<rect width='4' height='4'/></svg>`;

const SCENE_TS = `import { defineScene } from '@presentation-hub/scene-kit';

export default defineScene({ id: 'style-text', version: 1, name: '스타일 글', kind: 'slide', props: {} });
`;

// Svelte 의 <style> 블록 안에는 </style 을 쓸 수 없다. 권하는 꼴은 그 글을 쓰지 않는다
const SCENE_SVELTE = `<p class="split"></p>
<p class="url"></p>

<style>
	.split {
		display: inline-block;
		font: 20px monospace;
	}

	.split::before {
		content: "<" "/style>";
	}

	.url {
		width: 4px;
		height: 4px;
		background-image: url("data:image/svg+xml,${svg('%3C/style>')}");
	}
</style>
`;

let baked: BakedProbe | undefined;

test.beforeAll(async () => {
	baked = await bakeProbe({
		mode: 'inline',
		inlineVideo: 'data',
		scene: 'style-text',
		extraScenes: { 'style-text': { 'scene.ts': SCENE_TS, 'Scene.svelte': SCENE_SVELTE } }
	});
});

test.afterAll(async () => {
	await baked?.cleanup();
	baked = undefined;
});

const open = async (page: Page): Promise<void> => {
	if (baked === undefined) throw new Error('굽지 못했다');
	await page.goto(pathToFileURL(baked.html).href);
	await expect(page.locator('p.url')).toBeAttached();
};

test('빌드는 권하는 두 꼴을 </style 로 되돌리지 않고, 구운 <style> 에 그 꼴이 그대로 든다', async () => {
	if (baked === undefined) throw new Error('굽지 못했다');
	const html = await readFile(baked.html, 'utf8');
	const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
	expect(style).toContain('content:"<" "/style>"');
	expect(style).toContain('%3C/style>');
	expect(style).not.toMatch(/<\/style/i);
});

test('content 를 "<" "/style>" 로 나눠 적으면 </style> 을 한 문자열로 적은 것과 같은 글을 그린다', async ({ page }) => {
	await open(page);
	const got = await page.evaluate(() => {
		const split = document.querySelector('p.split');
		if (!(split instanceof HTMLElement)) throw new Error('p.split 이 없다');
		// 견줄 요소: 같은 꼴에 </style> 을 한 문자열로 적는다. 규칙은 HTML 파서를 거치지 않고 CSSOM 으로 넣는다
		const sheet = new CSSStyleSheet();
		sheet.replaceSync('.ref::before{content:"</style>"}');
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
		const ref = document.createElement('p');
		ref.className = 'ref';
		ref.style.cssText = 'display:inline-block;font:20px monospace';
		split.after(ref);
		return {
			content: getComputedStyle(split, '::before').content,
			width: split.getBoundingClientRect().width,
			refWidth: ref.getBoundingClientRect().width
		};
	});
	// 계산된 값은 문자열들의 목록이고 이어 붙이면 </style> 이다. Chrome 은 한 문자열로, WebKit 은 두 문자열로 적는다
	const string = /"((?:[^"\\]|\\.)*)"/g;
	expect(got.content.replace(string, '').trim()).toBe('');
	expect([...got.content.matchAll(string)].map((m) => m[1]).join('')).toBe('</style>');
	expect(got.width).toBeGreaterThan(0);
	expect(got.width).toBe(got.refWidth);
});

test('url() 의 주소에서 < 를 %3C 로 적으면 그 SVG 의 <style> 이 닫혀 사각형이 초록이다(</style> 로 적은 주소와 같다)', async ({
	page
}) => {
	await open(page);
	const got = await page.evaluate(async (raw) => {
		const el = document.querySelector('p.url');
		if (el === null) throw new Error('p.url 이 없다');
		const image = getComputedStyle(el).backgroundImage;
		const url = /^url\("(.*)"\)$/.exec(image)?.[1];
		if (url === undefined) throw new Error(`url() 이 아니다: ${image}`);
		const pixel = async (src: string): Promise<number[]> => {
			const img = new Image();
			img.src = src;
			await img.decode();
			const canvas = document.createElement('canvas');
			canvas.width = 4;
			canvas.height = 4;
			const context = canvas.getContext('2d');
			if (context === null) throw new Error('2d 문맥이 없다');
			context.drawImage(img, 0, 0);
			return [...context.getImageData(2, 2, 1, 1).data];
		};
		return { url, baked: await pixel(url), raw: await pixel(raw) };
	}, `data:image/svg+xml,${svg('</style>')}`);
	expect(got.url).toContain('%3C/style>');
	expect(got.baked).toEqual([0, 255, 0, 255]);
	expect(got.baked).toEqual(got.raw);
});
