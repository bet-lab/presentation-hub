import { stopPlaces } from './stop-places.server.ts';
import { join } from 'node:path';
import { runAutoBake } from './auto-bake-process.server.ts';
import { outsideSources } from './bake-output.server.ts';
import type { BakeJob } from './bake-queue.server.ts';
import { protectedRoots, type BakeSourcePorts, type Roots } from './bake-sources.server.ts';
import { publicationStamp, readBakeOutput, withBakeStaging, type BakeComparisonJson, type BakeCompletionJson } from './bake-store.server.ts';
import type { LiveInput } from './live-input.server.ts';

export type LiveVerifier = {
	version(): Promise<BakeComparisonJson['version']>;
	compare(input: {
		url: string; htmlPath: string | null; zipPath: string; diagnosticsDir: string;
		canvas: { w: number; h: number }; segmentIds: string[];
	}, signal?: AbortSignal): Promise<BakeComparisonJson>;
	close(): Promise<void>;
};

export type PublishOptions = Roots & BakeSourcePorts & {
	cachePath: string;
	cacheDir: string;
	dataDir: string;
	origin: string;
	verifier: LiveVerifier;
};

export type BakeStatusJson = {
	input: string;
	state: 'checking' | 'ready' | 'failed' | 'placeholder' | 'empty';
	html?: 'too-large';
	different: number[];
	unchecked?: number[];
	places?: { reason: 'different' | 'unchecked' | 'migration'; segment: string; beat: number; label: string }[];
};

/** 굽기 자식은 덱이 쓰지 않는 장면도 읽는다. 대조·게시 실패와 구별한다. */
type Interrupted = 'busy' | 'rebuild' | { childFailure: string };

/** 화면에는 내부 실패 글·경로·비교 수치가 가지 않는다. 한 자리가 두 형식에서 달라도 번호는 하나다. */
export function bakeStatus(record: BakeCompletionJson, sourceIndices?: readonly number[], firstPage?: number): BakeStatusJson {
	const { inputHash: input, verdict: { hasPlaceholder, comparison } } = record;
	const different = new Set<number>();
	const unchecked = new Set<number>();
	for (const { stop, phase } of comparison.failures) {
		if (stop === null) continue;
		if (phase === 'compare' || phase === 'repaint') different.add(stop + 1);
		else unchecked.add(stop + 1);
	}
	// 한 형식에서 이미 차이를 확인했으면 같은 번호를 미확인으로도 표시하지 않는다.
	for (const number of different) unchecked.delete(number);
	const sorted = (numbers: Set<number>) => [...numbers].sort((a, b) => a - b);
	const places = (['different', 'unchecked'] as const).flatMap((reason) =>
		stopPlaces(record.segmentIds, reason === 'different' ? different : unchecked, sourceIndices, firstPage).map((place) => ({ ...place, reason })));
	return {
		...(record.htmlHash === null && { html: 'too-large' }),
		...(places.length ? { places } : {}),
		input, state: !comparison.ok ? 'failed' : hasPlaceholder ? 'placeholder' : 'ready',
		different: sorted(different),
		...(unchecked.size ? { unchecked: sorted(unchecked) } : {})
	};
}

/**
 * 대기 중, 사본 작성 중, 대조 중, 큰 파일을 다시 해시하는 동안에도 입력은 바뀔 수 있다.
 * confirm은 매번 현재 덱과 실제 매체를 다시 대조하고, 일치하면 그때의 세대 id를 돌려준다.
 * pins 는 마지막으로 확인한 세대가 가진 묶은 장면의 열쇠다. 굽는 자식이 같은 세대를 짓게 한다.
 * observedPublication은 보관본 변경 알림으로 들어온 판이다. 그 판 자체의 실패로 두 허브가 서로 재시작하지 않는다.
 */
