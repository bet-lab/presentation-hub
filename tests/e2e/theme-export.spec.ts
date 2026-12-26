/** 실제 내용 테마의 출처·판정은 발표 파일 밖에 두고, 덱 출처와 렌더링 입력은 보존한다. */
import { copyFile, mkdir, readFile, readlink, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { unzipSync } from 'fflate';
import { PNG } from 'pngjs';
import type { LiveListJson } from '../../src/slices/stage-build/index.server.ts';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { drawPdf, pageText, pixelDifference, readPdf } from '../helpers/pdf.ts';

const ID = 'theme-export';
const THEME = 'night-field';
const HEADINGS = {
	'night-field': { size: '52px', weight: '300' },
	'paper-register': { size: '48px', weight: '700' }
};
const TITLE = 'Theme export slides';
const CANVAS = { w: 1280, h: 720 };
const SIZE = { width: CANVAS.w, height: CANVAS.h };
const BASE = '#0c1727';
const CHANGED = '#34302a';
const LICENSE = 'with Reserved Font Name Pretendard.';
const CSS_LITERAL = 'CSS literal /* public punctuation */';
const CSS_URL = String.raw`\75 rl(a/*public-url-segment*/b)`;
const STOPS = [
	{ title: '첫째 장', source: 'Public deck citation ALPHA 701' },
	{ title: '둘째 장', source: 'Public deck citation BETA 702' }
] as const;
const MARKS = {
	source: 'THEME_REFERENCE_901C6EA4',
	note: 'THEME_JUDGMENT_5D168C0E',
	name: 'THEME_CATALOG_NAME_426973AB',
	reinterpret: 'THEME_REINTERPRET_6B2F03CD',
	token: 'THEME_NON_CONTRACT_TOKEN_D0179CAE',
	plainComment: 'THEME_COMMENT_REFERENCE_FECE0061',
	preservedComment: 'https://reference.invalid/THEME_COMMENT_URL_2A806E4D',
	inlineComment: 'THEME_INLINE_COMMENT_D38A4083'
};
type Status = 'candidate' | 'adopted' | 'retired';

/** 출력 검사에서 문자열 전체를 오류 로그에 인용하지 않고 누출 위치와 표식을 알린다. */
function expectNoThemeMetadata(bytes: Buffer | string, where: string): void {
	for (const mark of Object.values(MARKS)) {
		expect(bytes.includes(mark), where + ': ' + mark).toBe(false);
	}
}

/** 바탕색과 맞닿는 캔버스 중앙 위쪽의 픽셀. 제목과 쪽 틀에서 떨어져 있다. */
function background(png: Buffer): string {
	const { data, width } = PNG.sync.read(png);
	const offset = (24 * width + 640) * 4;
	return '#' + Buffer.from(data.subarray(offset, offset + 3)).toString('hex');
}

/** PNG 인코딩과 별개로 정지 자리의 크기와 픽셀을 비교한다. */
function samePixels(left: Buffer, right: Buffer): boolean {
	const a = PNG.sync.read(left);
	const b = PNG.sync.read(right);
	return a.width === b.width && a.height === b.height && a.data.equals(b.data);
}

async function putExportDeck(root: string, theme: keyof typeof HEADINGS) {
	await putDeck(root, ID, JSON.stringify({
		v: 1, id: ID, title: TITLE, canvas: CANVAS, theme, pageFrame: true,
		segments: STOPS.map(({ title, source }, index) => ({
			id: 'stop-' + index, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, source, beats: []
		}))
	}));
}

/** 각 정지 자리에서 공개 출처와 쪽 번호, 실제 글꼴 적용을 확인하고 화면을 남긴다. */
async function stops(page: Page, id: keyof typeof HEADINGS = THEME): Promise<{ png: Buffer; sourceRow: { x: number; y: number; width: number; height: number } }[]> {
	await ready(page);
	expect(await page.evaluate(() => window.__deck.stops())).toBe(STOPS.length);
	const shots = [];
	for (const [index, stop] of STOPS.entries()) {
		await page.evaluate((at) => window.__deck.seek(at), index);
		await ready(page);
		const heading = page.getByRole('heading', { name: stop.title, exact: true });
		const theme = page.locator('.ph-theme[data-theme="' + id + '"]').filter({ has: heading });
		const source = theme.locator('.ph-page-source span');
		await expect(heading).toBeVisible();
		await expect(source).toBeVisible();
		await expect(source).toHaveText(stop.source);
		await expect(theme.locator('.ph-page-number')).toHaveText(String(index + 1));
		expect(await heading.evaluate((node) => {
			const style = getComputedStyle(node);
			const family = style.fontFamily.split(',')[0]?.trim().replace(/["']/g, '');
			const loaded = [...document.fonts].some((face) => face.family === family && face.status === 'loaded');
			return { family, loaded, size: style.fontSize, weight: style.fontWeight };
		})).toEqual({ family: id + '__heading', loaded: true, ...HEADINGS[id] });
		const sourceRow = await source.boundingBox();
		if (!sourceRow) throw new Error('공개 출처의 그림 위치가 없다');
		shots.push({ png: await page.screenshot(), sourceRow });
	}
	return shots;
}

/** HTML과 ZIP 파일의 원본·압축을 푼 본문에는 발표 자료와 선택한 테마의 출력 값만 들어간다. */
function expectExport(bytes: Buffer, mode: 'inline' | 'folder', color: string): void {
	expectNoThemeMetadata(bytes, mode + ' 원본');
	const entries = mode === 'inline' ? { 'index.html': bytes } : unzipSync(bytes);
	expect(Object.keys(entries)).toEqual(['index.html']);
	const html = Buffer.from(entries['index.html']).toString('utf8');
	expectNoThemeMetadata(html, mode + ' index.html');
	expect(html.includes('--export-slide-bg: ' + color)).toBe(true);
	expect(html.includes(`"${CSS_LITERAL}"`)).toBe(true);
	expect(html.includes(CSS_URL)).toBe(true);
	expect(html.includes('--export-token-boundary: 1/**/px')).toBe(true);
	expect(html.includes('"--font-size-6xl":"86px"')).toBe(true);
	expect(html.includes('data:font/woff2;base64,')).toBe(true);
	expect(html.includes(LICENSE)).toBe(true);
	expect(html.includes('paper-register__heading')).toBe(false);
	for (const stop of STOPS) expect(html.includes(stop.source)).toBe(true);
}

/** CLI에서 만든 파일을 네트워크 없이 열어 각 정지 자리를 그린다. */
async function bakedStops(browser: Browser, dir: string, root: string, mode: 'inline' | 'folder'): Promise<Buffer[]> {
	await mkdir(dir, { recursive: true });
	const exported = await bake(dir, ID, mode, root);
	const path = mode === 'inline' ? new URL(exported.url) : join(dir, ID + '.zip');
	expectExport(await readFile(path), mode, BASE);
	const page = await browser.newPage({ viewport: SIZE });
	try {
		const checkOffline = await offline(page, exported);
		const shots = await stops(page);
		checkOffline();
		return shots.map(({ png }) => png);
	} finally {
		await page.context().close();
	}
}

/** 그림 PDF에서 공개 출처가 놓인 영역의 실제 픽셀만 비교한다. */
function sourcePixels(png: Buffer, row: Awaited<ReturnType<typeof stops>>[number]['sourceRow']): Buffer {
	const { width, data } = PNG.sync.read(png);
	const left = Math.floor(row.x);
	const right = Math.ceil(row.x + row.width);
	return Buffer.concat(Array.from({ length: Math.ceil(row.y + row.height) - Math.floor(row.y) }, (_, index) => {
		const start = (Math.floor(row.y) + index) * width;
		return Buffer.from(data.subarray((start + left) * 4, (start + right) * 4));
	}));
}

/** PDF 명령의 원본, 문서 정보와 XMP, 추출한 글, 정지 자리 그림을 확인한다. */
async function pdfStops(
	page: Page, info: TestInfo, root: string, variant: string, color: string, live: Awaited<ReturnType<typeof stops>>
): Promise<Buffer[]> {
	const engine = info.project.name === 'webkit' ? 'webkit' : 'chromium';
	const out = info.outputPath(variant + '.pdf');
	const args = ['build/pdf.js', ID, '--content', root, '--out', out, '--engine', engine];
	const result = await run(process.execPath, args, HUB);
	await writeFile(info.outputPath(variant + '-pdf.log'), JSON.stringify({ args, ...result }, null, 2));
	expect(result.code, result.output).toBe(0);
	const bytes = await readFile(out);
	expectNoThemeMetadata(bytes, variant + ' PDF 원본');
	const pdf = await readPdf(new Uint8Array(bytes));
	await writeFile(info.outputPath(variant + '-pdf-info.json'), JSON.stringify(pdf, null, 2));
	expectNoThemeMetadata(JSON.stringify(pdf.metadata), variant + ' PDF 문서 정보');
	expect(pdf.title).toBe(TITLE);
	expect(pdf.metadata.info).toMatchObject({ Title: TITLE, Creator: 'presentation-hub', Producer: 'presentation-hub' });
	expect(pdf.pages).toHaveLength(STOPS.length);
	for (const [index, one] of pdf.pages.entries()) {
		expect({ width: one.width, height: one.height }).toEqual({ width: 960, height: 540 });
		expectNoThemeMetadata(pageText(one), variant + ' PDF 추출 글');
		if (engine === 'chromium') {
			expect(pageText(one)).toContain(STOPS[index].title);
			expect(pageText(one)).toContain(STOPS[index].source);
			expect(one.text.map((text) => text.trim())).toContain(String(index + 1));
		} else {
			expect(one.text).toEqual([]);
		}
	}
	const drawn = await drawPdf(page, bytes, 4 / 3);
	const differences = [];
	for (const [index, png] of drawn.entries()) {
		await writeFile(info.outputPath(variant + '-pdf-' + index + '.png'), png);
		expect(background(png)).toBe(color);
		const { png: livePng, sourceRow } = live[index];
		if (engine === 'webkit') {
			expect(sourcePixels(png, sourceRow).equals(sourcePixels(livePng, sourceRow)), '공개 출처 영역').toBe(true);
		}
		// Handbook의 PDF 그림 검사처럼 래스터 글자 가장자리의 차이까지 잰다.
		const difference = pixelDifference(png, livePng, 48, 96);
		differences.push(difference);
		expect(difference.luma).toBeLessThanOrEqual(0.001);
		expect(difference.color).toBeLessThanOrEqual(0.001);
		expect(difference.area).toBeLessThanOrEqual(16);
		expect(difference.shift).toBeLessThanOrEqual(3);
	}
	await writeFile(info.outputPath(variant + '-pdf-difference.json'), JSON.stringify(differences, null, 2));
	return drawn;
}

/** 목록에서 자동 굽기 서명과 실제 게시 상태를 읽는다. */
async function listed(hub: Hub) {
	const response = await fetch(hub.url + '/decks.json');
	expect(response.ok, hub.output()).toBe(true);
	const body: LiveListJson = await response.json();
	const selected = body.decks.find(({ id }) => id === ID);
	if (!selected) throw new Error(JSON.stringify(body) + hub.output());
	return { generation: body.generation, bake: selected.bake };
}

/** 썸네일의 캐시 기록과 그림을 실제 엔드포인트에서 읽는다. */
async function thumbnail(hub: Hub) {
	const response = await fetch(hub.url + '/decks/' + ID + '/thumbnails/1');
	expect(response.ok, hub.output()).toBe(true);
	return { tag: response.headers.get('etag'), cache: response.headers.get('x-thumbnail-cache'), png: Buffer.from(await response.arrayBuffer()) };
}

test.use({ viewport: SIZE });
test('종이 색인으로 같은 두 쪽의 제목과 공개 출처를 발표 화면과 PDF에서 대조한다', async ({ page }, info) => {
	info.setTimeout(90_000);
	const content = await copyExampleContent();
	let hub: Hub | undefined;
	try {
		await putExportDeck(content.root, 'paper-register');
		hub = await startHub({ content: content.root });
		await page.goto(hub.url + '/decks/' + ID + '/present');
		const live = await stops(page, 'paper-register');
		for (const [index, { png }] of live.entries()) {
			expect(background(png)).toBe('#f4ebd6');
			await writeFile(info.outputPath('paper-register-live-' + index + '.png'), png);
		}
		await pdfStops(page, info, content.root, 'paper-register', '#f4ebd6', live);
	} finally {
		await hub?.close();
		await content.cleanup();
	}
});

test('선택 테마의 출처와 판정은 HTML·ZIP·PDF에 없고 은퇴 후에도 기존 출력이 유지된다', async ({ browser, page }, info) => {
	info.setTimeout(240_000);
	const repo = await contentRepo();
	let work: Awaited<ReturnType<typeof tempDir>> | undefined;
	let hub: Hub | undefined;
	try {
		work = await tempDir('ph-theme-output-');
		const data = join(work.dir, 'data');
		const latest = join(data, 'bakes', ID, 'latest');
		const theme = join(repo.root, 'themes', THEME);
		const css = join(theme, 'theme.css');
		const originalCss = await readFile(css, 'utf8');
		await writeFile(css, `/* ${MARKS.plainComment} */\n/*! ${MARKS.preservedComment} */\n` + originalCss
			.replace('url(fonts/Pretendard-Light.subset.woff2) ', `url(fonts/Pretendard-Light.subset.woff2) /* ${MARKS.inlineComment} */ `)
			.replace('.ph-theme[data-theme="night-field"]', `.ph-theme/* ${MARKS.inlineComment} */[data-theme="night-field"]`)
			.replace('--color-slide-bg: ' + BASE + ';', [
				'--color-slide-bg: var(--export-slide-bg);',
				'--export-slide-bg: ' + BASE + ';',
				`--export-token-boundary: 1/* ${MARKS.inlineComment} */px;`,
				`--export-string: "${CSS_LITERAL}";`
			].join('\n\t')) + `\n@supports (background-image: ${CSS_URL}) /* ${MARKS.inlineComment} */ {\n` +
			'.ph-theme[data-theme="night-field"] { --export-supports: 1; }\n}\n');
		const metaPath = join(theme, 'theme.json');
		const meta = JSON.parse(await readFile(metaPath, 'utf8'));
		meta.name = MARKS.name;
		meta.sources[0].took = MARKS.source;
		meta.reinterpret[0].why = MARKS.reinterpret;
		const status = (value: Status) => writeFile(metaPath, JSON.stringify({
			...meta, status: value, ...(value === 'candidate' ? {} : { marks: { like: true, note: MARKS.note } })
		}));
		await status('candidate');
		const tokens = join(theme, 'tokens.ts');
		await writeFile(tokens, (await readFile(tokens, 'utf8')).replace('\n} as const', ",\n\t'metadata': '" + MARKS.token + "'\n} as const"));
		await rename(join(repo.root, 'decks'), join(repo.root, 'unused'));
		await putExportDeck(repo.root, THEME);
		await repo.git('add', '--all');
		await repo.git('commit', '--quiet', '-m', 'add theme export test deck and markers');
		const site = await startHub({ content: repo.root, env: { HUB_DATA_DIR: data, HUB_TEST_SKIP_BAKE: '' } });
		hub = site;
		const pointer = () => readlink(join(data, 'bakes', ID, '.current'));
		const waitForBake = (previous?: string) => expect.poll(async () => {
			const got = await listed(site);
			return got.bake.state === 'ready' && got.bake.input !== previous;
		}, { timeout: 60_000 }).toBe(true);
		const presentation = async () => {
			await page.goto(site.url + '/decks/' + ID + '/present');
			return stops(page);
		};
		await waitForBake();
		const original = await listed(site);
		const published = await pointer();
		const first = await thumbnail(site);
		expect(first).toMatchObject({ cache: 'miss', tag: expect.any(String) });
		const live = await presentation();
		for (const { png } of live) expect(background(png)).toBe(BASE);
		const before = await pdfStops(page, info, repo.root, 'candidate', BASE, live);
		const originalBytes = await Promise.all(['html', 'zip'].map((ext) => readFile(join(latest, 'deck.' + ext))));
		await writeFile(info.outputPath('candidate.html'), originalBytes[0]);
		await writeFile(info.outputPath('candidate.zip'), originalBytes[1]);
		expectExport(originalBytes[0], 'inline', BASE);
		expectExport(originalBytes[1], 'folder', BASE);

		for (const value of ['adopted', 'retired'] as const) {
			await test.step(value, async () => {
				await status(value);
				expect((await readFile(metaPath, 'utf8')).includes(MARKS.note)).toBe(true);
				// 새 CLI PDF는 테마를 다시 읽는다. 라이브의 캡처와 자동 굽기는 기존 입력을 재사용한다.
				const same = await presentation();
				const pdf = await pdfStops(page, info, repo.root, value, BASE, same);
				expect(pdf.map((png, index) => samePixels(png, before[index]))).toEqual([true, true]);
				expect(same.map(({ png }, index) => samePixels(png, live[index].png))).toEqual([true, true]);
				const reused = await thumbnail(site);
				expect(reused).toMatchObject({ tag: first.tag, cache: 'hit' });
				expect(samePixels(reused.png, first.png)).toBe(true);
				expect(await listed(site)).toEqual(original);
				expect(await pointer()).toBe(published);
				for (const [index, ext] of ['html', 'zip'].entries()) {
					expect((await readFile(join(latest, 'deck.' + ext))).equals(originalBytes[index])).toBe(true);
				}
			});
		}

		for (const mode of ['inline', 'folder'] as const) {
			// 굽기는 허브 폴더 안의 출력을 거절한다. 시험 산출물 폴더는 허브 폴더 안에 있다.
			const shots = await bakedStops(browser, join(work.dir, mode), repo.root, mode);
			expect(shots.map((png, index) => samePixels(png, live[index].png))).toEqual([true, true]);
			for (const [index, png] of shots.entries()) await writeFile(info.outputPath(mode + '-' + index + '.png'), png);
		}

		await writeFile(css, (await readFile(css, 'utf8')).replace(BASE, CHANGED));
		await waitForBake(original.bake.input);
		const updated = await listed(site);
		const next = await thumbnail(site);
		expect(updated.generation).not.toBe(original.generation);
		expect(await pointer()).not.toBe(published);
		expect(next).toMatchObject({ cache: 'miss', tag: expect.any(String) });
		expect(next.tag).not.toBe(first.tag);
		expect(background(next.png)).toBe(CHANGED);
		const changed = await presentation();
		for (const { png } of changed) expect(background(png)).toBe(CHANGED);
		for (const [index, { png }] of live.entries()) await writeFile(info.outputPath('live-before-' + index + '.png'), png);
		for (const [index, { png }] of changed.entries()) await writeFile(info.outputPath('live-after-' + index + '.png'), png);
		await writeFile(info.outputPath('thumbnail-before.png'), first.png);
		await writeFile(info.outputPath('thumbnail-after.png'), next.png);
		await pdfStops(page, info, repo.root, 'css-edited', CHANGED, changed);
		const record = await readFile(join(latest, 'completion.json'), 'utf8');
		expect(JSON.parse(record)).toMatchObject({
			verdict: { comparison: { ok: true, failures: [], version: { engine: info.project.name === 'webkit' ? 'webkit' : 'chromium' } } }
		});
		expectExport(await readFile(join(latest, 'deck.html')), 'inline', CHANGED);
		expectExport(await readFile(join(latest, 'deck.zip')), 'folder', CHANGED);
		for (const ext of ['html', 'zip']) await copyFile(join(latest, 'deck.' + ext), info.outputPath('regenerated.' + ext));
		await writeFile(info.outputPath('completion.json'), record);
		await writeFile(info.outputPath('signatures.json'), JSON.stringify({
			before: { ...original, pointer: published, thumbnail: first.tag },
			after: { ...updated, pointer: await pointer(), thumbnail: next.tag }
		}, null, 2));
	} catch (error) {
		if (hub) await writeFile(info.outputPath('hub.log'), hub.output());
		throw error;
	} finally {
		await hub?.close();
		await work?.cleanup();
		await repo.cleanup();
	}
});
