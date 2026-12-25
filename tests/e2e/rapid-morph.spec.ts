/** 연타할 때 도착 청크가 늦더라도 마지막으로 그릴 수 있는 한 화면과 입력을 지킨다. */
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { morphContent } from '../helpers/morph.ts';

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	await morphContent(content.root);
	const first = { id: 'first', scene: 'title', sceneVersion: 1, seed: 9, props: { title: '첫 화면' }, beats: [] };
	const second = { ...first, id: 'second', scene: 'orbit-dom', props: { side: 'left', state: 'still' } };
	const third = {
		...second, id: 'third', scene: 'orbit-canvas', props: { side: 'right', state: 'still' },
		enter: { kind: 'morph', dur: 1000, ease: 'linear' }
	};
	await putDeck(content.root, 'rapid', deckJson({ id: 'rapid', title: '궤도', segments: [first, second, third] }));
	for (const kind of ['push', 'zoom', 'crossfade']) {
		const id = 'rapid-' + kind;
		const last = { ...third, enter: { ...third.enter, kind } };
		await putDeck(content.root, id, deckJson({ id, title: '궤도', segments: [first, second, last] }));
	}
	const left = { ...second, id: 'left' };
	const right = { ...second, id: 'right', props: third.props, enter: third.enter };
	for (const kind of ['morph', 'crossfade', 'cut']) {
		const last = { ...third, props: second.props, enter: kind === 'cut' ? { kind } : { ...third.enter, kind } };
		const id = 'skip-' + kind;
		await putDeck(content.root, id, deckJson({ id, title: '궤도', segments: [left, right, last] }));
	}
	await putDeck(content.root, 'single', deckJson({ id: 'single', title: '궤도', segments: [left, third] }));
	const moving = { ...second, props: { side: 'left', state: 'motion' }, enter: { ...third.enter, kind: 'crossfade' } };
	for (const kind of ['cut', 'crossfade', 'push']) {
		const id = 'wait-ready-' + kind;
		const last = { ...third, props: { ...third.props, state: 'wait-ready' }, enter: kind === 'cut' ? { kind } : { ...third.enter, kind } };
		await putDeck(content.root, id, deckJson({ id, title: '궤도', segments: [first, moving, last] }));
	}
	for (const kind of ['push', 'zoom', 'crossfade', 'morph']) {
		const id = 'reject-active-' + kind;
		const last = { ...third, props: { ...third.props, state: 'reject-active' }, enter: { ...third.enter, kind } };
		await putDeck(content.root, id, deckJson({ id, title: '궤도', segments: [first, moving, last] }));
	}
	const refusing = { ...third, props: { ...third.props, state: 'reject-active' } };
	await putDeck(content.root, 'reject-active-cut', deckJson({
		id: 'reject-active-cut', title: '궤도', segments: [first, moving, { ...refusing, enter: { kind: 'cut' } }]
	}));
	await putDeck(content.root, 'reject-active-back', deckJson({
		id: 'reject-active-back', title: '궤도', segments: [{ ...refusing, enter: undefined }, moving]
	}));
	await putDeck(content.root, 'reject-half', deckJson({
		id: 'reject-half', title: '궤도',
		segments: [{ ...third, props: { ...third.props, state: 'reject-half' }, beats: [{ at: 0.5 }, { at: 1 }], enter: undefined }, moving]
	}));
	for (const kind of ['push', 'zoom', 'crossfade']) {
		const id = 'late-origin-' + kind;
		const origin = { ...second, scene: 'orbit-canvas', props: { side: 'left', state: 'wait-ready' } };
		const last = { ...second, id: 'third', props: { side: 'right', state: 'still' }, enter: { ...third.enter, kind } };
		await putDeck(content.root, id, deckJson({ id, title: '궤도', segments: [first, origin, last] }));
	}
	for (const kind of ['morph', 'crossfade']) {
		const id = 'dwell-' + kind;
		const last = { ...third, enter: { ...third.enter, kind } };
		await putDeck(content.root, id, deckJson({ id, title: '궤도', segments: [first, moving, last] }));
	}
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