export async function publishLive(
	o: PublishOptions, job: BakeJob, source: LiveInput, confirm: () => Promise<string | null>, unchanged: () => boolean,
	observedPublication?: string,
	pins: () => readonly string[] = () => []
): Promise<{ bake: BakeStatusJson; stamp: string } | Interrupted | 'changed' | null> {
	const { hubRoot, contentRoot, cacheDir, cachePath, dataDir, verifier } = o;
	const { id, signal } = job;
	const { segmentIds, hasPlaceholder } = source;
	const roots = { hubRoot, contentRoot };
	const sources = await protectedRoots(roots, o);
	if (await outsideSources(cachePath, sources) !== cacheDir) throw new Error('캐시 폴더가 바뀌었다');
	// 복원·비교 중 다른 프로세스가 게시하면 그 판을 다시 검증한다. 직접 게시했을 때만 기준을 옮긴다.
	let stamp = publicationStamp(o, id);
	const current = async () => job.isCurrent() && await confirm() !== null && job.isCurrent() && stamp === publicationStamp(o, id);
	if (!await current()) return 'changed';
	let interrupted: Interrupted | undefined;
	const input = {
		...roots, id, cacheDir, dataDir, sources, inputHash: source.input, segmentIds, hasPlaceholder,
		version: await verifier.version(), onPublish: () => { stamp = publicationStamp(o, id); },
		onBusy: () => { interrupted = 'busy'; }
	};
	const stored = await readBakeOutput(input);
	const restored = stored?.restored;
	// 재시작·입력 재검사 때는 환경에 따라 달라질 실패만 다시 시도한다. 보존한 기록 자체는 유효하다.
	const transient = restored?.verdict.comparison.failures.some(({ phase }) =>
		phase === 'archive-io' || phase === 'open' || phase === 'ready' || phase === 'request' || phase === 'font' || phase === 'media' || phase === 'capture');
	const reusable = transient && observedPublication !== stamp ? null : restored;
	const build = async (stagingDir: string) => {
		const start = await confirm();
		if (!start || !job.isCurrent()) return null;
		const built = await runAutoBake({ ...roots, cacheDir: cachePath, stagingDir, id, pins: [...pins()] }, signal, job.shutdown);
		if (!job.isCurrent()) return null;
		if (!built.ok) {
			if (built.reason === 'busy') interrupted = 'busy';
			else if (built.reason === 'failed') interrupted = { childFailure: built.message };
			else throw new Error(built.message);
			return null;
		}
		const latest = await confirm();
		// 작업 중 무관한 파일만 바뀐 경우, 시작 때 또는 지금의 세대에서 같은 덱을 읽은 사본은 여전히 유효하다.
		if (!latest || !job.isCurrent()) return null;
		if (built.generationId !== latest && built.generationId !== start) {
			interrupted = 'rebuild';
			return null;
		}
		if (built.id !== id || built.deckHash !== source.deckHash || built.mediaHash !== source.mediaHash || built.hasPlaceholder !== hasPlaceholder ||
			built.stopSegmentIds.length !== segmentIds.length || built.stopSegmentIds.some((name, i) => name !== segmentIds[i])) return null;
		return { htmlHash: built.htmlHash, zipHash: built.zipHash };
	};
	const result = reusable ?? await withBakeStaging(input, async (stagingDir) => {
		// 다른 검증기의 판정을 함께 보관할 때는 같은 출력을 직접 비교한다.
		const output = stored?.stageShared ? await stored.stageShared(stagingDir, signal) : await build(stagingDir);
		if (!output || (stored?.stageShared && !await current())) return null;
		// 링크 뒤의 ..를 join이 먼저 접지 않도록, 굽는 동안 바뀌지 않은 실제 캐시에 비교 그림을 둔다.
		if (await outsideSources(cachePath, sources, undefined, false) !== cacheDir) throw new Error('캐시 폴더가 바뀌었다');
		const diagnosticsDir = await outsideSources(join(cacheDir, 'bake-diagnostics', id, source.input), sources);
		if (!job.isCurrent()) return null;
		const comparison = await verifier.compare({
			url: new URL('/decks/' + encodeURIComponent(id) + '/capture', o.origin).href,
			htmlPath: output.htmlHash === null ? null : join(stagingDir, 'deck.html'), zipPath: join(stagingDir, 'deck.zip'), diagnosticsDir,
			canvas: source.canvas, segmentIds
		}, signal);
		return { ...output, verdict: { hasPlaceholder, comparison } };
	}, current, unchanged);
	if (!job.isCurrent()) return null;
	if (interrupted) return interrupted;
	return result && stamp && await current() ? { bake: bakeStatus(result, source.sourceIndices, source.firstPage), stamp } : 'changed';
}
