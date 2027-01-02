import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Frame, type Page } from '@playwright/test';
import sharp from 'sharp';
import { copyExampleContent, HUB, HUB_SCENES } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { boardClipsOf, overflowsOf } from '../helpers/overflow.ts';
import { sceneSite } from '../helpers/scene-site.ts';

// 허브의 기본 장면과 예제 덱. 장면을 두 캔버스에서 그리는 시험은 예제 내용의 사본에 덱 둘을 써 넣고 그 사본으로 허브를
// 띄운다. 자유 배치는 기본 멈춤점 셋을, 나머지는 0.5·1 을 쓴다. 같은 사본에 매체를 읽지 못하는 덱 셋과,
// 차트 값만 바꾼 테마로 차트를 그리는 덱 하나도 둔다.
// 예제 덱의 시험은 공유 서버(예제 내용)의 demo 덱을 연다. 도착 신호는 허브 문서의 embed-stop 에 적힌 플레이어의 답(stop)이다.

const CANVASES = [720, 800] as const;
const beatsOf = (scene: string) => scene === 'free-layout' ? [0.17, 0.83, 1] : [0.5, 1];
const stops = HUB_SCENES.flatMap((scene) => [0, ...beatsOf(scene)].map((progress) => ({ scene, progress })));

const stage = (page: Page) => page.locator('[data-slot="covered-frame-document"]');
const cover = (page: Page) => page.locator('[data-slot="covered-frame-cover"]');

/** 장면의 preview.json(장면 목록이 그리는 props) */
const previewOf = async (scene: string): Promise<unknown> =>
	JSON.parse(await readFile(join(HUB, 'src/scenes', scene, 'preview.json'), 'utf8'));

/** 장면의 지금 version(scene.ts 에 적힌 수) */
const versionOf = async (scene: string): Promise<number> => {
	const version = /\bversion: (\d+)/.exec(await readFile(join(HUB, 'src/scenes', scene, 'scene.ts'), 'utf8'))?.[1];
	if (version === undefined) throw new Error(`${scene} 의 scene.ts 에서 version 을 찾지 못했다`);
	return Number(version);
};

