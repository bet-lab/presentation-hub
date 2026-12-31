import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';
import type { DeckWindow } from '../../src/slices/stage/index.ts';
import { copyExampleContent, HUB, isFile, tempDir } from '../helpers/build.ts';
import { startHub } from '../helpers/hub.ts';
import { deckMenuItem } from '../helpers/deck-menu.ts';
import { bakeScreen } from '../../src/slices/capture/bake-screen.server.ts';
import type { BakeFailure } from '../../src/slices/capture/index.server.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { matchVideoColor } from '../helpers/color.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { linkContent, run, type Run } from '../helpers/hub-commands.ts';
import { clip, deviceMedia, objectAt, onlyRelation, rewrapped, sha256 } from '../helpers/media-add.ts';
import { drawPdf, pageText, pixelDifference, readPdf, type PdfPage, type PixelDifference } from '../helpers/pdf.ts';

// PDF 명령(build/pdf.js)이 만든 PDF 를 읽어 본다. chrome 프로젝트는 Chromium PDF(글이 든 PDF)를, webkit 프로젝트는 WebKit 그림
// PDF(쪽마다 화면 캡처 한 장)를 만든다. 쪽 그림은 그 브라우저의 pdf.js 로 캔버스 크기(1280×720)에 그려, 같은 브라우저가 공용 허브의
// 발표 주소에서 찍은 같은 자리의 화면과 견준다. 저장해 둔 기준 이미지와는 그 이미지를 만든 플랫폼에서만 견준다(chrome 은 Linux,
// webkit 은 macOS). 다른 플랫폼에서는 글꼴과 래스터가 달라 그 단언만 건너뛴다.
// 견주는 값은 넷이다(tests/helpers/pdf.ts 의 pixelDifference). pdf.js 가 그린 글자의 가장자리는 브라우저가 그린 것과 조금씩 다르므로
// 픽셀 하나까지 같기를 바라지 않는다. Linux 의 Chrome 은 발표 화면의 글자를 서브픽셀 안티앨리어싱으로 그려 가장자리에 색을 넣고 PDF 의
// 글자는 회색조라, 채널마다 견주면 글자의 가장자리가 모두 걸린다. 그래서 모양은 밝기로 보고, 밝기가 같은 다른 색은 채널의 큰 한도로,
// 넓은 곳의 옅은 색 변화는 16px 칸과 그림 전체의 채널 평균으로 본다. 잰 값(2026-12-19)은 verification.md 의 「PDF」 줄에 있다. 쪽마다의
// 값은 늘 pdf-difference.json 으로 붙인다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const TOKEN = '0123456789abcdef0123456789abcdef';
const ENGINE: Record<string, string> = { chrome: 'chromium', webkit: 'webkit' };
const BASELINE_PLATFORM: Record<string, string> = { chrome: 'linux', webkit: 'darwin' };
/** 쪽 그림을 그리는 배율. CSS px 은 0.75pt 이므로 960×540pt 쪽이 1280×720 이 된다 */
const PX_PER_PT = 4 / 3;
/**
 * 발표 화면과 견줄 때의 밝기 한도. 서브픽셀과 회색조 글자의 가장자리 차이는 대부분 48 아래이고, 지워진 글의 픽셀은 64 를 훨씬 넘는다.
 * 기준 이미지와는 엔진의 판이 다를 수 있어 넓게 둔다
 */
const LIVE_LUMA = 48;
const BASELINE_LUMA = 64;
/** 밝기가 같은 다른 색을 잡는 채널 한도 */
const COLOR_LIMIT = 96;
/** 밝기와 채널의 한도를 넘는 픽셀이 각각 이 몫을 넘지 않는다 */
const SHARE = 0.001;
/** 16px 칸마다 채널 평균의 차이가 이 값을 넘지 않는다. 그림이나 영상이 든 쪽은 pdf.js 가 다시 그린 그림의 평균이 조금 어긋난다 */
const AREA_LIMIT = 16;
/** 그림 전체의 채널 평균의 차이가 이 값을 넘지 않는다 */
const SHIFT_LIMIT = 3;

