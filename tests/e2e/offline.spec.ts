import { pathToFileURL } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bakeProbe, type BakedProbe, type ProbeOptions } from '../helpers/bake-probe.ts';
import type { ColorName } from '../helpers/color.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from '../helpers/media.ts';
import { sampleColor, type Rect } from '../helpers/png.ts';

// 오프라인 발표의 최소판. 탐침 장면(probe-media)을 굽는 꼴 셋으로 구워 네트워크를 끈 채 file:// 로 연다.
// 꼴마다 따로 굽고 따로 된 시험이라, 한 꼴이 실패해도 나머지 꼴이 돈다.

const FORMS: { name: string; options: Pick<ProbeOptions, 'mode' | 'inlineVideo'> }[] = [
	{ name: 'inline+blob', options: { mode: 'inline', inlineVideo: 'blob' } },
	{ name: 'inline+data', options: { mode: 'inline', inlineVideo: 'data' } },
	// folder 는 영상을 옆 파일로 두므로 inlineVideo 를 쓰지 않는다
	{ name: 'folder', options: { mode: 'folder', inlineVideo: 'blob' } }
];

/** ph-data 의 data.note. JSON 에 넣는 글을 가리는지 본다(Review Focus 4) */
const NOTE = '</script><!--<script>alert(1)</script>';
/** 정지 자리 n 에서 영상은 n 초로 탐색한다. 시험 영상의 0·1·2 초 색이다 */
const STOP_COLORS: readonly ColorName[] = ['red', 'green', 'blue'];

// 발표자 보기가 끊긴 것을 알아채고(조용함 3 초) 다시 제안하는(1 초마다) 데 걸리는 시간을 넉넉히 잡는다
const LINK_WAIT = { timeout: 10_000 };
// 문서가 뜬 직후 Chrome 은 프레임 콜백이 온 뒤에도 캡처에 그 프레임이 늦게 나타날 때가 있다. 색은 기다리며 잰다
const COLOR_WAIT = { timeout: 5_000 };

async function rectOf(page: Page, testid: string): Promise<Rect> {
	const box = await page.getByTestId(testid).boundingBox();
	if (box === null) throw new Error(`${testid} 가 화면에 없다`);
	return { x: box.x, y: box.y, w: box.width, h: box.height };
}

/** 영상 요소 가운데 3 분의 1 의 색 */
async function videoColor(page: Page): Promise<ColorName> {
	const r = await rectOf(page, 'video');
	return sampleColor(await page.screenshot(), { x: r.x + r.w / 3, y: r.y + r.h / 3, w: r.w / 3, h: r.h / 3 });
}

/** WebGL 캔버스의 네 칸. 칸마다 가운데 절반을 본다 */
async function textureColors(page: Page): Promise<Record<'tl' | 'tr' | 'bl' | 'br', ColorName>> {
	const r = await rectOf(page, 'texture');
	const png = await page.screenshot();
	const cell = (col: number, row: number): ColorName =>
		sampleColor(png, { x: r.x + (r.w / 2) * col + r.w / 8, y: r.y + (r.h / 2) * row + r.h / 8, w: r.w / 4, h: r.h / 4 });
	return { tl: cell(0, 0), tr: cell(1, 0), bl: cell(0, 1), br: cell(1, 1) };
}