test.use({ viewport: { width: 1280, height: 720 } });

declare global {
	interface Window {
		__rapidTime: number;
		__rapidResult?: string;
	}
}

/** 글꼴과 렌더 프레임은 계속 돌리고, 전환 시각만 시험에서 옮긴다. */
async function advance(page: Page, ms = 0) {
	await page.evaluate(async (delta) => {
		const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		await frame();
		await frame();
		window.__rapidTime += delta;
		await frame();
		await frame();
	}, ms);
}

async function watchArrival(page: Page) {
	await page.evaluate(() => {
		void window.__deck.ready().then(
			() => { window.__rapidResult = '도착'; },
			(error: Error) => { window.__rapidResult = error.name + ' ' + error.message; }
		);
	});
}

const pixels = async (page: Page) => PNG.sync.read(await page.screenshot()).data;
const live = '.ph-stage:not([inert])';

for (const scenario of ['중간 먼저', '도착 먼저', '도착 실패'] as const) {
	test('두 번 넘긴 모핑에서 첫 무대를 보존한다. ' + scenario, async ({ page }) => {
		const middle = Promise.withResolvers<void>();
		const destination = Promise.withResolvers<void>();
		const requested = new Set<string>();
		await page.route('**/scenes/orbit-*.js', async (route) => {
			const isMiddle = route.request().url().includes('orbit-dom');
			requested.add(isMiddle ? 'middle' : 'destination');
			await (isMiddle ? middle : destination).promise;
			if (!isMiddle && scenario === '도착 실패') await route.abort('failed');
			else await route.continue();
		});
		try {
			await page.goto(hub.url + '/decks/rapid/present', { waitUntil: 'domcontentloaded' });
			const title = page.locator(live + ' h1');
			await expect(title).toHaveText('첫 화면');
			await page.evaluate(async () => {
				await document.fonts.ready;
				window.__rapidTime = performance.now();
				performance.now = () => window.__rapidTime;
			});
			// 첫 화면에서 등록한 준비 약속이 가장 새 이동의 결과를 받아야 한다.
			await watchArrival(page);
			await advance(page);
			const first = await pixels(page);
			const expectFirst = async () => {
				await expect(title).toHaveText('첫 화면');
				await expect(page.locator(live)).toHaveCount(1);
				expect((await pixels(page)).equals(first)).toBe(true);
				await expect(page.locator('.ph-morph')).toHaveCount(0);
			};
			await page.keyboard.press('ArrowRight');
			await expect.poll(() => requested.size).toBe(2);
			await page.keyboard.press('ArrowRight');
			await advance(page, 2000);
			await expectFirst();
			expect(await page.evaluate(() => window.__rapidResult)).toBeUndefined();

			if (scenario === '도착 실패') {
				const failed = page.waitForEvent('requestfailed', (request) => request.url().includes('orbit-canvas'));
				destination.resolve();
				await failed;
				await expect.poll(async () => {
					await advance(page, 1000);
					return page.evaluate(() => window.__rapidResult);
				}).toMatch(/ready-failed.*third/);
				const late = page.waitForResponse('**/scenes/orbit-dom-*.js');
				middle.resolve();
				await late;
				await advance(page, 1000);
				await expectFirst();
				await expect(page.locator('.ph-stage')).toHaveCount(1);
				return;
			}

			const domFirst = scenario === '중간 먼저';
			const early = page.waitForResponse(domFirst ? '**/scenes/orbit-dom-*.js' : '**/scenes/orbit-canvas-*.js');
			(domFirst ? middle : destination).resolve();
			await early;
			await advance(page, 2000);
			await expectFirst();
			(domFirst ? destination : middle).resolve();
			const anchors = page.locator('.ph-morph [data-morph-anchor]');
			await expect(anchors).toHaveCount(4);
			await expect(page.locator('.ph-stage h1')).toHaveCount(0);
			await expect(page.locator(live + ' canvas')).toHaveAttribute('data-phase', 'entering');
			await advance(page, 500);
			await expect(page.locator(live)).toHaveCSS('opacity', '0.5');
			await page.keyboard.press('ArrowLeft');
			await expect(anchors).toHaveCount(0);
			await expect(page.locator(live + ' .board')).toHaveAttribute('data-phase', 'active');
			await expect(page.locator('.ph-stage[inert] canvas')).toHaveAttribute('data-phase', 'idle');
			await page.evaluate(() => window.__deck.ready());
			expect(await page.evaluate(() => window.__rapidResult)).toBe('도착');
			await page.keyboard.press('ArrowRight');
			await expect(anchors).toHaveCount(4);
			await advance(page, 1000);
			await page.evaluate(() => window.__deck.ready());
			await expect(page.locator(live + ' canvas')).toHaveAttribute('data-phase', 'active');
			await expect(page.locator('.ph-stage[inert] .board')).toHaveAttribute('data-phase', 'idle');
			await expect(page.locator('.ph-stage')).toHaveCount(2);
			await expect(page.locator('.ph-morph')).toHaveCount(0);
		} finally {
			middle.resolve();
			destination.resolve();
		}
	});
}