/** 쪽 그림과 견준 그림(what)의 차이에서 한도를 넘은 값마다 한 줄 */
function overLimits(what: string, d: PixelDifference, lumaLimit: number): string[] {
	return [
		...(d.luma > SHARE ? [`${what}에 견준 밝기 차이가 ${lumaLimit} 를 넘는 픽셀 ${d.luma}`] : []),
		...(d.color > SHARE ? [`${what}에 견준 채널 차이가 ${COLOR_LIMIT} 를 넘는 픽셀 ${d.color}`] : []),
		...(d.area > AREA_LIMIT ? [`${what}에 견준 16px 칸의 채널 평균 차이 ${d.area}(한도 ${AREA_LIMIT})`] : []),
		...(d.shift > SHIFT_LIMIT ? [`${what}에 견준 그림 전체의 채널 평균 차이 ${d.shift}(한도 ${SHIFT_LIMIT})`] : [])
	];
}
/** 빠진 매체를 가리키는 덱이 쓰는 참조. 꼴은 맞지만 어디에도 없는 바이트다 */
const MISSING = '0'.repeat(64);
/** 매체 칸이 있는 기본 장면과 그 칸. 그 칸만 저장소에 없는 매체로 바꾼 덱을 찍는다 */
const LOST = [
	{ scene: 'two-column', sceneVersion: 1, field: 'image' },
	{ scene: 'full-image', sceneVersion: 3, field: 'image' },
	{ scene: 'pan-board', sceneVersion: 1, field: 'clip' }
] as const;

const BOARD = '작은 규칙이 무늬가 되기까지';
const COVER = '세포 자동자를 알린 세 편의 글';
const PART = '생명 게임에서 규칙 110까지';
const LIFE = '생명 게임의 규칙은 두 줄이다';
const RULE_30 = '한 줄 규칙 256개에 번호가 붙다';
const COUNT = '256';
const RULE_90 = '규칙 90을 한 칸에서 시작해 펼치면 시에르핀스키 삼각형이 나타난다';
const DENSITY = '세대가 지나도 켜진 칸은 절반 근처에 머문다(%)';
const RULE_110 = '규칙 110은 범용 계산기다';
const CLOSING = '규칙은 짧고, 따라가 본 결과는 길다';
const GARDNER = 'M. Gardner, Mathematical Games, Scientific American 223(4), 120–123 (1970)';
const WOLFRAM = 'S. Wolfram, Statistical mechanics of cellular automata, Rev. Mod. Phys. 55, 601 (1983)';
const COOK = 'M. Cook, Universality in elementary cellular automata, Complex Systems 15(1), 1–40 (2004)';

/** 쪽마다 보일 제목과, 페이지 프레임이 그 쪽에 그리는 쪽 번호와 출처 줄. unnumbered 면 페이지 프레임을 끈 쪽이라 쪽 번호가 없다 */
type Expected = { heading: string; number?: string; source?: string; unnumbered?: true };
const plain = (heading: string): Expected => ({ heading });

/** 예제 덱 둘의 제목과 정지 자리. demo 의 자리는 발표 시험(present.spec.ts), pages 의 자리는 페이지 프레임 시험과 같다 */
const DECKS: Record<string, { title: string; stops: Expected[] }> = {
	demo: {
		title: '작은 규칙이 만드는 무늬',
		stops: [BOARD, BOARD, BOARD, BOARD, '규칙은 전체를 모른다', '한 줄짜리 규칙, 끝없는 변화', BOARD, BOARD, BOARD].map(plain)
	},
	pages: {
		title: '세포 자동자를 알린 세 편의 글',
		stops: [
			{ heading: COVER, unnumbered: true },
			{ heading: PART, number: '2' },
			{ heading: LIFE, number: '3', source: GARDNER },
			{ heading: LIFE, number: '3', source: GARDNER },
			{ heading: LIFE, number: '3', source: GARDNER },
			{ heading: RULE_30, number: '4', source: WOLFRAM },
			{ heading: COUNT, number: '5', source: WOLFRAM },
			{ heading: RULE_90, number: '6' },
			{ heading: DENSITY, number: '7' },
			{ heading: RULE_110, number: '8', source: COOK },
			{ heading: CLOSING, number: '9' }
		]
	}
};

/** 준비 약속이 끝나지 않는 장면. 첫 그리기의 약속을 영영 끝내지 않는다 */
const NEVER_READY = {
	'scene.ts': `import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: 'never-ready', version: 1, name: '끝나지 않는 장면', kind: 'slide', props: {} });\n`,
	'preview.json': '{}\n',
	'Scene.svelte': `<script lang="ts">
	import { useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
	const hold = useHold();
	$effect(() => {
		hold(new Promise<void>(() => {}));
	});
</script>

<div style:width="{canvas.width}px" style:height="{canvas.height}px">끝나지 않는 장면</div>
`
};

const titleSegment = (id: string, title: string): Record<string, unknown> => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] });

