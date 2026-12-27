import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { captureThemeIssue, playerDocument } from './serve.server.ts';
import { deckCanvas, isJsonValue, sceneMetasOf, type GenerationsJson } from './generation.wire.ts';
import { holdGeneration } from './generation-use.server.ts';
import type { PdfEngineJson, PdfPorts, PdfRequestJson, PdfResultJson } from './pdf-command.server.ts';

type Use<T> = (snapshot: GenerationsJson, root: string) => Promise<T>;
type Resources = Pick<PdfPorts, 'expandDeck' | 'openDeck'> & {
	engine: PdfEngineJson;
	capturePdf(input: PdfRequestJson, signal: AbortSignal): Promise<PdfResultJson>;
	hubRoot: string;
	cacheDir: string;
	deckIdIssue(id: string): unknown;
	live<T>(use: Use<T>): Promise<T>;
	workspace<T>(name: string, use: Use<T>): Promise<T>;
};
const types = { pdf: 'application/pdf', zip: 'application/zip', html: 'text/html' };
const fail = (message: string, status = 409) => new Response(message, { status, headers: { 'cache-control': 'no-store' } });

/** 쓰기와 직렬화하는 구간에서는 원문과 세대만 고정한다. 촬영을 기다리느라 편집을 막지 않는다. */
async function preparePdf(o: Resources, snapshot: GenerationsJson, contentRoot: string, id: string, slides: boolean) {
	const { generation } = snapshot;
	if (!generation) return null;
	const scenes = sceneMetasOf(snapshot);
	const { opened, derived } = await o.openDeck({ hubRoot: o.hubRoot, contentRoot, id, scenes });
	if (!opened.ok || captureThemeIssue(generation, opened.deck.theme) || !isJsonValue(opened.deck)) return null;
	const canvas = deckCanvas(opened.deck);
	const plan = o.expandDeck(opened.deck, scenes);
	if (!canvas || 'errors' in plan || !plan.stops.length) return null;
	const generationId = generation.manifest.id;
	await holdGeneration(o.cacheDir, generationId);
	const indices = plan.stops.flatMap((stop, i) => plan.stops[i + 1]?.segment === stop.segment ? [] : [i]);
	return {
		hubRoot: o.hubRoot, contentRoot, generationDir: generation.dir, generationId, canvas, title: opened.deck.title, engine: o.engine,
		document: await playerDocument({ generation, mode: 'capture', opened, derived }),
		path: slides ? { stops: plan.stops.length, indices } : null
	};
}

/** 굽기 명령은 허브가 고른 작업 사본과 요청마다 새로 만든 출력 폴더만 받는다. */
async function bakeFile(hubRoot: string, root: string, id: string, format: 'html' | 'zip', signal: AbortSignal) {
	const dir = await mkdtemp(join(tmpdir(), 'ph-export-'));
	try {
		const file = join(dir, 'deck.' + format);
		await promisify(execFile)(process.execPath, [
			join(hubRoot, 'build/bake.js'), id, '--content', root, '--mode', format === 'zip' ? 'folder' : 'inline', '--out', file
		], { cwd: hubRoot, timeout: 180_000, signal });
		return await readFile(file);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

export function createDeckExport(o: Resources) {
	const read = <T>(name: string | undefined, use: Use<T>) => name === undefined ? o.live(use) : o.workspace(name, use);
	let running = false;
	return async (request: Request, id: string, workspace?: string) => {
		const query = new URL(request.url).searchParams;
		const format = query.get('format'), pages = query.get('pages') ?? 'slide';
		if ((!workspace && format !== 'pdf') || request.headers.get('x-hub-export') !== '1' || o.deckIdIssue(id) ||
			(format !== 'pdf' && format !== 'html' && format !== 'zip') || (pages !== 'slide' && pages !== 'stop')) {
			return fail('내보낼 덱과 형식을 확인하세요.', 400);
		}
		if (running) return fail('다른 파일을 만드는 중입니다. 잠시 뒤 다시 시도하세요.', 429);
		running = true;
		try {
			let bytes: Uint8Array;
			if (format === 'pdf') {
				const ready = await read(workspace, (snapshot, root) => preparePdf(o, snapshot, root, id, pages === 'slide'));
				if (!ready) return fail('덱과 테마가 준비된 뒤 다시 시도하세요.');
				const result = await o.capturePdf(ready, request.signal);
				if (!result.ok) return fail('PDF를 만들지 못했습니다. 덱의 그림과 글꼴을 확인하세요.');
				bytes = result.pdf;
			} else {
				// 실험을 닫아도 파일을 모두 읽을 때까지 고정 사본이 남아야 한다.
				bytes = await read(workspace, (_, root) => bakeFile(o.hubRoot, root, id, format, request.signal));
			}
			return new Response(new Uint8Array(bytes), { headers: {
				'content-type': types[format], 'content-disposition': 'attachment; filename="' + id + '.' + format + '"',
				'cache-control': 'no-store', 'x-content-type-options': 'nosniff'
			} });
		} catch {
			return fail('파일을 만들지 못했습니다. 덱과 작업 공간을 확인한 뒤 다시 시도하세요.', 503);
		} finally {
			running = false;
		}
	};
}