for (const kind of ['push', 'zoom', 'crossfade']) {
	test(kind + ' 연타로 도착 청크가 먼저 와도 첫 화면과 입력을 지키고 원래 시각에 도착한다', async ({ page }) => {
		const middle = Promise.withResolvers<void>();
		const requests = page.waitForResponse('**/scenes/orbit-canvas-*.js');
		await page.route('**/scenes/orbit-dom-*.js', async (route) => {
			await middle.promise;
			await route.continue();
		});
		try {
			await page.goto(hub.url + '/decks/rapid-' + kind + '/present', { waitUntil: 'domcontentloaded' });
			const title = page.locator(live + ' h1');
			await expect(title).toHaveText('첫 화면');
			await page.evaluate(async () => {
				await document.fonts.ready;
				window.__rapidTime = performance.now();
				performance.now = () => window.__rapidTime;
			});
			await watchArrival(page);
			const first = await pixels(page);
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await (await requests).finished();
			for (const ms of [0, 500]) {
				await advance(page, ms);
				expect((await pixels(page)).equals(first)).toBe(true);
				await expect(page.locator(live)).toHaveCount(1);
				await expect(title).toHaveText('첫 화면');
			}
			// 실제 포인터가 원래 화면까지 닿아야 한다. 입력으로 나타나는 전체화면 단추는 픽셀 비교 뒤에 연다.
			await title.evaluate((el) => el.addEventListener('click', (event) => {
				// 장면이 쓰는 누름이라 덱을 넘기지 않는다
				event.preventDefault();
				if (event.isTrusted) el.setAttribute('data-clicked', 'true');
			}, { once: true }));
			await title.click();
			await expect(title).toHaveAttribute('data-clicked', 'true');
			const canvas = page.locator(live + ' canvas');
			if (kind === 'push') {
				middle.resolve();
				await expect(canvas).toHaveAttribute('data-time', '0.5');
				await expect(canvas).toHaveAttribute('data-phase', 'entering');
				await expect(page.locator('.ph-stage[inert] .board')).toHaveAttribute('data-phase', 'leaving');
				expect(await page.locator(live).evaluate((el) => el.getBoundingClientRect().x)).toBe(640);
			}
			await advance(page, 500);
			await expect(canvas).toHaveAttribute('data-phase', 'active');
			await expect(canvas).toHaveAttribute('data-time', '1');
			if (kind !== 'push') {
				expect(await page.evaluate(() => window.__rapidResult)).toBeUndefined();
				middle.resolve();
			}
			await page.evaluate(() => window.__deck.ready());
			expect(await page.evaluate(() => window.__rapidResult)).toBe('도착');
			await expect(page.locator('.ph-stage[inert] .board')).toHaveAttribute('data-phase', 'idle');
			await advance(page, 250);
			await expect(canvas).toHaveAttribute('data-time', '1.25');
		} finally {
			middle.resolve();
		}
	});
}

