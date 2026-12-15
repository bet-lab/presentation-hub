import { pathToFileURL } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bakeProbe, type BakedProbe } from '../helpers/bake-probe.ts';
import { matchTextureColor, matchVideoColor, type ColorMatch, type ColorName } from '../helpers/color.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from '../helpers/media.ts';
import { sampleRgb, type Rect } from '../helpers/png.ts';
import { PROBE_FORMS, isObserved } from '../helpers/probe-forms.ts';

// 오프라인 발표의 최소판. 탐침 장면(probe-media)을 굽는 꼴 셋으로 구워 네트워크를 끈 채 file:// 로 연다.
// 꼴마다 따로 굽고 따로 된 시험이라, 한 꼴이 실패해도 나머지 꼴이 돈다.

/** ph-data 의 data.note. JSON 에 넣는 글을 가리는지 본다(Review Focus 4) */
const NOTE = '</script><!--<script>alert(1)</script>';
/** 정지 자리 n 에서 영상은 n 초로 탐색한다. 시험 영상의 0·1·2 초 색이다 */
const STOP_COLORS: readonly ColorName[] = ['red', 'green', 'blue'];
const VIDEO_HEX = PROBE_VIDEO.slice('media:'.length);

// 발표자 보기가 끊긴 것을 알아채고(조용함 3 초) 다시 제안하는(1 초마다) 데 걸리는 시간을 넉넉히 잡는다
const LINK_WAIT = { timeout: 10_000 };
// 문서가 뜬 직후 Chrome 은 프레임 콜백이 온 뒤에도 캡처에 그 프레임이 늦게 나타날 때가 있다. 색은 기다리며 잰다
const COLOR_WAIT = { timeout: 5_000 };
// 다시 불러온 발표 화면에서 영상의 loadeddata 를 늦추는 시간. 발표자 보기의 조용함 시간(3 초)보다 길다
const RESTORE_DELAY_MS = 5_000;

async function rectOf(page: Page, testid: string): Promise<Rect> {
	const box = await page.getByTestId(testid).boundingBox();
	if (box === null) throw new Error(`${testid} 가 화면에 없다`);
	return { x: box.x, y: box.y, w: box.width, h: box.height };
}

/** 영상 요소 가운데 3 분의 1 의 색과 잰 값 */
async function videoColor(page: Page): Promise<ColorMatch> {
	const r = await rectOf(page, 'video');
	return matchVideoColor(sampleRgb(await page.screenshot(), { x: r.x + r.w / 3, y: r.y + r.h / 3, w: r.w / 3, h: r.h / 3 }));
}

/** WebGL 캔버스의 네 칸. 칸마다 가운데 절반을 본다 */
async function textureColors(page: Page): Promise<Record<'tl' | 'tr' | 'bl' | 'br', ColorMatch>> {
	const r = await rectOf(page, 'texture');
	const png = await page.screenshot();
	const cell = (col: number, row: number): ColorMatch =>
		matchTextureColor(
			sampleRgb(png, { x: r.x + (r.w / 2) * col + r.w / 8, y: r.y + (r.h / 2) * row + r.h / 8, w: r.w / 4, h: r.h / 4 })
		);
	return { tl: cell(0, 0), tr: cell(1, 0), bl: cell(0, 1), br: cell(1, 1) };
}

/** 가른 색 이름 뒤에 잰 값을 붙인 글. 실패하면 잰 값이 보인다 */
const described = (m: ColorMatch): string => `${m.color} (${m.rgb.join(', ')})`;
const colorIs = (color: ColorName | undefined): RegExp => new RegExp(`^${color ?? '없음'} \\(`);

const expectVideoColor = (page: Page, color: ColorName | undefined): Promise<void> =>
	expect.poll(async () => described(await videoColor(page)), COLOR_WAIT).toMatch(colorIs(color));

/** 영상이 고른 주소와 문서의 주소 */
const videoSource = (page: Page): Promise<{ src: string; doc: string }> =>
	page.getByTestId('video').evaluate((v) => ({ src: v instanceof HTMLVideoElement ? v.currentSrc : '', doc: document.URL }));

/** 표식 글이 바뀔 때마다 남는 기록. t 는 그 창의 Date.now() 다(두 창은 한 기기의 시계를 쓴다) */
type Mark = { page: Page; testid: string; text: string; t: number };

