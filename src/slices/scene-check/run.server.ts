import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCaptureServer } from '../../platform/capture-server.server.ts';
import { runSeveral } from '../../platform/run-several.server.ts';
import { hubRootFrom } from '../../platform/settings.server.ts';
import {
	CanvasOverflow,
	Checked,
	PreviewMediaMissing,
	PreviewMediaUnreadable,
	RenderFailed,
	ScreensDiffer,
	Skipped,
	type Finding,
	type SceneResult
} from './check.model.ts';
import { Canvas, Detail, MediaHash, ThemeName, type Screen } from './check.values.ts';
import {
	deckOf,
	expandProblems,
	previewMedia,
	readScene,
	ruleOf,
	sceneCheckJson,
	sceneMetasOf,
	type DeckJson,
	type Drawable,
	type ManifestJson,
	type SceneCheckJson
} from './check.wire.ts';
import { findingsOf } from './compare.decide.ts';
import { drawingInput, passKey, type PassRecord } from './passed.server.ts';
import { loadPngCodec, type PngCodec } from './png.server.ts';
import type { CaptureDocument, CaptureScreens, ExpandDeck, HasMedia, ServeMedia } from './ports.ts';
import { render } from './render.server.ts';

// 그려 보는 검사의 실행. 세대의 장면을 미리보기로 실제 브라우저에 그려, 같은 진행도가 늘 같은 화면인지(되감기와 여러 길)와 캔버스를
// 넘치는 곳이 없는지, 물체에 붙인 이름이 틀리지 않은지를 본다.

export type ScenePorts = {
	expandDeck: ExpandDeck; hasMedia: HasMedia; serveMedia: ServeMedia; captureDocument: CaptureDocument; captureScreens: CaptureScreens;
	/** 이미 통과한 그림을 알려 주는 창구. 없으면 모두 그린다(사람이 전부 다시 보려고 부르는 명령) */
	passed?: PassedPorts;
	/** 은퇴한 뒤 쓰지 않는 테마와 이번에 다시 검사할 테마. */
	skip?: ReadonlySet<string>;
	resume?: ReadonlySet<string>;
	sceneFailures?: string[];
};
/** before는 이 내용을 받을 쪽이 이미 가진 세대의 목록이다. 읽지 못하면 null이다 */
export type PassedPorts = { record: PassRecord; browser(): Promise<string>; before(): Promise<ManifestJson | null> };

/** 실패한 화면을 남기는 폴더(허브 뿌리 기준). 리포가 무시한다. 검사를 돌릴 때마다 비우고 다시 쓴다 */
const REPORT_DIR = ['reports', 'check-scenes'];
/** 한꺼번에 여는 창의 수 */
const CONCURRENCY = 4;

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** 미리보기가 가리키는 매체를 그리기 전에 확인한다. 없는 매체, 읽지 못한 매체, 참조 꼴이 아닌 값이 찾은 것이다 */
async function mediaFindings(drawable: Drawable, hasMedia: HasMedia): Promise<Finding[]> {
	const found: Finding[] = [];
	for (const media of previewMedia(drawable)) {
		if (!(media instanceof MediaHash)) {
			found.push(media);
			continue;
		}
		try {
			if (!(await hasMedia(media.hex))) found.push(new PreviewMediaMissing(media));
		} catch (error) {
			found.push(new PreviewMediaUnreadable(Detail.of(`미리보기가 가리키는 매체 media:${media.hex} 를 읽지 못했다: ${reasonOf(error)}`)));
		}
	}
	return found;
}

type Drawing = { drawable: Drawable; canvas: Canvas; theme: ThemeName; deck: DeckJson };

/** 받을 쪽의 세대에서 같은 장면·테마·캔버스를 그릴 때의 입력. 그 세대에서 그릴 수 없으면 null이다 */
function inputBefore(before: ManifestJson, { drawable, canvas, theme }: Drawing): string | null {
	const read = readScene(before, drawable.scene.text);
	return read instanceof Skipped || read instanceof Checked ? null : drawingInput(before, deckOf(read, canvas, theme.text));
}

/**
 * 통과한 기록이 있거나 받을 쪽이 이미 가진 그림을 뺀다. 받을 쪽이 가진 그림은 이번에 그려 본 것이 아니라 기록하지 않는다.
 * keep 은 그려서 찾은 것이 없는 그림을 기록한다. 그리는 사이에 브라우저의 판이 바뀌었으면 어느 판이 통과했는지 몰라 남기지 않는다
 */
