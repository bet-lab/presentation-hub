import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { boardClipsOf, overflowsOf } from '../helpers/overflow.ts';

// 허브의 기본 장면 넷(pan-board, placeholder, title, two-column)과 예제 덱. 장면을 두 캔버스에서 그리는 시험은 예제 내용의 사본에
// 덱 둘을 써 넣고 그 사본으로 허브를 띄운다. 덱마다 네 장면을 한 구간씩 두고 멈춤점 0.5·1 을 주므로 정지 자리는 열둘이다.
// 예제 덱의 시험은 공유 서버(예제 내용)의 demo 덱을 연다. 도착 신호는 허브 문서의 embed-stop 에 적힌 플레이어의 답(stop)이다.

const SCENES = ['pan-board', 'placeholder', 'title', 'two-column'] as const;
const CANVASES = [720, 800] as const;
const PROGRESSES = [0, 0.5, 1] as const;

const stage = (page: Page) => page.locator('[data-slot="covered-frame-document"]');
const cover = (page: Page) => page.locator('[data-slot="covered-frame-cover"]');

/** 장면의 preview.json(장면 목록이 그리는 props) */
const previewOf = async (scene: string): Promise<unknown> =>
	JSON.parse(await readFile(join(HUB, 'src/scenes', scene, 'preview.json'), 'utf8'));

