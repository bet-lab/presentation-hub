import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as v from 'valibot';
import { runJsonChild } from '../../platform/child-json.server.ts';
import type { createDeckPrint, ReadDeck } from './deck-pdf.server.ts';
import { exportSelection, handout, script } from './export-selection.wire.ts';
import { deckFile, plainText } from './serve.server.ts';

// 라이브 전체의 HTML과 ZIP만 구워 둔 파일을 쓴다. 발표 구성을 고르면 여기서 새로 만든다.

/** PDF 창에서 본 누락이다. 빈 배열이면 누락을 보지 못했다. 이 칸을 보내지 않는 기존 호출은 그대로 찍는다. */
const missing = v.array(v.strictObject({
	segment: v.pipe(v.string(), v.nonEmpty()), number: v.pipe(v.number(), v.safeInteger(), v.minValue(1)), scene: v.pipe(v.string(), v.nonEmpty())
}));

/** 만들 파일. PDF 는 쪽을 가르는 단위를, HTML 과 ZIP 은 발표자 노트를 넣을지를 함께 적는다 */
const Wanted = v.union([
	v.strictObject({
		format: v.literal('png'), generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
		segment: v.pipe(v.string(), v.nonEmpty()), beat: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
		source: v.union([
			v.strictObject({ tag: v.pipe(v.string(), v.regex(/^"[a-f0-9]{64}"$/)) }),
			v.strictObject({ copy: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)) })
		])
	}),
	v.strictObject({ format: v.literal('pdf'), pages: v.union([v.picklist(['slide', 'stop']), handout, script]), missing: v.exactOptional(missing),
		selection: v.exactOptional(exportSelection),
		range: v.exactOptional(v.strictObject({
			...exportSelection.entries,
			ids: v.pipe(v.array(v.pipe(v.string(), v.nonEmpty())), v.nonEmpty())
		}))
	}),
	v.strictObject({ format: v.picklist(['html', 'zip']), notes: v.boolean(), selection: v.exactOptional(exportSelection) })
]);
type Baked = Exclude<v.InferOutput<typeof Wanted>, { format: 'pdf' | 'png' }>;

/** 파일을 만드는 데 받는 것. live 와 workspace(이름) 는 라이브와 그 실험의 세대와 내용 폴더를 함께 읽는 구간이다. signal 이 끊기면 실험을 열지 않는다 */
type DeckExportPorts = {
	print: ReturnType<typeof createDeckPrint>;
	hubRoot: string;
	deckIdIssue(id: string): unknown;
	live: ReadDeck;
	workspace(name: string, signal: AbortSignal): ReadDeck;
};

/** 요청 본문에 적은 파일. JSON 이 아니거나 꼴이 다르면 null 이다. 다른 사이트의 폼은 JSON 을 보낼 수 없다 */
async function wantedFile(request: Request) {
	if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return null;
	const body: unknown = await request.json().catch(() => null);
	return v.is(Wanted, body) ? body : null;
}

/**
 * 굽기 명령으로 만든 파일. 청한 형식만 굽는다. HTML 에 넣을 수 없을 만큼 큰 영상이 있는 덱도 ZIP 은 만들 수 있다. 캐시까지 요청마다 새로
 * 만든 폴더에 둬 라이브의 자동 굽기와 캐시 잠금을 다투지 않는다. signal 이 끊기면 명령과 그것이 띄운 것까지 모두 끝난 뒤에 던진다
 */