async function notPassed(all: readonly Drawing[], manifest: ManifestJson, ports: PassedPorts | undefined, resume?: ReadonlySet<string>): Promise<{
	rest: Drawing[]; keep(clean: readonly Drawing[]): Promise<void>;
}> {
	const inputs = new Map(all.map((drawing) => [drawing, drawingInput(manifest, drawing.deck)]));
	const everything = { rest: [...all], keep: async () => undefined };
	if (!ports || all.length === 0) return everything;
	const browser = await ports.browser().catch(() => null);
	if (browser === null) return everything;
	const keyOf = (drawing: Drawing): string | null => {
		const input = inputs.get(drawing) ?? null;
		return input === null ? null : passKey(browser, input);
	};
	const recorded = await ports.record.read();
	const renewed = (drawing: Drawing) => resume?.has(drawing.theme.text);
	let rest = all.filter((drawing) => renewed(drawing) || !recorded.has(keyOf(drawing) ?? ''));
	const before = rest.some((drawing) => !renewed(drawing)) ? await ports.before().catch(() => null) : null;
	if (before !== null) {
		rest = rest.filter((drawing) => {
			const input = inputs.get(drawing) ?? null;
			return renewed(drawing) || input === null || inputBefore(before, drawing) !== input;
		});
	}
	return {
		rest,
		keep: async (clean) => {
			if (await ports.browser().catch(() => null) !== browser) return;
			await ports.record.add(clean.map(keyOf).filter((key) => key !== null));
		}
	};
}

/** 찾은 것에 남길 화면: 견준 두 화면(어긋난 화면과 기준), 또는 넘친 화면 */
function screensOf(finding: Finding): { at: number; screen: Screen; reference: Screen | null; canvas: Canvas } | null {
	if (finding instanceof ScreensDiffer) {
		const { shot, reference } = finding.mismatch;
		return { at: shot.progress.value, screen: shot.screen, reference: reference.screen, canvas: finding.canvas };
	}
	if (finding instanceof CanvasOverflow) return { at: finding.progress.value, screen: finding.screen, reference: null, canvas: finding.canvas };
	return null;
}

/**
 * 실패한 화면을 PNG 로 남기고, 찾은 것마다 그 경로를 돌려준다. 이름은 [<내용 테마>-]<장면>-<캔버스>-<규칙>-<진행도 %> 이고, 어긋난 화면에는 견준
 * 기준 화면을 같은 이름에 -reference 를 붙여 함께 남긴다
 */
async function saveScreens(results: readonly SceneResult[], codec: PngCodec | null): Promise<Map<Finding, string>> {
	const dir = join(hubRootFrom(fileURLToPath(import.meta.url)), ...REPORT_DIR);
	await rm(dir, { recursive: true, force: true });
	const images = new Map<Finding, string>();
	if (codec === null) return images;
	const taken = new Set<string>();
	for (const result of results) {
		if (!(result instanceof Checked)) continue;
		for (const finding of result.findings) {
			const screens = screensOf(finding);
			if (screens === null) continue;
			const prefix = result.theme && result.theme !== ThemeName.DEFAULT ? result.theme.text + '-' : '';
			const base = `${prefix}${result.scene.text}-${screens.canvas.label}-${ruleOf(finding)}-${Math.round(screens.at * 100)}`;
			let name = base;
			for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
			taken.add(name);
			await mkdir(dir, { recursive: true });
			const file = join(dir, `${name}.png`);
			await writeFile(file, codec.encode(screens.screen));
			if (screens.reference !== null) await writeFile(join(dir, `${name}-reference.png`), codec.encode(screens.reference));
			images.set(finding, file);
		}
	}
	return images;
}

/**
 * 세대의 장면을 그려 본다. scenes 는 볼 장면의 id 이고 결과도 그 차례다. 미리보기(preview.json)가 있는 장면마다 미리보기 props 로
 * 세대의 테마마다 한 구간짜리 덱을 만들어 두 캔버스(1280×720, 1280×800)에서 진행도 0·0.5·1 을 찍는다. 미리보기가 없는 장면은 skipped 에 적는다.
 * 미리보기가 가리키는 매체는 그리기 전에 확인하고, 없거나 읽지 못하면 그 장면은 그리지 않는다.
 * ports.passed 가 있으면 이미 통과한 그림은 다시 그리지 않고 통과로 친다. 매체는 그때도 확인한다.
 * 실패한 화면은 허브의 reports/check-scenes/ 에 PNG 로 남긴다. 장면 하나가 실패해도 나머지를 끝까지 본다.
 * Chrome 을 띄우지 못하면(Playwright 나 Chrome 이 없다) 던진다
 */