for (const form of FORMS) {
	test.describe(form.name, () => {
		let baked: BakedProbe | undefined;

		test.beforeAll(async () => {
			// 시험용 내용을 리포 밖에 복사해 설치하고 빌드하므로 시간을 넉넉히 둔다
			test.setTimeout(180_000);
			baked = await bakeProbe({
				...form.options,
				scene: 'probe-media',
				props: { clip: PROBE_VIDEO, texture: PROBE_IMAGE },
				note: NOTE
			});
		});

		test.afterAll(async () => {
			await baked?.cleanup();
			baked = undefined;
		});

		const docUrl = (): string => {
			if (baked === undefined) throw new Error('구운 파일이 없다');
			return pathToFileURL(baked.html).href;
		};

		// 받는 주소: data:, blob:, 문서 자신(해시는 뺀다), folder 에서는 문서 옆 media/<sha256>.mp4 하나
		const allowed = (url: string): boolean => {
			if (url.startsWith('data:') || url.startsWith('blob:')) return true;
			const bare = url.split('#', 1)[0];
			const doc = docUrl();
			if (bare === doc) return true;
			return form.options.mode === 'folder' && bare === new URL(`media/${PROBE_VIDEO.slice('media:'.length)}.mp4`, doc).href;
		};

		/** 네트워크를 끄고 구운 파일을 연 뒤 장면이 첫 자리를 다 그릴 때까지 기다린다 */
		async function openStage(page: Page, context: BrowserContext): Promise<void> {
			await context.setOffline(true);
			await page.goto(docUrl());
			await expect(page.getByTestId('video-time')).toHaveText('0.0');
		}

		async function openPresenter(page: Page): Promise<Page> {
			const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
			await expect(presenter.getByTestId('link')).toHaveText('연결됨', LINK_WAIT);
			return presenter;
		}

		test('문서 자신과 data:·blob: 밖의 요청이 없다', async ({ page, context }) => {
			const urls: string[] = [];
			context.on('request', (r) => urls.push(r.url()));
			await openStage(page, context);
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await expect(page.getByTestId('video-time')).toHaveText('2.0');
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('2');
			expect(urls.filter((u) => !allowed(u))).toEqual([]);
			if (form.options.mode === 'folder') expect(urls.some((u) => u.includes('/media/'))).toBe(true);
		});

		test('→ 를 두 번 누르면 at 이 2 이고 ← 를 누르면 1 이다', async ({ page, context }) => {
			await openStage(page, context);
			const at = page.getByTestId('at');
			await expect(at).toHaveText('0');
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await expect(at).toHaveText('2');
			await page.keyboard.press('ArrowLeft');
			await expect(at).toHaveText('1');
		});

		test('정지 자리 2 에서 video-time 이 2.0 이고 영상 가운데의 색이 2초의 색이다', async ({ page, context }) => {
			await openStage(page, context);
			await expect.poll(() => videoColor(page), COLOR_WAIT).toBe(STOP_COLORS[0]);
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect(page.getByTestId('video-time')).toHaveText('2.0');
			await expect.poll(() => videoColor(page), COLOR_WAIT).toBe(STOP_COLORS[2]);
		});

		test('texture 의 네 칸 색이 시험 PNG 와 같다', async ({ page, context }) => {
			await openStage(page, context);
			await expect
				.poll(() => textureColors(page), COLOR_WAIT)
				.toEqual({ tl: 'magenta', tr: 'cyan', bl: 'yellow', br: 'orange' });
		});

		test('P 를 누르면 발표자 창이 뜨고 link 가 연결됨 이 된다', async ({ page, context }) => {
			await openStage(page, context);
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('0');
		});

		test('code 가 KeyP 이고 key 가 ㅔ 인 키로도 열린다', async ({ page, context }) => {
			await openStage(page, context);
			// 한글 자판에서 P 자리를 누른 키. Playwright 의 키보드는 key 를 code 와 따로 정하지 못해 이벤트를 직접 보낸다
			const [presenter] = await Promise.all([
				page.waitForEvent('popup'),
				page.evaluate(() =>
					document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ㅔ', code: 'KeyP', bubbles: true }))
				)
			]);
			await expect(presenter.getByTestId('link')).toHaveText('연결됨', LINK_WAIT);
		});

		test('P 를 두 번 눌러도 발표자 창은 하나다', async ({ page, context }) => {
			await openStage(page, context);
			const presenter = await openPresenter(page);
			let opened = 0;
			const count = (): void => {
				opened += 1;
			};
			context.on('page', count);
			await page.keyboard.press('p');
			// 새 창이 뜨지 않는 것을 보는 시험이라 기다릴 사건이 없다. 열렸다면 이 안에 알려진다
			await page.waitForTimeout(1_000);
			context.off('page', count);
			expect(opened).toBe(0);
			expect(presenter.isClosed()).toBe(false);
			await expect(presenter.getByTestId('link')).toHaveText('연결됨');
		});

		test('발표자 창에서 → 를 누르면 두 창의 at 이 함께 오른다', async ({ page, context }) => {
			await openStage(page, context);
			const presenter = await openPresenter(page);
			await presenter.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('1');
			await expect(presenter.getByTestId('at')).toHaveText('1');
			await presenter.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect(presenter.getByTestId('at')).toHaveText('2');
		});

		test('발표 화면을 다시 불러오면 같은 at 으로 뜨고 발표자 창이 다시 이어진다', async ({ page, context }) => {
			await openStage(page, context);
			await page.keyboard.press('ArrowRight');
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('1');

			await page.reload();
			await expect(page.getByTestId('at')).toHaveText('1');
			await expect(page.getByTestId('video-time')).toHaveText('1.0');
			// 닫힌 포트는 상대에게 알리지 않는다. 발표자 보기는 조용함 시간 뒤 끊긴 것을 알고 다시 제안한다
			await expect(presenter.getByTestId('link')).toHaveText('기다리는 중', LINK_WAIT);
			await expect(presenter.getByTestId('link')).toHaveText('연결됨', LINK_WAIT);
			await expect(presenter.getByTestId('at')).toHaveText('1');
			// 다시 이은 연결로 명령이 간다
			await presenter.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect(presenter.getByTestId('at')).toHaveText('2');
		});

		test('발표자 창을 다시 불러오면 다시 이어지고 at 이 같다', async ({ page, context }) => {
			await openStage(page, context);
			await page.keyboard.press('ArrowRight');
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('1');

			await presenter.reload();
			await expect(presenter.getByTestId('link')).toHaveText('연결됨', LINK_WAIT);
			await expect(presenter.getByTestId('at')).toHaveText('1');
			await presenter.keyboard.press('ArrowLeft');
			await expect(page.getByTestId('at')).toHaveText('0');
			await expect(presenter.getByTestId('at')).toHaveText('0');
		});

		test('두 창을 저마다 다시 불러온 뒤에도 영상이 같은 정지 자리의 색을 그린다', async ({ page, context }) => {
			await openStage(page, context);
			const presenter = await openPresenter(page);
			await presenter.keyboard.press('ArrowRight');
			await presenter.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect.poll(() => videoColor(page), COLOR_WAIT).toBe(STOP_COLORS[2]);

			// blob URL 은 창마다 다시 만든다. 다시 불러온 문서는 제 매체 표로 새 주소를 얻는다
			await page.reload();
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect(page.getByTestId('video-time')).toHaveText('2.0');
			await expect.poll(() => videoColor(page), COLOR_WAIT).toBe(STOP_COLORS[2]);

			await presenter.reload();
			await expect(presenter.getByTestId('link')).toHaveText('연결됨', LINK_WAIT);
			await expect(presenter.getByTestId('at')).toHaveText('2');
			await presenter.keyboard.press('ArrowLeft');
			await expect(page.getByTestId('at')).toHaveText('1');
			await expect(page.getByTestId('video-time')).toHaveText('1.0');
			await expect.poll(() => videoColor(page), COLOR_WAIT).toBe(STOP_COLORS[1]);
		});

		test('팝업이 막히면 open-presenter 버튼이 보이고, 누르면 열린다', async ({ page, context }) => {
			// 첫 window.open 만 막힌 것처럼 null 을 돌려준다
			await page.addInitScript(() => {
				const open = window.open.bind(window);
				let blocked = false;
				window.open = (...args: Parameters<typeof window.open>) => {
					if (blocked) return open(...args);
					blocked = true;
					return null;
				};
			});
			await openStage(page, context);
			const button = page.getByTestId('open-presenter');
			await expect(button).toBeHidden();
			await page.keyboard.press('p');
			await expect(button).toBeVisible();
			const [presenter] = await Promise.all([page.waitForEvent('popup'), button.click()]);
			await expect(presenter.getByTestId('link')).toHaveText('연결됨', LINK_WAIT);
			await expect(button).toBeHidden();
		});

		test('note 에 </script><!-- 가 그대로 보인다', async ({ page, context }) => {
			const dialogs: string[] = [];
			context.on('dialog', (d) => {
				dialogs.push(d.message());
				void d.dismiss();
			});
			await openStage(page, context);
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('note')).toHaveText(NOTE);
			expect(dialogs).toEqual([]);
		});
	});
}