test('플레이어 스타일이 늦어도 첫 화면에 전체화면 단추가 나타났다 사라지지 않는다', async ({ page }) => {
	// 두 엔진 모두 단추를 먼저 만들도록 첫 스타일 응답을 비워 두고, 같은 주소의 실제 CSS를 나중에 적용한다.
	const style = '**/assets/_player-*.css';
	const requested = page.waitForRequest(style);
	await page.route(style, (route) => route.fulfill({ contentType: 'text/css', body: '' }), { times: 1 });
	await page.goto(hub.url + '/decks/rapid/present');
	const button = page.locator('button.ph-fullscreen');
	await expect(button).toHaveCount(1);
	const before = await button.evaluate((el) => el.getClientRects().length);
	await page.addStyleTag({ url: (await requested).url() });
	const after = await button.evaluate((el) => ({
		laidOut: el.getClientRects().length > 0,
		opacity: getComputedStyle(el).opacity,
		animations: el.getAnimations().length
	}));
	expect({ before, after }).toEqual({ before: 0, after: { laidOut: true, opacity: '0', animations: 0 } });
});

test('첫 화면은 이웃 청크보다 먼저 보이고 준비 답은 그 뒤에 온다', async ({ page, browserName }) => {
	const neighbor = Promise.withResolvers<void>();
	const style = Promise.withResolvers<void>();
	const requested = page.waitForRequest('**/scenes/orbit-dom-*.js');
	await page.route('**/scenes/orbit-dom-*.js', async (route) => {
		await neighbor.promise;
		await route.continue();
	});
	// WebKit은 문서 스타일을 기다리면서 진입 모듈을 실행할 수 있다. 그 순서를 실제 두 스타일의 응답으로 만든다.
	if (browserName === 'webkit') {
		await page.route('**/assets/_player-*.css', async (route) => {
			await style.promise;
			await route.continue();
		});
	}
	try {
		const theme = page.waitForResponse('**/themes/default/theme-*.css');
		await page.goto(hub.url + '/decks/rapid/present', { waitUntil: 'domcontentloaded' });
		await (await theme).finished();
		style.resolve();
		await requested;
		await watchArrival(page);
		await expect(page.locator(live + ' h1')).toHaveText('첫 화면');
		await expect.poll(() => page.evaluate(() => performance.getEntriesByName('first-contentful-paint').length)).toBe(1);
		const first = await pixels(page);
		expect(await page.evaluate(() => window.__rapidResult)).toBeUndefined();
		neighbor.resolve();
		await page.evaluate(() => window.__deck.ready());
		expect(await page.evaluate(() => window.__rapidResult)).toBe('도착');
		expect((await pixels(page)).equals(first)).toBe(true);
	} finally {
		style.resolve();
		neighbor.resolve();
	}
});

/** 합성층만 없어져도 두 원본이 겹칠 수 있다. 실제 클릭 지점과 화면 전체를 확인한다. */
async function expectOnlyBoard(page: Page, right: boolean, time = '0') {
	await expect(page.locator('.ph-morph')).toHaveCount(0);
	await expect(page.locator(live)).toHaveCount(1);
	const board = page.locator(live + (right ? ' .board.right' : ' .board:not(.right)'));
	await expect(board).toHaveAttribute('data-phase', 'active');
	await expect(board).toHaveAttribute('data-time', time);
	expect(await board.evaluate((root) => {
		const heading = root.querySelector('[data-anchor="heading"]');
		if (!heading) return false;
		const { x, y, width, height } = heading.getBoundingClientRect();
		return heading.contains(document.elementFromPoint(x + width / 2, y + height / 2));
	})).toBe(true);
	expect(await page.locator('.ph-stage').evaluateAll((stages) =>
		stages.map((node) => [node.hasAttribute('inert'), getComputedStyle(node).opacity])
			.filter(([inert, opacity]) => !inert || opacity !== '0')
	)).toEqual([[false, '1']]);
	return pixels(page);
}