/** 셋째 구간은 도착 화면과 멈춤점 셋으로 3~6쪽을 차지한다. 넷째 구간은 7쪽부터다. */
const afterThree = (id: string, last: Record<string, unknown>): string => {
	const third = { ...titleSegment('three', '셋'), beats: [0.25, 0.5, 1].map((at) => ({ at, dur: 0 })) };
	return deckJson({ id, title: id, segments: [titleSegment('one', '하나'), titleSegment('two', '둘'), third, last] });
};

const engineOf = (info: TestInfo): string => {
	const engine = ENGINE[info.project.name];
	if (engine === undefined) throw new Error(`엔진을 모르는 프로젝트다: ${info.project.name}`);
	return engine;
};

/** 내용 폴더의 덱 하나를 PDF 로 찍는다 */
const printDeck = (o: { deck: string; content: string; out: string; engine: string }): Promise<Run> =>
	run(process.execPath, ['build/pdf.js', o.deck, '--content', o.content, '--out', o.out, '--engine', o.engine], HUB);

/** 공용 허브(예제 내용)의 발표 주소를 그 자리로 열고, 닿아 준비되면 정지 자리 수와 화면을 얻는다 */
async function presentShot(page: Page, deck: string, at: number): Promise<{ stops: number; png: Buffer }> {
	await page.goto('about:blank');
	await page.goto(`/decks/${deck}/present#s=${TOKEN}&at=${at}`);
	await page.evaluate(() => window.__deck.ready());
	return { stops: await page.evaluate(() => window.__deck.stops()), png: await page.screenshot() };
}

/** 그 그림의 기준 이미지. demo 는 발표 시험의, pages 는 페이지 프레임 시험의 것이다 */
const baselineOf = (deck: string, at: number, info: TestInfo): Promise<Buffer> =>
	readFile(
		join(
			HUB,
			'tests/e2e',
			deck === 'demo' ? 'present.spec.ts-snapshots' : 'page-frame.spec.ts-snapshots',
			`${deck === 'demo' ? '' : 'pages-'}stop-${at + 1}-${info.project.name}-${process.platform}.png`
		)
	);

/** 쪽의 글이 그 정지 자리의 제목과 페이지 프레임을 담는다. 쪽 번호는 제 조각 하나다 */
function expectPageText(page: PdfPage, expected: Expected, label: string): void {
	const text = pageText(page);
	expect(text, label).toContain(expected.heading);
	if (expected.source !== undefined) expect(text, label).toContain(expected.source);
	if (expected.number !== undefined) expect(page.text.map((piece) => piece.trim()), label).toContain(expected.number);
	if (expected.unnumbered === true) expect(page.text.filter((piece) => /^\d+$/.test(piece.trim())), label).toEqual([]);
}

/** 그림에서 영상의 빨강으로 그려진 픽셀의 수 */
function redPixels(png: Buffer): number {
	const img = PNG.sync.read(png);
	let count = 0;
	for (let at = 0; at < img.data.length; at += 4) {
		const rgb = [img.data[at] ?? 0, img.data[at + 1] ?? 0, img.data[at + 2] ?? 0] as const;
		if (matchVideoColor(rgb).color === 'red') count += 1;
	}
	return count;
}

let site: { content: string; out: string; cleanup(): Promise<void> } | undefined;

test.beforeAll(async () => {
	const content = await copyExampleContent();
	const out = await tempDir('ph-pdf-out-');
	site = { content: content.root, out: out.dir, cleanup: () => cleanAll([content.cleanup, out.cleanup]) };
	const scene = join(content.root, 'scenes/never-ready');
	await mkdir(scene, { recursive: true });
	for (const [name, text] of Object.entries(NEVER_READY)) await writeFile(join(scene, name), text);
	await putDeck(content.root, 'stuck', afterThree('stuck', { id: 'stuck', scene: 'never-ready', sceneVersion: 1, seed: 1, props: {}, beats: [] }));
	// 더 새 허브에서 옮긴 덱을 앞 판의 허브가 받은 모습이다
	await putDeck(content.root, 'newer', afterThree('newer', { ...titleSegment('last', '넷'), sceneVersion: 99 }));
	for (const { scene, sceneVersion, field } of LOST) {
		const preview: unknown = JSON.parse(await readFile(join(HUB, 'src/scenes', scene, 'preview.json'), 'utf8'));
		if (typeof preview !== 'object' || preview === null) throw new Error(`${scene} 의 preview.json 이 객체가 아니다`);
		const props = { ...preview, [field]: `media:${MISSING}` };
		await putDeck(content.root, `lost-${scene}`, afterThree(`lost-${scene}`, { id: 'lost', scene, sceneVersion, seed: 1, props, beats: [] }));
	}
});

