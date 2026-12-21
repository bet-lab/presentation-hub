import { PNG } from 'pngjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 구간을 넘는 이동(전환)에서 무대가 나가는 구간과 들어오는 구간을 겹쳐 그리는지. 겹친 모양은 구간의 무대 틀(.ph-stage)에 건 불투명도
// (style.opacity)와 쌓는 차례(style.zIndex), 입력을 받지 않는지(inert)로 읽는다. 제목 이동은 실제 사각형과 그린 픽셀도 본다.
// 예제 덱의 시험은 공유 서버(예제 내용)의 demo 덱을 연다. 전환은 500ms 라 지나가는 모습을 플레이어 문서에 심은 기록기로 모은다: 무대
// 틀이 바뀔 때마다 그때의 모습을 적어 두고, 닿은 뒤(stop)에 읽는다. 전환의 첫 프레임(t = 0)은 늘 그려지므로 그 모습으로 전환의 종류를
// 가린다.
// 짝이 안 맞는 이어 가기와 전환 도중의 다음은 예제 내용의 사본에 전환이 60초인 덱을 써 넣고 그 사본으로 허브를 띄운다. 전환이 길어
// 도중의 모습을 그대로 읽을 수 있다. 도착 신호는 허브 문서의 embed-stop 에 적힌 플레이어의 답(stop)이다.
// 나가는 구간의 시각은 시험용 내용의 css-motion 장면(4초에 한 바퀴 도는 바늘)으로 본다. 바늘의 애니메이션 시각이 곧 엔진이 그 구간에
// 맞춘 장면 시각이다.

type Look = { opacity: string; order: string; inert: boolean };
type StageLook = Look & { mark: string };

declare global {
	interface Window {
		/** 기록기가 모은 모습. 무대 틀이 바뀔 때마다 그때의 무대 틀 전부를 적는다 */
		__stageLooks?: StageLook[][];
		__transitionTime?: number;
		__choices?: unknown[];
		/** 허브 문서가 받은 플레이어의 stop 답(정지 자리 번호) */
		__stops?: number[];
	}
}

/** 다 보이는 구간. 불투명도도 쌓는 차례도 걸지 않는다 */
const SHOWN: Look = { opacity: '', order: '', inert: false };
/** 숨긴 구간 */
const HIDDEN: Look = { opacity: '0', order: '', inert: true };

// 예제 덱의 구간을 가리는 글(장면의 제목)
const BOARD = '작은 규칙이 무늬가 되기까지';
const TITLE = '규칙은 전체를 모른다';
const COLUMNS = '한 줄짜리 규칙, 끝없는 변화';
// 써 넣는 덱의 낱장 제목
const BETWEEN = '사이 낱장';

const stage = (page: Page) => page.locator('[data-slot="covered-frame-document"]');
const cover = (page: Page) => page.locator('[data-slot="covered-frame-cover"]');

/** 시험용 페이지에서 덱을 정지 자리 at 부터 펴고, 그 자리의 stop 이 올 때까지 기다린다 */
async function openAt(page: Page, base: string, deck: string, at: number): Promise<Frame> {
	await page.goto(`${base}/test-pages/embed?deck=${deck}&at=${at}`);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', String(at));
	const frame = await (await stage(page).elementHandle())?.contentFrame();
	if (frame === null || frame === undefined) throw new Error('플레이어 iframe 의 문서를 찾지 못했다');
	return frame;
}

/** 덮개에 다음 키를 보낸다. 닿기를 기다리지 않는다 */
async function next(page: Page): Promise<void> {
	await cover(page).focus();
	await page.keyboard.press('ArrowRight');
}

/** 그 자리의 stop 이 올 때까지 기다린다 */
const arrived = (page: Page, at: number): Promise<void> => expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', String(at));

/** 지금 무대 틀 전부의 모습(놓인 차례). mark 는 그 구간의 글에 든 첫 표시다(없으면 빈 글) */
const stagesOf = (frame: Frame, marks: readonly string[]): Promise<StageLook[]> =>
	frame.evaluate(
		(wanted) =>
			[...document.querySelectorAll<HTMLElement>('.ph-stage')].map((el) => ({
				mark: wanted.find((mark) => (el.textContent ?? '').includes(mark)) ?? '',
				opacity: el.style.opacity,
				order: el.style.zIndex,
				inert: el.hasAttribute('inert')
			})),
		[...marks]
	);

