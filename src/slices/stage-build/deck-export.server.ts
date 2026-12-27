import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { createDeckPdf, DeckPdfPorts } from './deck-pdf.server.ts';
import type { GenerationsJson } from './generation.wire.ts';
import type { PdfEngineJson } from './pdf-request.server.ts';
import { deckFile } from './serve.server.ts';

type Resources = {
	engine: PdfEngineJson;
	pdf: ReturnType<typeof createDeckPdf>;
	hubRoot: string;
	deckIdIssue(id: string): unknown;
	live: DeckPdfPorts['read'];
	workspace<T>(name: string, use: (snapshot: GenerationsJson, root: string) => Promise<T>): Promise<T>;
};
const fail = (message: string, status = 409) => new Response(message, { status, headers: { 'cache-control': 'no-store' } });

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
			const read: DeckPdfPorts['read'] = workspace === undefined ? o.live : (use) => o.workspace(workspace, use);
			if (format === 'pdf') return await o.pdf(request, id, { pages, read, engine: o.engine });
			// 실험을 닫아도 파일을 모두 읽을 때까지 고정 사본이 남아야 한다.
			const bytes = await read((_, root) => bakeFile(o.hubRoot, root, id, format, request.signal));
			return deckFile(id, format, { bytes, size: bytes.length });
		} catch {
			return fail('파일을 만들지 못했습니다. 덱과 작업 공간을 확인한 뒤 다시 시도하세요.', 503);
		} finally {
			running = false;
		}
	};
}