test.afterAll(() => site?.cleanup());

const where = (): { content: string; out: string } => {
	if (site === undefined) throw new Error('시험의 내용 폴더가 없다');
	return site;
};

for (const [deck, want] of Object.entries(DECKS)) {
	test(`예제 덱 ${deck} 의 PDF 는 정지 자리마다 한 쪽이고, 쪽이 같은 자리의 발표 화면과 맞는다`, async ({ page }, info) => {
		test.setTimeout(180_000);
		const engine = engineOf(info);
		const out = join(where().out, `${deck}-${engine}.pdf`);
		const ran = await printDeck({ deck, content: where().content, out, engine });
		expect(ran.code, ran.output).toBe(0);
		expect(ran.output).toContain(`pdf: ${deck} 덱의 ${want.stops.length}쪽(${engine})을 썼다: ${out}`);

		const bytes = new Uint8Array(await readFile(out));
		const read = await readPdf(bytes);
		expect(read.title).toBe(want.title);
		expect(read.pages).toHaveLength(want.stops.length);
		for (const [at, one] of read.pages.entries()) {
			expect({ width: one.width, height: one.height }, `${at + 1}쪽의 크기(pt)`).toEqual({ width: 960, height: 540 });
			// Chromium PDF 는 쪽의 글을 글로 담는다. WebKit 그림 PDF 의 쪽은 그림 한 장이라 뽑을 글이 없다
			if (engine === 'chromium') expectPageText(one, want.stops[at] ?? plain(''), `${at + 1}쪽`);
			else expect(one.text, `${at + 1}쪽`).toEqual([]);
		}

		// 쪽마다 견준 값을 모은 뒤 끝에서 본다. 한 쪽이 걸려도 모든 쪽의 값과 걸린 쪽의 그림이 남는다
		const drawn = await drawPdf(page, bytes, PX_PER_PT);
		const measured: { page: number; live: PixelDifference; baseline: PixelDifference | null }[] = [];
		const over: string[] = [];
		const withBaseline = BASELINE_PLATFORM[info.project.name] === process.platform;
		for (const [at, png] of drawn.entries()) {
			const live = await presentShot(page, deck, at);
			expect(live.stops, '발표 주소의 정지 자리 수').toBe(drawn.length);
			const toLive = pixelDifference(png, live.png, LIVE_LUMA, COLOR_LIMIT);
			const toBaseline = withBaseline ? pixelDifference(png, await baselineOf(deck, at, info), BASELINE_LUMA, COLOR_LIMIT) : null;
			measured.push({ page: at + 1, live: toLive, baseline: toBaseline });
			const misses = [
				...overLimits('발표 화면', toLive, LIVE_LUMA),
				...(toBaseline === null ? [] : overLimits('기준 이미지', toBaseline, BASELINE_LUMA))
			];
			if (misses.length === 0) continue;
			over.push(`${at + 1}쪽: ${misses.join(', ')}`);
			await info.attach(`${deck}-${at + 1}-pdf.png`, { body: png, contentType: 'image/png' });
			await info.attach(`${deck}-${at + 1}-present.png`, { body: live.png, contentType: 'image/png' });
		}
		await info.attach('pdf-difference.json', { body: JSON.stringify(measured, null, '\t'), contentType: 'application/json' });
		expect(over, `쪽 그림이 한도를 넘은 쪽`).toEqual([]);
	});
}

test('준비 약속이 끝나지 않는 장면을 띄우는 정지 자리에서 그 번호와 쪽을 알리고 실패한다. 파일은 쓰지 않는다', async () => {
	test.setTimeout(90_000);
	const engine = engineOf(test.info());
	const out = join(where().out, `stuck-${engine}.pdf`);
	const ran = await printDeck({ deck: 'stuck', content: where().content, out, engine });
	expect(ran.code, ran.output).toBe(1);
	// 7쪽의 장면이 셋째 구간의 첫 자리인 3쪽부터 미리 떠서 실패한다.
	expect(ran.output).toContain('정지 자리 3(PDF 3쪽)에서 멈췄다: ready-timeout: 15초 안에 준비되지 않았다(뒤 구간 stuck(장면 never-ready))');
	expect(ran.output).toContain('pdf: stuck 덱을 찍지 못했다. 파일을 쓰지 않았다');
	expect(await isFile(out)).toBe(false);
});