export async function checkScenes(
	o: { generationDir: string; manifest: ManifestJson; scenes: string[]; saveReport?: boolean },
	ports: ScenePorts
): Promise<SceneCheckJson> {
	const metas = sceneMetasOf(o.manifest);
	const themes = [ThemeName.DEFAULT, ...Object.keys(o.manifest.themes)
		.filter((id) => id !== ThemeName.DEFAULT.text && !ports.skip?.has(id)).sort().map(ThemeName.of)];
	const byScene = new Map<string, SceneResult[]>();
	const all: Drawing[] = [];
	for (const id of o.scenes) {
		const read = readScene(o.manifest, id);
		if (read instanceof Skipped || read instanceof Checked) {
			byScene.set(id, [read]);
			continue;
		}
		const missing = await mediaFindings(read, ports.hasMedia);
		if (missing.length > 0) {
			byScene.set(id, [new Checked(read.scene, missing)]);
			continue;
		}
		const results: SceneResult[] = [];
		byScene.set(id, results);
		for (const theme of themes) {
			for (const canvas of Canvas.ALL) {
				// 펴서 검사한 바로 그 덱을 캡처한다. 다른 테마의 화면끼리는 견주지 않는다.
				const deck = deckOf(read, canvas, theme.text);
				const problems = expandProblems(ports.expandDeck(deck, metas), read.progress);
				if (problems.length > 0) {
					const failure = new RenderFailed(canvas, Detail.of(problems.map((p) => p.text).join('; ')));
					results.push(new Checked(read.scene, [failure], theme));
				} else all.push({ drawable: read, canvas, theme, deck });
			}
		}
	}

	// 한 장면·테마·캔버스의 일을 마치면 실패에 딸린 화면만 남긴다.
	const { rest: toDraw, keep } = await notPassed(all, o.manifest, ports.passed, ports.resume);
	let codec: PngCodec | null = null;
	if (toDraw.length > 0) {
		const png = await loadPngCodec();
		codec = png;
		const server = await startCaptureServer({
			generationDir: o.generationDir,
			generationId: o.manifest.id,
			serveMedia: ports.serveMedia
		});
		try {
			const drawn = await runSeveral(toDraw, CONCURRENCY, async ({ drawable, canvas, theme, deck }): Promise<Finding[]> => {
				try {
					const url = server.add(await ports.captureDocument(deck));
					// 이름은 장면의 코드와 칸이 정한다. 테마와 캔버스마다 같은 잘못을 되풀이해 적지 않는다
					const names = theme === ThemeName.DEFAULT && canvas === Canvas.ALL[0];
					return findingsOf(await render(url, canvas, png, ports.captureScreens, drawable.progress, names));
				} catch (error) {
					return [new RenderFailed(canvas, Detail.of(`캡처 문서를 만들지 못했다: ${reasonOf(error)}`))];
				}
			});
			toDraw.forEach(({ drawable, theme }, at) => {
				byScene.get(drawable.scene.text)?.push(new Checked(drawable.scene, drawn[at] ?? [], theme));
			});
			await keep(toDraw.filter((_, at) => drawn[at]?.length === 0));
		} finally {
			await server.close();
		}
	}

	const results = o.scenes.flatMap((id) => byScene.get(id) ?? []);
	// 서버의 쓰기 후보 검사는 CLI가 남긴 화면을 교체하지 않는다.
	const report = sceneCheckJson(results, o.saveReport === false ? new Map() : await saveScreens(results, codec));
	const first = report.failures[0];
	if (first) {
		const reason = first.rule === 'canvas-overflow' ? '내용이 화면을 벗어납니다.' : '장면 검사를 통과하지 못했습니다.';
		ports.sceneFailures?.push('「' + first.scene + '」 ' + (first.canvas ? first.canvas + ' ' : '') + reason + ' 상태를 바꾸지 않았습니다.');
	}
	return report;
}