async function bakeFile(hubRoot: string, contentRoot: string, id: string, { format, notes, selection }: Baked, signal: AbortSignal, pins: readonly string[]): Promise<Response> {
	const dir = await mkdtemp(join(tmpdir(), 'ph-export-'));
	try {
		const file = join(dir, `deck.${format}`);
		const mode = format === 'zip' ? 'folder' : 'inline';
		const baked = await runJsonChild({
			command: process.execPath,
			args: [join(hubRoot, 'build/bake.js'), ...(selection ? ['--hub-export'] : []), id, '--content', contentRoot, '--mode', mode, '--out', file, ...(notes ? [] : ['--no-notes'])],
			cwd: hubRoot, env: { ...process.env, HUB_CACHE_DIR: join(dir, 'cache') }, input: selection ? { selection, pins } : null,
			...(!selection && { text: true }), timeoutMs: 180_000, ownGroup: true, signal
		});
		if (!baked.ok) {
			await baked.lingering?.gone();
			throw new Error(baked.message);
		}
		if (selection && baked.value !== 'ready') {
			switch (baked.value) {
				case 'export-changed': return Response.json({ changed: true }, { status: 409 });
				case 'embedded-data-too-large': return plainText(409, 'HTML 크기 한도를 넘었습니다. ZIP으로 받아 주세요.');
				case 'deck-empty': return plainText(409, '내보낼 슬라이드가 없습니다. 다른 발표 구성을 선택하세요.');
				case 'scene-version':
				case 'scene-missing': return plainText(409, '지원하지 않는 장면이 있습니다. 편집기에서 슬라이드를 확인한 뒤 다시 받아 주세요.');
				default: throw new Error('굽기 실패: ' + String(baked.value));
			}
		}
		const bytes = await readFile(file);
		return deckFile(id, format, { bytes, size: bytes.length });
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/** work 를 기다리되, signal 이 끊기면 곧바로 그 까닭을 던진다 */
const unlessAborted = <T>(signal: AbortSignal, work: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
	const leave = (): void => reject(signal.reason);
	if (signal.aborted) leave();
	signal.addEventListener('abort', leave, { once: true });
	void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
});

/**
 * 덱을 파일로 만들어 내려주는 함수. 셋째 인자가 실험의 이름이고, 없으면 라이브의 덱이다. 라이브와 실험, 모든 형식을 통틀어 한 번에 하나만 만들고
 * 그동안 온 요청은 429 로 답한다. 받는 쪽이 끊으면 덱을 읽을 차례를 기다리는 중이어도 자리를 바로 비우고, 읽거나 만들기 시작했으면 그 일이 모두
 * 멈춘 뒤에 비운다
 */
export function createDeckExport(o: DeckExportPorts) {
	let busy = false;
	return async (request: Request, id: string, workspace?: string): Promise<Response> => {
		const { signal } = request;
		const runs = new URL(request.url).searchParams.getAll('run');
		if (request.method === 'GET') {
			if (o.deckIdIssue(id) || runs.length > 1) return plainText(400, '덱과 발표 구성을 확인해 주세요.');
			const read = workspace === undefined ? o.live : o.workspace(workspace, signal);
			return o.print(id, { format: 'preview', run: runs[0] ?? '' }, signal, read, workspace);
		}
		const wanted = await wantedFile(request);
		if (wanted === null || runs.length || o.deckIdIssue(id) || (wanted.format === 'pdf' && wanted.range && wanted.selection) ||
			(workspace === undefined && wanted.format !== 'pdf' && wanted.format !== 'png' && !wanted.selection?.run)) {
			return plainText(400, '내보낼 덱과 형식을 읽지 못했습니다.');
		}
		if (busy) return plainText(429, '다른 파일을 만드는 중입니다. 끝난 뒤 다시 받아 주세요.');
		busy = true;
		/** 차례가 와서 시작한 일 */
		let started: Promise<unknown> | undefined;
		const read: ReadDeck = (use) => unlessAborted(signal, (workspace === undefined ? o.live : o.workspace(workspace, signal))((snapshot, root) => {
			// 차례를 기다리다 끊은 덱은 읽지 않는다. 라이브의 쓰기를 붙들지도 않는다
			signal.throwIfAborted();
			const work = use(snapshot, root);
			started = work;
			return work;
		}));
		try {
			if (wanted.format === 'pdf' || wanted.format === 'png') return await o.print(id, wanted, signal, read, workspace);
			const bake = async (root: string, generation?: { id: string; pins?: readonly string[] }) => {
				signal.throwIfAborted();
				if (wanted.selection && wanted.selection.generation !== generation?.id) {
					return Response.json({ changed: true }, { status: 409 });
				}
				return bakeFile(o.hubRoot, root, id, wanted, signal, generation?.pins ?? []);
			};
			// 실험은 파일을 읽을 때까지 사본을 붙든다. 라이브는 자식이 실제 원문과 세대를 대조하므로 반영을 막지 않는다.
			if (workspace !== undefined) return await read(({ generation }, root) => bake(root, generation?.manifest));
			const source = await read(async ({ generation }, root) => ({ root, manifest: generation?.manifest }));
			return await bake(source.root, source.manifest);
		} catch (error) {
			// 받는 쪽이 창을 닫았으면 알릴 곳이 없다
			if (!signal.aborted) console.error(`${workspace ?? '라이브'}의 ${id} 덱을 굽지 못했다`, error);
			return plainText(503, '파일을 만들지 못했습니다. 덱 목록에서 문제를 확인한 뒤 다시 받아 주세요.');
		} finally {
			await started?.catch(() => undefined);
			busy = false;
		}
	};
}