test('허브의 장면보다 새 판으로 적힌 구간이 있으면 안내 상자를 찍지 않고, 그 정지 자리와 까닭을 알리고 실패한다', async () => {
	test.setTimeout(90_000);
	const engine = engineOf(test.info());
	const out = join(where().out, `newer-${engine}.pdf`);
	const ran = await printDeck({ deck: 'newer', content: where().content, out, engine });
	expect(ran.code, ran.output).toBe(1);
	// 앞의 여섯 쪽은 찍히므로 상자가 놓인 바로 그 자리에서 멈춘다
	expect(ran.output).toContain('정지 자리 7(PDF 7쪽)에서 멈췄다: 슬라이드를 그리지 못했습니다: title.');
	expect(ran.output).toContain('scene-version-newer');
	expect(ran.output).toContain('pdf: newer 덱을 찍지 못했다. 파일을 쓰지 않았다');
	expect(await isFile(out)).toBe(false);
});

for (const { scene, field } of LOST) {
	test(`${scene} 의 ${field} 칸이 읽지 못하는 매체를 가리키는 덱은 그 장면이 준비되지 못한 정지 자리에서 그 번호와 매체를 알리고 실패한다`, async () => {
		test.setTimeout(90_000);
		const engine = engineOf(test.info());
		const deck = `lost-${scene}`;
		const out = join(where().out, `${deck}-${engine}.pdf`);
		const ran = await printDeck({ deck, content: where().content, out, engine });
		expect(ran.code, ran.output).toBe(1);
		// 매체를 읽지 못한 기본 장면은 캡처에서 준비를 실패로 끝낸다. 앞뒤 구간을 미리 띄우므로 셋째 구간의 자리에서 멈춘다
		expect(ran.output).toContain(
			`정지 자리 3(PDF 3쪽)에서 멈췄다: ready-failed: 뒤 구간 lost(장면 ${scene}): 매체를 읽지 못했다`
		);
		expect(ran.output).toContain(`받지 못한 파일(404): /media/${MISSING}`);
		expect(ran.output).toContain(`pdf: ${deck} 덱을 찍지 못했다. 파일을 쓰지 않았다`);
		expect(await isFile(out)).toBe(false);
	});
}

test('두 브라우저가 함께 재생하지 못하는 영상(mov)을 가리키는 덱의 PDF 는 재생용 파생본으로 그린다', async ({ page }, info) => {
	test.setTimeout(180_000);
	const engine = engineOf(info);
	const repo = await contentRepo();
	const work = await tempDir('ph-pdf-mov-');
	try {
		// 라이브(main)의 작업 트리에는 들이지 않으므로 옆 워크트리에서 들이고 찍는다
		const draft = await repo.addWorktree('draft', 'draft');
		await linkContent(draft);
		const mov = await rewrapped(work.dir, await clip(work.dir, ['red']));
		const original = sha256(mov);
		await writeFile(join(work.dir, 'talk.mov'), mov);
		const added = await run('./.hub/media-add', [join(work.dir, 'talk.mov')], draft);
		expect(added.code, added.output).toBe(0);
		const play = await onlyRelation(draft, original, 'play');
		// 원본의 바이트를 이 기기에서 지운다. 그래도 찍히면 PDF 는 재생용 파생본만 받아 그린 것이다
		await rm(objectAt(deviceMedia(repo.root), original));
		const pages = JSON.parse(await readFile(join(draft, 'decks/pages/deck.json'), 'utf8')) as { segments: { id: string; props: Record<string, unknown> }[] };
		const life = pages.segments.find((segment) => segment.id === 'life');
		if (life === undefined) throw new Error('예제 덱 pages 에 영상 구간이 없다');
		life.props.clip = `media:${original}`;
		await putDeck(draft, 'moved', `${JSON.stringify({ ...pages, id: 'moved' }, null, 2)}\n`);

		const out = join(work.dir, 'moved.pdf');
		const ran = await printDeck({ deck: 'moved', content: draft, out, engine });
		expect(ran.code, ran.output).toBe(0);
		const drawn = await drawPdf(page, new Uint8Array(await readFile(out)), PX_PER_PT);
		expect(drawn).toHaveLength(DECKS.pages?.stops.length ?? 0);
		// 영상 칸이 보이는 자리(pages 의 다섯째 쪽, 영상 구간의 마지막 정지 자리)에 빨간 영상이 그려졌다. 영상이 없는 첫 쪽에는 빨강이 없다
		const [first, , , , videoPage] = drawn;
		if (first === undefined || videoPage === undefined) throw new Error('쪽이 모자란다');
		expect(redPixels(videoPage), `재생용 파생본 ${play.sha} 의 빨강`).toBeGreaterThan(20_000);
		expect(redPixels(first)).toBe(0);
	} finally {
		await cleanAll([repo.cleanup, work.cleanup]);
	}
});

