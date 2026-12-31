/** 공유 서버가 자동으로 구운 두 파일을 실제 허브의 모든 정지 자리와 대조한다. 시험 잡이 설치한 엔진만 쓴다. */
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { unzipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { PNG } from 'pngjs';
import { createCaptureBrowser, repaintInPage } from '../../src/platform/capture-browser.server.ts';
import { createBakeVerifier, type BakeComparisonInput, type BakeVerifier } from '../../src/slices/capture/index.server.ts';
import { bakeStatus, type LiveListJson } from '../../src/slices/stage-build/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { isE2eData } from '../helpers/e2e-server.ts';
import { pixelChange, pixelsUnlikeCorner } from '../helpers/png.ts';

const examples = {
	demo: ['board-rules', 'board-rules', 'board-rules', 'board-rules', 'local-rule', 'rule-30', 'board-life', 'board-life', 'board-life'],
	pages: ['cover', 'part', 'life', 'life', 'life', 'rule-30', 'count', 'rule-90', 'density', 'rule-110', 'closing']
};

let work: Awaited<ReturnType<typeof tempDir>>;
let verifier: BakeVerifier;

/** 같은 서버 프로세스처럼 두 덱을 같은 검증기로 검사한다. */
test.beforeAll(async ({ browserName }, info) => {
	info.setTimeout(120_000);
	if (browserName !== 'chromium' && browserName !== 'webkit') throw new Error('검사 엔진이 아니다');
	verifier = createBakeVerifier(browserName);
	work = await tempDir('ph-bake-check-');
	const data = process.env.PH_E2E_DATA;
	if (!isE2eData(data)) throw new Error('공유 서버의 데이터 폴더가 없다');
	for (const id of ['demo', 'pages'] as const) {
		const latest = join(data, browserName, 'bakes', id, 'latest');
		const record = JSON.parse(await readFile(join(latest, 'completion.json'), 'utf8'));
		expect(record.segmentIds).toEqual(examples[id]);
		expect(record.verdict.comparison.version.engine).toBe(browserName);
		expect(record.verdict.comparison.checks).toHaveLength(5 * examples[id].length);
		expect(record.verdict.comparison.failures).toEqual([]);
		for (const ext of ['html', 'zip']) await copyFile(join(latest, 'deck.' + ext), join(work.dir, id + '.' + ext));
	}
});

test.afterAll(async () => {
	await verifier?.close();
	await work?.cleanup();
});

/** 구간이 여러 자리에 걸칠 때도 배열의 한 칸이 정지 자리 하나다. */
function input(baseURL: string | undefined, id: keyof typeof examples, diagnosticsDir: string): BakeComparisonInput & { htmlPath: string } {
	return {
		url: baseURL + '/decks/' + id + '/capture',
		htmlPath: join(work.dir, id + '.html'), zipPath: join(work.dir, id + '.zip'),
		canvas: { w: 1280, h: 720 }, segmentIds: examples[id], diagnosticsDir
	};
}

for (const id of ['demo', 'pages'] as const) {
	test(id + '의 모든 자리에서 세 문서의 다시 그리기가 안정되고 두 완성본의 RGBA가 허브와 같다', async ({ baseURL, browserName }, info) => {
		info.setTimeout(120_000);
		const request = input(baseURL, id, info.outputPath('evidence'));
		const version = await verifier.version();
		const report = await verifier.compare(request);
		await writeFile(info.outputPath('report.json'), JSON.stringify(report, null, 2));
		expect(report.version).toEqual({ engine: browserName, browser: expect.stringMatching(/\d/), comparator: expect.any(String) });
		expect(report.version).toEqual(version);
		expect(report.failures).toEqual([]);
		expect(report.ok).toBe(true);
		expect(report.checks).toHaveLength(examples[id].length * 5);
		for (const [stop, segmentId] of examples[id].entries()) {
			for (const format of ['hub', 'inline', 'folder']) {
				const repaint = report.checks.find((c) => c.phase === 'repaint' && c.stop === stop && c.format === format);
				expect(repaint?.pixels).toBeLessThanOrEqual(128);
				expect(repaint?.channel).toBeLessThanOrEqual(4);
				if (format !== 'hub') expect(report.checks).toContainEqual({ format, stop, segmentId, phase: 'compare', pixels: 0, channel: 0 });
			}
		}
	});
}

/** ZIP 의 문서 끝에 글을 덧붙여 빌더와 같은 꼴(문서는 압축, 매체는 그대로)로 다시 묶는다. */
function appendToZip(zip: Uint8Array, extra: string): Buffer {
	const chunks: Uint8Array[] = [];
	const out = new Zip((error, bytes) => {
		if (error) throw error;
		chunks.push(bytes);
	});
	for (const [name, bytes] of Object.entries(unzipSync(zip))) {
		const html = name === 'index.html';
		const file = html ? new ZipDeflate(name) : new ZipPassThrough(name);
		out.add(file);
		file.push(html ? Buffer.concat([bytes, Buffer.from(extra)]) : bytes, true);
	}
	out.end();
	return Buffer.concat(chunks);
}

test('200px 글자가 든 덱도 다시 그린 세 문서의 RGBA 가 같다', async ({ baseURL, browserName }, info) => {
	// 촬영용 Chrome 의 실행 옵션을 보는 시험이다. WebKit 의 촬영에는 그 옵션이 없다
	test.skip(browserName !== 'chromium', 'Chrome 검증기만 본다');
	info.setTimeout(100_000);
	const request = input(baseURL, 'demo', info.outputPath('evidence'));
	// position:fixed 로 얹으면 GPU 래스터로도 화면이 같아 시험이 되지 않는다
	const large = '<div style="position:absolute;left:80px;top:60px;z-index:99999;font:700 200px/300px sans-serif;color:#007872">60% 가나</div>' +
		// 2D 캔버스는 문서의 래스터와 따로 GPU 로 그려진다
		'<canvas id="large-text" width="1280" height="300" style="position:absolute;left:0;top:380px;z-index:99999"></canvas>' +
		`<script>{const c=document.getElementById('large-text').getContext('2d');c.fillStyle='#007872';c.font='700 200px sans-serif';c.fillText('60% 가나',80,220)}</script>`;
	const htmlPath = join(work.dir, '큰 글자.html');
	await writeFile(htmlPath, await readFile(request.htmlPath, 'utf8') + large);
	const zipPath = join(work.dir, '큰 글자.zip');
	await writeFile(zipPath, appendToZip(await readFile(request.zipPath), large));
	// 허브의 문서에는 글을 덧붙일 수 없어, 허브 자리에도 같은 HTML 을 연다
	const report = await verifier.compare({ ...request, url: pathToFileURL(htmlPath).href + '#capture', htmlPath, zipPath });
	await writeFile(info.outputPath('report.json'), JSON.stringify(report, null, 2));
	expect(report.failures).toEqual([]);
	expect(report.ok).toBe(true);
	expect(report.checks).toHaveLength(45);
});

test('찍지 않고 지나온 자리 다음에도 촬영용 Chrome의 첫 그림이 다시 그린 그림과 같다', async ({ browserName }, info) => {
	// 바뀐 사각형만 다시 그리면 둥근 모서리의 화소가 달라진다. 앞 자리를 다시 그려 두지 않고 지나올 때만 드러나, 자리를 하나씩 건너 찍는다
	test.skip(browserName !== 'chromium', 'Chrome의 실행 옵션을 본다');
	info.setTimeout(100_000);
	const browser = createCaptureBrowser('chromium');
	try {
		for (const first of [0, 1]) {
			await browser.withPage({ w: 1280, h: 720 }, async (page) => {
				await page.goto(pathToFileURL(join(work.dir, 'demo.html')).href + '#capture');
				await page.evaluate(() => window.__deck.ready());
				for (const stop of examples.demo.keys()) {
					await page.evaluate(async (at) => { await window.__deck.seek(at); await window.__deck.ready(); }, stop);
					if (stop % 2 !== first) continue;
					const before = await page.screenshot();
					await page.evaluate(repaintInPage);
					expect(pixelChange(before, await page.screenshot()), `${stop + 1}번 자리`).toEqual({ pixels: 0, channel: 0 });
				}
			});
		}
	} finally {
		await browser.close();
	}
});

test('HTML의 다섯째 자리만 고치면 그 자리만 실패하고 원본 두 장과 차이 그림의 값이 기록과 맞는다', async ({ baseURL }, info) => {
	info.setTimeout(100_000);
	const request = input(baseURL, 'demo', info.outputPath('evidence'));
	const html = await readFile(request.htmlPath, 'utf8');
	const htmlPath = join(work.dir, '제목 수정.html');
	await writeFile(htmlPath, html.replaceAll('규칙은 전체를 모른다', '규칙은 전체를 안다'));
	const report = await verifier.compare({ ...request, htmlPath });
	await writeFile(info.outputPath('report.json'), JSON.stringify(report, null, 2));
	expect(report.ok).toBe(false);
	expect(report.checks).toHaveLength(45);
	expect(report.failures).toHaveLength(1);
	const [diff] = report.failures;
	expect(diff).toMatchObject({ format: 'inline', phase: 'compare', stop: 4, segmentId: 'local-rule' });
	if (!diff?.evidence) throw new Error('불일치의 증거가 없다');
	const read = (file: string) => readFile(join(request.diagnosticsDir, diff.evidence ?? '', file));
	const measured = pixelChange(await read('left.png'), await read('right.png'));
	expect(measured.pixels).toBeGreaterThan(0);
	expect(diff).toMatchObject(measured);
	const mask = await read('diff.png');
	expect(PNG.sync.read(mask).width).toBe(1280);
	expect(pixelsUnlikeCorner(mask)).toBe(measured.pixels);
});

test('최상위의 정확한 #capture만 키와 세션 해시를 무시한다', async ({ page }) => {
	await page.context().setOffline(true);
	const url = pathToFileURL(join(work.dir, 'demo.html')).href;
	await page.goto(url + '#capture');
	await page.evaluate(() => window.__deck.ready());
	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => window.__deck.ready());
	expect(page.url()).toBe(url + '#capture');
	await page.goto('about:blank');
	await page.goto(url + '#capture-more');
	await page.evaluate(() => window.__deck.ready());
	await expect(page).toHaveURL(/#s=.+&at=0$/);
});

test('다시 그린 뒤에만 사라지는 16×16 사각형은 최종 화면이 같아도 첫 자리에서 걸린다', async ({ baseURL }, info) => {
	info.setTimeout(100_000);
	const request = input(baseURL, 'demo', info.outputPath('evidence'));
	const htmlPath = join(work.dir, '다시 그리기.html');
	const html = await readFile(request.htmlPath, 'utf8');
	await writeFile(htmlPath, html + `<script>
		const mark = document.createElement('div');
		mark.style.cssText = 'position:fixed;top:0;left:0;width:16px;height:16px;background:#f0f;z-index:99999';
		document.body.append(mark);
		const observer = new MutationObserver(() => {
			if (document.body.style.visibility !== 'hidden') return;
			observer.disconnect();
			mark.remove();
		});
		observer.observe(document.body, { attributes:true, attributeFilter:['style'] });
	</script>`);
	const report = await verifier.compare({ ...request, htmlPath });
	await writeFile(info.outputPath('report.json'), JSON.stringify(report, null, 2));
	expect(report.ok).toBe(false);
	expect(report.checks).toHaveLength(45);
	expect(report.failures).toEqual([expect.objectContaining({ format: 'inline', stop: 0, phase: 'repaint', pixels: 256 })]);
});

test('자리 수가 맞지 않으면 세 문서가 모두 촬영 전에 거절된다', async ({ baseURL }, info) => {
	const request = input(baseURL, 'demo', info.outputPath('evidence'));
	const report = await verifier.compare({ ...request, segmentIds: ['one'] });
	expect(report.ok).toBe(false);
	expect(report.checks).toEqual([]);
	expect(report.failures.filter((f) => f.phase === 'count').map((f) => f.format).sort()).toEqual(['folder', 'hub', 'inline']);
});

test('깨진 최종 ZIP과 캡처 창구가 없는 HTML은 각각 해당 형식에서 실패한다', async ({ baseURL }, info) => {
	const request = input(baseURL, 'demo', info.outputPath('evidence'));
	const zipPath = join(work.dir, '잘림.zip');
	await writeFile(zipPath, (await readFile(request.zipPath)).subarray(0, -10));
	const folder = await verifier.compare({ ...request, zipPath });
	expect(folder.ok).toBe(false);
	expect(folder.failures).toMatchObject([{ format: 'folder', phase: 'archive', stop: null }]);
	const htmlPath = join(work.dir, '빈 문서.html');
	await writeFile(htmlPath, '<!doctype html><body></body>');
	const inline = await verifier.compare({ ...request, htmlPath });
	expect(inline.ok).toBe(false);
	expect(inline.failures).toMatchObject([{ format: 'inline', phase: 'ready', stop: 0, message: expect.stringContaining('__deck') }]);
});

test('문서 준비가 끝나도 글꼴·그림·영상과 오프라인 외부 요청 실패를 첫 자리에 기록한다', async ({ baseURL }, info) => {
	const request = input(baseURL, 'demo', info.outputPath('evidence'));
	const htmlPath = join(work.dir, '실패.html');
	const html = await readFile(request.htmlPath, 'utf8');
	await writeFile(htmlPath, html + `<script>
		const face = new FontFace("Broken", "url(data:font/woff2;base64,AQID)");
		document.fonts.add(face);
		face.load().catch(() => {});
		const video = document.createElement('video');
		video.src = 'data:video/mp4;base64,AQID';
		const image = new Image();
		image.src = 'data:image/png;base64,AQID';
		const network = new Image();
		network.src = '${request.url}';
		document.body.append(image, video, network);
	</script>`);
	const report = await verifier.compare({ ...request, htmlPath });
	await writeFile(info.outputPath('report.json'), JSON.stringify(report, null, 2));
	expect(report.ok).toBe(false);
	const errors = report.failures.filter((f) => f.format === 'inline');
	expect(JSON.stringify(errors)).not.toContain('AQID');
	const first = errors.filter((f) => f.stop === 0 && f.segmentId === 'board-rules');
	expect(first.some((f) => f.phase === 'request')).toBe(true);
	expect(first.some((f) => f.phase === 'font' && f.message.includes('Broken'))).toBe(true);
	for (const what of ['그림', '영상']) expect(first.some((f) => f.phase === 'media' && f.message.includes(what))).toBe(true);
});

test('처음 연 요청이 응답하지 않아도 취소하면 문맥을 닫고 같은 검증기로 다음 덱을 검사한다', async ({ baseURL }, info) => {
	const request = input(baseURL, 'demo', info.outputPath('evidence'));
	const controller = new AbortController();
	const reason = new Error('더 새 입력이 왔다');
	const server = createServer(() => controller.abort(reason));
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	try {
		const addr = server.address();
		if (!addr || typeof addr === 'string') throw new Error('시험 서버를 열지 못했다');
		const url = 'http://127.0.0.1:' + addr.port + '/decks/demo/capture';
		await expect(verifier.compare({ ...request, url }, controller.signal)).rejects.toBe(reason);
		const report = await verifier.compare({ ...request, segmentIds: ['one'] });
		expect(report.failures.map((f) => f.phase)).toEqual(['count', 'count', 'count']);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

test('HTML 둘째 자리의 준비가 실패해도 ZIP과 이후 자리를 검사하고 다섯째의 차이만 따로 알린다', async ({ baseURL, page }, info) => {
	info.setTimeout(100_000);
	const request = input(baseURL, 'demo', info.outputPath('evidence'));
	const htmlPath = join(work.dir, '준비 실패와 차이.html');
	const html = await readFile(request.htmlPath, 'utf8');
	await writeFile(htmlPath, html.replaceAll('규칙은 전체를 모른다', '규칙은 전체를 안다') + `<script>
		document.addEventListener('DOMContentLoaded', () => {
			const deck = window.__deck;
			const seek = deck.seek;
			deck.seek = async (stop) => {
				await seek(stop);
				if (stop === 1) throw Object.assign(new Error('둘째 자리'), { name: 'ready-failed' });
			};
		});
	</script>`);
	const comparison = await verifier.compare({ ...request, htmlPath });
	await writeFile(info.outputPath('report.json'), JSON.stringify(comparison, null, 2));
	expect(comparison.ok).toBe(false);
	expect(comparison.failures).toMatchObject([
		{ format: 'inline', phase: 'ready', stop: 1, segmentId: 'board-rules' },
		{ format: 'inline', phase: 'compare', stop: 4, segmentId: 'local-rule' }
	]);
	expect(comparison.checks).toHaveLength(43);
	expect(comparison.checks.filter((c) => c.stop === 1)).toMatchObject([
		{ format: 'hub', phase: 'repaint' },
		{ format: 'folder', phase: 'repaint' },
		{ format: 'folder', phase: 'compare', pixels: 0, channel: 0 }
	]);
	const bake = bakeStatus({
		schema: 1, id: 'demo', inputHash: 'demo', segmentIds: request.segmentIds, htmlHash: 'html', zipHash: 'zip',
		verdict: { hasPlaceholder: false, comparison }
	});
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const list: LiveListJson = await response.json();
		for (const deck of list.decks) if (deck.id === 'demo') deck.bake = bake;
		await route.fulfill({ response, json: list });
	});
	await page.goto('/decks');
	for (const view of ['deck-card', 'deck-row']) {
		if (view === 'deck-row') await page.getByRole('radio', { name: '표로 보기' }).click();
		const item = page.getByTestId(view).and(page.locator('[data-deck-id="demo"]'));
		await expect(item.getByTestId('deck-edit')).toHaveAccessibleDescription('검사 실패 다르게 그려진 곳 2번 슬라이드 확인하지 못한 곳 1번 슬라이드의 2번째 장면');
		const place = item.getByRole('link', { name: '1번 슬라이드의 2번째 장면' });
		await expect(place).toHaveAttribute('href', '/decks/demo/edit?segment=board-rules&beat=1');
		if (view === 'deck-row') {
			await place.click();
			await expect(page.locator('[data-deck-editor="demo"]')).toBeVisible();
			await expect(page).toHaveURL(/segment=board-rules&beat=1/);
		}
	}
});
