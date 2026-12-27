import { once } from 'node:events';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { readAutoBakeRequest, type AutoBakeRequestJson, type AutoBakeResultJson } from './auto-bake.wire.ts';
import { buildDeck, type BakePorts } from './bake-command.server.ts';
import { withoutNotes } from './bake-notes.wire.ts';
import { stagingFolder, withBakeLock, writeStaged } from './bake-output.server.ts';
import { bakeInputHashes, protectedRoots } from './bake-sources.server.ts';
import { pinsOfKeys } from './pinned-scene.values.ts';

const failed = (message: string): AutoBakeResultJson => ({ ok: false, reason: 'failed', message });

/** 자식에서만 실행한다. 잠금 안에서 한 사본을 얻어 두 파일을 완성한다. 게시와 실패한 폴더 처리는 서버 몫이다. */
export async function autoBake(req: AutoBakeRequestJson, ports: BakePorts): Promise<AutoBakeResultJson> {
	const { hubRoot, contentRoot, stagingDir, id } = req;
	const issue = ports.deckIdIssue(id);
	if (issue) return failed(`[${issue.rule}] ${issue.message}`);
	const roots = { hubRoot, contentRoot };
	const sources = await protectedRoots(roots, ports);
	const stage = await stagingFolder(stagingDir, sources);
	return withBakeLock<AutoBakeResultJson>(req.cacheDir, [...sources, stage], async (cacheDir, cache) => {
		const protectedPaths = [...sources, cache];
		if (await stagingFolder(stagingDir, protectedPaths) !== stage) return failed('자동 굽기 폴더가 바뀌었다');
		const inlineDir = join(cacheDir, 'inline');
		const folderDir = join(cacheDir, 'folder');
		const pins = req.pins && { pins: pinsOfKeys(contentRoot, req.pins) };
		const result = await buildDeck({ ...roots, cacheDir, ...pins }, id, ports, async (input, build, { generationId, deck }) => {
			const data = req.notes === false ? withoutNotes(input.data) : input.data;
			if (!data) return { ok: false as const, errors: [{ rule: 'notes', message: '발표자 노트를 빼지 못했다' }] };
			const pair = await ports.bakePair(roots, { ...input, data, inlineDir, folderDir }, build);
			if (!pair.ok) return pair;
			const { media, data: { aliases, presenter } } = input;
			const segmentIds = deck.segments.map((segment) => segment.id);
			return {
				ok: true as const, pair, id, generationId, title: presenter.title, theme: deck.theme, canvas: presenter.canvas,
				segmentIds, stopSegmentIds: presenter.stops.map(({ segment }) => segmentIds[segment]),
				hasPlaceholder: deck.segments.some((segment) => segment.scene === 'placeholder'),
				media, aliases, ...bakeInputHashes(deck, { media, aliases })
			};
		});
		if (!result.ok) return failed(result.errors.map((e) => `[${e.rule}] ${e.message}`).join('\n'));
		if (await stagingFolder(stagingDir, protectedPaths) !== stage) return failed('자동 굽기 폴더가 바뀌었다');
		const { pair, ...meta } = result;
		const htmlHash = await writeStaged(stage, protectedPaths, { dir: inlineDir, mode: 'inline', files: pair.inline });
		const zipHash = await writeStaged(stage, protectedPaths, { dir: folderDir, mode: 'folder', files: pair.folder });
		return { ...meta, htmlHash, zipHash };
	}, (message) => ({ ok: false, reason: 'busy', message }));
}

/** 표준 출력에는 답 한 줄만 남긴다. 의존성이 쓰는 기록은 표준 오류로 돌린다. */
export async function autoBakeMain(stdin: NodeJS.ReadableStream, stdout: NodeJS.WritableStream, ports: BakePorts): Promise<void> {
	console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);
	const lines = createInterface({ input: stdin, crlfDelay: Infinity });
	let reply: AutoBakeResultJson;
	try {
		const { value } = await lines[Symbol.asyncIterator]().next();
		const req = readAutoBakeRequest(JSON.parse(value ?? ''), isAbsolute);
		reply = req ? await autoBake(req, ports) : failed('자동 굽기 요청의 꼴이 맞지 않다');
	} catch (error) {
		reply = failed(error instanceof Error ? error.message : String(error));
	} finally {
		lines.close();
	}
	if (!stdout.write(`${JSON.stringify(reply)}\n`)) await once(stdout, 'drain');
}
