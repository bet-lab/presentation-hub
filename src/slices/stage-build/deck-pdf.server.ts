import { scriptLengths } from './script.server.ts';
import { makeHandout, type HandoutGrid } from './handout.server.ts';
import type { ExportSelectionJson, HandoutJson, ScriptJson } from './export-selection.wire.ts';
import { failedCaptureStop } from '../../platform/capture-browser.server.ts';
import { deckIsMissing, sceneMetasOf, type DerivedMediaJson, type GenerationsJson, type OpenedDeckJson, type SceneMetaListJson } from './generation.wire.ts';
import { slideNumber, stopPlaces } from './stop-places.server.ts';
import { preparePdf, type PreparedPdf, type ExpandPrintDeck, type PdfEngineJson, type PdfPagesJson, type PdfRequestJson, type PdfResultJson } from './pdf-request.server.ts';
import { deckFile, NO_SLIDES_TO_EXPORT, plainText } from './serve.server.ts';

/** 라이브나 실험 하나의 세대와 내용 폴더를 함께 읽는 구간 */
export type ReadDeck = <T>(use: (snapshot: GenerationsJson, contentRoot: string) => Promise<T>) => Promise<T>;
type Missing = { segment: string; number: number; scene: string }[];
type Copy = { text: string; originals: readonly string[] };
type Range = ExportSelectionJson & { ids: string[] };
type Wanted =
	| { format: 'preview'; run: string }
	| { format: 'pdf'; pages: PdfPagesJson | HandoutJson | ScriptJson; missing?: Missing; range?: Range; selection?: ExportSelectionJson }
	| { format: 'png'; generation: string; segment: string; beat: number; source: { tag: string } | { copy: string } };
type Ready = Extract<PreparedPdf, { ok: true }>;
type Failure = Extract<PdfResultJson, { ok: false }>;

type DeckPrintPorts = {
	hubRoot: string;
	engine: PdfEngineJson;
	readCopy(id: string, name: string, workspace?: string): Promise<Copy | undefined>;
	openDeck(o: { contentRoot: string; id: string; scenes: SceneMetaListJson; address?: { run: string } } & Partial<Copy>): Promise<{
		opened: OpenedDeckJson; derived: DerivedMediaJson; missing: Missing; tag?: string;
		excluded: number; runs: { id: string; name: string }[]; slides: { id: string; title: string; stops: number }[]
	}>;
	expandDeck: ExpandPrintDeck;
	handoutGrid: HandoutGrid;
	capturePdf(o: PdfRequestJson, signal: AbortSignal): Promise<PdfResultJson>;
	capturePng(o: PdfRequestJson, signal: AbortSignal): Promise<{ ok: true; png: Uint8Array } | Failure>;
};

/** 편집기에서 고른 장의 id로 제외 뒤의 자리를 찾는다. 파일 이름에는 편집기 목록의 번호를 쓴다. */
function oneSlide(ready: Ready, wanted: Extract<Wanted, { format: 'png' }>, id: string) {
	const { segments, sourceIndices, firstPage } = ready;
	const first = segments.indexOf(wanted.segment);
	const index = new Set(segments.slice(0, first)).size;
	const number = slideNumber(index, sourceIndices, firstPage);
	return { ...ready, file: `${id}-${number}-${wanted.beat + 1}` };
}

