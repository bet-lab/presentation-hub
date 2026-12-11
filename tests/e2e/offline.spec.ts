import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_VIDEO_AS } from '../../scripts/bake/video-as.ts';
import { PROBE_JS_TEXT, TRICKY_TITLE } from '../fixtures/probe-shell/probe-strings.ts';
import type { ProbeVariant } from '../helpers/bake-probe.ts';
import { sampleColor, type Rect } from '../helpers/png.ts';

// 구운 탐침(globalSetup 이 리포 밖에 굽는다)을 네트워크를 끈 채 file:// 로 연다.
// inline 의 영상 꼴은 DEFAULT_VIDEO_AS 로 고른 쪽이 필수이고, 고르지 않은 쪽은 관찰 시험(@observe)이다.
const PICKED: ProbeVariant = DEFAULT_VIDEO_AS === 'blob-url' ? 'inline-blob' : 'inline-data';
const OBSERVED: ProbeVariant = PICKED === 'inline-blob' ? 'inline-data' : 'inline-blob';

// 발표자 보기가 끊긴 것을 알아채고(3 초 조용함) 다시 제안하는(1 초마다) 데 걸리는 시간을 넉넉히 잡는다.
const LINK_WAIT = { timeout: 10_000 };

let variants: Record<ProbeVariant, string>;

test.beforeAll(async () => {
	const file = process.env.PROBE_BAKE_MANIFEST;
	if (!file) throw new Error('PROBE_BAKE_MANIFEST 가 없다. playwright.config.ts 의 globalSetup 이 탐침을 굽는다');
	variants = JSON.parse(await readFile(file, 'utf8')) as Record<ProbeVariant, string>;
});

const docUrl = (v: ProbeVariant) => pathToFileURL(variants[v]).href;

// 받는 주소: data:, blob:, 문서 자신(해시 포함), folder 에서는 문서 옆 media/<sha256>.mp4 도.
function allowed(v: ProbeVariant, url: string): boolean {
	if (url.startsWith('data:') || url.startsWith('blob:')) return true;
	const bare = url.split('#', 1)[0]!;
	const doc = docUrl(v);
	if (bare === doc) return true;
	if (v !== 'folder') return false;
	const media = new URL('media/', doc).href;
	return bare.startsWith(media) && /^[0-9a-f]{64}\.mp4$/.test(bare.slice(media.length));
}

// 셸이 아직 뜨지 않았으면 null
const probe = (page: Page) => page.evaluate(() => (window.__probe ? window.__probe.state() : null));
const presenterState = (page: Page) => page.evaluate(() => (window.__presenter ? window.__presenter.state() : null));

async function rectOf(page: Page, selector: string): Promise<Rect> {
	const box = await page.locator(selector).boundingBox();
	if (!box) throw new Error(`${selector} 가 화면에 없다`);
	return { x: box.x, y: box.y, w: box.width, h: box.height };
}

async function videoColor(page: Page) {
	const rect = await rectOf(page, 'video');
	return sampleColor(await page.screenshot(), rect);
}

// 준비됨 뒤 영상 영역의 색이 그 정지 자리의 색이 되기를 기다린다. Chrome 은 문서를 연 직후(약 1 초 안)의 첫 탐색에서
// 프레임 콜백이 온 뒤에도 화면 캡처에 그 프레임이 1 초쯤 늦게 나타날 때가 있다(docs/checks/inline-video.md).
// 틀린 프레임이나 탐색하지 않은 영상은 그대로 실패한다.
function expectVideo(page: Page, color: string, message?: string) {
	return expect.poll(() => videoColor(page), { message }).toBe(color);
}

// 텍스처는 왼쪽 반이 자홍, 오른쪽 반이 청록이다. 캔버스의 왼쪽 4분의 1과 오른쪽 4분의 1을 본다.
async function textureColors(page: Page) {
	const r = await rectOf(page, 'canvas');
	const png = await page.screenshot();
	return {
		left: sampleColor(png, { x: r.x, y: r.y, w: r.w / 4, h: r.h }),
		right: sampleColor(png, { x: r.x + (r.w * 3) / 4, y: r.y, w: r.w / 4, h: r.h })
	};
}