for (const kind of ['push', 'zoom', 'crossfade', 'morph']) {
	test(kind + ' 도착 갱신이 비동기로 실패하면 출발 장면과 CSS를 겹칠 때의 시각으로 복구한다', async ({ page }) => {
		await page.goto(hub.url + '/decks/reject-active-' + kind + '/present');
		await page.evaluate(async () => {
			await window.__deck.ready();
			window.__rapidTime = performance.now();
			performance.now = () => window.__rapidTime;
		});
		await page.keyboard.press('ArrowRight');
		await advance(page, 1000);
		await page.evaluate(() => window.__deck.ready());
		await advance(page, 5000);
		await expectOnlyBoard(page, false, '6');
		await page.keyboard.press('ArrowRight');
		if (kind === 'morph') await expect(page.locator('.ph-morph')).toHaveCount(1);
		await watchArrival(page);
		await advance(page, 500);
		const seconds = kind === 'morph' ? 0 : 6;
		const expectClock = async () => {
			await expect(page.locator('.board')).toHaveAttribute('data-time', String(seconds));
			expect(await page.locator('.orbit').evaluate((el) => {
				const animation = el.getAnimations()[0];
				return [animation?.currentTime, animation?.playState];
			})).toEqual([seconds * 1000, 'paused']);
		};
		await expect(page.locator('.ph-stage[inert] .board')).toHaveAttribute('data-phase', 'leaving');
		await expectClock();
		await advance(page, 500);
		await expect.poll(() => page.evaluate(() => window.__rapidResult)).toMatch(/ready-failed.*third.*도착 갱신 실패/);
		await expectClock();
		const restored = await expectOnlyBoard(page, false, String(seconds));
		await advance(page, 500);
		await expectClock();
		expect((await expectOnlyBoard(page, false, String(seconds))).equals(restored)).toBe(true);
		await page.keyboard.press('ArrowLeft');
		await page.evaluate(() => window.__deck.ready());
		await expectOnlyBoard(page, false);
	});
}

test('옆 장면의 스타일이 늦어도 지금 장면은 제 스타일로 서고 CSS 움직임이 기준 시각에 멈춘다', async ({ page }) => {
	const late = Promise.withResolvers<void>();
	await page.route('**/title-*.css', async (route) => {
		await late.promise;
		await route.continue();
	});
	try {
		const asked = page.waitForRequest('**/title-*.css');
		await page.goto(hub.url + '/decks/reject-active-cut/present#s=0123456789abcdef0123456789abcdef&at=1');
		await asked;
		const orbit = page.locator('.orbit');
		const look = () => orbit.evaluate((el) => {
			const animation = el.getAnimations()[0];
			return [getComputedStyle(el).position, animation?.currentTime, animation?.playState];
		});
		await expect.poll(look).toEqual(['absolute', 0, 'paused']);
		late.resolve();
		await page.evaluate(() => window.__deck.ready());
		expect(await look()).toEqual(['absolute', 0, 'paused']);
	} finally {
		late.resolve();
	}
});

for (const [name, id, key] of [
	['컷으로 넘긴', 'reject-active-cut', 'ArrowRight'], ['이전으로 돌아간', 'reject-active-back', 'ArrowLeft']
] as const) {
	test(name + ' 장면이 이미 준비돼 있어도 활성 갱신이 거절되면 보던 화면과 입력이 남는다', async ({ page }) => {
		await page.goto(hub.url + '/decks/' + id + '/present#s=0123456789abcdef0123456789abcdef&at=1');
		await page.evaluate(() => window.__deck.ready());
		const before = await expectOnlyBoard(page, false);
		await expect(page.locator('.ph-stage[inert] canvas')).toHaveAttribute('data-phase', 'idle');
		await page.keyboard.press(key);
		await watchArrival(page);
		await expect.poll(() => page.evaluate(() => window.__rapidResult)).toMatch(/ready-failed.*third.*도착 갱신 실패/);
		expect((await expectOnlyBoard(page, false)).equals(before)).toBe(true);
	});
}