/** 덱과 세대만 읽기 차례 안에서 고정한다. PNG는 저장본의 판이나 발표 사본을 확인하지 못하면 찍지 않는다. */
function prepare(o: DeckPrintPorts, id: string, wanted: Wanted, signal: AbortSignal, read: ReadDeck, workspace?: string) {
	return read(async (snapshot, contentRoot): Promise<(Ready & { file: string; handout?: HandoutJson & { numbers: number[] } }) | Response> => {
		const { generation } = snapshot;
		const source = wanted.format === 'png' ? wanted.source : null;
		const copy = source && 'copy' in source ? await o.readCopy(id, source.copy, workspace) : undefined;
		if (source && 'copy' in source && !copy) return plainText(409, '편집본을 열 수 없습니다. 다시 받아 주세요.');
		const range = wanted.format === 'pdf' ? wanted.range : undefined;
		const selection = wanted.format === 'pdf' ? range ?? wanted.selection : undefined;
		const run = wanted.format === 'preview' ? wanted.run : selection?.run;
		const { opened, derived, missing: allMissing, tag, runs, slides, excluded } = await o.openDeck({
			contentRoot, id, scenes: sceneMetasOf(snapshot), ...copy, ...(run && { address: { run } })
		});
		signal.throwIfAborted();
		if (deckIsMissing(opened) !== null) return plainText(404, '덱을 찾을 수 없습니다.');
		if (generation === null) return plainText(503, '허브가 아직 덱을 열 수 없습니다. 잠시 뒤 다시 받아 주세요.');
		const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
		// 범위에는 발표 화면에서 센 쪽 번호를 쓴다. 기존 파일과 PNG의 진단 번호는 그대로 둔다.
		const firstPage = opened.ok && typeof opened.deck.firstPage === 'number' ? opened.deck.firstPage : 1;
		const positions = new Map(slides.map((row, index) => [row.id, slideNumber(index, undefined, firstPage)]));
		const warnings = range || run || wanted.format === 'preview'
			? allMissing.map(row => ({ ...row, number: positions.get(row.segment) ?? row.number })) : allMissing;
		if (wanted.format === 'preview') {
			if (!opened.ok) {
				const message = opened.errors[0]?.rule === 'deck-empty' ? opened.errors[0].message : '덱 목록에서 문제를 확인해 주세요.';
				return Response.json({ message, runs }, { status: 409, headers });
			}
			const lines = scriptLengths(opened.deck);
			const rows = slides.map((slide, index) => ({ ...slide, number: positions.get(slide.id), ...(lines[index] && { lines: lines[index] }) }));
			return Response.json({ tag, generation: generation.manifest.id, runs, excluded, slides: rows, missing: warnings }, { headers });
		}
		const script = wanted.format === 'pdf' && typeof wanted.pages === 'object' && 'mode' in wanted.pages ? wanted.pages : undefined;
		const selected = range && new Set(range.ids);
		if (selection && (selection.tag !== tag || selection.generation !== generation.manifest.id ||
			range?.ids.some(id => !positions.has(id)))) {
			return Response.json({ changed: true }, { status: 409, headers });
		}
		const noted = script?.notes === 'noted' && opened.ok ? scriptLengths(opened.deck) : null;
		const included = noted && new Set(slides.filter((_, at) => noted[at]).map(row => row.id));
		const missing = warnings.filter(row => (!selected || selected.has(row.segment)) && (!included || included.has(row.segment)));
		if (wanted.format === 'png') {
			if (generation.manifest.id !== wanted.generation || ('tag' in wanted.source && wanted.source.tag !== tag)) {
				return plainText(409, '덱이나 장면이 바뀌었습니다. 편집기에서 다시 확인해 주세요.');
			}
			const lost = missing.find(({ segment }) => segment === wanted.segment);
			if (lost) return plainText(409, `${lost.number}번 슬라이드에 컴포넌트가 없습니다. 편집기에서 확인해 주세요.`);
		}
		const seen = wanted.format === 'pdf' ? wanted.missing : undefined;
		// 덱 원문이 같아도 장면만 달라질 수 있다. 누락이 모두 해소되면 알릴 장이 없다.
		if (seen && missing.length && (seen.length !== missing.length || missing.some(({ segment, number, scene }, i) =>
			segment !== seen[i].segment || number !== seen[i].number || scene !== seen[i].scene))) {
			return Response.json({ missing }, { status: 409, headers });
		}
		if (!opened.ok && opened.errors[0]?.rule === 'deck-empty') return plainText(409, NO_SLIDES_TO_EXPORT);
		const pages = wanted.format === 'png' ? wanted : typeof wanted.pages === 'object' ? 'slide' : wanted.pages;
		const prepared = await preparePdf({
			id, generation, opened, derived, pages, selected, ...(script && { script }),
			engine: script ? 'chromium' : o.engine, contentRoot, hubRoot: o.hubRoot, expandDeck: o.expandDeck
		});
		if (!prepared.ok && prepared.reason) return plainText(409, prepared.summary);
		if (!prepared.ok) return plainText(409, wanted.format === 'png'
			? '덱이나 테마에 문제가 있어 PNG를 만들지 못했습니다. 덱 목록에서 문제를 확인해 주세요.'
			: '덱에 문제가 있어 PDF를 만들지 못했습니다. 덱 목록에서 문제를 확인해 주세요.');
		if (wanted.format === 'png') return oneSlide(prepared, wanted, id);
		const handout = typeof wanted.pages === 'object' && 'perPage' in wanted.pages && {
			...wanted.pages, numbers: [...positions].flatMap(([id, number]) => !selected || selected.has(id) ? [number] : [])
		};
		return { ...prepared, file: script ? id + '-script' : id, ...(handout && { handout }), ...((range || run) && { firstPage }) };
	});
}