/** 장면 하나를 props 만 바꿔 이어 놓은 덱을 캔버스마다 써 넣는다. 덱의 이름은 `<name>-<높이>`다. 멈춤점이 없어 구간의 차례가 정지 자리다 */
async function writePropsDecks(root: string, name: string, scene: string, list: readonly object[]): Promise<void> {
	const sceneVersion = await versionOf(scene);
	const segments = list.map((props, i) => ({ id: `${scene}-${i}`, scene, sceneVersion, seed: i + 1, props, beats: [] }));
	for (const height of CANVASES) {
		const id = `${name}-${height}`;
		const deck = { v: 1, id, title: id, canvas: { w: 1280, h: height }, theme: 'default', segments };
		await mkdir(join(root, 'decks', id), { recursive: true });
		await writeFile(join(root, 'decks', id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
	}
}

async function writeScenesDeck(root: string, height: number): Promise<string> {
	const id = `scenes-${height}`;
	const segments = await Promise.all(
		HUB_SCENES.map(async (scene, i) => ({
			id: scene,
			scene,
			sceneVersion: await versionOf(scene),
			seed: i + 1,
			props: await previewOf(scene),
			beats: beatsOf(scene).map((at) => ({ at }))
		}))
	);
	const deck = { v: 1, id, title: `장면 ${height}`, canvas: { w: 1280, h: height }, theme: 'default', segments };
	await mkdir(join(root, 'decks', id), { recursive: true });
	await writeFile(join(root, 'decks', id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
	return id;
}

// 매체 저장소에 없는 매체. 허브는 이 주소에 404 로 답한다
const MISSING_MEDIA = `media:${'0'.repeat(64)}`;

/** 읽지 못하는 매체를 둔 덱의 정의: 덱 이름, 장면, 저장소에 없는 매체를 넣은 칸 */
const UNREAD = [
	{ id: 'unread-image', scene: 'two-column', missing: { image: MISSING_MEDIA } },
	{ id: 'unread-full-image', scene: 'full-image', missing: { image: MISSING_MEDIA } },
	{ id: 'unread-pictures', scene: 'image-grid', missing: { pictures: [{ kind: 'image', src: MISSING_MEDIA, caption: '설명' }] } },
	{ id: 'unread-clip', scene: 'pan-board', missing: { clip: MISSING_MEDIA } }
] as const;

/** 장면 하나를 preview.json 의 props 로 두되, 매체 칸만 저장소에 없는 매체로 바꾼 덱을 써 넣는다 */
async function writeUnreadDeck(root: string, { id, scene, missing }: (typeof UNREAD)[number]): Promise<void> {
	const preview = await previewOf(scene);
	if (typeof preview !== 'object' || preview === null) throw new Error(`${scene} 의 preview.json 이 객체가 아니다`);
	const props = { ...preview, ...missing };
	const deck = { v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [{ id: scene, scene, sceneVersion: await versionOf(scene), seed: 1, props, beats: [] }] };
	await mkdir(join(root, 'decks', id), { recursive: true });
	await writeFile(join(root, 'decks', id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
}

/** 두 단에 넣을 그림의 크기. 정사각과 세로로 긴 그림은 단의 너비를 채우면 화면을 넘고, 가로로 긴 그림은 넘지 않는다 */
const COLUMN_PICTURES = [
	{ id: 'square', width: 900, height: 900 },
	{ id: 'tall', width: 400, height: 1200 },
	{ id: 'wide', width: 1200, height: 500 }
] as const;

/** 그림 여러 장에 함께 둘 그림들 */
const PICTURE_SETS = [
	['square'],
	['square', 'wide'],
	['tall', 'square', 'wide'],
	['wide', 'wide', 'wide'],
	['square', 'square', 'square', 'square'],
	['wide', 'wide', 'wide', 'wide']
] as const satisfies readonly (readonly (typeof COLUMN_PICTURES)[number]['id'][])[];

/**
 * 단색 그림을 매체 저장소에 넣고, 저마다 두 단 장면에 둔 덱과 큰 그림 장면에 자르지 않고 둔 덱, 여럿을 그림 여러 장 장면에 둔 덱을
 * 캔버스마다 써 넣는다
 */
async function writeColumnDecks(root: string): Promise<void> {
	const refs = new Map<string, string>();
	const columns = await Promise.all(COLUMN_PICTURES.map(async ({ id, width, height }) => {
		const bytes = await sharp({ create: { width, height, channels: 3, background: '#0072b2' } }).png().toBuffer();
		const sha = createHash('sha256').update(bytes).digest('hex');
		for (const [folder, name, data] of [
			['objects', sha, bytes],
			['meta', `${sha}.json`, JSON.stringify({ sha256: sha, size: bytes.length, type: 'image/png', source: '시험에서 만든 그림' })]
		] as const) {
			const dir = join(root, 'media', folder, sha.slice(0, 2));
			await mkdir(dir, { recursive: true });
			await writeFile(join(dir, name), data);
		}
		refs.set(id, `media:${sha}`);
		return { title: '그림의 비율', points: ['요점'], image: `media:${sha}`, caption: '그림 아래의 설명' };
	}));
	await writePropsDecks(root, 'columns', 'two-column', columns);
	const caption = '그림 아래의 설명';
	const sets = PICTURE_SETS.map((ids) => ({ title: '그림의 비율', pictures: ids.map((id) => ({ kind: 'image', src: refs.get(id), caption })) }));
	await writePropsDecks(root, 'pictures', 'image-grid', sets);
	const whole = [
		...COLUMN_PICTURES.map(({ id }) => ({ id, sceneVersion: 3, props: { image: refs.get(id), caption, fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 } })),
		// 그림 맞춤이 없던 때 만든 구간
		{ id: 'first-version', sceneVersion: 1, props: { image: refs.get('square'), caption } },
		{ id: 'no-caption', sceneVersion: 3, props: { image: refs.get('tall'), caption: '', fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 } },
		// 편집기에서 그림의 폭을 바꾼 구간
		...[caption, ''].map((words, i) => ({ id: `resized-${i}`, sceneVersion: 3, props: { image: refs.get('square'), caption: words, fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 }, adjust: [{ at: '/image', width: 200 }] }))
	].map((segment) => ({ ...segment, scene: 'full-image', seed: 1, beats: [] }));
	for (const height of CANVASES) {
		const id = `whole-${height}`;
		const deck = { v: 1, id, title: id, canvas: { w: 1280, h: height }, theme: 'default', segments: whole };
		await mkdir(join(root, 'decks', id), { recursive: true });
		await writeFile(join(root, 'decks', id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
	}
}

/** 제목 자리를 가진 장면. 한 구간에는 나눈 제목을, 다음 구간에는 나누지 않은 긴 제목을 둔다 */
const TITLED = ['title', 'section', 'two-column', 'chart', 'comparison', 'timeline', 'pan-board'] as const;
const SPLIT_TITLE = ['규칙은 짧고', '따라가 본 결과는 길다'];
const LONG_TITLE = '건물 에너지 예측을 위한 연합 전이학습 기반 개인정보 보호 프레임워크의 설계와 검증';

async function writeTitlesDecks(root: string): Promise<void> {
	const segments = (await Promise.all(TITLED.map(async (scene) => {
		const [preview, sceneVersion] = await Promise.all([previewOf(scene), versionOf(scene)]);
		return [SPLIT_TITLE.join('\n'), LONG_TITLE].map((title, i) => ({
			id: `${scene}-${i === 0 ? 'split' : 'long'}`, scene, sceneVersion, seed: 1, props: { ...(preview as object), title }, beats: []
		}));
	}))).flat();
	for (const height of CANVASES) {
		const id = `titles-${height}`;
		const deck = { v: 1, id, title: id, canvas: { w: 1280, h: height }, theme: 'default', segments };
		await mkdir(join(root, 'decks', id), { recursive: true });
		await writeFile(join(root, 'decks', id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
	}
}

/** 차트 값만 바꾼 테마의 값. 기본 테마의 값과 모두 다르다 */
const CHART_THEME = {
	'--chart-axis-color': '#dc2626',
	'--chart-axis-width': '3px',
	'--chart-grid-color': '#16a34a',
	'--chart-grid-width': '2px',
	'--chart-series-1': '#111111',
	'--chart-series-2': '#c026d3',
	'--chart-tick-font-size': '20px',
	'--chart-tick-color': '#1d4ed8',
	'--chart-label-font-size': '24px',
	'--chart-label-color': '#065f46'
} as const;

/**
 * 기본 테마를 본떠 차트 값만 CHART_THEME 으로 바꾼 테마(chart-alt)와, 그 테마로 차트의 두 꼴(막대, 선)을 그리는 덱(chart-alt)을 써
 * 넣는다. 글꼴 파일은 옮기지 않으므로 글꼴은 이름 없는 sans-serif 로 둔다
 */
async function writeChartTheme(root: string): Promise<void> {
	const base = await readFile(join(HUB, 'src/themes/default/theme.css'), 'utf8');
	let css = base
		.replace(/@font-face\s*\{[^}]*\}\s*/g, '')
		.replaceAll('[data-theme="default"]', '[data-theme="chart-alt"]')
		.replaceAll('default__pretendard, ', '');
	for (const [name, value] of Object.entries(CHART_THEME)) {
		const swapped = css.replace(new RegExp(`(\\n\\t${name}: )[^;]+;`), `$1${value};`);
		if (swapped === css) throw new Error(`기본 테마에서 ${name} 를 찾지 못했다`);
		css = swapped;
	}
	await mkdir(join(root, 'themes', 'chart-alt'), { recursive: true });
	await writeFile(join(root, 'themes', 'chart-alt', 'theme.css'), css);
	const props = await previewOf('chart');
	if (typeof props !== 'object' || props === null) throw new Error('chart 의 preview.json 이 객체가 아니다');
	const sceneVersion = await versionOf('chart');
	const segments = (['bar', 'line'] as const).map((form, i) => ({
		id: form,
		scene: 'chart',
		sceneVersion,
		seed: i + 1,
		props: { ...props, form },
		beats: []
	}));
	for (const [id, theme] of [
		['chart-default', 'default'],
		['chart-alt', 'chart-alt']
	] as const) {
		const deck = { v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme, segments };
		await mkdir(join(root, 'decks', id), { recursive: true });
		await writeFile(join(root, 'decks', id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
	}
}

/** 보이는 구간의 장면 안에서 고른 요소의 자리(논리 캔버스 px) */
type Box = { left: number; top: number; right: number; bottom: number };

/**
 * 보이는 구간의 장면에서 이름마다 셀렉터에 맞는 요소를 모두 찾아 그 자리를 잰다. 테마 뿌리에서 읽은 배치 값(px)도 함께 돌려준다.
 * 자리는 무대의 배율을 되돌린 논리 캔버스 px 다
 */
async function boxesOf(
	frame: Frame,
	selectors: Record<string, string>
): Promise<{ layout: Record<string, number>; boxes: Record<string, Box[]> }> {
	return frame.evaluate((wanted) => {
		const shown = [...document.querySelectorAll('.ph-stage')].find((s) => !s.hasAttribute('inert'));
		const theme = shown?.firstElementChild;
		if (shown === undefined || !(theme instanceof HTMLElement)) throw new Error('보이는 구간이 없다');
		const stageBox = shown.getBoundingClientRect();
		const scale = stageBox.width / 1280;
		const style = getComputedStyle(theme);
		const layout: Record<string, number> = {};
		for (const name of ['margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'title-top', 'title-max-width', 'title-gap']) {
			layout[name] = Number.parseFloat(style.getPropertyValue(`--layout-${name}`));
		}
		const boxes: Record<string, { left: number; top: number; right: number; bottom: number }[]> = {};
		for (const [name, selector] of Object.entries(wanted)) {
			boxes[name] = [...theme.querySelectorAll(selector)].map((el) => {
				const r = el.getBoundingClientRect();
				return {
					left: (r.left - stageBox.left) / scale,
					top: (r.top - stageBox.top) / scale,
					right: (r.right - stageBox.left) / scale,
					bottom: (r.bottom - stageBox.top) / scale
				};
			});
		}
		return { layout, boxes };
	}, selectors);
}

/** 상자 목록의 첫 상자. 없으면 그 이름으로 던진다 */
const only = (boxes: Record<string, Box[]>, name: string): Box => {
	const box = boxes[name]?.[0];
	if (box === undefined) throw new Error(`${name} 을 찾지 못했다`);
	return box;
};

/** 보이는 구간의 장면에서 셀렉터에 맞는 첫 요소의 글을 화면에 그려진 줄마다 나눈다. 줄 끝의 빈칸은 뺀다 */
const linesOf = (frame: Frame, selector: string): Promise<string[]> =>
	frame.evaluate((selector) => {
		const shown = [...document.querySelectorAll('.ph-stage')].find((s) => !s.hasAttribute('inert'));
		const el = shown?.querySelector(selector);
		if (el === null || el === undefined) throw new Error(`${selector} 을 찾지 못했다`);
		const lines: { top: number; text: string }[] = [];
		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		while (walker.nextNode() !== null) {
			const node = walker.currentNode as Text;
			for (let i = 0; i < node.length; i++) {
				const range = document.createRange();
				range.setStart(node, i);
				range.setEnd(node, i + 1);
				const box = range.getClientRects()[0];
				if (box === undefined || box.width === 0) continue;
				const last = lines.at(-1);
				if (last !== undefined && Math.abs(last.top - box.top) < box.height / 2) last.text += node.data[i];
				else lines.push({ top: box.top, text: node.data[i] ?? '' });
			}
		}
		return lines.map((line) => line.text.trim());
	}, selector);

/** 보이는 구간의 장면에서 셀렉터에 맞는 요소마다 계산된 스타일 속성의 값 */
const stylesOf = (frame: Frame, selector: string, properties: readonly string[]): Promise<Record<string, string>[]> =>
	frame.evaluate(
		({ selector, properties }) => {
			const shown = [...document.querySelectorAll('.ph-stage')].find((s) => !s.hasAttribute('inert'));
			return [...(shown?.querySelectorAll(selector) ?? [])].map((el) => {
				const style = getComputedStyle(el);
				return Object.fromEntries(properties.map((p) => [p, style.getPropertyValue(p)]));
			});
		},
		{ selector, properties }
	);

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
	let root: string;
	let cleanup: () => Promise<void>;
	const decks = new Map<number, string>();

	test.beforeAll(async () => {
		const content = await copyExampleContent();
		cleanup = content.cleanup;
		root = content.root;
		for (const height of CANVASES) decks.set(height, await writeScenesDeck(root, height));
		for (const unread of UNREAD) await writeUnreadDeck(root, unread);
		await writeChartTheme(root);
		await writeColumnDecks(root);
		await writeTitlesDecks(root);
		hub = await startHub({ content: root, env: { HUB_TEST_PAGES: '1' } });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	test('표지는 어느 칸을 비워도 제목이 세로 가운데에, 발표자·소속·날짜가 아래 여백 위에 있다', async ({ page }) => {
		const title = '냉방 부하 예측';
		const by = { speaker: '발표자', affiliation: '소속', date: '날짜' };
		const empty = { subtitle: '', speaker: '', affiliation: '', date: '' };
		const covers = [{ subtitle: '부제', ...by }, { ...empty, ...by }, { ...empty, date: '날짜' }, empty];
		await writePropsDecks(root, 'covers', 'cover', covers.map((props) => ({ title, ...props })));
		for (const height of CANVASES) {
			for (const [at, props] of covers.entries()) {
				const { layout, boxes } = await boxesOf(await openAt(page, hub.url, `covers-${height}`, at), { heading: '.heading', by: '.by', line: 'p' });
				const where = `1280×${height} ${at} ${JSON.stringify(boxes)}`;
				const heading = only(boxes, 'heading');
				expect((heading.top + heading.bottom) / 2, where).toBeCloseTo(((layout['margin-top'] ?? 0) + height - (layout['margin-bottom'] ?? 0)) / 2, 0);
				expect(boxes['line'], where).toHaveLength(Object.values(props).filter((text) => text !== '').length);
				if (at === covers.length - 1) expect(boxes['by'], where).toEqual([]);
				else expect(only(boxes, 'by').bottom, where).toBeCloseTo(height - (layout['margin-bottom'] ?? 0), 0);
			}
		}
	});

	test('실험의 장면 화면이 기본 장면을 모두 미리보기 값으로 그린다', async ({ page }) => {
		const site = await sceneSite();
		try {
			await page.goto(`${site.url}/scenes`);
			await expect(page.getByTestId('build-error')).toHaveCount(0);
			for (const scene of HUB_SCENES) {
				const item = page.getByRole('button', { name: scene })
					.and(page.locator(`[data-testid="scene-item"][data-scene-id="${scene}"]`));
				await expect(item.locator('[data-scene-key]')).toHaveText(scene);
				await item.click();
				await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', scene);
			}
		} finally {
			await site.close();
		}
	});

	test('기본 장면이 두 캔버스에서 도착 화면과 멈춤점을 넘침 없이 그린다', async ({ page }) => {
		// 끝 자리에서 이전 키로 한 자리씩 돌아오며 자리마다 기준 화면을 잰다
		for (const height of CANVASES) {
			const deck = decks.get(height) ?? '';
			const last = stops.length - 1;
			const frame = await openAt(page, hub.url, deck, last);
			for (const [at, { scene, progress }] of [...stops.entries()].reverse()) {
				if (at < last) await press(page, 'ArrowLeft', at);
				const where = `1280×${height}, ${scene}, 진행도 ${progress}`;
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

			// 발표 문서는 매체 대신 자리 표시를 그린 뒤에 준비를 마친다. 준비가 끝난 그 순간의 화면을 잰다
			await openDocument(page, `${hub.url}/decks/${id}/present`);
			const atReady = await page.evaluate(() =>
				window.__deck.ready().then(
					() => {
						const shown = [...document.querySelectorAll('.ph-stage')].find((s) => !s.hasAttribute('inert'));
						const unread = shown?.querySelectorAll('[data-media-unread]') ?? [];
						const box = unread[0]?.getBoundingClientRect();
						return {
							failure: null,
							unread: unread.length,
							media: shown?.querySelectorAll('img, video').length ?? 0,
							drawn: box !== undefined && box.width > 0 && box.height > 0
						};
					},
					(error: unknown) => ({ failure: String(error), unread: 0, media: 0, drawn: false })
				)
			);
			expect(atReady, `${scene} 발표`).toEqual({ failure: null, unread: 1, media: 0, drawn: true });
		}
	});

	test('표는 8행 6열까지 20px 이상의 글자로 여백 안에 들고, 수의 열은 오른쪽에 맞추며, 고른 행과 열만 강조한다', async ({ page }) => {
		const columns = ['건물 용도', '건물 수', '학습 전', '학습 후', '줄어든 오차', '하루 최대 부하'];
		const row = ['사무소', '42', '18.4%', '9.7%', '8.7%p', '1,024 kW'];
		const table = { title: '용도마다 줄어든 오차', columns, rows: Array.from({ length: 8 }, () => row), focusRow: 5, focusColumn: 4, caption: '표 아래의 설명' };
		await writePropsDecks(root, 'tables', 'table', [table, { ...table, focusRow: 0, focusColumn: 0 }]);
		for (const height of CANVASES) {
			const frame = await openAt(page, hub.url, `tables-${height}`, 0);
			const { layout, boxes } = await boxesOf(frame, { table: 'table', row: 'tr', caption: 'figcaption' });
			const where = `1280×${height} ${JSON.stringify({ table: boxes['table'], caption: boxes['caption'] })}`;
			expect(boxes['row'], where).toHaveLength(9);
			expect(only(boxes, 'table').left, where).toBeGreaterThanOrEqual((layout['margin-left'] ?? 0) - 0.5);
			expect(only(boxes, 'table').right, where).toBeLessThanOrEqual(1280 - (layout['margin-right'] ?? 0) + 0.5);
			expect(only(boxes, 'caption').bottom, where).toBeLessThanOrEqual(height - (layout['margin-bottom'] ?? 0) + 0.5);
			const cells = await stylesOf(frame, 'tbody td', ['font-size', 'text-align', 'background-color', 'font-weight']);
			expect(Number.parseFloat(cells[0]?.['font-size'] ?? '')).toBeGreaterThanOrEqual(20);
			expect(cells.slice(0, 6).map((cell) => cell['text-align'])).toEqual(['start', 'end', 'end', 'end', 'end', 'end']);
			const bold = (list: Record<string, string>[]) => list.flatMap((cell, i) => (Number(cell['font-weight']) >= 600 ? [i] : []));
			// 다섯째 행의 여섯 칸과, 행마다 넷째 칸
			expect(bold(cells)).toEqual(Array.from({ length: 48 }, (_, i) => i).filter((i) => Math.floor(i / 6) === 4 || i % 6 === 3));
			expect(new Set(cells.filter((_, i) => i % 6 === 3).map((cell) => cell['background-color'])).size).toBe(1);
			expect(cells[3]?.['background-color']).not.toBe(cells[0]?.['background-color']);
			expect(bold(await stylesOf(await openAt(page, hub.url, `tables-${height}`, 1), 'tbody td', ['font-weight']))).toEqual([]);
		}
	});

	test('두 단의 그림은 비율을 지키며 설명과 함께 아래 여백 위에 들고, 넘치지 않는 그림은 단의 너비를 채운다', async ({ page }) => {
		for (const height of CANVASES) {
			for (const [at, picture] of COLUMN_PICTURES.entries()) {
				const frame = await openAt(page, hub.url, `columns-${height}`, at);
				const { layout, boxes } = await boxesOf(frame, { column: '[data-column]:last-child', image: 'img', caption: 'figcaption' });
				const where = `1280×${height} ${picture.id} ${JSON.stringify(boxes)}`;
				const image = only(boxes, 'image');
				const caption = only(boxes, 'caption');
				// 테두리는 그림 바깥에 1px 씩 둘린다
				const drawn = { width: image.right - image.left - 2, height: image.bottom - image.top - 2 };
				expect(drawn.width / drawn.height / (picture.width / picture.height), where).toBeCloseTo(1, 2);
				expect(caption.top, where).toBeGreaterThan(image.bottom);
				expect(caption.bottom, where).toBeLessThanOrEqual(height - (layout['margin-bottom'] ?? 0) + 0.5);
				const column = only(boxes, 'column');
				// 그림은 들어가는 만큼 크다. 단의 너비를 채우거나, 설명이 아래 여백까지 내려온다
				const [aside, below] = [column.right - column.left - drawn.width, height - (layout['margin-bottom'] ?? 0) - caption.bottom].map(Math.abs);
				if (picture.id === 'wide') expect(aside, where).toBeLessThan(0.5);
				else if (picture.id === 'tall') expect(below, where).toBeLessThan(0.5);
				else expect(Math.min(aside, below), where).toBeLessThan(0.5);
			}
		}
	});

	test('큰 그림의 전체 보이기는 그림을 자르지 않고 설명과 함께 여백 안에 놓으며, 그림 맞춤이 없던 구간은 그대로 채운다', async ({ page }) => {
		for (const height of CANVASES) {
			for (const [at, picture] of COLUMN_PICTURES.entries()) {
				const { layout, boxes } = await boxesOf(await openAt(page, hub.url, `whole-${height}`, at), { image: 'img', caption: 'figcaption' });
				const where = `1280×${height} ${picture.id} ${JSON.stringify(boxes)}`;
				const image = only(boxes, 'image');
				const caption = only(boxes, 'caption');
				// 그림 둘레에는 1px 테두리가 있다
				expect((image.right - image.left - 2) / (image.bottom - image.top - 2) / (picture.width / picture.height), where).toBeCloseTo(1, 2);
				expect(image.top, where).toBeGreaterThanOrEqual((layout['margin-top'] ?? 0) - 0.5);
				expect(image.left, where).toBeGreaterThanOrEqual((layout['margin-left'] ?? 0) - 0.5);
				expect(image.right, where).toBeLessThanOrEqual(1280 - (layout['margin-right'] ?? 0) + 0.5);
				expect(caption.top, where).toBeGreaterThan(image.bottom);
				expect(caption.left, where).toBeCloseTo(image.left, 0);
				expect(caption.bottom, where).toBeLessThanOrEqual(height - (layout['margin-bottom'] ?? 0) + 0.5);
				expect((caption.left + caption.right) / 2, where).toBeCloseTo(640, 0);
			}
			const { boxes } = await boxesOf(await openAt(page, hub.url, `whole-${height}`, COLUMN_PICTURES.length), { image: 'img' });
			expect(only(boxes, 'image'), JSON.stringify(boxes)).toMatchObject({ left: 0, top: 0, right: 1280 });
			// 설명이 없는 좁은 그림도 가운데에 온다
			const bare = only((await boxesOf(await openAt(page, hub.url, `whole-${height}`, COLUMN_PICTURES.length + 1), { image: 'img' })).boxes, 'image');
			expect((bare.left + bare.right) / 2, JSON.stringify(bare)).toBeCloseTo(640, 0);
			// 그림의 폭을 바꾸면 설명이 그림 바로 아래로 따라오고, 설명이 없으면 그림이 가운데에 남는다
			const resizedAt = (i: number) => openAt(page, hub.url, `whole-${height}`, COLUMN_PICTURES.length + 2 + i);
			const { boxes: resized } = await boxesOf(await resizedAt(0), { image: 'img', caption: 'figcaption' });
			const [image, below] = [only(resized, 'image'), only(resized, 'caption')];
			expect(image.right - image.left, JSON.stringify(resized)).toBeCloseTo(200, 0);
			expect(below.top - image.bottom, JSON.stringify(resized)).toBeGreaterThan(0);
			expect(below.top - image.bottom, JSON.stringify(resized)).toBeLessThanOrEqual(24);
			expect((image.top + below.bottom) / 2, JSON.stringify(resized)).toBeCloseTo(height / 2, 0);
			const alone = only((await boxesOf(await resizedAt(1), { image: 'img' })).boxes, 'image');
			expect((alone.left + alone.right) / 2, JSON.stringify(alone)).toBeCloseTo(640, 0);
		}
	});

	test('그림 여러 장은 두 장에서 네 장까지 비율을 지키며 저마다 표시와 설명을 달고 여백 안에 든다', async ({ page }) => {
		for (const height of CANVASES) {
			for (const [at, ids] of PICTURE_SETS.entries()) {
				const frame = await openAt(page, hub.url, `pictures-${height}`, at);
				const { layout, boxes } = await boxesOf(frame, { heading: 'h2', image: 'img', caption: 'figcaption' });
				const where = `1280×${height} ${ids.join()} ${JSON.stringify(boxes)}`;
				const [images, captions] = [boxes['image'] ?? [], boxes['caption'] ?? []];
				expect(images, where).toHaveLength(ids.length);
				for (const [i, id] of ids.entries()) {
					const picture = COLUMN_PICTURES.find((candidate) => candidate.id === id);
					const [image, caption] = [images[i], captions[i]];
					if (picture === undefined || image === undefined || caption === undefined) throw new Error(where);
					// 그림 둘레에는 1px 테두리가 있다
					expect((image.right - image.left - 2) / (image.bottom - image.top - 2) / (picture.width / picture.height), where).toBeCloseTo(1, 1);
					expect(image.top, where).toBeGreaterThan(only(boxes, 'heading').bottom);
					expect(image.left, where).toBeGreaterThanOrEqual((layout['margin-left'] ?? 0) - 0.5);
					expect(image.right, where).toBeLessThanOrEqual(1280 - (layout['margin-right'] ?? 0) + 0.5);
					// 설명은 제 그림 바로 아래 가운데에 있고, 다음 줄의 그림이나 여백을 넘지 않는다
					expect(Math.abs(caption.top - image.bottom), where).toBeLessThanOrEqual(1);
					expect((caption.left + caption.right) / 2, where).toBeCloseTo((image.left + image.right) / 2, 0);
					expect(caption.bottom, where).toBeLessThanOrEqual(height - (layout['margin-bottom'] ?? 0) + 0.5);
					for (const other of images) if (other.top > image.bottom) expect(caption.bottom, where).toBeLessThanOrEqual(other.top);
				}
				// 줄기가 둘이면 편집기가 두 단으로 읽어, 그림의 높이가 따라오지 않는 단 비율을 권한다
				const [grid] = await stylesOf(frame, '.pictures', ['grid-template-columns']);
				expect(grid?.['grid-template-columns']?.split(' ').length, where).toBeGreaterThan(2);
				const marks = await frame.locator('.ph-stage:not([inert]) .mark').allTextContents();
				expect(marks, where).toEqual(ids.length === 1 ? [] : ['(a)', '(b)', '(c)', '(d)'].slice(0, ids.length));
			}
		}
	});

	test('제목 자리는 제목에 적은 줄에서 나뉘고, 나누지 않은 긴 제목은 낱말 사이에서만 줄이 바뀐다', async ({ page }) => {
		for (const height of CANVASES) {
			for (const [i, scene] of TITLED.entries()) {
				const heading = scene === 'title' ? 'h1' : 'h2';
				expect(await linesOf(await openAt(page, hub.url, `titles-${height}`, i * 2), heading), `1280×${height} ${scene}`).toEqual(SPLIT_TITLE);
				const lines = await linesOf(await openAt(page, hub.url, `titles-${height}`, i * 2 + 1), heading);
				expect(lines.length, `1280×${height} ${scene}`).toBeGreaterThan(1);
				expect(lines.join(' '), `1280×${height} ${scene}`).toBe(LONG_TITLE);
			}
		}
	});

	test('새 낱장 넷이 두 캔버스에서 테마의 배치 값 자리에 놓인다', async ({ page }) => {
		/** 장면의 끝 정지 자리(진행도 1) */
		const lastStopOf = (scene: string): number => stops.findLastIndex((stop) => stop.scene === scene);
		for (const height of CANVASES) {
			const deck = decks.get(height) ?? '';
			const bottom = (layout: Record<string, number>): number => height - (layout['margin-bottom'] ?? 0);

			// 큰 숫자: 숫자와 설명이 왼쪽 여백에서 시작하고, 묶음이 바깥 여백 안의 세로 가운데에 선다
			let frame = await openAt(page, hub.url, deck, lastStopOf('big-number'));
			let { layout, boxes } = await boxesOf(frame, { figure: '.figure', description: '.description' });
			let where = `1280×${height} big-number ${JSON.stringify(boxes)}`;
			const figure = only(boxes, 'figure');
			const description = only(boxes, 'description');
			expect(figure.left, where).toBeCloseTo(layout['margin-left'] ?? 0, 0);
			expect(description.left, where).toBeCloseTo(layout['margin-left'] ?? 0, 0);
			expect(description.right - description.left, where).toBeLessThanOrEqual((layout['title-max-width'] ?? 0) + 0.5);
			expect((figure.top + description.bottom) / 2, where).toBeCloseTo(((layout['margin-top'] ?? 0) + bottom(layout)) / 2, 0);

			// 간지: 번호가 제목 자리의 위에, 제목 묶음이 아래 여백 위에 붙는다
			frame = await openAt(page, hub.url, deck, lastStopOf('section'));
			({ layout, boxes } = await boxesOf(frame, { index: '.index', heading: '.heading', title: 'h2' }));
			where = `1280×${height} section ${JSON.stringify(boxes)}`;
			expect(only(boxes, 'index').top, where).toBeCloseTo(layout['title-top'] ?? 0, 0);
			expect(only(boxes, 'index').left, where).toBeCloseTo(layout['margin-left'] ?? 0, 0);
			expect(only(boxes, 'heading').bottom, where).toBeCloseTo(bottom(layout), 0);
			expect(only(boxes, 'title').left, where).toBeCloseTo(layout['margin-left'] ?? 0, 0);
			expect(only(boxes, 'title').right - only(boxes, 'title').left, where).toBeLessThanOrEqual((layout['title-max-width'] ?? 0) + 0.5);

			// 큰 그림: 그림이 위와 양옆 끝까지 채우고, 설명은 아래 여백 위에서 왼쪽 여백에 맞춘다
			frame = await openAt(page, hub.url, deck, lastStopOf('full-image'));
			({ layout, boxes } = await boxesOf(frame, { image: 'img', caption: 'figcaption' }));
			where = `1280×${height} full-image ${JSON.stringify(boxes)}`;
			expect(only(boxes, 'image'), where).toMatchObject({ left: 0, top: 0, right: 1280 });
			expect(only(boxes, 'caption').bottom, where).toBeCloseTo(bottom(layout), 0);
			expect(only(boxes, 'caption').top, where).toBeGreaterThan(only(boxes, 'image').bottom);
			const [captionStyle] = await stylesOf(frame, 'figcaption', ['padding-left']);
			expect(Number.parseFloat(captionStyle?.['padding-left'] ?? ''), where).toBe(layout['margin-left']);

			// 차트: 제목 자리 아래에 범례와 그림이 바깥 여백 안을 채운다. 눈금 글은 그 눈금선 높이에, 범주 글은 그 막대 묶음 가운데에 선다
			frame = await openAt(page, hub.url, deck, lastStopOf('chart'));
			({ layout, boxes } = await boxesOf(frame, {
				title: 'h2',
				legend: '.legend',
				plot: '.plot',
				ticks: '.tick',
				grid: '.grid',
				categories: '.category',
				bars: '.bar'
			}));
			where = `1280×${height} chart ${JSON.stringify(boxes)}`;
			expect(only(boxes, 'title').left, where).toBeCloseTo(layout['margin-left'] ?? 0, 0);
			expect(only(boxes, 'title').top, where).toBeCloseTo(layout['title-top'] ?? 0, 0);
			expect(only(boxes, 'legend').top, where).toBeCloseTo(only(boxes, 'title').bottom + (layout['title-gap'] ?? 0), 0);
			expect(only(boxes, 'legend').bottom, where).toBeLessThan(only(boxes, 'plot').top);
			expect(only(boxes, 'plot').right, where).toBeCloseTo(1280 - (layout['margin-right'] ?? 0), 0);
			const ticks = boxes.ticks ?? [];
			const grid = boxes.grid ?? [];
			const categories = boxes.categories ?? [];
			const bars = boxes.bars ?? [];
			expect(ticks.length, where).toBeGreaterThanOrEqual(2);
			expect(grid, where).toHaveLength(ticks.length);
			for (const [i, tick] of ticks.entries()) {
				expect(tick.left, where).toBeGreaterThanOrEqual((layout['margin-left'] ?? 0) - 0.5);
				const line = grid[i];
				expect((tick.top + tick.bottom) / 2, where).toBeCloseTo(((line?.top ?? 0) + (line?.bottom ?? 0)) / 2, 0);
			}
			// 미리보기는 범주 넷, 계열 둘이다
			expect(categories, where).toHaveLength(4);
			expect(bars, where).toHaveLength(8);
			for (const [i, category] of categories.entries()) {
				const first = bars[i];
				const second = bars[categories.length + i];
				expect((category.left + category.right) / 2, where).toBeCloseTo(((first?.left ?? 0) + (second?.right ?? 0)) / 2, 0);
				expect(category.bottom, where).toBeCloseTo(bottom(layout), 0);
			}
		}
	});

	test('차트의 값, 축 이름, 강조할 계열은 채웠을 때만 그려지고, 값은 서로 겹치지 않으며 여백 안에 든다', async ({ page }) => {
		const plain = await previewOf('chart') as { categories: string[]; series: string[]; values: number[][] };
		const months = Array.from({ length: 12 }, (_, i) => `${i + 1}월`);
		// 여섯 계열이 서로 엇갈린다. 모두 적으면 겹친다
		const crossed = Array.from({ length: 6 }, (_, j) => months.map((_, i) => Math.round(400 + 90 * j + 250 * Math.sin((i + j) / 2)) / 10));
		const named = { showValues: true, focus: 2, xName: '규칙', yName: '켜진 칸', unit: '%' };
		const charts = [
			plain,
			{ ...plain, ...named },
			{ ...plain, form: 'line', categories: months, series: ['가', '나', '다', '라', '마', '바'], values: crossed, ...named },
			{ ...plain, series: [], values: [[-12.5, 8.4, -3.1, 21]], showValues: true },
			// 골 하나가 축의 아래 끝에 닿는다
			{ ...plain, form: 'line', series: [], values: [[40, 20, 60, 35]], showValues: true }
		];
		await writePropsDecks(root, 'charts', 'chart', charts);
		for (const height of CANVASES) {
			// 새 칸이 모두 비어 있으면 값도 축 이름도 없고, 어느 계열도 옅지 않다
			const empty = await openAt(page, hub.url, `charts-${height}`, 0);
			expect((await boxesOf(empty, { extra: '.value, .axis-name, .faded, .focused' })).boxes['extra']).toEqual([]);

			for (const at of [1, 2, 3, 4]) {
				const frame = await openAt(page, hub.url, `charts-${height}`, at);
				const { layout, boxes } = await boxesOf(frame, { value: '.value', name: '.axis-name', category: '.category' });
				const where = `1280×${height} ${at}`;
				// 거드는 글은 강조한 계열의 이름까지 굵지 않다. 굵은 글은 강조한 계열의 값뿐이다
				const helpers = await stylesOf(frame, '.legend li, .tick, .category, .axis-name, .value:not(.focused)', ['font-weight']);
				expect(helpers.every((style) => Number(style['font-weight']) <= 400), where).toBe(true);
				if (at === 1 || at === 2) {
					const [axis] = await stylesOf(frame, '.axis-name', ['color']);
					expect(await stylesOf(frame, '.legend .focused', ['color', 'font-weight']), where).toEqual([{ color: axis?.['color'], 'font-weight': '400' }]);
					expect((await stylesOf(frame, '.value.focused', ['font-weight'])).every((style) => style['font-weight'] === '600'), where).toBe(true);
				}
				const values = boxes['value'] ?? [];
				for (const [i, box] of values.entries()) {
					expect(box.left, where).toBeGreaterThanOrEqual((layout['margin-left'] ?? 0) - 0.5);
					expect(box.right, where).toBeLessThanOrEqual(1280 - (layout['margin-right'] ?? 0) + 0.5);
					for (const other of values.slice(i + 1)) {
						// 글자 상자의 위아래에는 빈칸이 있어 4px 까지는 닿아도 글자가 겹치지 않는다
						const apart = other.left >= box.right || box.left >= other.right || other.top >= box.bottom - 4 || box.top >= other.bottom - 4;
						expect(apart, `${where} ${JSON.stringify([box, other])}`).toBe(true);
					}
				}
				// 값은 범주 글과 겹치지 않는다. 두 글자 상자 모두 위아래에 빈칸이 있다
				const top = Math.min(...(boxes['category'] ?? []).map((box) => box.top));
				for (const box of values) expect(box.bottom, `${where} ${JSON.stringify([box, top])}`).toBeLessThanOrEqual(top + 4);
				for (const box of boxes['name'] ?? []) expect(box.bottom, where).toBeLessThanOrEqual(height - (layout['margin-bottom'] ?? 0) + 0.5);
			}

			const frame = await openAt(page, hub.url, `charts-${height}`, 1);
			const shown = frame.locator('.ph-stage:not([inert])');
			expect(await shown.locator('.value').allTextContents()).toEqual(expect.arrayContaining(['50.0', '49.8', '56.4', '36.9', '26.1', '6.1', '14.6', '0.4']));
			expect(await shown.locator('.axis-name').allTextContents()).toEqual(['켜진 칸 (%)', '규칙']);
			expect(await shown.locator('.axis-name').evaluateAll((names) => names.map((name) => name.getAttribute('data-object-from')))).toEqual(['/yName', '/xName']);
			expect((await stylesOf(frame, '.bar', ['opacity'])).map(({ opacity }) => opacity)).toEqual(['0.3', '0.3', '0.3', '0.3', '1', '1', '1', '1']);
			// 음수 막대의 값은 막대 아래에 놓인다
			const below = await openAt(page, hub.url, `charts-${height}`, 3);
			expect(await below.locator('.ph-stage:not([inert]) .value.below').allTextContents()).toEqual(['-12.5', '-3.1']);
			const valley = await openAt(page, hub.url, `charts-${height}`, 4);
			expect(await valley.locator('.ph-stage:not([inert]) .value.below').allTextContents()).toEqual(['20', '35']);
		}
	});

	test('차트의 세로축 이름은 눈금 옆에 서고, 그림보다 길거나 사람이 고르면 축 위에 눕는다', async ({ page }) => {
		const plain = await previewOf('chart') as object;
		const long = { yName: '난방과 냉방을 더한 연간 단위 면적당 1차 에너지 소요량', unit: 'kWh/m²·년' };
		await writePropsDecks(root, 'names', 'chart', [
			{ ...plain, yName: '켜진 칸', unit: '%' },
			{ ...plain, yName: '켜진 칸', unit: '%', yNamePlace: 'above' },
			{ ...plain, ...long },
			{ ...plain, ...long, yNamePlace: 'beside' },
			// 두 줄 제목과 값 때문에 그림이 낮고, 끊을 빈칸이 없는 이름을 세웠다
			{ ...plain, title: '앞줄\n뒷줄', yName: '난방과냉방을더한연간단위면적당일차에너지소요량합계', unit: '', yNamePlace: 'beside', xName: '규칙', showValues: true },
			{ ...plain, title: '앞줄\n뒷줄', yName: '난방과냉방을더한연간단위면적당일차에너지소요량합계', unit: '', yNamePlace: 'auto', xName: '규칙', showValues: true },
			// 누워도 한 줄에 들지 않고 끊을 빈칸이 없는 이름
			{ ...plain, yName: '가'.repeat(100), unit: '' }
		]);
		for (const height of CANVASES) {
			const at = async (segment: number) => {
				const frame = await openAt(page, hub.url, `names-${height}`, segment);
				const { layout, boxes } = await boxesOf(frame, { name: '.axis-name:not(.across)', plot: '.plot', ticks: '.tick' });
				const name = only(boxes, 'name');
				// 글자가 이름의 상자를 넘치지 않는다
				const spill = await frame.locator('.ph-stage:not([inert]) .axis-name:not(.across)').evaluate((element) => {
					const box = element.getBoundingClientRect();
					const range = document.createRange();
					range.selectNodeContents(element);
					const ink = range.getBoundingClientRect();
					return Math.max(box.top - ink.top, ink.bottom - box.bottom, box.left - ink.left, ink.right - box.right);
				});
				expect(spill, `1280×${height} ${segment}`).toBeLessThanOrEqual(1);
				expect(name.left, `1280×${height} ${segment}`).toBeCloseTo(layout['margin-left'] ?? 0, 0);
				return { name, plot: only(boxes, 'plot'), ticks: boxes['ticks'] ?? [], where: `1280×${height} ${segment} ${JSON.stringify(boxes)}` };
			};
			// 선 이름은 눈금 글의 왼쪽에서 그림의 가운데 높이에 놓이고, 그림의 위아래를 넘지 않는다
			for (const segment of [0, 3, 4]) {
				const { name, plot, ticks, where } = await at(segment);
				expect(name.bottom - name.top, where).toBeGreaterThan(name.right - name.left);
				expect((name.top + name.bottom) / 2, where).toBeCloseTo((plot.top + plot.bottom) / 2, 0);
				expect(name.top, where).toBeGreaterThanOrEqual(plot.top - 0.5);
				expect(name.bottom, where).toBeLessThanOrEqual(plot.bottom + 0.5);
				expect(name.right, where).toBeLessThan(Math.min(...ticks.map((tick) => tick.left)));
			}
			// 누운 이름은 그림과 눈금 글의 위에 놓인다
			for (const segment of [1, 2, 5, 6]) {
				const { name, ticks, where } = await at(segment);
				expect(name.right - name.left, where).toBeGreaterThan(name.bottom - name.top);
				expect(name.bottom, where).toBeLessThanOrEqual(Math.min(...ticks.map((tick) => tick.top)) + 0.5);
			}
		}
	});

	test('차트의 범례는 고른 자리에 놓이고, 이름이 많거나 길어도 제목을 덮지 않는다. 이름이 없으면 그림이 그 자리까지 채운다', async ({ page }) => {
		const plain = await previewOf('chart') as object;
		const many = Array.from({ length: 18 }, (_, i) => `계열 ${i + 1}`);
		const wordy = Array.from({ length: 9 }, (_, i) => `두 줄을 넘기도록 길게 적은 ${i + 1}번째 계열의 이름과 그 설명`);
		const drawn = (series: readonly string[], more: object = {}) => ({
			...plain, form: 'line', series, values: (series.length > 0 ? series : ['']).map((_, i) => [i, i + 1, i + 2, i + 3]), legendPlace: 'right', ...more
		});
		const named = { yName: '켜진 칸', unit: '%', yNamePlace: 'above' };
		await writePropsDecks(root, 'legends', 'chart', [
			drawn(many), drawn(wordy), drawn([]),
			// 세로축 이름을 그림 위에 눕혀도 범례는 고른 자리에 있다
			drawn(['가', '나'], named), drawn(['가', '나'], { ...named, legendPlace: 'top' }),
			// 두 계열의 값은 범례가 한 줄이면 함께 들고, 여러 줄이면 겹칠 만큼 떨어져 있다
			drawn([...wordy, ...wordy], { legendPlace: 'top', showValues: true, values: [...wordy, ...wordy].map((_, i) => i === 0 ? [0, 7, 7, 10] : i === 1 ? [0, 5, 5, 8] : []) })
		]);
		for (const height of CANVASES) {
			for (const [segment, place] of [[3, 'right'], [4, 'top']] as const) {
				const { layout, boxes } = await boxesOf(await openAt(page, hub.url, `legends-${height}`, segment), { title: 'h2', legend: '.legend', plot: '.plot', name: '.axis-name' });
				const [legend, plot, name] = [only(boxes, 'legend'), only(boxes, 'plot'), only(boxes, 'name')];
				const where = `1280×${height} ${place} ${JSON.stringify(boxes)}`;
				expect(name.bottom, where).toBeLessThan(plot.top);
				if (place === 'top') {
					expect(legend.top, where).toBeCloseTo(only(boxes, 'title').bottom + (layout['title-gap'] ?? 0), 0);
					expect(legend.bottom, where).toBeLessThan(name.top);
					expect(plot.right, where).toBeCloseTo(1280 - (layout['margin-right'] ?? 0), 0);
				} else {
					expect(legend.left, where).toBeGreaterThan(plot.right);
					expect(legend.right, where).toBeCloseTo(1280 - (layout['margin-right'] ?? 0), 0);
				}
			}
			// 위에 놓은 긴 이름은 줄을 바꾸고, 그림은 그만큼 낮아져 슬라이드 안에 남는다
			{
				const { layout, boxes } = await boxesOf(await openAt(page, hub.url, `legends-${height}`, 5), { legend: '.legend', first: '.legend li:first-child', plot: '.plot', values: '.value' });
				const [legend, first, plot] = [only(boxes, 'legend'), only(boxes, 'first'), only(boxes, 'plot')];
				const where = `1280×${height} ${JSON.stringify(boxes)}`;
				expect(legend.bottom - legend.top, where).toBeGreaterThan(3 * (first.bottom - first.top));
				expect(legend.right, where).toBeLessThanOrEqual(1280 - (layout['margin-right'] ?? 0) + 0.5);
				expect(legend.bottom, where).toBeLessThan(plot.top);
				expect(plot.bottom - plot.top, where).toBeGreaterThan(0);
				expect(plot.bottom, where).toBeLessThan(height - (layout['margin-bottom'] ?? 0));
				// 낮아진 그림에서도 값 글끼리 겹치지 않는다
				const values = boxes['values'] ?? [];
				for (const [i, a] of values.entries()) {
					for (const b of values.slice(i + 1)) expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, where).toBe(true);
				}
			}
			for (const segment of [0, 1, 2]) {
				const frame = await openAt(page, hub.url, `legends-${height}`, segment);
				const { layout, boxes } = await boxesOf(frame, { title: 'h2', legend: '.legend', plot: '.plot' });
				const where = `1280×${height} ${segment} ${JSON.stringify(boxes)}`;
				const right = 1280 - (layout['margin-right'] ?? 0);
				if (segment === 2) {
					expect(boxes['legend'] ?? [], where).toEqual([]);
					expect(only(boxes, 'plot').right, where).toBeCloseTo(right, 0);
					continue;
				}
				expect(only(boxes, 'legend').top, where).toBeGreaterThanOrEqual(only(boxes, 'title').bottom + (layout['title-gap'] ?? 0) - 0.5);
				expect(only(boxes, 'legend').right, where).toBeCloseTo(right, 0);
			}
		}
	});

	test('차트에서 고친 단의 비율은 세로축 이름의 방향과 버전 2 구간에 관계없이 눈금과 그림을 나눈다', async ({ page }) => {
		// 값이 undefined 인 칸은 deck.json 에 적히지 않는다
		const second = { ...(await previewOf('chart') as object), yName: '켜진 칸', unit: '%', yNamePlace: undefined, legendPlace: undefined };
		const cols = { tag: 'div', of: 1, cols: [20, 80] };
		const segments = [
			// 세로축 이름의 방향이 없던 때 만든 구간. 이름이 그림 위에 있어 그림은 셋째 자식이다
			{ id: 'second-version', sceneVersion: 2, props: second, adjust: [{ at: '1/2/3', ...cols }] },
			{ id: 'beside', sceneVersion: 4, props: { ...second, yNamePlace: 'beside', legendPlace: 'top' }, adjust: [{ at: '1/2/2', ...cols }] }
		].map((segment) => ({ ...segment, scene: 'chart', seed: 1, beats: [] }));
		const deck = { v: 1, id: 'name-columns', title: 'name-columns', canvas: { w: 1280, h: 720 }, theme: 'default', segments };
		await mkdir(join(root, 'decks', deck.id), { recursive: true });
		await writeFile(join(root, 'decks', deck.id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
		for (const segment of [0, 1]) {
			const { boxes } = await boxesOf(await openAt(page, hub.url, deck.id, segment), { figure: '.figure', plot: '.plot', ticks: '.tick', categories: '.category' });
			const where = `${segment} ${JSON.stringify(boxes)}`;
			const figure = only(boxes, 'figure');
			const plot = only(boxes, 'plot');
			// 두 단 사이의 간격만큼 비율에서 조금 벗어난다
			expect((plot.right - plot.left) / (figure.right - figure.left), where).toBeCloseTo(0.79, 1);
			expect(plot.right, where).toBeCloseTo(figure.right, 0);
			for (const tick of boxes['ticks'] ?? []) expect(tick.right, where).toBeLessThan(plot.left);
			for (const category of boxes['categories'] ?? []) {
				expect(category.left, where).toBeGreaterThanOrEqual(plot.left - 0.5);
				expect(category.top, where).toBeGreaterThan(plot.bottom);
			}
		}
	});

	test('차트는 축, 눈금선, 계열 색, 눈금과 범례의 글자를 테마의 차트 값에서 읽는다', async ({ page }) => {
		/** 막대(at 0)와 선(at 1)에서 읽은 차트의 모양 */
		const lookOf = async (deck: string) => {
			let frame = await openAt(page, hub.url, deck, 0);
			const bars = await stylesOf(frame, '.bar', ['fill']);
			const grid = await stylesOf(frame, '.grid', ['stroke', 'stroke-width']);
			const axis = await stylesOf(frame, '.axis', ['stroke', 'stroke-width']);
			const tick = await stylesOf(frame, '.tick', ['color', 'font-size']);
			const label = await stylesOf(frame, '.category', ['color', 'font-size', 'font-weight']);
			const legend = await stylesOf(frame, '.legend li', ['color', 'font-size', 'font-weight']);
			frame = await openAt(page, hub.url, deck, 1);
			// 선 아래의 범주는 가로축의 눈금이다
			tick.push(...await stylesOf(frame, '.category', ['color', 'font-size']));
			const segments = await stylesOf(frame, '.segment', ['stroke']);
			const points = await stylesOf(frame, '.point', ['fill']);
			return { bars, grid, axis, tick, label, legend, segments, points };
		};
		/** 계산된 스타일 목록에서 속성 하나의 서로 다른 값들 */
		const values = (list: Record<string, string>[], property: string): string[] => [...new Set(list.map((s) => s[property] ?? ''))];
		const rgb = (hex: string): string => {
			const n = Number.parseInt(hex.slice(1), 16);
			return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
		};

		const plain = await lookOf('chart-default');
		const alt = await lookOf('chart-alt');
		// 막대: 계열마다 범주 넷. 앞 넷이 첫 계열, 뒤 넷이 둘째 계열이다
		expect(values(alt.bars.slice(0, 4), 'fill')).toEqual([rgb(CHART_THEME['--chart-series-1'])]);
		expect(values(alt.bars.slice(4), 'fill')).toEqual([rgb(CHART_THEME['--chart-series-2'])]);
		expect(values(alt.grid, 'stroke')).toEqual([rgb(CHART_THEME['--chart-grid-color'])]);
		expect(values(alt.grid, 'stroke-width')).toEqual([CHART_THEME['--chart-grid-width']]);
		expect(values(alt.axis, 'stroke')).toEqual([rgb(CHART_THEME['--chart-axis-color'])]);
		expect(values(alt.axis, 'stroke-width')).toEqual([CHART_THEME['--chart-axis-width']]);
		expect(values(alt.tick, 'color')).toEqual([rgb(CHART_THEME['--chart-tick-color'])]);
		expect(values(alt.tick, 'font-size')).toEqual([CHART_THEME['--chart-tick-font-size']]);
		expect(values(alt.label, 'color')).toEqual([rgb(CHART_THEME['--chart-label-color'])]);
		expect(values(alt.label, 'font-size')).toEqual([CHART_THEME['--chart-label-font-size']]);
		expect(values(alt.label, 'font-weight')).toEqual(['400']);
		// 테마가 정하지 않은 범례는 눈금의 색과 굵기를 따르고 눈금보다 2px 작다
		expect(values(alt.legend, 'color')).toEqual([rgb(CHART_THEME['--chart-tick-color'])]);
		expect(values(alt.legend, 'font-size')).toEqual(['18px']);
		expect(values(alt.legend, 'font-weight')).toEqual(['400']);
		// 선: 계열마다 선과 점이 그 계열의 색이다
		expect(values(alt.segments, 'stroke').toSorted()).toEqual(
			[rgb(CHART_THEME['--chart-series-1']), rgb(CHART_THEME['--chart-series-2'])].toSorted()
		);
		expect(values(alt.points, 'fill').toSorted()).toEqual(values(alt.segments, 'stroke').toSorted());
		// 기본 테마로 그린 같은 차트는 이 값들과 하나도 겹치지 않는다
		for (const key of ['bars', 'grid', 'axis', 'tick', 'label', 'segments'] as const) {
			const property = key === 'bars' ? 'fill' : key === 'tick' || key === 'label' ? 'color' : 'stroke';
			expect(values(plain[key], property).some((v) => values(alt[key], property).includes(v)), key).toBe(false);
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
