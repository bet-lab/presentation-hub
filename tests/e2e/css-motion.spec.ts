import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { addFixtureScene, copyFixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { differingPixels } from '../helpers/png.ts';

// 무대가 장면의 CSS 움직임을 엔진의 시계에 맞추는지. 시험용 내용의 사본에 css-motion 장면으로 지은 덱을 써 넣고 그 사본으로 허브를
// 띄운다(공유 서버는 예제 내용이라 이 장면이 없다). 시험용 페이지(/test-pages/embed)의 ?at= 이 덱 메시지의 at 이 되고, 문서 안에서는
// 이전·Home·End 키로 건너뛰고 다음 키로 앞으로 간다. 플레이어의 답(stop)이 허브 문서의 embed-stop 에 적힌 것을 도착 신호로 기다린다.
// css-motion 덱은 구간 하나에 정지 자리 넷(멈춤점 0.25·0.5·1, 이동 1000ms)이라 기준 시각이 0·1·2·3초이고, 자리를 옮겨도 장면을
// 다시 올리지 않는다. 바늘은 4초에 한 바퀴 도는 @keyframes, 상자는 호버하면 30초에 걸쳐 90도 도는 transition 이다. 조각은 1.5초에
// 한 번 내려오고 끝난 뒤 효과를 남기지 않는 @keyframes 라, 끝나거나 끝을 넘는 시각에 멈춰 세우면 문서의 움직임 목록에서 빠진다.
// once 덱은 같은 꼴의 덱을 이 시험만 쓰는 css-once 장면으로 짓는다. 막대는 1.5초에 한 번 오르고 끝 상태에 머무는 @keyframes 다.

const deckJson = (id: string, scene: string, beats: { at: number }[]): string =>
	`${JSON.stringify(
		{
			v: 1,
			id,
			title: `${id} 덱`,
			canvas: { w: 1280, h: 720 },
			theme: 'plain',
			segments: [{ id: 'only', scene, sceneVersion: 1, seed: 1, props: scene === 'css-motion' ? { title: '도는 바늘' } : {}, beats }]
		},
		null,
		2
	)}\n`;

const stage = (page: Page) => page.locator('[data-slot="covered-frame-document"]');
const cover = (page: Page) => page.locator('[data-slot="covered-frame-cover"]');

async function writeDeck(root: string, id: string, json: string): Promise<void> {
	await mkdir(join(root, 'decks', id), { recursive: true });
	await writeFile(join(root, 'decks', id, 'deck.json'), json);
}

/** 시험용 페이지에서 덱을 정지 자리 at 부터 펴고, 그 자리의 stop 이 올 때까지 기다린다 */
async function openAt(page: Page, hub: Hub, deck: string, at: number): Promise<Frame> {
	await page.goto(`${hub.url}/test-pages/embed?deck=${deck}&at=${at}`);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', String(at));
	const frame = await (await stage(page).elementHandle())?.contentFrame();
	if (frame === null || frame === undefined) throw new Error('플레이어 iframe 의 문서를 찾지 못했다');
	return frame;
}

/** 덮개에 키 하나를 보내고 그 자리의 stop 이 올 때까지 기다린다. 덮개에는 초점만 준다(포인터를 옮기지 않는다) */
async function press(page: Page, key: 'ArrowRight' | 'ArrowLeft' | 'PageUp' | 'Home' | 'End', at: number): Promise<void> {
	await cover(page).focus();
	await page.keyboard.press(key);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', String(at));
}

/** 무대 영역의 캡처. 덮개의 초점 고리가 무대 위에 그려지지 않게 초점을 거둔 뒤, 움직임을 건드리지 않고 찍는다 */
async function stageShot(page: Page): Promise<Buffer> {
	await page.evaluate(() => {
		const active = document.activeElement;
		if (active instanceof HTMLElement) active.blur();
	});
	return stage(page).screenshot({ animations: 'allow' });
}

type Seen = { kind: string; name: string; playState: string; currentTime: number | null };

/** 플레이어 문서의 모든 움직임: 종류(생성자 이름), CSS 애니메이션 이름, 재생 상태, 시각 */
const motionsOf = (frame: Frame): Promise<Seen[]> =>
	frame.evaluate(() =>
		document.getAnimations().map((a) => ({
			kind: a.constructor.name,
			name: a instanceof CSSAnimation ? a.animationName : '',
			playState: a.playState,
			currentTime: typeof a.currentTime === 'number' ? a.currentTime : null
		}))
	);

/**
 * css-motion 장면을 정지 자리 at(기준 시각 at 초)의 기준 화면에 세웠을 때의 움직임. 바늘은 늘 그 시각에 멈춰 있고, 1.5초에 끝나는
 * 조각은 끝나기 전의 자리에서만 목록에 있다(그 시각에 멈춰 있다)
 */
const heldAt = (at: number): unknown[] => [
	{ kind: 'CSSAnimation', name: expect.stringContaining('spin'), playState: 'paused', currentTime: at * 1000 },
	...(at * 1000 < 1500 ? [{ kind: 'CSSAnimation', name: expect.stringContaining('enter'), playState: 'paused', currentTime: at * 1000 }] : [])
];

/** 플레이어 문서의 시계(document.timeline)의 지금 시각(ms) */
const clockOf = (frame: Frame): Promise<number> =>
	frame.evaluate(() => {
		const now = document.timeline.currentTime;
		return typeof now === 'number' ? now : Number.NaN;
	});

/** 이름에 name 이 든 CSS 애니메이션이 문서 시계의 몇 ms 에서 시작한 것으로 흐르는지(startTime). 정해지지 않았으면 null */
const startOf = (frame: Frame, name: string): Promise<number | null> =>
	frame.evaluate((wanted) => {
		const found = document.getAnimations().find((a) => a instanceof CSSAnimation && a.animationName.includes(wanted));
		return typeof found?.startTime === 'number' ? found.startTime : null;
	}, name);

test.describe('기준 화면의 CSS 움직임', () => {
	let hub: Hub;
	let cleanup: () => Promise<void>;

	test.beforeAll(async () => {
		const content = await copyFixtureContent();
		cleanup = content.cleanup;
		await addFixtureScene(content.root, 'extra-scenes/css-once');
		await writeDeck(content.root, 'motion', deckJson('motion', 'css-motion', [{ at: 0.25 }, { at: 0.5 }, { at: 1 }]));
		await writeDeck(content.root, 'once', deckJson('once', 'css-once', [{ at: 0.25 }, { at: 0.5 }, { at: 1 }]));
		hub = await startHub({ content: content.root, env: { HUB_TEST_PAGES: '1' } });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	test('@keyframes 를 쓴 장면을 기준 시각으로 건너뛴 화면이 경로와 무관하게 같다', async ({ page }) => {
		// 길 하나: 정지 자리 1 로 바로 연다
		const direct = await openAt(page, hub, 'motion', 1);
		expect(await motionsOf(direct)).toEqual(heldAt(1));
		const first = await stageShot(page);

		// 길 둘: 자리 0 으로 연 뒤 끝(3)으로 가서 이전 키로 2, 1 까지 온다. 장면은 처음 올린 그대로 update 만 받는다
		const walked = await openAt(page, hub, 'motion', 0);
		await walked.evaluate(() => Object.assign(window, { __hand: document.querySelector('[data-motion="spin"]') }));
		await press(page, 'End', 3);
		await press(page, 'ArrowLeft', 2);
		await press(page, 'PageUp', 1);
		expect(await walked.evaluate(() => Reflect.get(window, '__hand') === document.querySelector('[data-motion="spin"]'))).toBe(true);
		expect(await motionsOf(walked)).toEqual(heldAt(1));
		const second = await stageShot(page);

		expect(differingPixels(first, second)).toBe(0);
	});

	test('끝을 넘는 자리에 멈춰 세워 목록에서 빠진 유한 애니메이션도, 같은 구간의 앞 자리로 건너뛰면 그 자리를 바로 연 화면과 같다', async ({ page }) => {
		// 길 하나: 자리 1 로 바로 연다. 기준 시각 1초는 조각의 애니메이션(1.5초)의 도중이다
		const direct = await openAt(page, hub, 'motion', 1);
		expect(await motionsOf(direct)).toEqual(heldAt(1));
		const first = await stageShot(page);

		// 길 둘: 자리 3 으로 연다. 기준 시각 3초는 조각의 애니메이션이 끝난 뒤라 목록에 바늘만 있다. 이전 키로 2, 1 까지 온다
		const walked = await openAt(page, hub, 'motion', 3);
		expect(await motionsOf(walked)).toEqual(heldAt(3));
		await press(page, 'ArrowLeft', 2);
		expect(await motionsOf(walked)).toEqual(heldAt(2));
		await press(page, 'ArrowLeft', 1);
		// 목록에서 빠져 있던 조각의 애니메이션이 그 자리의 기준 시각에 멈춰 돌아왔다
		expect(await motionsOf(walked)).toEqual(heldAt(1));
		const second = await stageShot(page);

		expect(differingPixels(first, second)).toBe(0);
	});

	test('앞으로 가는 동안 끝난 유한 애니메이션도, 같은 구간의 앞 자리로 건너뛰면 그 자리를 바로 연 화면과 같다', async ({ page }) => {
		const direct = await openAt(page, hub, 'motion', 1);
		expect(await motionsOf(direct)).toEqual(heldAt(1));
		const first = await stageShot(page);

		// 자리 1 에서 다음 키로 자리 2 까지 간다. 조각의 애니메이션은 1초에서 흘러 가는 도중(1.5초)에 끝나고 목록에서 빠진다
		const walked = await openAt(page, hub, 'motion', 1);
		await press(page, 'ArrowRight', 2);
		const arrived = await motionsOf(walked);
		expect(arrived.map((m) => m.playState)).toEqual(['running']);
		expect(arrived[0]?.name).toContain('spin');
		// 이전 키로 자리 1 로 건너뛴다. 끝나 있던 조각의 애니메이션이 그 자리의 기준 시각에 멈춰 돌아왔다
		await press(page, 'ArrowLeft', 1);
		expect(await motionsOf(walked)).toEqual(heldAt(1));
		const second = await stageShot(page);

		expect(differingPixels(first, second)).toBe(0);
	});

	test('호버 transition 이 걸린 채 건너뛰면 끝 상태로 넘긴 화면이다', async ({ page }) => {
		const frame = await openAt(page, hub, 'motion', 1);
		// 덮개는 무대 위의 포인터를 허브 문서에 남긴다. 상자에 포인터를 올리도록 이 시험 동안만 덮개가 포인터를 받지 않게 한다.
		// 키는 여전히 초점을 받은 덮개가 받는다
		await cover(page).evaluate((el) => {
			if (el instanceof HTMLElement) el.style.pointerEvents = 'none';
		});
		await frame.locator('[data-motion="hover"]').hover();
		const before = await frame.evaluate(() => {
			const box = document.querySelector('[data-motion="hover"]');
			if (box === null) return null;
			const running = box.getAnimations().filter((a) => a instanceof CSSTransition && a.playState === 'running');
			Object.assign(window, { __box: box, __transition: running[0] ?? null });
			return {
				transitions: running.map((a) => (a instanceof CSSTransition ? a.transitionProperty : '')),
				hovered: box.matches(':hover'),
				rotate: getComputedStyle(box).rotate
			};
		});
		expect(before?.transitions).toEqual(['rotate']);
		expect(before?.hovered).toBe(true);
		expect(before?.rotate).not.toBe('90deg');

		// 같은 구간 안의 다른 자리로 건너뛴다
		await press(page, 'ArrowLeft', 0);
		const after = await frame.evaluate(() => {
			const box: unknown = Reflect.get(window, '__box');
			const transition: unknown = Reflect.get(window, '__transition');
			if (!(box instanceof HTMLElement) || !(transition instanceof CSSTransition)) return null;
			return {
				alive: box.isConnected && document.querySelector('[data-motion="hover"]') === box,
				playState: transition.playState,
				left: box.getAnimations().length,
				hovered: box.matches(':hover'),
				rotate: getComputedStyle(box).rotate
			};
		});
		expect(after).toEqual({ alive: true, playState: 'finished', left: 0, hovered: true, rotate: '90deg' });
	});

	test('덱 메시지의 at 으로 건너뛴 기준 화면은 애니메이션이 멈춰 있다', async ({ page }) => {
		for (const at of [0, 1, 2, 3]) {
			const frame = await openAt(page, hub, 'motion', at);
			expect(await motionsOf(frame), `정지 자리 ${at}`).toEqual(heldAt(at));
		}
	});

	test('건너뛴 자리에서 다음 키를 보내면 애니메이션이 기준 시각에서 다시 흐른다', async ({ page }) => {
		// 기준 시각이 2초인 자리 2 에서 시작한다
		const frame = await openAt(page, hub, 'motion', 2);
		expect(await motionsOf(frame)).toEqual(heldAt(2));
		// 키를 보내기 전의 문서 시계. 기준 시각(2000ms)에서 이어 흐르면 애니메이션의 시작 시각은 다시 흐르기 시작한 때보다 2000ms
		// 앞이다. 그래서 아래 단언(시작 시각이 이 시계보다 이르다)은 「이 시계를 읽은 때부터 다시 흐르기 시작할 때까지가 2초보다
		// 짧다」에 기댄다. 처음(0)부터 다시 돌면 시작 시각은 키를 보낸 뒤라 늘 이 시계보다 늦다
		const sent = await clockOf(frame);
		// 다음 자리(3)까지 1000ms 를 가고 닿은 뒤에 stop 이 온다
		await press(page, 'ArrowRight', 3);
		const [arrived] = await motionsOf(frame);
		expect(arrived).toMatchObject({ kind: 'CSSAnimation', name: expect.stringContaining('spin'), playState: 'running' });
		expect(await startOf(frame, 'spin')).toBeLessThan(sent);
		// 닿은 뒤 머무는 동안에도 흐른다
		const at = arrived?.currentTime ?? 0;
		await expect.poll(async () => (await motionsOf(frame))[0]?.currentTime ?? 0).toBeGreaterThan(at);
	});

	test('기준 시각이 끝을 지난 한 번짜리 애니메이션은 다음 키를 보내도 처음부터 다시 돌지 않고 끝난 채 남는다', async ({ page }) => {
		// 막대는 1.5초에 끝난다. 정지 자리 2 의 기준 시각(2초)은 그 끝을 지났다
		const frame = await openAt(page, hub, 'once', 2);
		expect(await motionsOf(frame)).toEqual([
			{ kind: 'CSSAnimation', name: expect.stringContaining('rise'), playState: 'paused', currentTime: 2000 }
		]);
		await press(page, 'ArrowRight', 3);
		// 끝난 채 그 시각(2초) 뒤에 있다. 처음으로 되감겨 다시 올랐다면 끝(1.5초)을 넘지 못한다
		const [arrived] = await motionsOf(frame);
		expect(arrived).toMatchObject({ kind: 'CSSAnimation', name: expect.stringContaining('rise'), playState: 'finished' });
		expect(arrived?.currentTime ?? 0).toBeGreaterThanOrEqual(2000);
	});
});

test.describe('Svelte 전환 지시자', () => {
	let hub: Hub;
	let cleanup: () => Promise<void>;

	test.beforeAll(async () => {
		// 지시자 장면은 공용 시험용 내용에 두지 않고 이 사본에만 넣는다
		const content = await copyFixtureContent();
		cleanup = content.cleanup;
		await addFixtureScene(content.root, 'extra-scenes/svelte-transition');
		await writeDeck(content.root, 'directive', deckJson('directive', 'svelte-transition', [{ at: 0.5 }, { at: 1 }]));
		hub = await startHub({ content: content.root, env: { HUB_TEST_PAGES: '1' } });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	test('svelte-transition 장면의 transition:fade 가 getAnimations 에 잡히는지 기록한다', { tag: '@observe' }, async ({ page }) => {
		const frame = await openAt(page, hub, 'directive', 0);
		const read = (): Promise<(Seen & { target: string | null })[]> =>
			frame.evaluate(() =>
				document.getAnimations().map((a) => ({
					kind: a.constructor.name,
					name: a instanceof CSSAnimation ? a.animationName : '',
					playState: a.playState,
					currentTime: typeof a.currentTime === 'number' ? a.currentTime : null,
					target:
						a.effect instanceof KeyframeEffect && a.effect.target instanceof HTMLElement
							? (a.effect.target.dataset.motion ?? a.effect.target.tagName)
							: null
				}))
			);
		const before = await read();
		// 진행도가 끝(1)이 되어 글이 생긴다(들어오는 전환)
		await press(page, 'End', 2);
		await expect(frame.locator('[data-motion="fade"]')).toHaveCount(1);
		const intro = await read();
		// 진행도가 0 이 되어 글이 사라진다(나가는 전환이 도는 동안 요소가 남는다)
		await press(page, 'Home', 0);
		const outro = await read();
		const outroElements = await frame.locator('[data-motion="fade"]').count();
		const record = { before, intro, outro, outroElements };
		test.info().annotations.push({ type: 'svelte-transition', description: JSON.stringify(record) });
		console.log(`[${test.info().project.name}] svelte transition:fade ${JSON.stringify(record)}`);
		expect(before).toEqual([]);
	});
});