function failed(ready: Ready, result: Failure, format: string) {
	const stop = result.stop === null ? null : failedCaptureStop(ready.segments, result.stop, result.segmentId);
	const place = stop === null ? null : stopPlaces(ready.segments, new Set([stop + 1]), ready.sourceIndices, ready.firstPage)[0];
	if (!place) return plainText(409, `덱을 열지 못해 ${format}를 만들지 못했습니다. 덱 목록에서 문제를 확인해 주세요.`);
	if (format === 'PNG') {
		const why = result.message.startsWith('장면의 버전') ? '장면의 버전이 맞지 않아 그리지 못했습니다.'
			: /글꼴|woff|font/i.test(result.message) ? '테마나 글꼴을 읽지 못했습니다.'
			: /그림|영상|매체|\/media\//.test(result.message) ? '그림이나 영상을 읽지 못했습니다.'
			: /timeout|초 안에/.test(result.message) ? '제시간에 화면을 준비하지 못했습니다.' : '장면을 그리지 못했습니다.';
		return plainText(409, `${place.label}에서 ${why} 편집기에서 확인해 주세요.`);
	}
	return plainText(409, `${place.label}의 그림이나 글꼴을 읽지 못해 PDF를 만들지 못했습니다. 편집기에서 확인해 주세요.`);
}

/** 파일을 찍는 동안에는 쓰기를 막지 않는다. createDeckExport가 한 번에 하나만 부른다. */
export function createDeckPrint(o: DeckPrintPorts) {
	return async (id: string, wanted: Wanted, signal: AbortSignal, read: ReadDeck, workspace?: string): Promise<Response> => {
		const format = wanted.format === 'png' ? 'PNG' : 'PDF';
		try {
			const ready = await prepare(o, id, wanted, signal, read, workspace);
			if (ready instanceof Response) return ready;
			const result = await (wanted.format === 'png' ? o.capturePng : o.capturePdf)(ready.request, signal);
			if (result.ok) {
				const bytes = Buffer.from('png' in result ? result.png : ready.handout
					? await makeHandout(result.pdf, ready.handout, o.handoutGrid, signal)
					: result.pdf);
				return deckFile(ready.file, 'png' in result ? 'png' : 'pdf', { bytes, size: bytes.length });
			}
			console.error(`${id} 덱의 ${format}를 찍지 못했다(${result.stop === null ? '덱을 열지 못했다' : `정지 자리 ${result.stop + 1}`}): ${result.message}`);
			return failed(ready, result, format);
		} catch (error) {
			if (!signal.aborted) console.error(`${id} 덱의 ${format}를 찍지 못했다`, error);
			return plainText(503, `허브가 ${format}를 만들지 못했습니다. 잠시 뒤 다시 받아 주세요.`);
		}
	};
}