/** 플레이어 문서에 기록기를 심는다. 지금 모습을 먼저 적고, 그 뒤 무대 틀이 바뀔 때마다(틀이 늘거나 줄거나, style·inert 가 바뀌면) 적는다 */
const record = (frame: Frame, marks: readonly string[]): Promise<void> =>
	frame.evaluate(
		(wanted) => {
			const root = document.querySelector('.ph-stage')?.parentElement;
			if (root === null || root === undefined) throw new Error('무대 뿌리를 찾지 못했다');
			const looks: StageLook[][] = [];
			const read = (): void => {
				looks.push(
					[...root.querySelectorAll<HTMLElement>(':scope > .ph-stage')].map((el) => ({
						mark: wanted.find((mark) => (el.textContent ?? '').includes(mark)) ?? '',
						opacity: el.style.opacity,
						order: el.style.zIndex,
						inert: el.hasAttribute('inert')
					}))
				);
			};
			read();
			new MutationObserver(read).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'inert'] });
			window.__stageLooks = looks;
		},
		[...marks]
	);

type Pair = { leaving: Look | null; entering: Look | null };

/**
 * 기록기가 모은 모습에서 나가는 구간과 들어오는 구간의 것만 골라, 잇달아 같은 것은 하나로 줄인다. 그 표시의 구간이 없으면 null 이다
 */
async function recorded(frame: Frame, leaving: string, entering: string): Promise<Pair[]> {
	const looks = await frame.evaluate(() => window.__stageLooks ?? []);
	const pick = (stages: readonly StageLook[], mark: string): Look | null => {
		const found = stages.find((s) => s.mark === mark);
		return found === undefined ? null : { opacity: found.opacity, order: found.order, inert: found.inert };
	};
	const pairs: Pair[] = [];
	for (const stages of looks) {
		const pair = { leaving: pick(stages, leaving), entering: pick(stages, entering) };
		if (JSON.stringify(pairs.at(-1)) !== JSON.stringify(pair)) pairs.push(pair);
	}
	return pairs;
}

/** 건 불투명도의 값. 걸지 않았으면(다 보인다) 1 이다 */
const opacityOf = (look: Look | null): number => (look === null ? Number.NaN : look.opacity === '' ? 1 : Number(look.opacity));

/** 값이 차례로 줄지 않는지 */
const rising = (values: readonly number[]): boolean => values.every((v, i) => i === 0 || v >= (values[i - 1] ?? v));

/** 플레이어 시계만 멈춘다. 글꼴·영상과 준비에 필요한 실제 애니메이션 프레임은 계속 받는다. */
async function freezeClock(frame: Frame): Promise<void> {
	await frame.evaluate(() => {
		window.__transitionTime = performance.now();
		performance.now = () => window.__transitionTime ?? 0;
	});
}

/** 시계를 옮긴 뒤 해당 진행도의 그림이 그려지도록 두 프레임을 지난다. */
async function advanceClock(frame: Frame, ms: number): Promise<void> {
	await frame.evaluate(async (delta) => {
		window.__transitionTime = (window.__transitionTime ?? 0) + delta;
		await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
	}, ms);
}

/** 같은 창에서 같은 시각의 무대만 픽셀로 읽는다. 덮개에 남은 키보드 초점 테두리는 거둔다. */
async function pixels(page: Page): Promise<Buffer> {
	await cover(page).blur();
	return PNG.sync.read(await stage(page).screenshot()).data;
}