for (const v of ['inline-data', 'inline-blob', 'folder'] as const) {
	test(
		`${v}: offline keys, video seek, playback and texture`,
		{ tag: v === OBSERVED ? ['@observe'] : [] },
		async ({ page, context }) => {
			await context.setOffline(true);
			const urls: string[] = [];
			context.on('request', (r) => urls.push(r.url()));
			await page.goto(docUrl(v));
			await expect.poll(async () => (await probe(page))?.ready).toBe(true);
			// Review Focus 4: JSON(ph-data)·JS·CSS 에 넣은 글이 HTML 을 깨지 않고 그대로 보인다
			await expect(page.getByText(TRICKY_TITLE, { exact: true })).toBeVisible();
			await expect(page.getByText(PROBE_JS_TEXT, { exact: true })).toBeVisible();
			expect(await page.locator('.probe-css').evaluate((e) => getComputedStyle(e, '::after').content)).toBe('"</style><!--"');

			await expectVideo(page, 'red');
			for (const [key, at, color] of [
				['ArrowRight', 1, 'green'],
				['ArrowRight', 2, 'blue'],
				['ArrowLeft', 1, 'green'],
				['Home', 0, 'red'],
				['End', 2, 'blue']
			] as const) {
				await page.keyboard.press(key);
				await expect.poll(() => probe(page)).toMatchObject({ at, ready: true });
				await expectVideo(page, color, `${key} → ${at}`);
			}
			expect(await textureColors(page)).toEqual({ left: 'magenta', right: 'cyan' });

			// 탐침 셸의 버튼이 playCheck 를 부른다. 영상이 2.5 초 남는 첫 정지 자리에서 한다(마지막 자리는 0.5 초만 남는다).
			await page.keyboard.press('Home');
			await expect.poll(() => probe(page)).toMatchObject({ at: 0, ready: true });
			await expectVideo(page, 'red', '재생 앞');
			await page.getByRole('button', { name: '재생 확인' }).click();
			await expect.poll(() => page.evaluate(() => window.__probe.lastPlay())).not.toBeNull();
			const play = await page.evaluate(() => window.__probe.lastPlay());
			expect(play!.advanced).toBe(true);
			expect(play!.frames).toBeGreaterThanOrEqual(2);
			// 재생한 뒤 그 자리의 기준 시각으로 돌아와 있다
			await expect.poll(() => probe(page)).toMatchObject({ at: 0, ready: true });
			await expectVideo(page, 'red', '재생 뒤');
			await expect(page.getByRole('alert')).toHaveCount(0);

			expect(urls.filter((u) => !allowed(v, u))).toEqual([]);
		}
	);
}

// 앞 이동의 탐색이 아직 도는 동안 다음 이동이 오면, 새 탐색이 앞 탐색을 대신하고 다음 이동의 자리에서 끝난다.
for (const v of ['inline-data', 'inline-blob', 'folder'] as const) {
	test(
		`${v}: a move that starts during the previous seek lands on its own stop`,
		{ tag: v === OBSERVED ? ['@observe'] : [] },
		async ({ page, context }) => {
			await context.setOffline(true);
			await page.goto(docUrl(v));
			await expect.poll(async () => (await probe(page))?.ready).toBe(true);
			await expectVideo(page, 'red');

			// 첫 키의 탐색이 시작되면(seeking) 그 이벤트 안에서 다음 키를 보낸다. 두 키를 한 번에 보내면 한 이동으로 묶인다.
			await page.evaluate(() => {
				const video = document.querySelector('video')!;
				video.addEventListener(
					'seeking',
					() => {
						window.__seekOverlap = { seeking: video.seeking, readyState: video.readyState };
						window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight' }));
					},
					{ once: true }
				);
			});
			await page.keyboard.press('ArrowRight');
			await expect.poll(() => probe(page)).toMatchObject({ at: 2, ready: true });
			// 다음 키는 앞 탐색이 도는 동안 왔다
			expect(await page.evaluate(() => window.__seekOverlap)).toMatchObject({ seeking: true });
			await expectVideo(page, 'blue');
			await expect(page.getByRole('alert')).toHaveCount(0);
		}
	);
}

