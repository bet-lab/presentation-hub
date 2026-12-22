/** 실제 편집기 연결 모듈과 세대의 플레이어 사이만 격리한다. 덱·테마·장면은 허브의 캡처 문서가 쓰는 그대로다. */
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';
import { build } from 'vite';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { morphContent } from '../helpers/morph.ts';
import { pixelChange } from '../helpers/png.ts';
import { ready } from '../helpers/baked-deck.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import type { createDeckPreview, PreviewGenerationJson, PreviewState, PreviewTargetJson } from '../../src/slices/deck-editing/preview.client.ts';

declare global {
	interface Window {
		previewModule: { createDeckPreview: typeof createDeckPreview };
		editor: ReturnType<typeof createDeckPreview>;
		sourceDeck: DeckJson;
		previewState: PreviewState;
		previewLog: PreviewState[];
	}
}

let script: string;
test.beforeAll(async () => {
	const result = await build({
		configFile: false, logLevel: 'silent',
		build: {
			lib: { entry: join(HUB, 'src/slices/deck-editing/preview.client.ts'), name: 'previewModule', formats: ['iife'] },
			write: false
		}
	});
	const bundle = Array.isArray(result) ? result[0] : result;
	const chunk = bundle && 'output' in bundle ? bundle.output[0] : undefined;
	if (chunk?.type !== 'chunk') throw new Error('편집 연결 모듈을 묶지 못했다');
	script = chunk.code;
});
test.use({ viewport: { width: 1280, height: 720 } });

/** 실제 발표용 자료를 편집기에 건네고, 첫 입력은 iframe이 읽히기 전에 보낸다. */
async function open(page: Page, info: TestInfo, options = {
	url: '/decks/demo/capture', at: 3, target: { segment: 'board-rules', beat: 3 }
}) {
	await page.goto(options.url);
	await ready(page);
	await page.evaluate((at) => window.__deck.seek(at), options.at);
	await ready(page);
	const reference = await shot(page, info, 'capture-' + (options.at + 1));
	await page.addScriptTag({ content: script });
	await page.evaluate((target) => {
		const boot: PreviewGenerationJson & { generation: string; deck: DeckJson } = JSON.parse(document.querySelector('#ph-boot')?.textContent ?? '');
		const player = '/g/' + boot.generation + '/player.html';
		const frame = document.createElement('iframe');
		frame.src = player;
		Object.assign(frame.style, { position: 'fixed', inset: '0', width: '1280px', height: '720px', border: '0', zIndex: '10' });
		document.body.append(frame);
		window.sourceDeck = boot.deck;
		window.previewLog = [];
		window.editor = window.previewModule.createDeckPreview({
			frame, generation: { ...boot, id: boot.generation, player },
			publish(state) { window.previewState = state; window.previewLog.push(state); }
		});
		window.editor.show(boot.deck, target);
	}, options.target);
	return reference;
}

/** 끝 답을 기다려 실패와 빈 무대를 구분한다. */
async function drawn(page: Page) {
	await page.waitForFunction(() => !window.previewState.pending);
	const { result, error } = await page.evaluate(() => window.previewState);
	if (!result) throw new Error(error ?? '그린 답이 없다');
	return result;
}

/** 도착뿐 아니라 같은 구간의 연속 진행도와 이징 전 전환 위치도 실제 연결 모듈에 넣는다. */
async function draw(page: Page, target: PreviewTargetJson) {
	await page.evaluate((target) => window.editor.show(window.sourceDeck, target), target);
	return drawn(page);
}

/** PNG의 압축 차이는 제외하고 모든 RGBA 바이트를 비교한다. */
async function shot(page: Page, info: TestInfo, name: string) {
	// present.spec.ts와 같이 합성 면이 바뀌는 폭부터 검사한 뒤 다시 그린 그림은 오차 없이 비교한다.
	const before = await page.screenshot({ path: info.outputPath(name + '-before.png') });
	await page.evaluate(async () => {
		const body = document.querySelector('iframe')?.contentDocument?.body ?? document.body;
		const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		body.style.visibility = 'hidden';
		await frame();
		await frame();
		body.style.removeProperty('visibility');
		await frame();
		await frame();
	});
	const after = await page.screenshot({ path: info.outputPath(name + '.png') });
	const change = pixelChange(before, after);
	expect(change.pixels, name).toBeLessThanOrEqual(128);
	expect(change.channel, name).toBeLessThanOrEqual(4);
	return PNG.sync.read(after).data;
}

test.afterEach(async ({ page }, info) => {
	const states = await page.evaluate(() => window.previewLog ?? []);
	await writeFile(info.outputPath('preview.json'), JSON.stringify(states, null, 2));
});

