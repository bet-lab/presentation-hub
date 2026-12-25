import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 되돌릴 무대는 이웃을 벗어나도 숨어서 살아 있다. DOM 개수와 별도로 매번 실제 장면 수를 적는다.
declare global {
	interface Window {
		__mounts: {
			loaded: string[];
			live: Set<HTMLElement>;
			counts: number[];
			first: HTMLElement | null;
			destination: string;
			neighbor: string | null;
			arrival: PromiseWithResolvers<void>;
			seen: Set<string>;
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
		if (id === 'd') await writeFile(join(dir, 'clock.css'), `
@keyframes countClock { from { transform: translateX(0); } to { transform: translateX(20px); } }
.count-clock { animation: countClock 10s linear infinite; }`);
		await writeFile(join(dir, 'mount.ts'), `${id === 'd' ? "import './clock.css';" : ''}
import type { Mount } from '@presentation-hub/scene-kit';
const id = '${id}';
const log = window.__mounts;
log.loaded.push(id);
export const mount: Mount = (root, input) => {
	const node = document.createElement('h1');
	node.textContent = id;
	if (id === 'd') node.className = 'count-clock';
	root.append(node);
	log.live.add(node);
	log.counts.push(log.live.size);
	log.first ??= node;
	const first = !log.seen.has(id);
	log.seen.add(id);
	const update = ({ phase, time }) => {
		if (phase === 'idle' && node.dataset.phase === 'active') node.dataset.departure = node.dataset.time;
		Object.assign(node.dataset, { phase, time });
	};
	update(input);
	return {
		ready: first && id === log.destination ? log.arrival.promise
			: first && id === log.neighbor ? Promise.reject(new Error('이웃 준비 거절')) : Promise.resolve(),
		update(next) { update(next); },
		destroy() {
			if (!log.live.delete(node)) throw new Error('중복 해제');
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

async function watch(page: Page, destination: string, neighbor: string | null = null) {
	await page.addInitScript(({ destination, neighbor }) => {
		window.__mounts = {
			loaded: [], live: new Set(), counts: [], first: null, arrival: Promise.withResolvers(),
			destination, neighbor, seen: new Set()
		};
	}, { destination, neighbor });
}

function settleArrival(page: Page, reject: boolean) {
	return page.evaluate((fail) => {
		const answer = window.__deck.ready().then(() => 'ok', (e: Error) => e.name + ' ' + e.message);
		if (fail) window.__mounts.arrival.reject(new Error('도착 준비 거절'));
		else window.__mounts.arrival.resolve();
		return answer;
	}, reject);
}

const at = (stop: number) => hub.url + '/decks/count/present#s=0123456789abcdef0123456789abcdef&at=' + stop;

for (const reverse of [false, true]) {
	const [origin, middle, destination, other] = reverse ? ['d', 'c', 'b', 'a'] as const : ['a', 'b', 'c', 'd'] as const;
	const key = reverse ? 'ArrowLeft' : 'ArrowRight';
	const opposite = reverse ? 'ArrowRight' : 'ArrowLeft';
	for (const outcome of ['성공', '거절', '취소', '이웃 거절']) {
		const result = outcome === '이웃 거절' ? '이웃 준비 거절' : '도착 준비 ' + outcome;
		const title = (reverse ? '이전 연타 중 ' : '') + '늦은 가운데 청크와 ' + result + ' 전후에 살아 있는 장면은 셋까지다';
		test(title, async ({ page }) => {
			await watch(page, destination, outcome === '이웃 거절' ? middle : null);
			const release = Promise.withResolvers<void>();
			const pattern = '**/scenes/count-' + middle + '-*.js';
			const requested = page.waitForRequest(pattern);
			await page.route(pattern, async (route) => {
				await release.promise;
				await route.continue();
			});
			try {
				await page.goto(reverse ? at(3) : hub.url + '/decks/count/present', { waitUntil: 'domcontentloaded' });
				await expect(page.locator(active)).toHaveText([origin]);
				await requested;
				const time = await page.locator(active).getAttribute('data-time');
				await page.locator(active).evaluate((node) => node.addEventListener('click', (event) => {
					event.preventDefault();
					if (event.isTrusted) node.dataset.clicked = 'yes';
				}, { once: true }));
				await page.keyboard.press(key);
				await page.keyboard.press(key);
				await expect(page.locator(active)).toHaveText([destination]);
				// 되돌릴 첫 무대도 문서에 남아 다른 숨은 무대처럼 쉰다.
				await expect(page.locator('.ph-stage[inert] h1')).toHaveText([origin, other]);
				release.resolve();
				await expect.poll(() => page.evaluate(() => window.__mounts.loaded)).toContain(middle);
				expect(await page.evaluate(() => window.__mounts.counts)).toEqual([1, 2, 3]);
				const hidden = page.locator('.ph-stage[inert] h1').first();
				expect(await hidden.evaluate((node) => [
					node === window.__mounts.first, node.dataset.phase, node.getAnimations().map((clock) => clock.playState)
				])).toEqual([true, 'idle', reverse ? ['paused'] : []]);
				if (outcome === '취소') {
					await move(page, reverse ? 'End' : 'Home', origin);
					expect(await page.locator(active).evaluate((node) => node === window.__mounts.first)).toBe(true);
				}
				const reply = await settleArrival(page, outcome === '거절' || outcome === '취소');
				if (outcome === '거절') {
					expect(reply).toMatch(new RegExp('ready-failed.*지금 구간 ' + destination + '.*도착 준비 거절'));
					await expect(page.locator(active)).toHaveText([origin]);
					expect(await page.locator(active).evaluate((node) =>
						node === window.__mounts.first && node.dataset.phase === 'active' && node.dataset.time
					)).toBe(time);
					if (reverse) {
						expect(await page.locator(active).evaluate((node) => {
							const clock = node.getAnimations()[0];
							return [clock?.currentTime, clock?.playState];
						})).toEqual([0, 'paused']);
					}
					await page.locator(active).click();
					await expect(page.locator(active)).toHaveAttribute('data-clicked', 'yes');
				} else if (outcome === '이웃 거절') {
					expect(reply).toMatch(new RegExp('ready-failed.*' + (reverse ? '뒤' : '앞') + ' 구간 ' + middle + '.*이웃 준비 거절'));
					await expect(page.locator(active)).toHaveText([destination]);
					expect(await page.evaluate(() => window.__mounts.counts)).toEqual([1, 2, 3, 2, 3, 2]);
				} else {
					expect(reply).toBe('ok');
					if (outcome === '성공') {
						expect(await page.evaluate(() => window.__mounts.counts)).toEqual([1, 2, 3, 2, 3]);
						await expect(page.locator(active)).toHaveText([destination]);
					}
				}
				await move(page, outcome === '취소' ? key : opposite, middle);
				await move(page, key, destination);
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
}

test('다음 직후 이전을 눌러 첫 준비가 거절되면 머물던 무대와 흐르던 시각으로 돌아온다', async ({ page }) => {
	await watch(page, 'c');
	await page.goto(at(2), { waitUntil: 'domcontentloaded' });
	await expect(page.locator(active)).toHaveText(['c']);
	await expect(page.locator('.ph-stage[inert] .count-clock')).toHaveText('d');
	// CSS 시각과 소수 초를 정확히 대조하도록 재생 시계만 1/8초 단위로 읽는다.
	await page.evaluate(() => {
		const now = performance.now.bind(performance);
		performance.now = () => Math.floor(now() / 125) * 125;
	});
	await page.keyboard.press('ArrowRight');
	await expect(page.locator(active)).toHaveText(['d']);
	await expect.poll(() => page.locator(active).evaluate((node) => Number(node.dataset.time))).toBeGreaterThan(0);
	const original = await page.locator(active).elementHandle();
	await page.keyboard.press('ArrowLeft');
	await expect(page.locator(active)).toHaveText(['c']);
	const reply = await settleArrival(page, true);
	expect(reply).toMatch(/ready-failed.*지금 구간 c.*도착 준비 거절/);
	await expect(page.locator(active)).toHaveText(['d']);
	const restored = await page.locator(active).evaluate((node, old) => {
		const clock = node.getAnimations()[0];
		return {
			same: node === old, time: node.dataset.time, phase: node.dataset.phase,
			departure: node.dataset.departure, clock: clock?.currentTime, state: clock?.playState
		};
	}, original);
	expect(Number(restored.departure)).toBeGreaterThan(0);
	expect(restored).toEqual({
		same: true, time: restored.departure, phase: 'active',
		departure: restored.departure, clock: Number(restored.departure) * 1000, state: 'paused'
	});
	await move(page, 'ArrowRight', 'd');
	await move(page, 'ArrowLeft', 'c');
	expect(await page.evaluate(() => Math.max(...window.__mounts.counts))).toBe(3);
});
