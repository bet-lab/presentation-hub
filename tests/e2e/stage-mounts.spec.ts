import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 문서에서 떼어 둔 무대도 장면의 destroy 전까지는 살아 있다. DOM 개수와 별도로 매번 실제 장면 수를 적는다.
declare global {
	interface Window {
		__mounts: {
			loaded: string[];
			live: Set<HTMLElement>;
			counts: number[];
			first: HTMLElement | null;
			arrival: PromiseWithResolvers<void>;
			asked: boolean;
		};
	}
}

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	const segments = [];
	for (const id of ['a', 'b', 'c', 'd']) {
		const scene = 'count-' + id;
		const dir = join(content.root, 'scenes', scene);
		await mkdir(dir);
		await writeFile(join(dir, 'scene.ts'), `import { defineScene } from '@presentation-hub/scene-kit';
export default defineScene({ id: '${scene}', version: 1, name: '${id}', kind: 'slide', props: {} });`);
		await writeFile(join(dir, 'mount.ts'), `import type { Mount } from '@presentation-hub/scene-kit';
const id = '${id}';
const log = window.__mounts;
log.loaded.push(id);
export const mount: Mount = (root, input) => {
	const node = document.createElement('h1');
	node.textContent = id;
	root.append(node);
	log.live.add(node);
	log.counts.push(log.live.size);
	log.first ??= node;
	const wait = id === 'c' && !log.asked;
	if (wait) log.asked = true;
	const update = ({ phase, time }) => Object.assign(node.dataset, { phase, time });
	update(input);
	return {
		ready: wait ? log.arrival.promise : Promise.resolve(),
		update(next) { update(next); },
		destroy() {
			log.live.delete(node);
			log.counts.push(log.live.size);
			node.remove();
		}
	};
};`);
		segments.push({ id, scene, sceneVersion: 1, seed: 9, props: {}, beats: [] });
	}
	await putDeck(content.root, 'count', deckJson({ id: 'count', title: '구간 수', segments }));
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

const active = '.ph-stage:not([inert]) h1';
async function move(page: Page, key: string, id: string) {
	await page.keyboard.press(key);
	await page.evaluate(() => window.__deck.ready());
	await expect(page.locator(active)).toHaveText([id]);
	await expect(page.locator(active)).toHaveAttribute('data-phase', 'active');
}

for (const outcome of ['성공', '거절', '취소']) {
	test('늦은 가운데 청크와 도착 준비 ' + outcome + ' 전후에 살아 있는 장면은 셋까지다', async ({ page }) => {
		await page.addInitScript(() => {
			window.__mounts = { loaded: [], live: new Set(), counts: [], first: null, arrival: Promise.withResolvers(), asked: false };
		});
		const release = Promise.withResolvers<void>();
		const requested = page.waitForRequest('**/scenes/count-b-*.js');
		await page.route('**/scenes/count-b-*.js', async (route) => {
			await release.promise;
			await route.continue();
		});
		try {
			await page.goto(hub.url + '/decks/count/present', { waitUntil: 'domcontentloaded' });
			await expect(page.locator(active)).toHaveText(['a']);
			await requested;
			const time = await page.locator(active).getAttribute('data-time');
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await expect(page.locator(active)).toHaveText(['c']);
			await expect(page.locator('.ph-stage[inert] h1')).toHaveText(['d']);
			release.resolve();
			await expect.poll(() => page.evaluate(() => window.__mounts.loaded)).toContain('b');
			expect(await page.evaluate(() => window.__mounts.counts)).toEqual([1, 2, 3]);
			if (outcome === '취소') await move(page, 'Home', 'a');
			const reply = await page.evaluate(async (result) => {
				const answer = window.__deck.ready().then(() => 'ok', (e: Error) => e.name + ' ' + e.message);
				if (result === '성공') window.__mounts.arrival.resolve();
				else window.__mounts.arrival.reject(new Error('도착 준비 거절'));
				return answer;
			}, outcome);
			if (outcome === '거절') {
				expect(reply).toMatch(/ready-failed.*지금 구간 c.*도착 준비 거절/);
				await expect(page.locator(active)).toHaveText(['a']);
				expect(await page.locator(active).evaluate((node) =>
					node === window.__mounts.first && node.dataset.phase === 'active' && node.dataset.time
				)).toBe(time);
			} else {
				expect(reply).toBe('ok');
				if (outcome === '성공') {
					expect(await page.evaluate(() => window.__mounts.counts)).toEqual([1, 2, 3, 2, 3]);
					await expect(page.locator(active)).toHaveText(['c']);
				}
			}
			await move(page, outcome === '취소' ? 'ArrowRight' : 'ArrowLeft', 'b');
			await move(page, 'ArrowRight', 'c');
			await move(page, 'Home', 'a');
			await move(page, 'End', 'd');
			await move(page, 'ArrowLeft', 'c');
			await move(page, 'ArrowLeft', 'b');
			const end = await page.evaluate(() => ({
				peak: Math.max(...window.__mounts.counts),
				live: [...window.__mounts.live].map((node) => [node.textContent, node.isConnected]).sort()
			}));
			expect(end).toEqual({ peak: 3, live: [['a', true], ['b', true], ['c', true]] });
		} finally {
			release.resolve();
		}
	});
}