test('분할 앞·뒤와 캡처가 같고 같은 진행도와 전환으로 되감으면 영상과 그림이 돌아온다', async ({ page }, info) => {
	const reference = await open(page, info);
	const first = await drawn(page);
	expect(first).toMatchObject({ progress: 0.6, time: 2.7, at: 3, layout: { s: 1, ox: 0, oy: 0 } });
	expect(reference.equals(await shot(page, info, 'preview-4'))).toBe(true);
	const middle = await draw(page, { segment: 'board-rules', progress: 0.3 });
	expect(middle.time).toBeCloseTo(1.35);
	const still = await shot(page, info, 'progress-03');
	expect(reference.equals(still)).toBe(false);
	const end = await draw(page, { segment: 'board-life', beat: 0 });
	expect(end).toMatchObject({ progress: 0.6, time: 2.7, at: 6, document: first.document, load: first.load });
	expect(reference.equals(await shot(page, info, 'preview-7'))).toBe(true);
	await draw(page, { segment: 'board-rules', progress: 0.3 });
	expect(still.equals(await shot(page, info, 'progress-back'))).toBe(true);

	for (const [segment, kind] of [['local-rule', 'morph'], ['board-life', 'continue']] as const) {
		const report = await draw(page, { segment, t: 0.5 });
		expect(report.transition).toMatchObject({ requested: kind, actual: kind, matched: kind === 'morph' ? ['heading'] : [], excluded: [] });
		const image = await shot(page, info, kind + '-half');
		await draw(page, { segment, t: 0.9 });
		expect(image.equals(await shot(page, info, kind + '-later'))).toBe(false);
		await draw(page, { segment, t: 0.5 });
		expect(image.equals(await shot(page, info, kind + '-back'))).toBe(true);
	}
});

test('저장 전의 순서로 짝이 깨진 전환은 교차와 같고 취소하면 원본이 다시 짝을 이룬다', async ({ page }, info) => {
	await open(page, info);
	await drawn(page);
	for (const segment of ['local-rule', 'board-life']) {
		// 두 경우 모두 독립적으로 원래 덱에서 시작한다.
		const target = { segment, t: 0.5 };
		await draw(page, target);
		let broken: Buffer | undefined;
		for (const crossfade of [false, true]) {
			await page.evaluate(({ target, crossfade }) => {
				const deck = structuredClone(window.sourceDeck);
				const [front, title, image, back] = deck.segments;
				if (!front || !title || !image || !back) throw new Error('예제 구간 누락');
				deck.segments = target.segment === title.id ? [front, image, title, back] : [title, image, back, front];
				if (crossfade) (target.segment === title.id ? title : back).enter = { kind: 'crossfade' };
				window.editor.preview(deck, target);
			}, { target, crossfade });
			const result = await drawn(page);
			if (!crossfade) {
				expect(result.transition).toMatchObject({ segment, actual: 'crossfade', matched: [] });
				expect(result.warnings.some((w) => w.segment === segment)).toBe(true);
			} else expect(result.transition).toBeNull();
			const actual = await shot(page, info, segment + (crossfade ? '-crossfade' : '-broken'));
			if (crossfade) expect(broken?.equals(actual)).toBe(true);
			else broken = actual;
		}
		await page.evaluate(() => window.editor.cancel());
		const restored = await drawn(page);
		expect(restored.warnings).toEqual([]);
		expect(restored.transition?.actual).toBe(segment === 'local-rule' ? 'morph' : 'continue');
	}
});

test('같은 장면과 분할점이어도 씨앗만 다르면 이어 가기를 경고하고 교차한다', async ({ page }, info) => {
	await open(page, info);
	await drawn(page);
	await page.evaluate(() => {
		const deck = structuredClone(window.sourceDeck);
		const back = deck.segments.find((segment) => segment.id === 'board-life');
		if (!back) throw new Error('뒤 구간 누락');
		back.seed += 1;
		window.sourceDeck = deck;
		window.editor.show(deck, { segment: 'board-rules', beat: 3 });
	});
	const still = await drawn(page);
	expect(still.warnings).toContainEqual({ segment: 'board-life', message: expect.stringContaining('씨앗') });
	const result = await draw(page, { segment: 'board-life', t: 0.5 });
	expect(result.transition).toMatchObject({ requested: 'continue', actual: 'crossfade', reason: expect.stringContaining('씨앗') });
	expect(result.warnings).toEqual(still.warnings);
});

