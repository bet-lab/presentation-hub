import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { silentSegments } from './bake-notes.wire.ts';
import type { ScriptJson } from './export-selection.wire.ts';
import { noScript, scriptSlides } from './script.server.ts';
import { segmentsOf, type ExpandDeckForCheck } from './deck-check-stops.server.ts';
import { deckCanvas, isJsonValue, sceneMetasOf, type BuiltGenerationJson, type DerivedMediaJson, type OpenedDeckJson, type SceneMetaListJson } from './generation.wire.ts';
import { captureThemeIssue, playerDocument } from './serve.server.ts';

// 연 덱에서 PDF 를 찍을 요청을 짓는다. PDF 명령(pdf-command)과 허브가 내려주는 PDF(deck-pdf)가 함께 써서 같은 쪽이 나온다.

export type PdfEngineJson = 'chromium' | 'webkit';
/** 쪽을 가르는 단위: 정지 자리마다, 슬라이드마다 */
export type PdfPagesJson = 'stop' | 'slide';

/**
 * 찍을 것. 세대(generationDir, generationId), 캡처 모드의 플레이어 문서, 덱의 논리 캔버스, PDF 의 제목, 엔진이다.
 * path 는 찍을 정지 자리(indices)와 덱의 정지 자리 수(stops)다. null 이면 모든 자리를 찍는다.
 * contentRoot 와 hubRoot 는 매체를 찾을 뿌리다(배선이 그 뿌리를 묶은 media 의 창구를 연다)
 */
export type PdfRequestJson = {
	generationDir: string;
	generationId: string;
	document: string;
	canvas: { w: number; h: number };
	title: string;
	engine: PdfEngineJson;
	path: { stops: number; indices: number[] } | null;
	/** 범위 PDF와 PNG는 이 자리에서 시작하고 보이는 장만 그린다. */
	captureAt?: number;
	script?: { paper: 'A4' | 'Letter'; font: string; slides: { number: number; text: string }[] };
	contentRoot: string;
	hubRoot: string;
};

/** 찍은 PDF 와 쪽 수, 또는 실패한 정지 자리(0부터. 덱을 열지 못했으면 null)와 까닭 */
export type PdfResultJson = { ok: true; pdf: Uint8Array; pages: number } | { ok: false; stop: number | null; segmentId?: string; message: string };

/** 덱을 정지 자리로 펴는 함수. 배선이 timeline 의 expandDeck 을 넘긴다 */
export type ExpandPrintDeck = ExpandDeckForCheck<SceneMetaListJson>;

/** 찍을 요청, 또는 찍지 않는 까닭(issues 는 찾은 문제마다 한 줄, summary 는 무엇을 하지 못했는지) */
export type PreparedPdf = { ok: true; request: PdfRequestJson; segments: string[]; sourceIndices?: number[]; firstPage?: number } | { ok: false; issues: string[]; summary: string; reason?: 'unknown-stop' | 'empty-script' };

/** 덱의 문제 하나를 규칙 이름과 자리가 앞에 붙은 한 줄로 적는다 */
const issueLine = ({ rule, path, message }: { rule: string; path: string; message: string }): string =>
	`[${rule}]${path === '' ? '' : ` ${path}`} ${message}`;

/** 슬라이드마다 마지막 정지 자리. 나타나는 것이 모두 나타난 화면이다 */
const lastStops = (stops: readonly { segment: number }[]): number[] =>
	stops.flatMap((stop, at) => (stops[at + 1]?.segment === stop.segment ? [] : [at]));

/** 세대와 그 세대로 연 덱에서 찍을 요청을 짓는다. 덱에 논리 캔버스가 없거나 덱이 JSON 이 아니면 던진다 */
export async function preparePdf(o: {
	id: string;
	generation: BuiltGenerationJson;
	opened: OpenedDeckJson;
	derived: DerivedMediaJson;
	engine: PdfEngineJson;
	pages: PdfPagesJson | { segment: string; beat: number };
	selected?: ReadonlySet<string>;
	script?: ScriptJson;
	contentRoot: string;
	hubRoot: string;
	expandDeck: ExpandPrintDeck;
}): Promise<PreparedPdf> {
	const { id, generation, opened, derived, engine, contentRoot, hubRoot } = o;
	if (!opened.ok) return { ok: false, issues: opened.errors.map(issueLine), summary: `${id} 덱을 열지 못했다` };
	const { deck } = opened;
	const issue = captureThemeIssue(generation, deck.theme);
	if (issue !== null) return { ok: false, issues: [issue], summary: `덱이 쓰는 테마(${deck.theme})를 캡처할 수 없다` };
	const canvas = deckCanvas(deck);
	if (canvas === null) throw new Error('연 덱에 논리 캔버스(canvas)가 없다');
	if (!isJsonValue(deck)) throw new Error('연 덱이 JSON 이 아니다');
	const plan = o.expandDeck(deck, sceneMetasOf({ generation, lastBuild: null }));
	if ('errors' in plan) return { ok: false, issues: plan.errors.map(issueLine), summary: `${id} 덱을 펴지 못했다` };
	const slides = segmentsOf(deck);
	const segments = plan.stops.map(({ segment }) => slides[segment].id);
	// 장을 잘라내면 쪽 번호, 기준 시각과 이어 가기의 짝이 달라진다. 펼친 덱을 그대로 두고 첫 자리만 정한다.
	let captureAt: number | undefined;
	if (typeof o.pages === 'object') {
		const first = segments.indexOf(o.pages.segment);
		captureAt = first + o.pages.beat;
		if (first < 0 || segments[captureAt] !== o.pages.segment) {
			return { ok: false, reason: 'unknown-stop', issues: [], summary: '발표에 포함된 슬라이드와 장면을 다시 선택해 주세요.' };
		}
	}
	const candidates = captureAt !== undefined ? [captureAt] : o.pages === 'slide' ? lastStops(plan.stops) : null;
	// 덱과 정지 자리를 그대로 두고 찍을 위치만 거른다. 번호와 이어 가기의 기준 시각이 바뀌지 않는다.
	const rows = o.script && scriptSlides(deck, o.script.notes, o.selected);
	if (rows && !rows.length) return { ok: false, reason: 'empty-script', issues: [], summary: noScript };
	const selected = rows ? new Set(rows.map(row => row.id)) : o.selected;
	const indices = selected ? (candidates ?? segments.map((_, at) => at)).filter(at => selected.has(segments[at])) : candidates;
	if (selected) captureAt = indices?.[0];
	const path = indices && { stops: segments.length, indices };
	const silent = { ...opened, deck: { ...opened.deck, segments: silentSegments(deck.segments) } };
	const script = o.script && rows && {
		paper: o.script.paper, slides: rows.map(({ number, text }) => ({ number, text })),
		font: await readFile(join(hubRoot, 'src/themes/default/fonts/Pretendard-Regular.subset.woff2'), 'base64')
	};
	return {
		ok: true, ...(opened.sourceIndices && { sourceIndices: opened.sourceIndices }),
		...(typeof deck.firstPage === 'number' && { firstPage: deck.firstPage }), segments,
		request: {
			generationDir: generation.dir, generationId: generation.manifest.id,
			document: await playerDocument({ generation, mode: 'capture', opened: silent, derived, captureAt }),
			canvas, title: deck.title, engine, path, ...(script && { script }), contentRoot, hubRoot, ...(captureAt !== undefined && { captureAt })
		}
	};
}