test('한 장면 안에서 다음 멈춤점으로 가다 실패하면 떠난 멈춤점의 그림이 그대로 남고 다시 넘길 수 있다', async ({ page }) => {
	await page.goto(hub.url + '/decks/reject-half/present#s=0123456789abcdef0123456789abcdef&at=1');
	await page.evaluate(async () => {
		await window.__deck.ready();
		window.__rapidTime = performance.now();
		performance.now = () => window.__rapidTime;
	});
	const canvas = page.locator(live + ' canvas');
	await expect(canvas).toHaveAttribute('data-progress', '0.5');
	const before = await pixels(page);
	await page.keyboard.press('ArrowRight');
	await watchArrival(page);
	for (const ms of [0, 200, 800, 500]) {
		await advance(page, ms);
		await expect(page.locator(live)).toHaveCount(1);
		expect((await pixels(page)).equals(before)).toBe(true);
	}
	await expect.poll(() => page.evaluate(() => window.__rapidResult)).toMatch(/ready-failed.*third.*다음 멈춤점 실패/);
	await expect(canvas).toHaveAttribute('data-progress', '0.5');
	await page.keyboard.press('ArrowLeft');
	await page.evaluate(() => window.__deck.ready());
	expect((await pixels(page)).equals(before)).toBe(true);
	await page.keyboard.press('End');
	await page.evaluate(() => window.__deck.ready());
	await expectOnlyBoard(page, false);
});

for (const kind of ['push', 'zoom', 'crossfade']) {
	test(kind + '로 겹친 뒤 나가는 장면의 준비가 거절되면 들어오는 장면이 바로 화면을 채운다', async ({ page }) => {
		const origin = Promise.withResolvers<void>();
		await page.route('**/scenes/orbit-canvas-*.js', async (route) => {
			await origin.promise;
			await route.continue();
		});
		try {
			await page.goto(hub.url + '/decks/late-origin-' + kind + '/present', { waitUntil: 'domcontentloaded' });
			await expect(page.locator(live + ' h1')).toHaveText('첫 화면');
			await page.evaluate(async () => {
				await document.fonts.ready;
				window.__rapidTime = performance.now();
				performance.now = () => window.__rapidTime;
			});
			const loaded = page.waitForResponse('**/scenes/orbit-dom-*.js');
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await loaded;
			await advance(page);
			origin.resolve();
			await expect(page.locator('.ph-stage[inert] canvas')).toHaveAttribute('data-phase', 'leaving');
			await watchArrival(page);
			await page.locator('.ph-stage[inert] canvas').evaluate((el) => el.dispatchEvent(new CustomEvent('finish', { detail: 'fail' })));
			await expect(page.locator('.ph-stage canvas')).toHaveCount(0);
			const full = async () => page.locator(live).evaluate((stage) => {
				const { x, y, width } = stage.getBoundingClientRect();
				return { opacity: getComputedStyle(stage).opacity, box: [x, y, width] };
			});
			// 짝을 잃은 들어오는 장면은 전환의 남은 시간에도 밀리거나 비치지 않는다.
			for (const ms of [0, 500]) {
				await advance(page, ms);
				expect(await full()).toEqual({ opacity: '1', box: [0, 0, 1280] });
				await expect(page.locator(live + ' .board')).toHaveAttribute('data-phase', 'entering');
			}
			await advance(page, 500);
			await expect.poll(() => page.evaluate(() => window.__rapidResult)).toMatch(/ready-failed.*second.*도착 준비 실패/);
			await expectOnlyBoard(page, true, '1');
		} finally {
			origin.resolve();
		}
	});
}