test('같은 창에서 미저장 글·새 입력·오류와 취소를 처리하고 새 문서로 확정값을 넘긴다', async ({ page }, info) => {
	await open(page, info);
	const first = await drawn(page);
	const frame = page.frameLocator('iframe');
	await page.evaluate(() => {
		const deck = structuredClone(window.sourceDeck);
		const segment = deck.segments.find((s) => s.id === 'local-rule');
		if (!segment) throw new Error('제목 구간 누락');
		segment.props.title = '이웃 두 칸이 결정하는 규칙';
		window.editor.show(deck, { segment: segment.id, beat: 0 });
	});
	expect((await drawn(page)).document).toBe(first.document);
	await expect(frame.getByText('이웃 두 칸이 결정하는 규칙')).toBeVisible();
	await page.evaluate(() => {
		window.editor.preview(window.sourceDeck, { segment: 'local-rule', t: 0.3 });
		window.editor.preview(window.sourceDeck, { segment: 'board-rules', progress: 0.8 });
	});
	await page.waitForFunction(() => window.previewState.error !== null);
	await page.evaluate(() => window.editor.cancel());
	await drawn(page);
	await expect(frame.locator('.ph-morph')).toHaveCount(0);
	await page.evaluate(() => window.editor.preview(window.sourceDeck, { segment: 'board-rules', progress: 0.6 }));
	await drawn(page);
	await page.evaluate(() => document.querySelector('iframe')?.contentWindow?.location.reload());
	await page.waitForFunction((id) => window.previewState.result && window.previewState.result.document !== id, first.document);
	await expect(frame.getByText('이웃 두 칸이 결정하는 규칙')).toBeVisible();
});

test('무대 크기가 바뀌면 임시 입력을 취소하고 실제 무대의 새 배치를 알린다', async ({ page }, info) => {
	await open(page, info);
	const first = await drawn(page);
	await page.evaluate(() => window.editor.preview(window.sourceDeck, { segment: 'board-rules', progress: 0.3 }));
	expect((await drawn(page)).progress).toBe(0.3);
	await page.locator('iframe').evaluate((frame) => Object.assign(frame.style, { width: '901px', height: '480px' }));
	await page.waitForFunction((batch) => (window.previewState.result?.layout.batch ?? 0) > batch, first.layout.batch);
	const { layout, progress } = await drawn(page);
	expect(progress).toBe(0.6);
	expect(layout).toMatchObject({ width: 901, height: 480, s: 480 / 720, oy: 0 });
	const bounds = await page.frameLocator('iframe').locator('.ph-stage:not([inert])').evaluate((el) => {
		const { left, top, width } = el.getBoundingClientRect();
		return { left, top, width };
	});
	expect(bounds.left).toBeCloseTo(layout.ox, 3);
	expect(bounds.top).toBeCloseTo(layout.oy, 3);
	expect(bounds.width).toBeCloseTo(1280 * layout.s, 3);
});

test('실제 모핑 짝과 누락·준비 실패를 구별하고 취소 뒤 도착한 그림을 버린다', async ({ page }, info) => {
	info.setTimeout(90_000);
	const content = await copyExampleContent();
	let hub: Hub | undefined;
	try {
		await morphContent(content.root);
		hub = await startHub({ content: content.root });
		const target = { segment: 'front', beat: 1 };
		await open(page, info, { url: hub.url + '/decks/canvas-move/capture', at: 1, target });
		const first = await drawn(page);
		const frame = page.frameLocator('iframe');
		for (const state of ['partial', 'none', 'reject', 'delay']) {
			await page.evaluate(({ state, target }) => {
				const deck = structuredClone(window.sourceDeck);
				const board = deck.segments[1];
				if (!board) throw new Error('두 번째 구간 누락');
				board.props.state = state;
				window.sourceDeck = deck;
				window.editor.show(deck, target);
			}, { state, target });
			await drawn(page);
			await page.evaluate(() => window.editor.preview(window.sourceDeck, { segment: 'board', t: 0.25 }));
			if (state === 'delay') {
				const waiting = frame.locator('canvas[data-waiting]');
				await expect(waiting).toHaveCount(1);
				await page.evaluate(() => window.editor.cancel());
				const restored = await drawn(page);
				await waiting.dispatchEvent('release');
				await expect(waiting).toHaveCount(0);
				await expect(frame.locator('.ph-morph')).toHaveCount(0);
				expect(restored).toMatchObject({ segment: 'front', progress: 0.5, document: first.document });
				expect(await drawn(page)).toEqual(restored);
				continue;
			}
			const { transition, warnings } = await drawn(page);
			await expect(frame.locator('[data-phase="leaving"]')).toHaveAttribute('data-time', '1');
			await expect(frame.locator('[data-phase="entering"]')).toHaveAttribute('data-time', '0');
			expect(warnings.some((w) => w.segment === 'board')).toBe(true);
			if (state === 'partial') {
				expect(transition).toMatchObject({ actual: 'morph', matched: ['heading'], excluded: [{ name: 'mark' }] });
				await expect(frame.locator('[data-morph-anchor="heading"]')).toHaveCount(2);
				await expect(frame.locator('[data-morph-anchor="mark"]')).toHaveCount(0);
			} else {
				expect(transition).toMatchObject({ actual: 'crossfade', matched: [], reason: expect.any(String) });
				await expect(frame.locator('.ph-morph')).toHaveCount(0);
				await expect(frame.locator('.ph-stage:has([data-phase="entering"])')).toHaveCSS('opacity', '0.25');
			}
		}
	} finally {
		await hub?.close();
		await content.cleanup();
	}
});
