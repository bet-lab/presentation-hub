import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type ConsoleMessage, type Frame, type Page } from '@playwright/test';
import { copyFixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 무대가 구간을 올리고 내리는 일. 시험용 내용의 사본에 덱을 써 넣고 그 사본으로 허브를 띄운다(공유 서버는 예제 내용이라 시험용 장면이
// 없다). 시험용 페이지(/test-pages/embed)의 ?at= 이 덱 메시지의 at 이 되고, 문서 안에서는 Home·End 키로만 옮긴다. 플레이어의 답
// (stop)이 허브 문서의 embed-stop 에 적힌 것을 도착 신호로 기다린다.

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
async function press(page: Page, key: 'Home' | 'End', at: number): Promise<void> {
	await cover(page).focus();
	await page.keyboard.press(key);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', String(at));
}

// webgl-probe 만으로 지은 구간 다섯. 처음 자리(구간 0)에서는 구간 0·1 을, 끝 자리(구간 4)에서는 구간 3·4 를 띄우므로, Home·End 로
// 오갈 때마다 띄운 두 구간을 내리고 새 두 구간을 올린다
const PROBE_SEGMENTS = 5;
const PROBE_LAST = PROBE_SEGMENTS - 1;

test.describe('무대', () => {
	let hub: Hub;
	let cleanup: () => Promise<void>;

	test.beforeAll(async () => {
		const content = await copyFixtureContent();
		cleanup = content.cleanup;
		await writeDeck(content.root, 'probe', deckJson('probe', Array.from({ length: PROBE_SEGMENTS }, () => ({ scene: 'webgl-probe' }))));
		hub = await startHub({ content: content.root, env: { HUB_TEST_PAGES: '1' } });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	// Chrome 은 살아 있는 컨텍스트가 한도를 넘으면 경고를 적고 가장 오래된 것을 잃게 한다. 놓은(WEBGL_lose_context) 컨텍스트는 세지 않는다.
	// WebKit 은 놓은 컨텍스트도 쓰레기 수거가 거둘 때까지 센다. 그래서 놓아도 한도를 넘으면 가장 오래된 것을 거두며 적는다. 다만 무대가
	// 놓았으면 그 가장 오래된 것은 이미 놓은 컨텍스트라 「이미 잃었다」 가 함께 적힌다(놓지 않으면 그 줄 없이 아직 놓지 않은 컨텍스트를
	// 거둔다). WebKit 쪽은 그 짝만 있는지와, 스무 번 뒤에도 새 장면이 컨텍스트를 얻는지를 본다
	test('webgl-probe 를 스무 번 올렸다 내려도 콘솔에 WebGL 컨텍스트 경고가 없다', async ({ page, browserName }) => {
		const messages: string[] = [];
		const listen = (message: ConsoleMessage): void => {
			if (/webgl/i.test(message.text())) messages.push(`[${message.type()}] ${message.text()}`);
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
});