for (const scenario of ['한 번', '컷 연타', '교차 연타', '밀기 연타']) {
	test(scenario + ' 도착 첫 준비가 거절돼도 이전 무대의 시각과 입력을 복구하고 다시 들어간다', async ({ page }) => {
		const rapid = scenario !== '한 번';
		const kind = scenario === '교차 연타' ? 'crossfade' : scenario === '밀기 연타' ? 'push' : 'cut';
		const middle = Promise.withResolvers<void>();
		if (rapid) await page.route('**/scenes/orbit-dom-*.js', async (route) => {
			await middle.promise;
			await route.continue();
		});
		try {
			await page.goto(hub.url + '/decks/wait-ready-' + kind + '/present', { waitUntil: 'domcontentloaded' });
			await expect(page.locator(live + ' h1')).toHaveText('첫 화면');
			if (!rapid) await page.evaluate(() => window.__deck.ready());
			await page.evaluate(async () => {
				await document.fonts.ready;
				window.__rapidTime = performance.now();
				performance.now = () => window.__rapidTime;
			});
			if (!rapid) {
				await page.keyboard.press('ArrowRight');
				await advance(page, 1000);
				await advance(page, 5000);
				await expectOnlyBoard(page, false, '6');
			}
			const origin = page.locator(live + (rapid ? ' h1' : ' .board'));
			await origin.evaluate((node) => node.addEventListener('click', (event) => {
				event.preventDefault();
				if (event.isTrusted) node.setAttribute('data-tap', 'yes');
			}, { once: true }));
			const before = await pixels(page);
			if (rapid) await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await watchArrival(page);
			await advance(page, 1000);
			const canvas = page.locator(live + ' canvas');
			await expect(canvas).toHaveAttribute('data-phase', 'active');
			await canvas.evaluate((el) => el.dispatchEvent(new CustomEvent('finish', { detail: 'fail' })));
			await expect.poll(() => page.evaluate(() => window.__rapidResult)).toMatch(/ready-failed.*third.*도착 준비 실패/);
			await expect(page.locator(live)).toHaveCount(1);
			await expect(origin).toBeVisible();
			if (!rapid) {
				await expectOnlyBoard(page, false, '6');
				expect(await page.locator('.orbit').evaluate((el) => {
					const animation = el.getAnimations()[0];
					return [animation?.currentTime, animation?.playState];
				})).toEqual([6000, 'paused']);
			}
			const restored = await pixels(page);
			if (rapid) expect(restored.equals(before)).toBe(true);
			await advance(page, 500);
			expect((await pixels(page)).equals(restored)).toBe(true);
			// 포인터는 전체화면 단추도 드러낸다. 입력 검사는 화면 전체를 견준 뒤에 한다.
			await origin.click();
			await expect(origin).toHaveAttribute('data-tap', 'yes');
			middle.resolve();
			await page.keyboard.press('ArrowLeft');
			await expect(page.locator('.ph-stage[inert] canvas')).toHaveCount(1);
			await page.locator('.ph-stage[inert] canvas').dispatchEvent('finish');
			await page.evaluate(() => window.__deck.ready());
			await expectOnlyBoard(page, false);
			await page.keyboard.press('ArrowRight');
			await advance(page, 1000);
			await page.evaluate(() => window.__deck.ready());
			await expect(canvas).toHaveAttribute('data-phase', 'active');
			await expect(page.locator(live)).toHaveCount(1);
			await expect(page.locator('.ph-stage')).toHaveCount(2);
		} finally {
			middle.resolve();
		}
	});
}