for (const v of [PICKED, 'folder'] as const) {
	test(`${v}: presenter opens on KeyP, links over the opener port, and survives reloads`, async ({ page, context }) => {
		await context.setOffline(true);
		const urls: string[] = [];
		context.on('request', (r) => urls.push(r.url()));
		await page.goto(docUrl(v));
		await expect.poll(async () => (await probe(page))?.ready).toBe(true);

		const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
		const link = presenter.locator('[data-link]');
		await expect(link).toHaveAttribute('data-link', 'open', LINK_WAIT);
		await expect(presenter.getByText('지금 1 / 3', { exact: true })).toBeVisible();

		// 발표자 보기의 명령으로 발표 화면이 움직이고, 그 상태가 발표자 보기로 돌아온다
		await presenter.getByRole('button', { name: '다음' }).click();
		await expect.poll(() => probe(page)).toMatchObject({ at: 1 });
		await expect(presenter.getByText('지금 2 / 3', { exact: true })).toBeVisible();
		// 발표 화면에서 넘겨도 발표자 보기가 따라온다
		await page.keyboard.press('ArrowRight');
		await expect(presenter.getByText('지금 3 / 3', { exact: true })).toBeVisible();

		// 다시 'p' 를 눌러도 새 창이 뜨지 않는다(같은 이름의 창을 다시 쓴다)
		let opened = 0;
		const count = () => opened++;
		context.on('page', count);
		await page.keyboard.press('p');
		await page.waitForTimeout(1000);
		context.off('page', count);
		expect(opened).toBe(0);
		expect(presenter.isClosed()).toBe(false);

		// 발표자 보기를 다시 불러오면 다시 이어진다
		await presenter.reload();
		await expect(link).toHaveAttribute('data-link', 'open', LINK_WAIT);
		await expect(presenter.getByText('지금 3 / 3', { exact: true })).toBeVisible();

		// 발표 화면을 다시 불러오면 해시의 자리에서 다시 서고, 발표자 보기는 새 재시작 번호의 상태를 받는다
		const before = (await presenterState(presenter))!;
		await page.reload();
		await expect.poll(() => probe(page)).toMatchObject({ at: 2, ready: true });
		const restart = (await probe(page))!.restart;
		expect(restart).not.toBe(before.restart);
		await expect.poll(() => presenterState(presenter), LINK_WAIT).toMatchObject({ link: 'open', restart, at: 2 });
		await presenter.getByRole('button', { name: '이전' }).click();
		await expect.poll(() => probe(page)).toMatchObject({ at: 1 });
		await expect(presenter.getByText('지금 2 / 3', { exact: true })).toBeVisible();

		// 발표 화면이 연결을 끊으면 발표자 보기는 조용함 시간 뒤 끊긴 것으로 본다. 그동안 누른 것은 버린다.
		await page.evaluate(() => window.__probe.dropLink());
		await expect(link).toHaveAttribute('data-link', 'connecting', LINK_WAIT);
		const { opens } = (await presenterState(presenter))!;
		await presenter.getByRole('button', { name: '다음' }).click();
		await expect(link).toHaveAttribute('data-link', 'connecting');
		await page.evaluate(() => window.__probe.allowLink());
		await expect.poll(async () => (await presenterState(presenter))!.opens, LINK_WAIT).toBe(opens + 1);
		await expect(link).toHaveAttribute('data-link', 'open');
		expect((await probe(page))!.at).toBe(1);
		await expect(presenter.getByText('지금 2 / 3', { exact: true })).toBeVisible();

		// 발표자 창의 요청까지 모두 받는 주소다
		expect(urls.filter((u) => !allowed(v, u))).toEqual([]);
	});
}

test('a blocked popup shows the open button, which opens and links', async ({ page, context }) => {
	await context.setOffline(true);
	// 첫 window.open 만 막힌 것처럼 null 을 돌려준다
	await page.addInitScript(() => {
		const open = window.open.bind(window);
		let blocked = false;
		window.open = (...args: Parameters<typeof window.open>) => {
			if (!blocked) {
				blocked = true;
				return null;
			}
			return open(...args);
		};
	});
	// 해시 없이 연다(발표 화면)
	await page.goto(docUrl(PICKED));
	await expect.poll(async () => (await probe(page))?.ready).toBe(true);

	await page.keyboard.press('p');
	const button = page.getByRole('button', { name: '발표자 보기 열기' });
	await expect(button).toBeVisible();
	const [presenter] = await Promise.all([page.waitForEvent('popup'), button.click()]);
	await expect(presenter.locator('[data-link]')).toHaveAttribute('data-link', 'open', LINK_WAIT);
	await expect(button).toBeHidden();
});
