import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as v from 'valibot';
import { runAutoBake } from './auto-bake-process.server.ts';
import { unlessAborted, type createDeckPdf, type ReadDeck } from './deck-pdf.server.ts';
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

/**
 * 실험의 덱을 구운 파일. 라이브의 자동 굽기와 같은 프로세스로 굽되 캐시까지 요청마다 새로 만든 폴더에 둬, 라이브의 굽기와 캐시 잠금을 다투지
 * 않는다. signal 이 끊기면 굽던 프로세스와 그것이 띄운 것까지 모두 끝난 뒤에 던진다
 */
async function bakeFile(hubRoot: string, contentRoot: string, id: string, { format, notes }: Baked, signal: AbortSignal): Promise<Response> {
	const dir = await mkdtemp(join(tmpdir(), 'ph-export-'));
	try {
		const stagingDir = join(dir, 'files');
		await mkdir(stagingDir);
		const built = await runAutoBake({ hubRoot, contentRoot, cacheDir: join(dir, 'cache'), stagingDir, id, notes }, signal);
		if (!built.ok) throw new Error(built.message);
		const bytes = await readFile(join(stagingDir, `deck.${format}`));
		return deckFile(id, format, { bytes, size: bytes.length });
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/**
 * 덱을 파일로 만들어 내려주는 함수. 셋째 인자가 실험의 이름이고, 없으면 라이브의 덱이다. 라이브와 실험, 세 형식을 통틀어 한 번에 하나만 만들고
 * 그동안 온 요청은 429 로 답한다. 받는 쪽이 끊으면 덱을 읽을 차례를 기다리는 중이어도 자리를 바로 비우고, 만드는 중이었으면 그 일이 모두 멈춘 뒤에
 * 비운다
 */
export function createDeckExport(o: DeckExportPorts) {
	let busy = false;
	return async (request: Request, id: string, workspace?: string): Promise<Response> => {
		const { signal } = request;
		const wanted = await wantedFile(request);
		if (wanted === null || o.deckIdIssue(id) || (workspace === undefined && wanted.format !== 'pdf')) return plainText(400, '내보낼 덱과 형식을 읽지 못했습니다.');
		if (busy) return plainText(429, '다른 파일을 만드는 중입니다. 끝난 뒤 다시 받아 주세요.');
		busy = true;
		let baking: Promise<Response> | undefined;
		try {
			const read = workspace === undefined ? o.live : o.workspace(workspace);
			if (wanted.format === 'pdf') return await o.pdf(id, wanted.pages, signal, read);
			// 실험을 닫아도 파일을 모두 읽을 때까지 고정 사본이 남아야 한다
			return await unlessAborted(signal, read((_, root) => {
				signal.throwIfAborted();
				baking = bakeFile(o.hubRoot, root, id, wanted, signal);
				return baking;
			}));
		} catch (error) {
			// 받는 쪽이 창을 닫았으면 알릴 곳이 없다
			if (!signal.aborted) console.error(`실험 ${workspace} 의 ${id} 덱을 굽지 못했다`, error);
			return plainText(503, '파일을 만들지 못했습니다. 덱 목록에서 문제를 확인한 뒤 다시 받아 주세요.');
		} finally {
			await baking?.catch(() => undefined);
			busy = false;
		}
	};
}