/**
 * 이 컨텍스트의 모든 창(다시 불러온 문서와 새 창 포함)에서 link·at·video-time·received 표식의 글이 바뀔 때마다 기록한다.
 * 지나간 상태를 나중에 기다리지 않고, 바뀐 차례를 그대로 본다. 같은 글은 다시 적지 않으므로, 발표자 창이 같은 자리를
 * 다시 받았는지는 at 이 아니라 받을 때마다 글이 바뀌는 received(수신 기록)로 본다.
 */
async function watchMarks(context: BrowserContext): Promise<Mark[]> {
	const marks: Mark[] = [];
	await context.exposeBinding('__phMark', ({ page }, testid: string, text: string, t: number) => {
		marks.push({ page, testid, text, t });
	});
	await context.addInitScript(() => {
		const last = new Map<string, string>();
		const scan = (): void => {
			const report: unknown = Reflect.get(window, '__phMark');
			if (typeof report !== 'function') return;
			const watched = '[data-testid="link"], [data-testid="at"], [data-testid="video-time"], [data-testid="received"]';
			for (const el of document.querySelectorAll(watched)) {
				const id = el.getAttribute('data-testid') ?? '';
				const text = el.textContent ?? '';
				if (last.get(id) === text) continue;
				last.set(id, text);
				report(id, text, Date.now());
			}
		};
		new MutationObserver(scan).observe(document, { subtree: true, childList: true, characterData: true });
	});
	return marks;
}

const marksOf = (marks: Mark[], from: number, page: Page, testid: string): Mark[] =>
	marks.slice(from).filter((m) => m.page === page && m.testid === testid);

/**
 * mark 와 같은 창에서 그 뒤에 남은 수신 기록의 글(차례 번호를 뺀 '연결됨 1' 꼴). 한 창의 기록은 적힌 차례대로 오므로
 * 시각이 아니라 기록의 차례로 가른다. mark 와 같은 받기에서 적힌 수신 기록도 든다(표식은 문서 차례로 적는다).
 */
const receivedAfter = (marks: Mark[], mark: Mark): string[] =>
	marks
		.slice(marks.indexOf(mark) + 1)
		.filter((m) => m.page === mark.page && m.testid === 'received')
		.map((m) => m.text.split(' ').slice(1).join(' '));

/** from 뒤로 그 창의 testid 표식이 text 로 적힌 기록이 오기를 기다려 그 기록을 돌려준다 */
async function markArrived(marks: Mark[], from: number, page: Page, testid: string, text: string): Promise<Mark> {
	const found = (): Mark | undefined => marksOf(marks, from, page, testid).find((m) => m.text === text);
	await expect.poll(() => found() !== undefined, LINK_WAIT).toBe(true);
	const mark = found();
	if (mark === undefined) throw new Error(`${testid} ${text} 의 기록이 없다`);
	return mark;
}

/**
 * from 뒤로 그 창의 link 가 기다리는 중을 거쳐 연결됨 이 되기를 기다리고, 연결됨 의 기록을 돌려준다. 기다리는 중 뒤에 온 연결됨
 * 만 센다(기다리는 중 앞에 늦게 온 앞 연결의 기록으로는 풀리지 않는다)
 */
async function relinked(marks: Mark[], from: number, presenter: Page): Promise<Mark> {
	const link = (): Mark[] => marksOf(marks, from, presenter, 'link');
	const connectedAt = (): number => {
		const texts = link().map((m) => m.text);
		const waiting = texts.indexOf('기다리는 중');
		return waiting < 0 ? -1 : texts.indexOf('연결됨', waiting + 1);
	};
	// 아직이면 그때까지의 link 의 차례를 돌려주어, 시간을 넘기면 그 차례가 실패 글에 남는다
	await expect.poll(() => (connectedAt() > 0 ? '다시 이어짐' : link().map((m) => m.text)), LINK_WAIT).toBe('다시 이어짐');
	const found = link()[connectedAt()];
	if (found === undefined) throw new Error('연결됨 의 기록이 없다');
	return found;
}