async function writeScenesDeck(root: string, height: number): Promise<string> {
	const id = `scenes-${height}`;
	const segments = await Promise.all(
		SCENES.map(async (scene, i) => ({
			id: scene,
			scene,
			sceneVersion: 1,
			seed: i + 1,
			props: await previewOf(scene),
			beats: [{ at: 0.5 }, { at: 1 }]
		}))
	);
	const deck = { v: 1, id, title: `장면 ${height}`, canvas: { w: 1280, h: height }, theme: 'default', segments };
	await mkdir(join(root, 'decks', id), { recursive: true });
	await writeFile(join(root, 'decks', id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
	return id;
}

// 매체 저장소에 없는 매체. 허브는 이 주소에 404 로 답한다
const MISSING_MEDIA = `media:${'0'.repeat(64)}`;

/** 읽지 못하는 매체를 둔 덱의 정의: 덱 이름, 장면, 매체를 받는 칸 */
const UNREAD = [
	{ id: 'unread-image', scene: 'two-column', field: 'image' },
	{ id: 'unread-clip', scene: 'pan-board', field: 'clip' }
] as const;

/** 장면 하나를 preview.json 의 props 로 두되, 매체 칸만 저장소에 없는 매체로 바꾼 덱을 써 넣는다 */
async function writeUnreadDeck(root: string, { id, scene, field }: (typeof UNREAD)[number]): Promise<void> {
	const preview = await previewOf(scene);
	if (typeof preview !== 'object' || preview === null) throw new Error(`${scene} 의 preview.json 이 객체가 아니다`);
	const props = { ...preview, [field]: MISSING_MEDIA };
	const deck = { v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [{ id: scene, scene, sceneVersion: 1, seed: 1, props, beats: [] }] };
	await mkdir(join(root, 'decks', id), { recursive: true });
	await writeFile(join(root, 'decks', id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
}

/** 문서를 새로 열고 캡처 창구가 놓일 때까지 기다린다 */
async function openDocument(page: Page, url: string): Promise<void> {
	await page.goto('about:blank');
	await page.goto(url);
	await page.waitForFunction(() => typeof window.__deck === 'object');
}

/** 지금 이동의 준비됨. 끝나면 null, 거절되면 그 까닭의 이름과 글이다 */
const settled = (page: Page): Promise<{ name: string; message: string } | null> =>
	page.evaluate(() =>
		window.__deck.ready().then(
			() => null,
			(error: unknown) => (error instanceof Error ? { name: error.name, message: error.message } : { name: 'unknown', message: String(error) })
		)
	);

/** 시험용 페이지에서 덱을 정지 자리 at 부터 펴고, 그 자리의 stop 이 올 때까지 기다린다 */
async function openAt(page: Page, base: string, deck: string, at: number): Promise<Frame> {
	await page.goto(`${base}/test-pages/embed?deck=${deck}&at=${at}`);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', String(at));
	const frame = await (await stage(page).elementHandle())?.contentFrame();
	if (frame === null || frame === undefined) throw new Error('플레이어 iframe 의 문서를 찾지 못했다');
	return frame;
}

/** 덮개에 키 하나를 보내고 그 자리의 stop 이 올 때까지 기다린다 */
async function press(page: Page, key: 'ArrowRight' | 'ArrowLeft' | 'Home' | 'End', at: number): Promise<void> {
	await cover(page).focus();
	await page.keyboard.press(key);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', String(at));
}

test.describe('기본 장면', () => {
	let hub: Hub;
	let cleanup: () => Promise<void>;
	const decks = new Map<number, string>();

	test.beforeAll(async () => {
		const content = await copyExampleContent();
		cleanup = content.cleanup;
		for (const height of CANVASES) decks.set(height, await writeScenesDeck(content.root, height));
		for (const unread of UNREAD) await writeUnreadDeck(content.root, unread);
		hub = await startHub({ content: content.root, env: { HUB_TEST_PAGES: '1' } });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	test('기본 장면 넷이 두 캔버스에서 진행도 0·0.5·1 을 넘침 없이 그린다', async ({ page }) => {
		// 장면 목록(/scenes/)은 네 장면을 preview.json 으로 그린다
		await page.goto(`${hub.url}/scenes/`);
		await expect(page.getByTestId('build-error')).toHaveCount(0);
		for (const scene of SCENES) {
			await page.getByTestId('scene-item').filter({ hasText: new RegExp(`^${scene}$`) }).click();
			await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', scene);
		}

		// 끝 자리에서 이전 키로 한 자리씩 돌아오며 자리마다 기준 화면을 잰다
		for (const height of CANVASES) {
			const deck = decks.get(height) ?? '';
			const last = SCENES.length * PROGRESSES.length - 1;
			const frame = await openAt(page, hub.url, deck, last);
			for (let at = last; at >= 0; at--) {
				if (at < last) await press(page, 'ArrowLeft', at);
				const scene = SCENES[Math.floor(at / PROGRESSES.length)];
				const where = `1280×${height}, ${scene}, 진행도 ${PROGRESSES[at % PROGRESSES.length]}`;
				expect(await overflowsOf(frame, height), where).toEqual([]);
				// 보드 안은 위의 판정이 자리를 재지 않으므로, 보이는 칸이 보드에 세로로 잘리지 않는지 따로 본다
				if (scene === 'pan-board') expect(await boardClipsOf(frame), where).toEqual([]);
			}
			await expect(page.getByTestId('embed-failure')).toHaveCount(0);
		}
	});

	test('읽지 못한 매체는 캡처에서 준비를 실패로 끝내고, 발표에서는 같은 자리에 자리 표시를 그린 뒤 준비된다', async ({ page }) => {
		for (const { id, scene } of UNREAD) {
			// 캡처 문서(덱 카드가 여는 문서)는 그 자리를 찍지 못했다고 알린다
			await openDocument(page, `${hub.url}/decks/${id}/card`);
			const failure = await settled(page);
			expect(failure, `${scene} 캡처`).toEqual({ name: 'ready-failed', message: expect.stringContaining('매체를 읽지 못했다') });

			// 발표 문서는 매체 대신 자리 표시를 그리고 준비를 마친다
			await openDocument(page, `${hub.url}/decks/${id}/present`);
			expect(await settled(page), `${scene} 발표`).toBeNull();
			const shown = page.locator('.ph-stage:not([inert])');
			await expect(shown.locator('[data-media-unread]'), `${scene} 발표`).toHaveCount(1);
			await expect(shown.locator('img, video'), `${scene} 발표`).toHaveCount(0);
			const box = await shown.locator('[data-media-unread]').boundingBox();
			expect(box?.width ?? 0, `${scene} 자리 표시의 너비`).toBeGreaterThan(0);
			expect(box?.height ?? 0, `${scene} 자리 표시의 높이`).toBeGreaterThan(0);
		}
	});
});

test.describe('예제 덱', () => {
	test('two-column 의 제목과 단이 테마의 배치 값 자리에 놓인다', async ({ page }) => {
		// 예제 덱의 여섯째 자리(at 5)가 two-column 이다
		const frame = await openAt(page, '', 'demo', 5);
		const measured = await frame.evaluate(() => {
			const shown = [...document.querySelectorAll('.ph-stage')].find((s) => !s.hasAttribute('inert'));
			const theme = shown?.firstElementChild;
			if (shown === undefined || !(theme instanceof HTMLElement)) throw new Error('보이는 구간이 없다');
			const box = shown.getBoundingClientRect();
			const scale = box.width / 1280;
			const at = (el: Element | null) => {
				if (el === null) throw new Error('재려는 요소가 없다');
				const r = el.getBoundingClientRect();
				return { left: (r.left - box.left) / scale, top: (r.top - box.top) / scale, right: (r.right - box.left) / scale, bottom: (r.bottom - box.top) / scale };
			};
			const style = getComputedStyle(theme);
			const px = (name: string): number => Number.parseFloat(style.getPropertyValue(name));
			const columns = [...theme.querySelectorAll('[data-column]')].map(at);
			return {
				layout: {
					marginLeft: px('--layout-margin-left'),
					marginRight: px('--layout-margin-right'),
					marginBottom: px('--layout-margin-bottom'),
					titleTop: px('--layout-title-top'),
					titleMaxWidth: px('--layout-title-max-width'),
					titleGap: px('--layout-title-gap'),
					columnGap: px('--layout-column-gap')
				},
				title: at(theme.querySelector('h2')),
				columns
			};
		});
		const { layout, title, columns } = measured;
		const where = JSON.stringify(measured);
		// 배치 값이 실제로 읽혔다(기본 테마의 값)
		expect(layout, where).toEqual({
			marginLeft: 80,
			marginRight: 80,
			marginBottom: 56,
			titleTop: 56,
			titleMaxWidth: 960,
			titleGap: 32,
			columnGap: 24
		});
		expect(title.left, where).toBeCloseTo(layout.marginLeft, 0);
		expect(title.top, where).toBeCloseTo(layout.titleTop, 0);
		expect(title.right - title.left, where).toBeLessThanOrEqual(layout.titleMaxWidth + 0.5);
		expect(columns, where).toHaveLength(2);
		const [left, right] = columns;
		if (left === undefined || right === undefined) return;
		expect(left.left, where).toBeCloseTo(layout.marginLeft, 0);
		expect(right.right, where).toBeCloseTo(1280 - layout.marginRight, 0);
		expect(right.left - left.right, where).toBeCloseTo(layout.columnGap, 0);
		expect(left.right - left.left, where).toBeCloseTo(right.right - right.left, 0);
		for (const column of columns) {
			expect(column.top, where).toBeCloseTo(title.bottom + layout.titleGap, 0);
			expect(column.bottom, where).toBeLessThanOrEqual(720 - layout.marginBottom + 0.5);
		}
	});

	test('예제 매체(그림·영상)가 무대에 그려진다', async ({ page }) => {
		// two-column(at 5)의 그림: 다 풀렸고 칠해진 화소가 있다
		let frame = await openAt(page, '', 'demo', 5);
		const image = await frame.evaluate(() => {
			const img = document.querySelector('.ph-stage:not([inert]) img');
			if (!(img instanceof HTMLImageElement)) return null;
			const canvas = document.createElement('canvas');
			canvas.width = img.naturalWidth;
			canvas.height = img.naturalHeight;
			const ctx = canvas.getContext('2d');
			ctx?.drawImage(img, 0, 0);
			const data = ctx?.getImageData(0, 0, canvas.width, canvas.height).data ?? new Uint8ClampedArray();
			let accent = 0;
			// 산 칸의 색 0x0072b2
			for (let i = 0; i < data.length; i += 4) if (data[i] < 40 && Math.abs((data[i + 1] ?? 0) - 114) < 30 && Math.abs((data[i + 2] ?? 0) - 178) < 30) accent++;
			const r = img.getBoundingClientRect();
			return { complete: img.complete, width: img.naturalWidth, height: img.naturalHeight, accent, shown: r.width > 0 && r.height > 0 };
		});
		expect(image).toMatchObject({ complete: true, width: 964, height: 484, shown: true });
		expect(image?.accent).toBeGreaterThan(1000);

		// pan-board 뒷부분의 끝 자리(at 8)의 영상: 그 자리의 기준 시각(4.5초)을 영상 길이(2초)로 접은 0.5초에 멈춰 그 프레임을 그린다
		frame = await openAt(page, '', 'demo', 8);
		const video = await frame.evaluate(() => {
			const el = document.querySelector('.ph-stage:not([inert]) video');
			if (!(el instanceof HTMLVideoElement)) return null;
			const canvas = document.createElement('canvas');
			canvas.width = el.videoWidth;
			canvas.height = el.videoHeight;
			const ctx = canvas.getContext('2d');
			ctx?.drawImage(el, 0, 0);
			const data = ctx?.getImageData(0, 0, canvas.width, canvas.height).data ?? new Uint8ClampedArray();
			let accent = 0;
			for (let i = 0; i < data.length; i += 4) if (data[i] < 60 && Math.abs((data[i + 1] ?? 0) - 114) < 40 && Math.abs((data[i + 2] ?? 0) - 178) < 40) accent++;
			const r = el.getBoundingClientRect();
			return {
				ready: el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
				width: el.videoWidth,
				height: el.videoHeight,
				muted: el.muted,
				paused: el.paused,
				time: el.currentTime,
				accent,
				shown: r.width > 0 && r.height > 0
			};
		});
		expect(video).toMatchObject({ ready: true, width: 640, height: 360, muted: true, paused: true, shown: true });
		expect(video?.time).toBeCloseTo(0.5, 1);
		expect(video?.accent).toBeGreaterThan(1000);
		await expect(page.getByTestId('embed-failure')).toHaveCount(0);
	});

	test('영상은 앞으로 재생해 머무는 동안 흐르고, 건너뛴 자리에서는 그 자리의 시각에 멈춘다', async ({ page }) => {
		// pan-board 뒷부분의 도착 화면(at 6)에서 다음 키로 두 자리를 앞으로 간다. 영상이 든 구간도 자리마다 준비되어 stop 이 온다
		const frame = await openAt(page, '', 'demo', 6);
		await press(page, 'ArrowRight', 7);
		await press(page, 'ArrowRight', 8);
		const playing = () =>
			frame.evaluate(() => {
				const el = document.querySelector('.ph-stage:not([inert]) video');
				return el instanceof HTMLVideoElement ? !el.paused : null;
			});
		// 앞으로 와서 머무는 동안 장면 시각이 흐르므로 영상도 돈다
		await expect.poll(playing).toBe(true);
		// 처음 자리로 건너뛰었다가 끝 자리로 건너뛰면, 끝 자리의 기준 시각에 멈춘다
		await press(page, 'Home', 0);
		await press(page, 'End', 8);
		await expect.poll(playing).toBe(false);
		const time = await frame.evaluate(() => {
			const el = document.querySelector('.ph-stage:not([inert]) video');
			return el instanceof HTMLVideoElement ? el.currentTime : null;
		});
		expect(time).toBeCloseTo(0.5, 1);
		await expect(page.getByTestId('embed-failure')).toHaveCount(0);
	});
});