test('뒤에서 미리 띄운 그림이 깨지면 PDF와 자동 검사는 그림이 있는 슬라이드만 알린다', async ({ page }) => {
	test.setTimeout(100_000);
	const { content } = where();
	const id = 'missing-image';
	const preview = JSON.parse(await readFile(join(HUB, 'src/scenes/full-image/preview.json'), 'utf8'));
	const lost = { id: 'lost', scene: 'full-image', sceneVersion: 3, seed: 1, props: { ...preview, image: `media:${MISSING}` }, beats: [] };
	const segments = [titleSegment('one', '하나'), titleSegment('two', '둘'), lost, titleSegment('four', '넷')];
	await putDeck(content, id, deckJson({ id, title: '그림을 읽지 못한 곳', segments }));
	const hub = await startHub({ content });
	try {
		await page.goto(hub.url + '/decks');
		await (await deckMenuItem(page, '그림을 읽지 못한 곳', '내보내기…')).click();
		const dialog = page.getByRole('dialog', { name: '내보내기' });
		await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
		await dialog.getByRole('button', { name: '받기', exact: true }).click();
		const state = dialog.getByTestId('export-state');
		await expect(state).toContainText('PDF를 만들지 못했습니다', { timeout: 45_000 });
		expect.soft(await state.innerText()).toContain('3번 슬라이드의 그림');

		// 없는 매체는 굽기 전에 걸러지므로 같은 캡처 주소에서 검증기의 허브 문서를 직접 촬영한다.
		const url = hub.url + '/decks/' + id + '/capture';
		const failures: BakeFailure[] = [];
		const segmentIds = ['one', 'two', 'lost', 'four'];
		const capture = await page.context().newPage();
		await capture.setViewportSize({ width: 1280, height: 720 });
		const screen = bakeScreen(capture, { url, format: 'hub', files: null }, {
			url, segmentIds, canvas: { w: 1280, h: 720 }, htmlPath: null, zipPath: '', diagnosticsDir: ''
		}, failures);
		expect(await screen.open()).toBe(true);
		for (const [stop, segment] of segmentIds.entries()) await screen.capture(stop, segment);
		expect([...new Set(failures.map((f) => f.segmentId))], JSON.stringify(failures)).toEqual(['lost']);
	} finally {
		await hub.close();
	}
});

test('발표에서 제외한 장의 글·노트·매체는 두 방식의 PDF에 남지 않는다', async () => {
	test.setTimeout(180_000);
	const copy = await copyExampleContent();
	try {
		const path = join(copy.root, 'decks/demo/deck.json');
		const value = JSON.parse(await readFile(path, 'utf8'));
		const [board, first, last] = value.segments;
		board.skip = true;
		board.props.title = 'PRIVATEBOARD';
		board.notes = 'PRIVATENOTE';
		board.beats[0].notes = 'PRIVATEBEAT';
		first.props.title = 'VISIBLEFIRST';
		last.props.title = 'VISIBLELAST';
		last.beats = [{ at: 1 }];
		value.segments = [first, board, last];
		await writeFile(path, JSON.stringify(value));
		for (const pages of ['slide', 'stop']) {
			const out = join(where().out, 'excluded-' + pages + '.pdf');
			const ran = await run(process.execPath, ['build/pdf.js', 'demo', '--content', copy.root, '--out', out, '--pages', pages], HUB);
			expect(ran.code, ran.output).toBe(0);
			const bytes = await readFile(out);
			const pdf = await readPdf(new Uint8Array(bytes));
			expect(pdf.pages).toHaveLength(pages === 'slide' ? 2 : 3);
			const text = pdf.pages.map(pageText).join('').replace(/\s/g, '');
			expect(text).toContain(first.props.title);
			expect(text).toContain(last.props.title);
			for (const value of [board.props.title, board.notes, board.beats[0].notes, board.props.clip.slice(6)]) {
				expect((text + JSON.stringify(pdf.metadata) + bytes.toString('latin1')).includes(value), value).toBe(false);
			}
		}
	} finally {
		await copy.cleanup();
	}
});
