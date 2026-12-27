import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import * as v from 'valibot';
import type { createDeckPdf, ReadDeck } from './deck-pdf.server.ts';
import { deckFile, plainText } from './serve.server.ts';

// 덱 목록의 「내보내기」가 받을 때마다 만드는 파일. 라이브의 HTML 과 ZIP 은 저장할 때 구워 두므로(live-bakes) 여기서는 PDF 만 만든다. 굽지 않는
// 실험은 세 형식을 모두 만든다.

/** 만들 파일. PDF 는 쪽을 가르는 단위를, HTML 과 ZIP 은 발표자 노트를 넣을지를 함께 적는다 */
const Wanted = v.union([
	v.strictObject({ format: v.literal('pdf'), pages: v.picklist(['slide', 'stop']) }),
	v.strictObject({ format: v.picklist(['html', 'zip']), notes: v.boolean() })
]);
type Baked = Exclude<v.InferOutput<typeof Wanted>, { format: 'pdf' }>;

/** 파일을 만드는 데 받는 것. live 와 workspace(이름) 는 라이브와 그 실험의 세대와 내용 폴더를 함께 읽는 구간이다 */
type DeckExportPorts = {
	pdf: ReturnType<typeof createDeckPdf>;
	hubRoot: string;
	deckIdIssue(id: string): unknown;
	live: ReadDeck;
	workspace(name: string): ReadDeck;
};

/** 요청 본문에 적은 파일. JSON 이 아니거나 꼴이 다르면 null 이다. 다른 사이트의 폼은 JSON 을 보낼 수 없다 */
async function wantedFile(request: Request) {
	if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return null;
	const body: unknown = await request.json().catch(() => null);
	return v.is(Wanted, body) ? body : null;
}

/** 굽기 명령으로 만든 파일. 명령은 허브가 고른 내용 폴더와 요청마다 새로 만든 폴더만 받는다. 캐시도 그 폴더에 둬 라이브의 자동 굽기와 잠금을 다투지 않는다 */
async function bakeFile(hubRoot: string, root: string, id: string, { format, notes }: Baked, signal: AbortSignal) {
	const dir = await mkdtemp(join(tmpdir(), 'ph-export-'));
	try {
		const file = join(dir, `deck.${format}`);
		await promisify(execFile)(process.execPath, [
			join(hubRoot, 'build/bake.js'), id, '--content', root, '--mode', format === 'zip' ? 'folder' : 'inline', '--out', file, ...(notes ? [] : ['--no-notes'])
		], { cwd: hubRoot, env: { ...process.env, HUB_CACHE_DIR: join(dir, 'cache') }, timeout: 180_000, signal });
		return await readFile(file);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/**
 * 덱을 파일로 만들어 내려주는 함수. 셋째 인자가 실험의 이름이고, 없으면 라이브의 덱이다. PDF 는 라이브와 실험이 한 자리에서 차례로 찍는다.
 * 실험의 HTML 과 ZIP 도 한 번에 하나만 굽고, 그동안 온 요청은 429 로 답한다
 */
export function createDeckExport(o: DeckExportPorts) {
	let baking = false;
	return async (request: Request, id: string, workspace?: string): Promise<Response> => {
		const wanted = await wantedFile(request);
		if (wanted === null || o.deckIdIssue(id) || (workspace === undefined && wanted.format !== 'pdf')) return plainText(400, '내보낼 덱과 형식을 읽지 못했습니다.');
		const read = workspace === undefined ? o.live : o.workspace(workspace);
		if (wanted.format === 'pdf') return o.pdf(id, wanted.pages, request.signal, read);
		if (baking) return plainText(429, '다른 파일을 만드는 중입니다. 끝난 뒤 다시 받아 주세요.');
		baking = true;
		try {
			// 실험을 닫아도 파일을 모두 읽을 때까지 고정 사본이 남아야 한다
			const bytes = await read((_, root) => bakeFile(o.hubRoot, root, id, wanted, request.signal));
			return deckFile(id, wanted.format, { bytes, size: bytes.length });
		} catch (error) {
			// 받는 쪽이 창을 닫았으면 알릴 곳이 없다
			if (!request.signal.aborted) console.error(`실험 ${workspace} 의 ${id} 덱을 굽지 못했다`, error);
			return plainText(503, '파일을 만들지 못했습니다. 덱 목록에서 문제를 확인한 뒤 다시 받아 주세요.');
		} finally {
			baking = false;
		}
	};
}