test.describe('예제 덱의 전환', () => {
	test('예제 덱의 4번에서 5번으로 두 제목이 같은 사각형을 지나고 배경이 교차한다', async ({ page }) => {
		// 넷째 자리(at 3)는 pan-board 앞부분의 끝 자리이고, 다섯째 자리(at 4)는 모핑으로 들어오는 title 이다
		const frame = await openAt(page, '', 'demo', 3);
		await freezeClock(frame);
		await record(frame, [BOARD, TITLE, COLUMNS]);
		await page.evaluate(() => {
			window.__choices = [];
			window.addEventListener('message', ({ data }) => {
				if (data?.type === 'transition') window.__choices?.push(data);
			});
		});
		const anchors = frame.locator('.ph-morph [data-morph-anchor="heading"][data-morph-side]');
		const endpoints = await frame.locator('.ph-stage [data-anchor="heading"]').evaluateAll((nodes) =>
			nodes.map((node) => {
				const { x, y, width, height } = node.getBoundingClientRect();
				return [x, y, width, height];
			}));
		expect(endpoints).toHaveLength(2);
		const original = await pixels(page);
		await next(page);
		await expect(anchors).toHaveCount(2);
		await advanceClock(frame, 0);
		expect(original.equals(await pixels(page))).toBe(true);
		await advanceClock(frame, 250);
		const middle = await anchors.evaluateAll((nodes) => nodes.map((node) => {
			const { x, y, width, height } = node.getBoundingClientRect();
			return [x, y, width, height];
		}));
		expect(middle).toHaveLength(2);
		for (const box of middle) {
			for (const [i, value] of box.entries()) {
				const mean = ((endpoints[0]?.[i] ?? NaN) + (endpoints[1]?.[i] ?? NaN)) / 2;
				expect(Math.abs(value - mean)).toBeLessThan(1);
			}
		}
		expect(await page.evaluate(() => window.__choices)).toEqual([expect.objectContaining({
			segment: 'local-rule', requested: 'morph', actual: 'morph', matched: ['heading'], excluded: []
		})]);
		await arrived(page, 3);
		const first = await pixels(page);
		await advanceClock(frame, 0);
		expect(first.equals(await pixels(page))).toBe(true);
		await advanceClock(frame, 250);
		await arrived(page, 4);
		await expect(frame.locator('.ph-morph')).toHaveCount(0);
		const looks = await recorded(frame, BOARD, TITLE);
		const where = JSON.stringify(looks);
		// 머물던 화면: 앞 구간만 보이고 다음 구간은 미리 띄워 숨겨 두었다
		expect(looks[0], where).toEqual({ leaving: SHOWN, entering: HIDDEN });
		// 전환의 첫 프레임(t = 0): 나가는 구간을 아래에 다 보이게 두고, 들어오는 구간을 그 위에 아직 보이지 않게 놓는다. 입력은 들어오는
		// 구간이 받는다
		expect(looks[1], where).toEqual({
			leaving: { opacity: '', order: '1', inert: true },
			entering: { opacity: '0', order: '2', inert: false }
		});
		// 닿은 화면: 겹침을 거두고 들어온 구간만 보인다
		expect(looks.at(-1), where).toEqual({ leaving: HIDDEN, entering: SHOWN });
		// 그 사이: 나가는 구간은 아래에 다 보이는 채로 있고, 들어오는 구간이 위에서 짙어지기만 한다
		const during = looks.slice(1, -1);
		for (const look of during) {
			expect(look.leaving, where).toEqual({ opacity: '', order: '1', inert: true });
			expect(look.entering, where).toMatchObject({ order: '2', inert: false });
		}
		const opacities = during.map((look) => opacityOf(look.entering));
		expect(
			opacities.every((o) => o >= 0 && o <= 1),
			where
		).toBe(true);
		expect(rising(opacities), where).toBe(true);
		await expect(page.getByTestId('embed-failure')).toHaveCount(0);
	});

	test('모핑 도중 이전으로 돌아와 다시 그린 픽셀이 같고, 숨겼다가 돌아오면 도착 원본이 보인다', async ({ page }) => {
		await openAt(page, '', 'demo', 4);
		const title = await pixels(page);
		const frame = await openAt(page, '', 'demo', 3);
		await freezeClock(frame);
		const middle = async (): Promise<Buffer> => {
			await next(page);
			await expect(frame.locator('.ph-morph')).toHaveCount(1);
			await advanceClock(frame, 0);
			await advanceClock(frame, 250);
			await expect(frame.locator('.ph-morph')).toHaveCSS('opacity', '1');
			return pixels(page);
		};
		const before = await middle();
		await cover(page).focus();
		await page.keyboard.press('ArrowLeft');
		await expect(frame.locator('.ph-morph')).toHaveCount(0);
		await arrived(page, 3);
		expect(before.equals(await middle())).toBe(true);
		// 가시성 이외의 문서 상태와 시험 시계는 그대로 둔다. 숨기는 순간에 이미 복제본이 없어야 한다.
		await frame.evaluate(() => {
			Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await expect(frame.locator('.ph-morph')).toHaveCount(0);
		await arrived(page, 3);
		await frame.evaluate(() => {
			Reflect.deleteProperty(document, 'visibilityState');
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await arrived(page, 4);
		expect(title.equals(await pixels(page))).toBe(true);
		await expect(page.getByTestId('embed-failure')).toHaveCount(0);
	});

	test('예제 덱의 4번과 이어 가기 7번은 영상 시각과 기준 그림이 같다', async ({ page }) => {
		const reference = async (at: number) => {
			const frame = await openAt(page, '', 'demo', at);
			const video = frame.locator('.ph-stage:not([inert]) video');
			await expect(video).toHaveJSProperty('seeking', false);
			const time = await video.evaluate((node) => (node as HTMLVideoElement).currentTime);
			return { image: await pixels(page), time };
		};
		const first = await reference(3);
		const second = await reference(6);
		expect(second.time).toBeCloseTo(first.time, 2);
		expect(first.image.equals(second.image)).toBe(true);
	});

	test('예제 덱의 이어 가기 자리(7번)는 뒤 구간을 아래에 다 보이게 두고 앞 구간이 물러난다', async ({ page }) => {
		// 여섯째 자리(at 5)는 two-column 이고, 일곱째 자리(at 6)는 앞에서 나뉜 pan-board 를 이어 가는 뒷부분의 도착 화면이다
		const frame = await openAt(page, '', 'demo', 5);
		await record(frame, [BOARD, TITLE, COLUMNS]);
		await next(page);
		await arrived(page, 6);
		const looks = await recorded(frame, COLUMNS, BOARD);
		const where = JSON.stringify(looks);
		expect(looks[0], where).toEqual({ leaving: SHOWN, entering: HIDDEN });
		// 전환의 첫 프레임(t = 0): 들어오는 구간(원본이 멈췄던 화면)을 아래에 다 보이게 두고, 나가는 구간이 그 위를 덮고 있다
		expect(looks[1], where).toEqual({
			leaving: { opacity: '', order: '2', inert: true },
			entering: { opacity: '', order: '1', inert: false }
		});
		expect(looks.at(-1), where).toEqual({ leaving: HIDDEN, entering: SHOWN });
		// 그 사이: 들어오는 구간은 아래에 다 보이는 채로 있고, 나가는 구간이 위에서 옅어지기만 한다
		const during = looks.slice(1, -1);
		for (const look of during) {
			expect(look.entering, where).toEqual({ opacity: '', order: '1', inert: false });
			expect(look.leaving, where).toMatchObject({ order: '2', inert: true });
		}
		const faded = during.map((look) => 1 - opacityOf(look.leaving));
		expect(
			faded.every((o) => o >= 0 && o <= 1),
			where
		).toBe(true);
		expect(rising(faded), where).toBe(true);
		await expect(page.getByTestId('embed-failure')).toHaveCount(0);
	});
});

test.describe('긴 전환', () => {
	let hub: Hub;
	let cleanup: () => Promise<void>;
	const DECK = 'slow-continue';

	test.beforeAll(async () => {
		const content = await copyExampleContent();
		cleanup = content.cleanup;
		// pan-board 를 둘로 나누고 그 사이에 낱장을 둔다. 뒷부분은 이어 가기로 들어오지만 앞부분과 씨앗이 달라 짝이 맞지 않는다.
		// 그 전환은 60초, 곧은 이징이다. 정지 자리는 다섯이다: 앞부분 0·1, 낱장 2, 뒷부분의 도착 화면 3 과 끝 자리 4
		const board: unknown = JSON.parse(await readFile(join(HUB, 'src/scenes/pan-board/preview.json'), 'utf8'));
		const deck = {
			v: 1,
			id: DECK,
			title: '긴 전환',
			canvas: { w: 1280, h: 720 },
			theme: 'default',
			segments: [
				{ id: 'front', scene: 'pan-board', sceneVersion: 1, seed: 1, props: board, range: [0, 0.6], beats: [{ at: 0.6 }], part: 'a' },
				{ id: 'between', scene: 'title', sceneVersion: 1, seed: 2, props: { title: BETWEEN }, beats: [] },
				{
					id: 'back',
					scene: 'pan-board',
					sceneVersion: 1,
					seed: 9,
					props: board,
					range: [0.6, 1],
					beats: [{ at: 1 }],
					enter: { kind: 'continue', dur: 60_000, ease: 'linear' },
					part: 'a'
				}
			]
		};
		await mkdir(join(content.root, 'decks', DECK), { recursive: true });
		await writeFile(join(content.root, 'decks', DECK, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
		hub = await startHub({ content: content.root, env: { HUB_TEST_PAGES: '1' } });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	/** 들어오는 구간(입력을 받는 구간)이 위에 놓여 있을 때 그 불투명도. 그렇게 놓인 구간이 없으면 -1 이다 */
	const enteringOnTop = async (frame: Frame): Promise<number> => {
		const entering = (await stagesOf(frame, [BETWEEN, BOARD])).find((s) => !s.inert);
		return entering !== undefined && entering.order === '2' ? opacityOf(entering) : -1;
	};

	test('짝이 안 맞는 이어 가기를 둔 덱이 교차로 그려진다', async ({ page }) => {
		const frame = await openAt(page, hub.url, DECK, 2);
		await next(page);
		// 전환 도중: 들어오는 구간이 위에서 조금 보이기 시작했다
		await expect.poll(() => enteringOnTop(frame)).toBeGreaterThan(0);
		const stages = await stagesOf(frame, [BETWEEN, BOARD]);
		// 나가는 낱장은 아래에 다 보이는 채로 있고, 들어오는 뒷부분이 그 위에서 짙어지는 중이다. 짝이 맞는 이어 가기였다면 뒷부분이
		// 아래에 다 보이게 놓인다. 앞부분은 띄울 구간이 아니라 내렸다
		expect([...stages].sort((a, b) => a.order.localeCompare(b.order))).toEqual([
			{ mark: BETWEEN, opacity: '', order: '1', inert: true },
			{ mark: BOARD, opacity: expect.stringMatching(/^0\.\d+$/), order: '2', inert: false }
		]);
		// 60초짜리 전환이라 아직 닿지 않았다
		await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '2');
		await expect(page.getByTestId('embed-failure')).toHaveCount(0);
	});

	test('전환 도중의 다음은 전환을 끝내고 다음 이동을 시작한다', async ({ page }) => {
		const frame = await openAt(page, hub.url, DECK, 2);
		await record(frame, [BETWEEN, BOARD]);
		// 허브 문서가 받는 stop 답을 모은다
		await page.evaluate(() => {
			const stops: number[] = [];
			window.__stops = stops;
			window.addEventListener('message', (event) => {
				const data: unknown = event.data;
				if (typeof data !== 'object' || data === null || !('type' in data) || data.type !== 'stop') return;
				if ('at' in data && typeof data.at === 'number') stops.push(data.at);
			});
		});
		await next(page);
		await expect.poll(() => enteringOnTop(frame)).toBeGreaterThan(0);
		// 전환 도중의 다음 키. 재생이 전환을 끝내고(뒷부분의 도착 화면 3) 그 구간 안의 다음 자리(4)로 가기 시작한다
		await next(page);
		await arrived(page, 4);
		// 닿은 화면: 겹침이 없고 뒷부분만 보인다
		expect(await stagesOf(frame, [BETWEEN, BOARD])).toEqual([
			{ mark: BETWEEN, ...HIDDEN },
			{ mark: BOARD, ...SHOWN }
		]);
		const looks = await recorded(frame, BETWEEN, BOARD);
		const where = JSON.stringify(looks);
		const layered = looks.map((look) => look.entering?.order === '2');
		// 겹쳐 놓은 동안은 한 번뿐이고, 60초짜리 전환이 다 가기 전에(불투명도가 절반에도 못 미쳐) 걷혔다
		const from = layered.indexOf(true);
		const to = layered.lastIndexOf(true);
		expect(from, where).toBeGreaterThan(-1);
		expect(layered.slice(from, to + 1), where).not.toContain(false);
		expect(Math.max(...looks.slice(from, to + 1).map((look) => opacityOf(look.entering))), where).toBeLessThan(0.5);
		// 겹침을 걷은 바로 그 모습에서 들어온 구간만 다 보인다
		expect(looks[to + 1], where).toEqual({ leaving: HIDDEN, entering: SHOWN });
		// 지나친 자리(3)는 답하지 않는다. 닿은 자리(4)만 답한다
		expect(await page.evaluate(() => window.__stops ?? [])).toEqual([4]);
		await expect(page.getByTestId('embed-failure')).toHaveCount(0);
	});
});

test.describe('나가는 구간의 시각', () => {
	let hub: Hub;
	let cleanup: () => Promise<void>;
	const DECK = 'leaving-time';
	const FRONT = '앞 구간';
	const BACK = '뒤 구간';
	/** 앞 구간의 끝 자리(자리 1)의 기준 시각(ms). 멈춤점 하나를 장면의 beatDur(1000ms)로 간다 */
	const REFERENCE = 1000;

	test.beforeAll(async () => {
		const content = await copyFixtureContent();
		cleanup = content.cleanup;
		// css-motion 구간 둘. 뒤 구간으로는 60초짜리 교차로 넘어간다. 정지 자리는 셋이다: 앞 구간 0·1, 뒤 구간 2
		const deck = {
			v: 1,
			id: DECK,
			title: '나가는 구간의 시각',
			canvas: { w: 1280, h: 720 },
			theme: 'plain',
			segments: [
				{ id: 'front', scene: 'css-motion', sceneVersion: 1, seed: 1, props: { title: FRONT }, beats: [{ at: 1 }] },
				{
					id: 'back',
					scene: 'css-motion',
					sceneVersion: 1,
					seed: 2,
					props: { title: BACK },
					beats: [],
					enter: { kind: 'crossfade', dur: 60_000, ease: 'linear' }
				}
			]
		};
		await mkdir(join(content.root, 'decks', DECK), { recursive: true });
		await writeFile(join(content.root, 'decks', DECK, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
		hub = await startHub({ content: content.root, env: { HUB_TEST_PAGES: '1' } });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	/** 앞 구간의 바늘(@keyframes spin)의 재생 상태와 시각(ms). 그 애니메이션이 없으면 null 이다 */
	const hand = (frame: Frame): Promise<{ playState: string; time: number } | null> =>
		frame.evaluate((mark) => {
			const front = [...document.querySelectorAll('.ph-stage')].find((el) => (el.textContent ?? '').includes(mark));
			const spin = document
				.getAnimations()
				.find(
					(a) =>
						a instanceof CSSAnimation &&
						a.animationName.includes('spin') &&
						a.effect instanceof KeyframeEffect &&
						front?.contains(a.effect.target) === true
				);
			return spin === undefined || typeof spin.currentTime !== 'number' ? null : { playState: spin.playState, time: spin.currentTime };
		}, FRONT);

	test('앞으로 와서 머물던 구간은 전환으로 나가는 동안 그리던 시각에 서 있고, 기준 시각으로 되감기지 않는다', async ({ page }) => {
		const frame = await openAt(page, hub.url, DECK, 0);
		// 앞 구간의 끝 자리로 앞으로 가서 닿는다. 머무는 동안 장면 시각이 흘러 바늘이 기준 시각을 지나 계속 돈다
		await next(page);
		await arrived(page, 1);
		await expect.poll(async () => (await hand(frame))?.time ?? 0).toBeGreaterThan(REFERENCE + 500);
		// 구간을 넘는 다음 키. 앞 구간은 아래에 다 보이는 채로 나가기 시작한다
		await next(page);
		await expect
			.poll(async () => (await stagesOf(frame, [FRONT, BACK])).find((s) => s.mark === FRONT))
			.toEqual({ mark: FRONT, opacity: '', order: '1', inert: true });
		// 나가는 구간의 바늘은 멈춰 있다. 멈춘 시각은 머물며 그리던 시각이다. 기준 시각(1000ms)으로 되돌아갔다면 화면이 되감긴 것이다
		await expect.poll(async () => (await hand(frame))?.playState).toBe('paused');
		const held = await hand(frame);
		expect(held?.time).toBeGreaterThan(REFERENCE + 250);
		// 전환이 가는 동안 그 시각에 그대로 서 있다
		await expect.poll(async () => (await stagesOf(frame, [FRONT, BACK])).find((s) => s.mark === BACK)?.opacity ?? '').toMatch(/^0\.\d*[1-9]/);
		expect(await hand(frame)).toEqual(held);
		await expect(page.getByTestId('embed-failure')).toHaveCount(0);
	});
});
