import { join } from 'node:path';
import { runAutoBake } from './auto-bake-process.server.ts';
import { outsideSources } from './bake-output.server.ts';
import type { BakeJob } from './bake-queue.server.ts';
import { protectedRoots, type BakeSourcePorts, type Roots } from './bake-sources.server.ts';
import { restoreBake, withBakeStaging, type BakeComparisonJson, type BakeCompletionJson } from './bake-store.server.ts';
import type { LiveInput } from './live-input.server.ts';

export type LiveVerifier = {
	version(): Promise<BakeComparisonJson['version']>;
	compare(input: {
		url: string; htmlPath: string; zipPath: string; diagnosticsDir: string;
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
	different: number[];
};

/** 화면에는 내부 실패 글·경로·비교 수치가 가지 않는다. 한 자리가 두 형식에서 달라도 번호는 하나다. */
export function bakeStatus(record: BakeCompletionJson): BakeStatusJson {
	const { inputHash: input, verdict: { hasPlaceholder, comparison } } = record;
	const numbers = new Set<number>();
	for (const { stop } of comparison.failures) if (stop !== null) numbers.add(stop + 1);
	return {
		input, state: !comparison.ok ? 'failed' : hasPlaceholder ? 'placeholder' : 'ready',
		different: [...numbers].sort((a, b) => a - b)
	};
}

/**
 * 대기 중, 사본 작성 중, 대조 중, 큰 파일을 다시 해시하는 동안에도 입력은 바뀔 수 있다.
 * confirm은 매번 현재 덱과 실제 매체를 다시 대조하고, 일치하면 그때의 세대 id를 돌려준다.
 */
export async function publishLive(
	o: PublishOptions, job: BakeJob, source: LiveInput, confirm: () => Promise<string | null>, unchanged: () => boolean
): Promise<BakeStatusJson | 'busy' | 'changed' | 'rebuild' | null> {
	const { hubRoot, contentRoot, cacheDir, cachePath, dataDir, verifier } = o;
	const { id, signal } = job;
	const { segmentIds, hasPlaceholder } = source;
	const roots = { hubRoot, contentRoot };
	const sources = await protectedRoots(roots, o);
	if (await outsideSources(cachePath, sources) !== cacheDir) throw new Error('캐시 폴더가 바뀌었다');
	const current = async () => job.isCurrent() && await confirm() !== null && job.isCurrent();
	if (!await current()) return 'changed';
	const input = { ...roots, id, cacheDir, dataDir, sources, inputHash: source.input, segmentIds, hasPlaceholder, version: await verifier.version() };
	const restored = await restoreBake(input);
	let retry: 'busy' | 'rebuild' | undefined;
	const result = restored ?? await withBakeStaging(input, async (stagingDir) => {
		const start = await confirm();
		if (!start || !job.isCurrent()) return null;
		const built = await runAutoBake({ ...roots, cacheDir: cachePath, stagingDir, id }, signal);
		if (!job.isCurrent()) return null;
		if (!built.ok) {
			if (built.reason === 'busy') retry = 'busy';
			else throw new Error(built.message);
			return null;
		}
		const latest = await confirm();
		// 작업 중 무관한 파일만 바뀐 경우, 시작 때 또는 지금의 세대에서 같은 덱을 읽은 사본은 여전히 유효하다.
		if (!latest || !job.isCurrent()) return null;
		if (built.generationId !== latest && built.generationId !== start) {
			retry = 'rebuild';
			return null;
		}
		if (built.id !== id || built.deckHash !== source.deckHash || built.mediaHash !== source.mediaHash || built.hasPlaceholder !== hasPlaceholder ||
			built.stopSegmentIds.length !== segmentIds.length || built.stopSegmentIds.some((name, i) => name !== segmentIds[i])) return null;
		const diagnosticsDir = await outsideSources(join(cachePath, 'bake-diagnostics', id, source.input), sources);
		if (!job.isCurrent()) return null;
		const comparison = await verifier.compare({
			url: new URL('/decks/' + encodeURIComponent(id) + '/capture', o.origin).href,
			htmlPath: join(stagingDir, 'deck.html'), zipPath: join(stagingDir, 'deck.zip'), diagnosticsDir,
			canvas: source.canvas, segmentIds
		}, signal);
		return { htmlHash: built.htmlHash, zipHash: built.zipHash, verdict: { hasPlaceholder, comparison } };
	}, current, unchanged);
	if (!job.isCurrent()) return null;
	if (retry) return retry;
	return result && await current() ? bakeStatus(result) : 'changed';
}
