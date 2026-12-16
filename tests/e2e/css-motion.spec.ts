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
// late 덱은 이 시험만 쓰는 late-paint 장면 하나에 멈춤점 하나(0.5, 800ms)다. 첫 update 의 약속이 문서에 late-paint 사건이 올 때까지
// 끝나지 않는 장면이라, 같은 자리로 거듭 건너뛸 때 끝나지 않은 그리기가 남는다. 이 덱은 캡처 창구(window.__deck)가 있는 발표 주소로 연다.

const deckJson = (id: string, scene: string, beats: { at: number; dur?: number; ease?: string }[]): string =>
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

/** late 덱의 발표 주소를 둘째 자리(1)에서 열고 준비될 때까지 기다린다. 장면은 올리기만 했고 아직 update 를 받지 않았다 */
async function presentLate(page: Page, hub: Hub): Promise<void> {
	await page.goto(`${hub.url}/decks/late/present#s=${'0123456789abcdef'.repeat(2)}&at=1`);
	await page.evaluate(() => window.__deck.ready());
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
		await addFixtureScene(content.root, 'extra-scenes/late-paint');
		await writeDeck(content.root, 'motion', deckJson('motion', 'css-motion', [{ at: 0.25 }, { at: 0.5 }, { at: 1 }]));
		await writeDeck(content.root, 'once', deckJson('once', 'css-once', [{ at: 0.25 }, { at: 0.5 }, { at: 1 }]));
		await writeDeck(content.root, 'late', deckJson('late', 'late-paint', [{ at: 0.5, dur: 800, ease: 'linear' }]));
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

	test('같은 자리로 거듭 건너뛴 구간에서 가장 새 그리기보다 늦게 끝난 그리기가 건 애니메이션도, 준비됐을 때 기준 시각에 멈춰 있다', async ({ page }) => {
		await presentLate(page, hub);
		await page.addStyleTag({
			content: '@keyframes late-paint { from { translate: 0 } to { translate: 500px } } .painted { animation: late-paint 1s infinite linear }'
		});
		const seen = await page.evaluate(async () => {
			const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
			const late = (): { playState: string; currentTime: unknown } | null => {
				const found = document.getAnimations().find((a) => a instanceof CSSAnimation && a.animationName === 'late-paint');
				return found === undefined ? null : { playState: found.playState, currentTime: found.currentTime };
			};
			// 자리 0 으로 건너뛰어 그리기 시작하고(그 약속은 아직 끝나지 않는다), 다음 키로 앞으로 가기 시작한 뒤 첫 프레임 전에 다시
			// 자리 0 으로 건너뛴다. 출발 프레임이 같은 입력으로 다시 그린 것은 바로 끝나, 이 이동이 움직임을 멈춘다
			await window.__deck.seek(0);
			for (const type of ['keydown', 'keyup']) {
				document.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }));
			}
			await window.__deck.seek(0);
			await frame();
			await frame();
			// 한 번 더 건너뛴 뒤 처음의 그리기를 끝낸다. 그 그리기가 글을 바꾸고 애니메이션을 건다
			await window.__deck.seek(0);
			const ready = window.__deck.ready();
			document.dispatchEvent(new Event('late-paint'));
			await ready;
			const text = document.querySelector('.ph-stage:not([inert]) p.late')?.textContent ?? null;
			const arrived = late();
			await frame();
			await frame();
			return { text, arrived, stayed: late() };
		});
		expect(seen).toEqual({ text: '0', arrived: { playState: 'paused', currentTime: 0 }, stayed: { playState: 'paused', currentTime: 0 } });
	});

	test('움직임을 멈춘 구간으로 끝나지 않은 그리기가 남은 채 한 번 더 건너뛴 뒤 앞으로 가도, 그 사이에 시작된 transition 을 끝내지 않는다', async ({ page }) => {
		await presentLate(page, hub);
		const seen = await page.evaluate(async () => {
			const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
			const next = (): void => {
				for (const type of ['keydown', 'keyup']) {
					document.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }));
				}
			};
			await window.__deck.seek(0);
			next();
			await window.__deck.seek(0);
			await frame();
			await frame();
			// 처음의 그리기가 남은 채 한 번 더 건너뛴다. 움직임은 이미 이 자리의 기준 시각에 멈춰 있다
			await window.__deck.seek(0);
			await frame();
			await frame();
			const p = document.querySelector('.ph-stage:not([inert]) p.late');
			if (!(p instanceof HTMLElement)) return null;
			const fading = (): string | null => p.getAnimations().find((a) => a instanceof CSSTransition)?.playState ?? null;
			p.style.transition = 'opacity 10s linear';
			const from = getComputedStyle(p).opacity;
			p.style.opacity = '0.2';
			const started = { from, opacity: Number(getComputedStyle(p).opacity), state: fading() };
			// 다음 키: 출발 프레임이 멈춰 둔 시각에서 흐르게 한다. 다시 맞추면 전환이 끝 상태로 넘어간다
			next();
			await frame();
			return { started, state: fading(), opacity: Number(getComputedStyle(p).opacity) };
		});
		expect(seen?.started).toMatchObject({ from: '1', state: 'running' });
		expect(seen?.state).toBe('running');
		expect(seen?.opacity).toBeGreaterThan(0.9);
	});
});

// Svelte 의 전환·움직임 지시자(transition:·in:·out:·animate:)는 세대 빌드가 forbidden-api 로 거절하므로 무대에 오르지 않는다.
// 거절은 tests/integration/build-rejections.test.ts 의 「장면 정적 검사」가 tests/fixtures/bad-scenes/forbidden-svelte-transition 으로 본다.