/** 다시 불러온 발표 화면(주소 해시의 자리가 1 이상)에서만 영상의 loadeddata 처리를 ms 늦춘다 */
async function delayRestoredVideo(context: BrowserContext, ms: number): Promise<void> {
	await context.addInitScript((delay: number) => {
		if (!/[#&]at=[1-9]/.test(location.hash)) return;
		const add = EventTarget.prototype.addEventListener;
		EventTarget.prototype.addEventListener = function (
			this: EventTarget,
			type: string,
			listener: EventListenerOrEventListenerObject | null,
			options?: boolean | AddEventListenerOptions
		): void {
			if (type === 'loadeddata' && this instanceof HTMLMediaElement && typeof listener === 'function') {
				return add.call(this, type, (e: Event) => setTimeout(() => listener.call(this, e), delay), options);
			}
			return add.call(this, type, listener, options);
		};
	}, ms);
}

/**
 * 이 컨텍스트의 모든 문서에서 영상의 두 사건을 시험이 쥔다. 시간을 재지 않고 사건의 차례로 겹치는 이동을 만든다.
 * - loadeddata 처리는 시험이 releaseLoad 로 풀 때까지 붙잡는다. 문서를 다시 불러오면 다시 붙잡는다.
 * - holdFrames 뒤의 프레임 콜백(requestVideoFrameCallback)과 화면 프레임 대기(requestAnimationFrame)는
 *   releaseFrames 때 넘긴다. 그동안 장면은 seeked 를 받고도 이동을 마치지 못한다. 프레임 콜백이 없을 때의 대기(nextFrame
 *   15 번)도 화면 프레임을 기다리므로 함께 멈춘다. 시험 실행기가 다음 키를 늦게 보내도 앞 이동은 먼저 끝나지 않는다.
 * - armSeeked 뒤 처음 오는 seeked 를 seekedArmed 로 기다린다.
 */
async function gateVideo(context: BrowserContext): Promise<void> {
	await context.addInitScript(() => {
		let loadOpen = false;
		const loads: (() => void)[] = [];
		const add = EventTarget.prototype.addEventListener;
		EventTarget.prototype.addEventListener = function (
			this: EventTarget,
			type: string,
			listener: EventListenerOrEventListenerObject | null,
			options?: boolean | AddEventListenerOptions
		): void {
			if (type === 'loadeddata' && this instanceof HTMLMediaElement && typeof listener === 'function') {
				return add.call(
					this,
					type,
					(e: Event) => {
						const run = (): void => listener.call(this, e);
						if (loadOpen) run();
						else loads.push(run);
					},
					options
				);
			}
			return add.call(this, type, listener, options);
		};
		Reflect.set(window, '__phReleaseLoad', () => {
			loadOpen = true;
			for (const run of loads.splice(0)) run();
		});

		let holding = false;
		let nextId = 0;
		const held = new Map<number, { video: HTMLVideoElement; callback: VideoFrameRequestCallback }>();
		const forwarded = new Map<number, number>();
		const request = HTMLVideoElement.prototype.requestVideoFrameCallback;
		const cancel = HTMLVideoElement.prototype.cancelVideoFrameCallback;
		HTMLVideoElement.prototype.requestVideoFrameCallback = function (
			this: HTMLVideoElement,
			callback: VideoFrameRequestCallback
		): number {
			if (!holding) return request.call(this, callback);
			nextId -= 1;
			held.set(nextId, { video: this, callback });
			return nextId;
		};
		HTMLVideoElement.prototype.cancelVideoFrameCallback = function (this: HTMLVideoElement, handle: number): void {
			if (held.delete(handle)) return;
			const real = forwarded.get(handle);
			forwarded.delete(handle);
			cancel.call(this, real ?? handle);
		};
		const heldPaints = new Map<number, FrameRequestCallback>();
		const forwardedPaints = new Map<number, number>();
		const paint = window.requestAnimationFrame.bind(window);
		const unpaint = window.cancelAnimationFrame.bind(window);
		window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
			if (!holding) return paint(callback);
			nextId -= 1;
			heldPaints.set(nextId, callback);
			return nextId;
		};
		window.cancelAnimationFrame = (handle: number): void => {
			if (heldPaints.delete(handle)) return;
			const real = forwardedPaints.get(handle);
			forwardedPaints.delete(handle);
			unpaint(real ?? handle);
		};
		Reflect.set(window, '__phHoldFrames', () => {
			holding = true;
		});
		Reflect.set(window, '__phReleaseFrames', () => {
			holding = false;
			for (const [id, { video, callback }] of held) forwarded.set(id, request.call(video, callback));
			held.clear();
			for (const [id, callback] of heldPaints) forwardedPaints.set(id, paint(callback));
			heldPaints.clear();
		});

		Reflect.set(window, '__phArmSeeked', () => {
			const seen = new Promise<void>((resolve) => addEventListener('seeked', () => resolve(), { once: true, capture: true }));
			Reflect.set(window, '__phSeeked', seen);
		});
	});
}

type GateCall = '__phReleaseLoad' | '__phHoldFrames' | '__phReleaseFrames' | '__phArmSeeked';

/** gateVideo 가 건 창의 함수를 부른다 */
const callGate = (page: Page, name: GateCall): Promise<void> =>
	page.evaluate((fn) => {
		const f: unknown = Reflect.get(window, fn);
		if (typeof f !== 'function') throw new Error(`gateVideo 가 ${fn} 을 걸지 않았다`);
		f();
	}, name);

/** armSeeked 뒤 처음 온 seeked 를 기다린다 */
const seekedArmed = (page: Page): Promise<void> =>
	page.evaluate(async () => {
		const seen: unknown = Reflect.get(window, '__phSeeked');
		if (!(seen instanceof Promise)) throw new Error('armSeeked 를 먼저 불러야 한다');
		await seen;
	});

/** 발표 화면의 자리, 장면이 적은 영상 시각, 영상의 실제 시각, 주소 해시의 자리를 한 글로 */
const stageNow = (page: Page): Promise<string> =>
	page.evaluate(() => {
		const video = document.querySelector('[data-testid="video"]');
		const at = document.querySelector('[data-testid="at"]')?.textContent ?? '';
		const shown = document.querySelector('[data-testid="video-time"]')?.textContent ?? '';
		const time = video instanceof HTMLVideoElement ? video.currentTime : Number.NaN;
		const hashAt = new URLSearchParams(location.hash.slice(1)).get('at') ?? '없음';
		return `at ${at} · video-time ${shown} · currentTime ${time} · 해시 at ${hashAt}`;
	});

/** 주소 해시의 세션 토큰 */
const tokenOf = (page: Page): Promise<string> =>
	page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('s') ?? '없음');

