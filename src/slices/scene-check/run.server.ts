import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCaptureServer } from '../../platform/capture-server.server.ts';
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
import { Canvas, Detail, MediaHash, type Screen } from './check.values.ts';
import {
	deckOf,
	expandProblems,
	previewMedia,
	readScene,
	ruleOf,
	sceneCheckJson,
	sceneMetasOf,
	type Drawable,
	type ManifestJson,
	type SceneCheckJson
} from './check.wire.ts';
import { findingsOf } from './compare.decide.ts';
import { loadPngCodec, type PngCodec } from './png.server.ts';
import type { CaptureDocument, CaptureScreens, ExpandDeck, HasMedia, ServeMedia } from './ports.ts';
import { render } from './render.server.ts';

// 그려 보는 검사의 실행. 세대의 장면을 미리보기로 실제 브라우저에 그려, 같은 진행도가 늘 같은 화면인지(되감기와 여러 길)와 캔버스를
// 넘치는 곳이 없는지를 본다.

export type ScenePorts = { expandDeck: ExpandDeck; hasMedia: HasMedia; serveMedia: ServeMedia; captureDocument: CaptureDocument; captureScreens: CaptureScreens };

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

/** 일을 차례대로 꺼내 CONCURRENCY 개씩 함께 돌린다. 결과는 받은 차례다 */
async function pooled<T>(jobs: readonly (() => Promise<T>)[]): Promise<T[]> {
	const results: T[] = [];
	let next = 0;
	const worker = async (): Promise<void> => {
		for (let at = next++; at < jobs.length; at = next++) {
			const job = jobs[at];
			if (job !== undefined) results[at] = await job();
		}
	};
	await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
	return results;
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
 * 실패한 화면을 PNG 로 남기고, 찾은 것마다 그 경로를 돌려준다. 이름은 <장면>-<캔버스>-<규칙>-<진행도 %> 이고, 어긋난 화면에는 견준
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
			const base = `${result.scene.text}-${screens.canvas.label}-${ruleOf(finding)}-${Math.round(screens.at * 100)}`;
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
 * 한 구간짜리 덱을 만들어 두 캔버스(1280×720, 1280×800)에서 진행도 0·0.5·1 을 찍는다. 미리보기가 없는 장면은 skipped 에 적는다.
 * 미리보기가 가리키는 매체는 그리기 전에 확인하고, 없거나 읽지 못하면 그 장면은 그리지 않는다.
 * 실패한 화면은 허브의 reports/check-scenes/ 에 PNG 로 남긴다. 장면 하나가 실패해도 나머지를 끝까지 본다.
 * Chrome 을 띄우지 못하면(Playwright 나 Chrome 이 없다) 던진다
 */
export async function checkScenes(
	o: { generationDir: string; manifest: ManifestJson; scenes: string[]; saveReport?: boolean },
	ports: ScenePorts
): Promise<SceneCheckJson> {
	const metas = sceneMetasOf(o.manifest);
	const fixed = new Map<string, SceneResult>();
	const toDraw: { drawable: Drawable; canvas: Canvas }[] = [];
	const early = new Map<Drawable, Finding[]>();
	const drawables: Drawable[] = [];
	for (const id of o.scenes) {
		const read = readScene(o.manifest, id);
		if (read instanceof Skipped || read instanceof Checked) {
			fixed.set(id, read);
			continue;
		}
		const missing = await mediaFindings(read, ports.hasMedia);
		if (missing.length > 0) {
			fixed.set(id, new Checked(read.scene, missing));
			continue;
		}
		drawables.push(read);
		const found: Finding[] = [];
		early.set(read, found);
		for (const canvas of Canvas.ALL) {
			// 덱을 펴는 함수로 찍을 자리를 먼저 확인한다. 플레이어가 같은 함수로 같은 덱을 편다
			const problems = expandProblems(ports.expandDeck(deckOf(read, canvas), metas), read.progress);
			if (problems.length > 0) found.push(new RenderFailed(canvas, Detail.of(problems.map((p) => p.text).join('; '))));
			else toDraw.push({ drawable: read, canvas });
		}
	}

	// 일 하나(장면 하나의 한 캔버스)가 끝나면 그 안에서 화면을 견줘 찾은 것만 남긴다. 찾은 것에 딸린 화면(어긋난 화면과 그 기준,
	// 넘친 화면)만 끝까지 가고, 통과한 화면(장면마다 날 RGBA 로 수십 MiB)은 그 일이 끝날 때 놓는다
	const drawnFindings = new Map<Drawable, Finding[]>();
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
			const drawn = await pooled(
				toDraw.map(({ drawable, canvas }) => async (): Promise<Finding[]> => {
					try {
						const url = server.add(await ports.captureDocument(deckOf(drawable, canvas)));
						return findingsOf(await render(url, canvas, png, ports.captureScreens, drawable.progress));
					} catch (error) {
						return [new RenderFailed(canvas, Detail.of(`캡처 문서를 만들지 못했다: ${reasonOf(error)}`))];
					}
				})
			);
			toDraw.forEach(({ drawable }, at) => {
				drawnFindings.set(drawable, [...(drawnFindings.get(drawable) ?? []), ...(drawn[at] ?? [])]);
			});
		} finally {
			await server.close();
		}
	}

	for (const drawable of drawables) {
		const found = [...(early.get(drawable) ?? []), ...(drawnFindings.get(drawable) ?? [])];
		fixed.set(drawable.scene.text, new Checked(drawable.scene, found));
	}
	const results = o.scenes.flatMap((id) => {
		const result = fixed.get(id);
		return result === undefined ? [] : [result];
	});
	// 서버의 쓰기 후보 검사는 CLI가 남긴 화면을 교체하지 않는다.
	return sceneCheckJson(results, o.saveReport === false ? new Map() : await saveScreens(results, codec));
}
