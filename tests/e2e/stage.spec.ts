import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type ConsoleMessage, type Frame, type Page } from '@playwright/test';
import { copyFixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 무대가 구간을 올리고 내리는 일과 앞으로 재생의 답. 시험용 내용의 사본에 덱을 써 넣고 그 사본으로 허브를 띄운다(공유 서버는 예제
// 내용이라 시험용 장면이 없다). 시험용 페이지(/test-pages/embed)의 ?at= 이 덱 메시지의 at 이 되고, 문서 안에서는 Home·End 키로
// 건너뛰고 다음 키로 앞으로 간다. 플레이어의 답(stop)이 허브 문서의 embed-stop 에 적힌 것을 도착 신호로 기다린다.

type SegmentSpec = { scene: string; props?: Record<string, unknown> };

const deckJson = (id: string, segments: SegmentSpec[]): string =>
	`${JSON.stringify(
		{
			v: 1,
			id,
			title: `${id} 덱`,
			canvas: { w: 1280, h: 720 },
			theme: 'plain',
			segments: segments.map((s, i) => ({ id: `s${i}`, scene: s.scene, sceneVersion: 1, seed: i + 1, props: s.props ?? {}, beats: [] }))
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

/** 덮개에 키 하나를 보내고 그 자리의 stop 이 올 때까지 기다린다 */
async function press(page: Page, key: 'ArrowRight' | 'Home' | 'End', at: number): Promise<void> {
	await cover(page).focus();
	await page.keyboard.press(key);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', String(at));
}

// webgl-probe 만으로 지은 구간 다섯. 처음 자리(구간 0)에서는 구간 0·1 을, 끝 자리(구간 4)에서는 구간 3·4 를 띄우므로, Home·End 로
// 오갈 때마다 띄운 두 구간을 내리고 새 두 구간을 올린다
const PROBE_SEGMENTS = 5;
const PROBE_LAST = PROBE_SEGMENTS - 1;

// 앞으로 재생을 보는 덱: css-motion 장면 한 구간에 정지 자리 넷(멈춤점 0.25·0.5·1). 자리 사이를 1000ms 에 간다
const WALK_DECK = `${JSON.stringify(
	{
		v: 1,
		id: 'walk',
		title: 'walk 덱',
		canvas: { w: 1280, h: 720 },
		theme: 'plain',
		segments: [{ id: 'only', scene: 'css-motion', sceneVersion: 1, seed: 1, props: { title: '도는 바늘' }, beats: [{ at: 0.25 }, { at: 0.5 }, { at: 1 }] }]
	},
	null,
	2
)}\n`;

// 구간을 넘는 앞으로 재생을 보는 덱: css-motion 장면 두 구간을 한 part 로 잇는다. 앞 구간은 range [0, 0.5] 에 멈춤점 0.25·0.5, 뒤
// 구간은 range [0.5, 1] 에 멈춤점 1 이고 600ms 의 fade 로 들어온다. 정지 자리는 다섯(0·1·2 는 앞 구간, 3·4 는 뒤 구간)이고 기준
// 시각은 0·1·2·2·3초다(같은 part 라 뒤 구간의 도착 화면은 앞 구간의 마지막 자리와 같은 2초다). 자리 2 에서 3 으로 가는 이동이 구간을
// 넘는다. 계약 시험의 덱은 시험용 내용에 없는 장면을 써서 무대가 그 장면을 불러오지 못하므로 여기서 따로 짓는다
const CROSS_DECK = `${JSON.stringify(
	{
		v: 1,
		id: 'cross',
		title: 'cross 덱',
		canvas: { w: 1280, h: 720 },
		theme: 'plain',
		segments: [
			{ id: 'first', scene: 'css-motion', sceneVersion: 1, seed: 1, props: { title: '첫 바늘' }, range: [0, 0.5], beats: [{ at: 0.25 }, { at: 0.5 }], part: 'walk' },
			{
				id: 'second',
				scene: 'css-motion',
				sceneVersion: 1,
				seed: 2,
				props: { title: '둘째 바늘' },
				range: [0.5, 1],
				beats: [{ at: 1 }],
				enter: { kind: 'fade', dur: 600 },
				part: 'walk'
			}
		]
	},
	null,
	2
)}\n`;

/** 허브 문서가 받은 플레이어의 답(stop·stop-failed)을 차례로 적게 한다. 페이지를 열기 전에 부른다 */
async function recordReplies(page: Page): Promise<void> {
	await page.addInitScript(() => {
		if (window !== window.top) return;
		const replies: unknown[] = [];
		Object.assign(window, { __playerReplies: replies });
		window.addEventListener('message', (event) => {
			const data: unknown = event.data;
			if (typeof data !== 'object' || data === null || !('type' in data)) return;
			if (data.type === 'stop' || data.type === 'stop-failed') replies.push(data);
		});
	});
}

/** 적어 둔 답과, 첫 답의 seq */
async function repliesOf(page: Page): Promise<{ replies: unknown; seq: unknown }> {
	const replies = await page.evaluate(() => Reflect.get(window, '__playerReplies'));
	const [first] = Array.isArray(replies) ? replies : [];
	const seq: unknown = typeof first === 'object' && first !== null && 'seq' in first ? first.seq : null;
	return { replies, seq };
}

/** 플레이어 문서의 무대(구간)마다 보이는지, 제목, 그 안에서 도는 바늘(@keyframes spin)의 상태·시각·시작 시각(ms) */
const stagesOf = (frame: Frame) =>
	frame.evaluate(() =>
		[...document.querySelectorAll('.ph-stage')].map((stage) => {
			const spin = stage.getAnimations({ subtree: true }).find((a) => a instanceof CSSAnimation && a.animationName.includes('spin'));
			const ms = (value: CSSNumberish | null | undefined): number | null => (typeof value === 'number' ? value : null);
			return {
				shown: !stage.hasAttribute('inert'),
				title: stage.querySelector('h2')?.textContent ?? null,
				spin: spin === undefined ? null : { playState: spin.playState, currentTime: ms(spin.currentTime), startTime: ms(spin.startTime) }
			};
		})
	);

/** 플레이어 문서의 시계(document.timeline.currentTime, ms) */
const clockOf = (frame: Frame): Promise<number> =>
	frame.evaluate(() => (typeof document.timeline.currentTime === 'number' ? document.timeline.currentTime : Number.NaN));

test.describe('무대', () => {
	let hub: Hub;
	let cleanup: () => Promise<void>;

	test.beforeAll(async () => {
		const content = await copyFixtureContent();
		cleanup = content.cleanup;
		await writeDeck(content.root, 'probe', deckJson('probe', Array.from({ length: PROBE_SEGMENTS }, () => ({ scene: 'webgl-probe' }))));
		await writeDeck(content.root, 'walk', WALK_DECK);
		await writeDeck(content.root, 'cross', CROSS_DECK);
		hub = await startHub({ content: content.root, env: { HUB_TEST_PAGES: '1' } });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	// 플레이어 창의 크기: 캔버스(1280×720)와 같은 비, 가로로 긴 창, 세로로 긴 창, 두 축이 홀수 px 인 창(같은 비에서 1px 어긋난다)
	const VIEWS = [
		{ width: 640, height: 360 },
		{ width: 901, height: 360 },
		{ width: 400, height: 600 },
		{ width: 641, height: 361 }
	];

	// 1px 이하의 자름은 넘침으로 치지 않는다(무대의 크기를 기기 픽셀에 맞추며 생긴다)
	test('기기 픽셀 비율 1·2·3 에서 무대가 창 안에 들고 창이 스크롤되지 않으며, 캔버스의 비를 지키고 창 안에 든 왼쪽·위 가장자리가 기기 픽셀 격자에 놓인다', async ({ browser }) => {
		for (const dpr of [1, 2, 3]) {
			const context = await browser.newContext({ deviceScaleFactor: dpr, viewport: { width: 1280, height: 900 } });
			try {
				const page = await context.newPage();
				const frame = await openAt(page, hub, 'probe', 0);
				expect(await frame.evaluate(() => devicePixelRatio)).toBe(dpr);
				for (const view of VIEWS) {
					// 덮인 틀의 크기를 바꿔 플레이어 창(iframe)을 그 크기로 만든다. 테두리는 바깥에 두어 창의 크기가 정확히 그 값이 되게 한다
					await page.locator('[data-slot="covered-frame"]').evaluate((wrapper, size) => {
						if (!(wrapper instanceof HTMLElement)) return;
						wrapper.style.boxSizing = 'content-box';
						wrapper.style.aspectRatio = 'auto';
						wrapper.style.width = `${size.width}px`;
						wrapper.style.height = `${size.height}px`;
					}, view);
					// 창 크기가 바뀌면 resize 가 먼저 오고 그 뒤 프레임에 rAF 가 돈다. 그 rAF 뒤에 잰다
					await frame.waitForFunction((size) => innerWidth === size.width && innerHeight === size.height, view);
					const measured = await frame.evaluate(
						() =>
							new Promise<{ left: number; top: number; right: number; bottom: number; scrollWidth: number; scrollHeight: number }>((resolve) =>
								requestAnimationFrame(() => {
									const shown = document.querySelector('.ph-stage:not([inert])');
									const rect = shown?.getBoundingClientRect() ?? new DOMRect(Number.NaN, Number.NaN, 0, 0);
									const root = document.scrollingElement ?? document.documentElement;
									resolve({
										left: rect.left,
										top: rect.top,
										right: rect.right,
										bottom: rect.bottom,
										scrollWidth: root.scrollWidth,
										scrollHeight: root.scrollHeight
									});
								})
							)
					);
					const at = `비율 ${dpr}, 창 ${view.width}×${view.height}: ${JSON.stringify(measured)}`;
					// 무대(장면은 무대 안에서 잘린다)가 창 밖으로 1px 넘게 나가지 않고, 창이 스크롤되지 않는다
					expect(measured.left, at).toBeGreaterThanOrEqual(-1);
					expect(measured.top, at).toBeGreaterThanOrEqual(-1);
					expect(measured.right, at).toBeLessThanOrEqual(view.width + 1);
					expect(measured.bottom, at).toBeLessThanOrEqual(view.height + 1);
					expect(measured.scrollWidth, at).toBe(view.width);
					expect(measured.scrollHeight, at).toBe(view.height);
					// 한 축은 창을 채우고(1px 이내), 남는 쪽은 양쪽에 같게 나눈다. 무대의 비는 캔버스의 비 그대로다
					const width = measured.right - measured.left;
					const height = measured.bottom - measured.top;
					expect(Math.min(view.width - width, view.height - height), at).toBeLessThanOrEqual(1);
					expect(Math.abs(measured.left - (view.width - measured.right)), at).toBeLessThanOrEqual(1);
					expect(Math.abs(measured.top - (view.height - measured.bottom)), at).toBeLessThanOrEqual(1);
					expect(width / height, at).toBeCloseTo(1280 / 720, 2);
					// 창 안에 든 왼쪽·위 가장자리는 기기 픽셀 격자에 놓인다. 가운데 놓기가 낸 0.5px 이 남으면 가장자리가 두 기기 픽셀에 걸쳐
					// 흐려지고, Chrome 은 그 기기 픽셀에 테마 바탕을 반쯤 섞은 밝은 줄을 남긴다(잰 값은 1/64 px 단위라 그만큼은 봐준다).
					// 1px 안에서 잘려 창 밖에 놓인 가장자리는 보이지 않으므로 보지 않는다
					for (const edge of [measured.left, measured.top])
						if (edge > 0) expect(Math.abs(edge * dpr - Math.round(edge * dpr)), at).toBeLessThan(0.1);
				}
			} finally {
				await context.close();
			}
		}
	});

	// Chrome 은 살아 있는 컨텍스트가 한도를 넘으면 경고를 적고 가장 오래된 것을 잃게 한다. 놓은(WEBGL_lose_context) 컨텍스트는 세지 않는다.
	// WebKit 은 놓은 컨텍스트도 쓰레기 수거가 거둘 때까지 센다. 그래서 놓아도 한도를 넘으면 가장 오래된 것을 거두며 적는다. 다만 무대가
	// 놓았으면 그 가장 오래된 것은 이미 놓은 컨텍스트라 「이미 잃었다」 가 함께 적힌다(놓지 않으면 그 줄 없이 아직 놓지 않은 컨텍스트를
	// 거둔다). WebKit 쪽은 그 짝만 있는지와, 스무 번 옮긴 뒤에도 새 장면이 컨텍스트를 얻는지를 본다
	test('webgl-probe 의 두 구간을 스무 번 옮기며 마흔 번 올렸다 내려도 WebGL 컨텍스트 경고가 Chrome 에는 없고 WebKit 에는 정해진 짝으로만 있다', async ({
		page,
		browserName
	}) => {
		const messages: string[] = [];
		// Chrome 은 GPU 드라이버가 적은 성능 알림도 컨텍스트를 가진 문서의 콘솔로 넘긴다(`[.WebGL-…]GL Driver Message …`). 리눅스
		// 러너의 「GPU stall due to ReadPixels」 는 브라우저마다 한 번만 적혀, 평소에는 앞선 시험에서 지나간다. 앞선 시험이 실패해
		// 새 브라우저로 이어 돌면 이 시험에 닿는다. 컨텍스트 한도의 경고가 아니므로 세지 않는다
		const listen = (message: ConsoleMessage): void => {
			const text = message.text();
			if (/webgl/i.test(text) && !text.includes('GL Driver Message')) messages.push(`[${message.type()}] ${text}`);
		};
		page.on('console', listen);
		const frame = await openAt(page, hub, 'probe', 0);
		/** 보이는 구간의 WebGL 캔버스가 컨텍스트를 얻었는지와, 띄운 WebGL 캔버스의 수 */
		const seen = (): Promise<{ shown: string | null; live: number; lost: number }> =>
			frame.evaluate(() => ({
				shown: document.querySelector('.ph-stage:not([inert]) [data-probe="webgl"]')?.getAttribute('data-webgl') ?? null,
				live: document.querySelectorAll('[data-probe="webgl"]').length,
				lost: document.querySelectorAll('[data-probe="webgl"][data-webgl="lost"]').length
			}));
		expect(await seen()).toEqual({ shown: 'got', live: 2, lost: 0 });
		// 처음 올린 두 구간의 캔버스를 쥐어 둔다. 내린 뒤에도 그 캔버스가 무슨 컨텍스트를 가졌는지 본다
		await frame.evaluate(() => Object.assign(window, { __probeCanvases: [...document.querySelectorAll('canvas[data-probe]')] }));

		// 오갈 때마다 두 구간을 올리고 두 구간을 내린다. 스무 번 옮기면 마흔 번 올린다(살아 있는 컨텍스트 한도 16 을 넉넉히 넘는다)
		for (let i = 0; i < 10; i++) {
			await press(page, 'End', PROBE_LAST);
			expect(await seen(), `${i + 1} 번째 끝 자리`).toEqual({ shown: 'got', live: 2, lost: 0 });
			await press(page, 'Home', 0);
			expect(await seen(), `${i + 1} 번째 처음 자리`).toEqual({ shown: 'got', live: 2, lost: 0 });
		}
		page.off('console', listen);
		if (browserName === 'webkit') {
			const recycled = Array.from({ length: Math.ceil(messages.length / 2) }, () => [
				'[error] There are too many active WebGL contexts on this page, the oldest context will be lost.',
				'[error] WebGL: INVALID_OPERATION: loseContext: context already lost'
			]);
			expect(messages).toEqual(recycled.flat());
		} else {
			expect(messages).toEqual([]);
		}

		// 내린 구간의 캔버스: WebGL 캔버스는 컨텍스트를 놓았고, 2D 캔버스와 컨텍스트 없던 캔버스에는 WebGL 컨텍스트가 생기지 않았다
		// (WebGL 컨텍스트를 가진 캔버스는 2D 를 물으면 null 이다)
		const released = await frame.evaluate(() => {
			const canvases: unknown = Reflect.get(window, '__probeCanvases');
			if (!Array.isArray(canvases)) return null;
			return canvases.map((canvas: unknown) => {
				if (!(canvas instanceof HTMLCanvasElement)) return null;
				const probe = canvas.dataset.probe ?? '';
				if (probe === 'webgl') return { probe, connected: canvas.isConnected, lost: canvas.getContext('webgl')?.isContextLost() ?? null };
				return { probe, connected: canvas.isConnected, twoD: canvas.getContext('2d') !== null };
			});
		});
		expect(released).toEqual(
			[0, 1].flatMap(() => [
				{ probe: 'webgl', connected: false, lost: true },
				{ probe: '2d', connected: false, twoD: true },
				{ probe: 'blank', connected: false, twoD: true }
			])
		);
	});

	// 다음 키는 건너뛰지 않고 앞으로 간다. 플레이어가 허브 문서에 보낸 답을 모두 적어 두고, 끝 자리까지 간 뒤 Home 으로 돌아와 그 사이
	// 답을 본다. 정지 자리마다 그 자리에 닿았을 때 stop 이 하나씩, 자리의 차례대로 오고, 모두 처음 덱 메시지의 seq 를 단다
	test('다음 키로 끝 자리까지 가면 정지 자리마다 stop 이 하나씩 차례대로 온다', async ({ page }) => {
		await recordReplies(page);
		await openAt(page, hub, 'walk', 0);
		for (const at of [1, 2, 3]) await press(page, 'ArrowRight', at);
		await press(page, 'Home', 0);
		const { replies, seq } = await repliesOf(page);
		expect(typeof seq).toBe('number');
		expect(replies).toEqual([0, 1, 2, 3, 0].map((at) => ({ type: 'stop', seq, at })));
	});

	// 실제 재생으로 구간을 넘는다. 넘기 전 뒤 구간은 숨겨 띄운 채 그 도착 화면의 기준 시각(2초)에 멈춰 있고, 넘은 뒤에는 그 구간 하나만
	// 보이며 그 바늘이 2초에서 이어 돈다: 키를 보내기 전의 시계보다 시작 시각이 이르다(0 에서 다시 돌면 시작 시각이 키 뒤다)
	test('다음 키로 구간을 넘으면 정지 자리마다 stop 이 하나씩 오고, 넘은 뒤에는 새 구간만 보이며 그 움직임이 기준 시각에서 이어 흐른다', async ({ page }) => {
		await recordReplies(page);
		const frame = await openAt(page, hub, 'cross', 0);
		for (const at of [1, 2]) await press(page, 'ArrowRight', at);
		const before = await stagesOf(frame);
		expect(before.map((s) => [s.shown, s.title])).toEqual([
			[true, '첫 바늘'],
			[false, '둘째 바늘']
		]);
		expect(before[1]?.spin).toMatchObject({ playState: 'paused', currentTime: 2000 });

		const sent = await clockOf(frame);
		await press(page, 'ArrowRight', 3);
		const after = await stagesOf(frame);
		expect(after.filter((s) => s.shown).map((s) => s.title)).toEqual(['둘째 바늘']);
		const spin = after.find((s) => s.title === '둘째 바늘')?.spin;
		expect(spin?.playState).toBe('running');
		expect(spin?.currentTime).toBeGreaterThanOrEqual(2000);
		expect(spin?.startTime).toBeLessThan(sent);
		// 멈추지 않고 계속 흐른다
		const flowing = async (): Promise<number> => (await stagesOf(frame)).find((s) => s.shown)?.spin?.currentTime ?? Number.NaN;
		const first = await flowing();
		await expect.poll(flowing).toBeGreaterThan(first);

		await press(page, 'ArrowRight', 4);
		await press(page, 'Home', 0);
		const { replies, seq } = await repliesOf(page);
		expect(typeof seq).toBe('number');
		expect(replies).toEqual([0, 1, 2, 3, 4, 0].map((at) => ({ type: 'stop', seq, at })));
	});
});