for (const form of PROBE_FORMS) {
	let baked: BakedProbe | undefined;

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
		return form.options.mode === 'folder' && bare === new URL(`media/${VIDEO_HEX}.mp4`, doc).href;
	};

	// 모든 시험이 첫 창을 열기 전부터 컨텍스트의 요청(새 창과 다시 불러온 문서 포함)을 모으고, 끝에 허용 목록을 본다
	const formTest = test.extend<{ requests: string[] }>({
		requests: [
			async ({ context }, use) => {
				const urls: string[] = [];
				context.on('request', (r) => urls.push(r.url()));
				await use(urls);
				expect(urls.filter((u) => !allowed(u)), '허용 목록 밖의 요청').toEqual([]);
			},
			{ auto: true }
		]
	});

	/** 고른 꼴대로 영상의 주소를 골랐는지 본다. blob 은 문서를 다시 불러오면 새 주소다 */
	const expectFormSource = async (page: Page, before?: string): Promise<string> => {
		const { src, doc } = await videoSource(page);
		if (form.options.mode === 'folder') expect(src).toBe(new URL(`media/${VIDEO_HEX}.mp4`, doc).href);
		// data URL 은 수십 KB 라 앞부분만 견준다
		else if (form.options.inlineVideo === 'data') expect(src.slice(0, 22)).toBe('data:video/mp4;base64,');
		else {
			expect(src.slice(0, 5)).toBe('blob:');
			if (before !== undefined) expect(src).not.toBe(before);
		}
		return src;
	};

	// 굽기의 기본값(blob URL)이 아닌 inline 꼴은 관찰 시험이다. 관문(--grep-invert @observe)에서 빠진다
	formTest.describe(form.name, { tag: isObserved(form) ? ['@observe'] : [] }, () => {
		formTest.beforeAll(async () => {
			// 시험용 내용을 리포 밖에 복사해 설치하고 빌드하므로 시간을 넉넉히 둔다
			formTest.setTimeout(180_000);
			baked = await bakeProbe({
				...form.options,
				scene: 'probe-media',
				props: { clip: PROBE_VIDEO, texture: PROBE_IMAGE },
				note: NOTE
			});
		});

		formTest.afterAll(async () => {
			await baked?.cleanup();
			baked = undefined;
		});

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

		formTest('문서 자신과 data:·blob: 밖의 요청이 없다', async ({ page, context, requests }) => {
			const marks = await watchMarks(context);
			await openStage(page, context);
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await expect(page.getByTestId('video-time')).toHaveText('2.0');
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('2');

			// 두 창을 저마다 다시 불러와도 바깥으로 나가지 않는다
			const from = marks.length;
			await page.reload();
			await expect(page.getByTestId('video-time')).toHaveText('2.0');
			await relinked(marks, from, presenter);
			await presenter.reload();
			await expect(presenter.getByTestId('link')).toHaveText('연결됨', LINK_WAIT);
			await expect(presenter.getByTestId('at')).toHaveText('2');

			expect(requests.filter((u) => !allowed(u))).toEqual([]);
			if (form.options.mode === 'folder') expect(requests.some((u) => u.includes('/media/'))).toBe(true);
		});

		formTest('→ 를 두 번 누르면 at 이 2 이고 ← 를 누르면 1 이다', async ({ page, context }) => {
			await openStage(page, context);
			const at = page.getByTestId('at');
			await expect(at).toHaveText('0');
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await expect(at).toHaveText('2');
			await page.keyboard.press('ArrowLeft');
			await expect(at).toHaveText('1');
			// Space 도 다음이다
			await page.keyboard.press('Space');
			await expect(at).toHaveText('2');
			await expect(page.getByTestId('video-time')).toHaveText('2.0');
		});

		formTest('정지 자리 2 에서 video-time 이 2.0 이고 영상 가운데의 색이 2초의 색이다', async ({ page, context }) => {
			await openStage(page, context);
			await expectFormSource(page);
			await expectVideoColor(page, STOP_COLORS[0]);
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect(page.getByTestId('video-time')).toHaveText('2.0');
			await expectVideoColor(page, STOP_COLORS[2]);
		});

		formTest('같은 장면 시각은 거쳐 온 시각과 상관없이 같은 프레임을 그린다', async ({ page, context }) => {
			await openStage(page, context);
			// 셸의 시험 고리로 장면에 1 초 바로 앞(0.99 초)을 넣은 뒤 1 초를 넣는다. 0 초에서 바로 1 초로 간 것과 같아야 한다
			const show = (time: number): Promise<number> =>
				page.evaluate(async (t) => {
					const update: unknown = Reflect.get(window, '__probeShowTime');
					if (typeof update !== 'function') throw new Error('셸에 __probeShowTime 이 없다');
					await update(t);
					const video = document.querySelector('[data-testid="video"]');
					return video instanceof HTMLVideoElement ? video.currentTime : Number.NaN;
				}, time);
			expect(await show(0.99)).toBeCloseTo(0.99, 5);
			expect(await show(1)).toBe(1);
			await expect(page.getByTestId('video-time')).toHaveText('1.0');
			await expectVideoColor(page, STOP_COLORS[1]);
		});

		formTest('texture 의 네 칸 색이 시험 PNG 와 같다', async ({ page, context }) => {
			await openStage(page, context);
			const cells = async (): Promise<Record<string, string>> => {
				const c = await textureColors(page);
				return { tl: described(c.tl), tr: described(c.tr), bl: described(c.bl), br: described(c.br) };
			};
			await expect.poll(cells, COLOR_WAIT).toEqual({
				tl: expect.stringMatching(colorIs('magenta')),
				tr: expect.stringMatching(colorIs('cyan')),
				bl: expect.stringMatching(colorIs('yellow')),
				br: expect.stringMatching(colorIs('orange'))
			});
		});

		formTest('P 를 누르면 발표자 창이 뜨고 link 가 연결됨 이 된다', async ({ page, context }) => {
			await openStage(page, context);
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('0');
		});

		formTest('code 가 KeyP 이고 key 가 ㅔ 인 키로도 열린다', async ({ page, context }) => {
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

		formTest('P 를 두 번 눌러도 발표자 창은 하나다', async ({ page, context }) => {
			await openStage(page, context);
			// 첫 P 앞부터 새 창을 모두 적는다
			const opened: Page[] = [];
			context.on('page', (p) => opened.push(p));
			const presenter = await openPresenter(page);
			await page.keyboard.press('p');
			// 둘째 P 뒤로 기존 발표자 창을 거쳐 명령이 한 번 오가는 동안 새 창이 알려지면 아래에서 걸린다
			await presenter.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('1');
			await expect(presenter.getByTestId('at')).toHaveText('1');
			await page.keyboard.press('ArrowRight');
			await expect(presenter.getByTestId('at')).toHaveText('2');
			expect(opened).toHaveLength(1);
			expect(opened[0] === presenter).toBe(true);
			expect(context.pages()).toHaveLength(2);
			expect(presenter.isClosed()).toBe(false);
			await expect(presenter.getByTestId('link')).toHaveText('연결됨');
		});

		formTest('발표자 창에서 → 를 누르면 두 창의 at 이 함께 오른다', async ({ page, context }) => {
			await openStage(page, context);
			const presenter = await openPresenter(page);
			await presenter.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('1');
			await expect(presenter.getByTestId('at')).toHaveText('1');
			// Space 도 다음이다
			await presenter.keyboard.press('Space');
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect(presenter.getByTestId('at')).toHaveText('2');
		});

		formTest('발표 화면을 다시 불러오면 같은 at 으로 뜨고 발표자 창이 다시 이어진다', async ({ page, context }) => {
			const marks = await watchMarks(context);
			// 다시 불러온 영상이 늦게 준비되어도 끊김과 다시 이음을 놓치지 않는다
			await delayRestoredVideo(context, RESTORE_DELAY_MS);
			await openStage(page, context);
			await page.keyboard.press('ArrowRight');
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('1');

			const from = marks.length;
			await page.reload();
			await expect(page.getByTestId('at')).toHaveText('1');
			// 닫힌 포트는 상대에게 알리지 않는다. 발표자 보기는 조용함 시간 뒤 끊긴 것을 알고 다시 제안한다
			await relinked(marks, from, presenter);
			await expect(page.getByTestId('video-time')).toHaveText('1.0');
			await expect(presenter.getByTestId('at')).toHaveText('1');
			// 다시 이은 연결로 명령이 간다
			await presenter.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect(presenter.getByTestId('at')).toHaveText('2');
		});

		formTest('영상 복원 뒤 다시 연결한 발표자가 자리 1을 받는다', async ({
			page,
			context
		}) => {
			const marks = await watchMarks(context);
			await delayRestoredVideo(context, RESTORE_DELAY_MS);
			await openStage(page, context);
			await page.keyboard.press('ArrowRight');
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('1');
			// 다시 불러오기 전의 기록(앞 문서의 video-time 1.0, 발표자 창의 첫 연결됨)이 다 온 뒤에 경계를 잡는다. 늦게 온 앞 기록을
			// 다시 불러온 문서의 기록으로 읽지 않는다
			await markArrived(marks, 0, page, 'video-time', '1.0');
			await markArrived(marks, 0, presenter, 'link', '연결됨');

			const from = marks.length;
			await page.reload();
			const connected = await relinked(marks, from, presenter);
			await expect(page.getByTestId('video-time')).toHaveText('1.0');
			// 표식의 기록은 화면의 글보다 늦게 올 수 있으므로 그 기록이 오기를 기다린다
			const restored = await markArrived(marks, from, page, 'video-time', '1.0');
			// 발표자 보기가 다시 이어져 자리를 받은 때는 발표 화면의 영상이 그 자리를 그린 뒤다
			expect(connected.t, `연결됨 ${connected.t}, video-time 1.0 ${restored.t}`).toBeGreaterThanOrEqual(restored.t);
			// 다시 이은 뒤 받은 상태가 하나 이상 있고, 모두 연결된 자리 1 이다. at 의 글은 같은 1 이면 다시 적히지 않아
			// 받지 못해도 빈 기록이 되므로 받을 때마다 남는 수신 기록으로 본다. 그 기록이 오기를 먼저 기다린다
			await expect.poll(() => receivedAfter(marks, connected).length, LINK_WAIT).toBeGreaterThan(0);
			const received = receivedAfter(marks, connected);
			expect(received.length, `다시 이은 뒤의 수신 기록: ${JSON.stringify(received)}`).toBeGreaterThan(0);
			expect(received).toEqual(received.map(() => '연결됨 1'));
			await expectVideoColor(page, STOP_COLORS[1]);
		});

		formTest('앞 이동이 seeked 를 받고 아직 끝나지 않았을 때 되돌아가도 영상이 돌아간 자리를 그린다', async ({ page, context }) => {
			await gateVideo(context);
			await context.setOffline(true);
			await page.goto(docUrl());
			await callGate(page, '__phReleaseLoad');
			await expect(page.getByTestId('video-time')).toHaveText('0.0');
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('0');

			// → 의 탐색이 seeked 를 받은 뒤, 그 이동이 프레임 콜백을 기다리는 동안 ← 를 누른다
			await callGate(page, '__phHoldFrames');
			await callGate(page, '__phArmSeeked');
			await page.keyboard.press('ArrowRight');
			await seekedArmed(page);
			await page.keyboard.press('ArrowLeft');
			// 앞 이동이 아직 끝나지 않았다(끝났으면 video-time 이 1.0 이다). 시험이 만들려는 겹침이 실제로 생겼는지 본다
			await expect(page.getByTestId('video-time')).toHaveText('0.0');
			await callGate(page, '__phReleaseFrames');

			await expect.poll(() => stageNow(page)).toBe('at 0 · video-time 0.0 · currentTime 0 · 해시 at 0');
			await expect(presenter.getByTestId('at')).toHaveText('0');
			await expectVideoColor(page, STOP_COLORS[0]);
			expect(await stageNow(page)).toBe('at 0 · video-time 0.0 · currentTime 0 · 해시 at 0');
		});

		formTest('다시 불러온 발표 화면이 복원 탐색의 seeked 뒤에 되돌아가면 처음 알리는 자리와 영상이 0 이다', async ({
			page,
			context
		}) => {
			const marks = await watchMarks(context);
			await gateVideo(context);
			await context.setOffline(true);
			await page.goto(docUrl());
			await callGate(page, '__phReleaseLoad');
			await expect(page.getByTestId('video-time')).toHaveText('0.0');
			await page.keyboard.press('ArrowRight');
			await expect(page.getByTestId('video-time')).toHaveText('1.0');
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('1');

			const from = marks.length;
			await page.reload();
			await expect(page.getByTestId('at')).toHaveText('1');
			// 붙잡은 loadeddata 를 풀면 장면이 복원한 1 초로 탐색한다. 그 seeked 뒤, 이동이 끝나기 전에 ← 를 누른다
			await callGate(page, '__phHoldFrames');
			await callGate(page, '__phArmSeeked');
			await callGate(page, '__phReleaseLoad');
			await seekedArmed(page);
			await page.keyboard.press('ArrowLeft');
			// 복원 탐색이 아직 끝나지 않았다(끝났으면 video-time 이 1.0 이다)
			await expect(page.getByTestId('video-time')).toHaveText('');
			await callGate(page, '__phReleaseFrames');

			const connected = await relinked(marks, from, presenter);
			await expect(presenter.getByTestId('at')).toHaveText('0');
			// 다시 이은 뒤 발표자 창이 받은 자리는 0 뿐이고, 그때까지 장면이 적은 영상 시각도 0.0 뿐이다
			const received = marksOf(marks, from, presenter, 'at').filter((m) => m.t >= connected.t);
			expect(received.map((m) => m.text)).toEqual(['0']);
			const shown = marksOf(marks, from, page, 'video-time').filter((m) => m.t <= connected.t && m.text !== '');
			expect(shown.map((m) => m.text)).toEqual(['0.0']);
			await expect.poll(() => stageNow(page)).toBe('at 0 · video-time 0.0 · currentTime 0 · 해시 at 0');
			await expectVideoColor(page, STOP_COLORS[0]);
		});

		formTest('첫 그리기 전에 연 발표자 창은 발표 화면을 다시 불러와도 같은 세션과 자리로 이어진다', async ({ page, context }) => {
			const marks = await watchMarks(context);
			await gateVideo(context);
			await context.setOffline(true);
			await page.goto(docUrl());
			await expect(page.getByTestId('at')).toHaveText('0');
			// 영상이 준비되기 전(loadeddata 를 붙잡은 채)에 자리를 옮기고 발표자 창을 연다
			await page.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('1');
			const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
			await expect(presenter.getByTestId('link')).toHaveText('기다리는 중');
			const token = await tokenOf(presenter);

			const from = marks.length;
			await page.reload();
			await expect(page.getByTestId('at')).toHaveText('1');
			expect(await tokenOf(page)).toBe(token);
			await callGate(page, '__phReleaseLoad');
			await expect(page.getByTestId('video-time')).toHaveText('1.0');
			await expect(presenter.getByTestId('link')).toHaveText('연결됨', LINK_WAIT);
			await expect(presenter.getByTestId('at')).toHaveText('1');
			const restored = marksOf(marks, from, page, 'video-time').find((m) => m.text === '1.0');
			if (restored === undefined) throw new Error('다시 불러온 발표 화면이 video-time 1.0 을 적지 않았다');
			// 발표자 창이 받은 자리는 1 하나이고, 처음 받은 때는 장면이 1 초를 그린 뒤다
			const received = marksOf(marks, 0, presenter, 'at').filter((m) => m.text !== '');
			expect(received.map((m) => m.text)).toEqual(['1']);
			expect(received[0]?.t ?? Number.NaN, `받은 때 ${received[0]?.t}, video-time 1.0 ${restored.t}`).toBeGreaterThanOrEqual(
				restored.t
			);
			await presenter.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect(presenter.getByTestId('at')).toHaveText('2');
			expect(await tokenOf(page)).toBe(token);
		});

		formTest('발표자 창을 다시 불러오면 다시 이어지고 at 이 같다', async ({ page, context }) => {
			const marks = await watchMarks(context);
			await openStage(page, context);
			await page.keyboard.press('ArrowRight');
			const presenter = await openPresenter(page);
			await expect(presenter.getByTestId('at')).toHaveText('1');

			const from = marks.length;
			await presenter.reload();
			await relinked(marks, from, presenter);
			await expect(presenter.getByTestId('at')).toHaveText('1');
			await presenter.keyboard.press('ArrowLeft');
			await expect(page.getByTestId('at')).toHaveText('0');
			await expect(presenter.getByTestId('at')).toHaveText('0');
		});

		formTest('두 창을 저마다 다시 불러온 뒤에도 영상이 같은 정지 자리의 색을 그린다', async ({ page, context }) => {
			const marks = await watchMarks(context);
			await openStage(page, context);
			const first = await expectFormSource(page);
			const presenter = await openPresenter(page);
			await presenter.keyboard.press('ArrowRight');
			await presenter.keyboard.press('ArrowRight');
			await expect(page.getByTestId('at')).toHaveText('2');
			await expectVideoColor(page, STOP_COLORS[2]);

			// blob URL 은 창마다 다시 만든다. 다시 불러온 문서는 제 매체 표로 새 주소를 얻는다
			let from = marks.length;
			await page.reload();
			await expect(page.getByTestId('at')).toHaveText('2');
			await expect(page.getByTestId('video-time')).toHaveText('2.0');
			await expectFormSource(page, first);
			await expectVideoColor(page, STOP_COLORS[2]);
			await relinked(marks, from, presenter);

			from = marks.length;
			await presenter.reload();
			await relinked(marks, from, presenter);
			await expect(presenter.getByTestId('at')).toHaveText('2');
			await presenter.keyboard.press('ArrowLeft');
			await expect(page.getByTestId('at')).toHaveText('1');
			await expect(page.getByTestId('video-time')).toHaveText('1.0');
			await expectVideoColor(page, STOP_COLORS[1]);
		});

		formTest('팝업이 막히면 open-presenter 버튼이 보이고, 누르면 열린다', async ({ page, context }) => {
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

		formTest('note 에 </script><!-- 가 그대로 보인다', async ({ page, context }) => {
			const dialogs: string[] = [];
			context.on('dialog', (d) => {
				dialogs.push(d.message());
				void d.dismiss();
			});
			await openStage(page, context);
			const presenter = await openPresenter(page);
			const note = presenter.getByTestId('note');
			await expect(note).toBeVisible();
			await expect(note).toHaveText(NOTE);
			expect(dialogs).toEqual([]);
		});
	});
}