for (const id of ['single', 'skip-cut', 'skip-crossfade', 'skip-morph', 'skip-morph-success']) {
	test(id + ' 도착 청크를 기다리는 동안 한 원본만 보이고 입력과 도착 시각이 유지된다', async ({ page }) => {
		const success = id === 'skip-morph-success';
		const gate = Promise.withResolvers<void>();
		const requested = Promise.withResolvers<void>();
		await page.route('**/scenes/orbit-canvas-*.js', async (route) => {
			requested.resolve();
			await gate.promise;
			if (success) await route.continue();
			else await route.abort('failed');
		});
		try {
			await page.goto(hub.url + '/decks/' + (success ? 'skip-morph' : id) + '/present', { waitUntil: 'domcontentloaded' });
			await expect(page.locator(live + ' .board')).toHaveCount(1);
			if (id !== 'single') await page.evaluate(() => window.__deck.ready());
			await page.evaluate(async () => {
				await document.fonts.ready;
				window.__rapidTime = performance.now();
				performance.now = () => window.__rapidTime;
			});
			if (id !== 'single') {
				await page.keyboard.press('ArrowRight');
				await expect(page.locator('.ph-morph')).toHaveCount(1);
				await advance(page, 500);
				await expect(page.locator(live)).toHaveCSS('opacity', '0.5');
			}
			await requested.promise;
			await page.keyboard.press('ArrowRight');
			await watchArrival(page);
			const held = await expectOnlyBoard(page, id !== 'single');
			await advance(page, 3000);
			expect((await expectOnlyBoard(page, id !== 'single')).equals(held)).toBe(true);
			expect(await page.evaluate(() => window.__rapidResult)).toBeUndefined();
			gate.resolve();
			if (success) {
				await expect(page.locator('.ph-morph')).toHaveCount(1);
				await advance(page, 500);
				await expect(page.locator(live)).toHaveCSS('opacity', '0.5');
				await expect(page.locator(live + ' canvas')).toHaveAttribute('data-time', '0');
				await advance(page, 500);
				await page.evaluate(() => window.__deck.ready());
				expect(await page.evaluate(() => window.__rapidResult)).toBe('도착');
				await expect(page.locator(live + ' canvas')).toHaveAttribute('data-phase', 'active');
				await advance(page, 250);
				await expect(page.locator(live + ' canvas')).toHaveAttribute('data-time', '0.25');
				return;
			}
			await expect.poll(async () => {
				await advance(page, 1000);
				return page.evaluate(() => window.__rapidResult);
			}).toMatch(/ready-failed.*third/);
			expect((await expectOnlyBoard(page, id !== 'single')).equals(held)).toBe(true);
			await page.keyboard.press('ArrowLeft');
			await advance(page);
			expect((await expectOnlyBoard(page, id !== 'single')).equals(held)).toBe(true);
		} finally {
			gate.resolve();
		}
	});
}

for (const kind of ['morph', 'crossfade']) {
	for (const early of [true, false]) {
		test('6초 머문 화면에서 ' + kind + ' 한 번, 청크가 입력 ' + (early ? '전' : '후') + '에 실패해도 시각과 입력을 유지한다', async ({ page }) => {
			const gate = Promise.withResolvers<void>();
			const requested = Promise.withResolvers<void>();
			const failed = page.waitForEvent('requestfailed', (request) => request.url().includes('orbit-canvas'));
			await page.route('**/scenes/orbit-canvas-*.js', async (route) => {
				requested.resolve();
				await gate.promise;
				await route.abort('failed');
			});
			try {
				await page.goto(hub.url + '/decks/dwell-' + kind + '/present', { waitUntil: 'domcontentloaded' });
				await expect(page.locator(live + ' h1')).toHaveText('첫 화면');
				await page.evaluate(async () => {
					await window.__deck.ready();
					window.__rapidTime = performance.now();
					performance.now = () => window.__rapidTime;
				});
				await page.keyboard.press('ArrowRight');
				await requested.promise;
				await advance(page, 1000);
				await advance(page, 5000);
				await expectOnlyBoard(page, false, '6');
				if (early) {
					gate.resolve();
					await failed;
					expect(await page.evaluate(() => window.__deck.ready().then(
						() => '도착', (error: Error) => error.message
					))).toContain('third');
				}
				await page.keyboard.press('ArrowRight');
				await advance(page, 1200);
				await expectOnlyBoard(page, false, '6');
				if (!early) {
					gate.resolve();
					await failed;
				}
				await watchArrival(page);
				await expect.poll(async () => {
					await advance(page, 1000);
					return page.evaluate(() => window.__rapidResult);
				}).toMatch(/ready-failed.*third/);
				await expectOnlyBoard(page, false, '6');
				await page.keyboard.press('ArrowLeft');
				await advance(page);
				await expectOnlyBoard(page, false);
			} finally {
				gate.resolve();
			}
		});
	}
}
