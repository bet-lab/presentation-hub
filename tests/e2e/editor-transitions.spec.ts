/** 편집기의 특정 구간 경고와 발표 화면의 실제 교차 합성을 같은 파일로 검증한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { test } from '../helpers/editor-controls.ts';
import { drawn } from '../helpers/hub-editing.ts';

test.use({ viewport: { width: 1440, height: 900 }, video: 'on', actionTimeout: 10_000 });
test.setTimeout(120_000);

/** 전환 시험과 같은 방식으로 장면 준비는 실제로 기다리고 두 발표의 플레이어 시각만 맞춘다. */
async function half(page: Page, info: TestInfo, name: string) {
	await page.evaluate(() => {
		window.__transitionTime = performance.now();
		performance.now = () => window.__transitionTime ?? 0;
	});
	await page.keyboard.press('ArrowRight');
	const incoming = page.locator('.ph-stage:not([inert])');
	await expect(incoming).toHaveCSS('z-index', '2');
	await expect(incoming).toHaveCSS('opacity', '0');
	await page.evaluate(async () => {
		const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
		await frame();
		await frame();
		window.__transitionTime = (window.__transitionTime ?? 0) + 500;
	});
	await expect(incoming).toHaveCSS('opacity', '0.5');
	await expect(page.locator('.ph-morph')).toHaveCount(0);
	// 전진 중인 보드의 맥박은 performance.now와 독립인 문서 시계로 계속 흐른다.
	// 두 그림에서 이 CSS 애니메이션도 같은 시각에 세운다. 전환 층과 영상은 건드리지 않는다.
	const pulse = incoming.locator('.pulse');
	if (await pulse.count()) {
		const timing = await pulse.evaluate(async (node) => {
			const [motion] = node.getAnimations();
			await motion.ready;
			const state = motion.playState;
			const sampled = Number(motion.currentTime);
			motion.pause();
			motion.currentTime = 500;
			await motion.ready;
			const at = Number(motion.currentTime);
			// 브라우저는 움직이는 점을 따로 그려 두고 늘려 쓴다. 그려 둔 때에 따라 가장자리가 달라지므로 이 시각의 모양으로 새로 그리게 한다.
			const { opacity, transform } = getComputedStyle(node);
			Object.assign((node as HTMLElement).style, { animation: 'none', opacity, transform });
			return { state, sampled, at };
		});
		await writeFile(info.outputPath(name + '-pulse.json'), JSON.stringify(timing) + '\n');
		expect(timing).toMatchObject({ state: 'running', at: 500 });
	}
	const png = await page.screenshot({ path: info.outputPath(name + '.png') });
	await page.close();
	return PNG.sync.read(png).data;
}

for (const entry of [
	{ kind: 'continue', label: '이어 가기', target: 'board-life', move: 'board-rules', down: 3, order: [1, 2, 3, 0], from: 1 },
	{ kind: 'morph', label: '모핑', target: 'local-rule', move: 'local-rule', down: 1, order: [0, 2, 1, 3], from: 4 }
]) {
	test(entry.label + ' 짝을 깨면 원값은 유지하고 교차와 같은 중간 그림을 발표한다', async ({ page, controls }, info) => {
		const source: DeckJson = JSON.parse(await readFile(join(controls.repo.root, 'decks/demo/deck.json'), 'utf8'));
		const timing = { dur: 1000, ease: 'linear' };
		const reference = { ...source, id: 'reference', segments: entry.order.map((i) => source.segments[i]) };
		reference.segments[2].enter = { kind: 'crossfade', ...timing };
		const original = await controls.open((deck) => {
			const target = deck.segments.find((row) => row.id === entry.target);
			if (!target) throw new Error(entry.target);
			target.enter = { kind: entry.kind, ...timing };
		}, reference);
		const handle = page.locator('[data-segment-id="' + entry.move + '"]');
		await controls.roundTrip('move', async () => {
			await handle.press('Space');
			for (let i = 0; i < entry.down; i++) await handle.press('ArrowDown');
			await handle.press('Space');
			// 이어 가던 장이 끊기면 옮기기 전에 묻는다
			if (entry.kind === 'continue') await page.getByRole('dialog', { name: '이어진 슬라이드의 연결이 끊깁니다' }).getByRole('button', { name: '고른 것만 옮기기' }).click();
		}, async (tab, deck, changed) => {
			expect(deck.segments).toEqual(changed ? entry.order.map((i) => original.segments[i]) : original.segments);
			const row = tab.locator('[data-entry="' + entry.target + '"]');
			await row.click();
			await drawn(tab, entry.target);
			const warning = tab.locator('[data-transition-warning]');
			if (changed) {
				await expect(row).toHaveAttribute('data-warning', entry.target);
				await expect(warning.first()).toContainText(entry.label + ' 짝이 맞지 않아 교차로 표시합니다.');
				const actual = await half(await controls.present(entry.from), info, entry.kind);
				const cross = await half(await controls.present(entry.from, 'reference'), info, 'crossfade');
				expect(actual.equals(cross)).toBe(true);
			} else {
				await expect(tab.locator('[data-warning]')).toHaveCount(0);
				await expect(warning).toHaveCount(0);
				if (entry.kind === 'morph') await expect(tab.locator('[data-scrub]')).toContainText('모핑으로 이어지는 요소 · heading');
				await expect(page.locator('[data-warning]')).toHaveCount(0);
			}
		});
	});
}
