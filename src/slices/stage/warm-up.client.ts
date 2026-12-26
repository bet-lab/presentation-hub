import type { BakedDeck, BootDeck } from './boot.model.ts';
import { SceneLibrary } from './deck.model.ts';
import type { StageEffects } from './effects.client.ts';
import { segmentFiles } from './warm-up.wire.ts';

// 발표 문서가 아직 보이지 않은 구간의 파일을 미리 받아 둔다. 무대는 지금 구간과 앞뒤 구간만 올리므로, 발표 중에 허브와 연결이 끊기면
// 그 밖의 구간은 장면 코드가 없어 화면이 앞 장면에 멈춘다. 청중이 보는 움직임을 끊지 않도록 정지 자리에 서 있는 동안에만 하나씩 받는다.
// 받지 못한 파일은 남겨 두었다가 다음 자리에서 다시 받는다. 실패는 알리지 않는다(그 구간을 올릴 때 무대가 스스로 다시 받고, 그때의 실패를 알린다).

/** 자리에 닿은 뒤 받기를 시작할 때까지(ms). 이어서 넘기는 동안에는 받지 않는다 */
export const WARM_UP_REST_MS = 1500;
/** 한 파일을 받은 뒤 다음 파일까지(ms). 받은 코드가 도는 동안 입력과 프레임이 밀리지 않게 틈을 둔다 */
export const WARM_UP_GAP_MS = 50;
/** 이보다 큰 영상은 미리 받지 않는다. 브라우저의 캐시가 한 파일에 내주는 자리보다 크면 받아도 남지 않는다 */
export const CACHED_VIDEO_BYTES = 32 * 1024 * 1024;

/** 파일을 받는 길 */
export type DeckFiles = {
	/** 장면 청크를 불러 모듈로 남긴다 */
	importChunk(url: string): Promise<unknown>;
	/** 파일을 끝까지 받아 브라우저 캐시에 남긴다. 받지 못하거나 signal 이 끊으면 거절한다 */
	read(url: string, signal: AbortSignal): Promise<void>;
	/** media:<sha256> 를 주소로 바꾼다 */
	resolver(ref: string): string;
};

/** 파일 하나를 받는 일과 그 파일을 쓰는 구간의 번호(0부터) */
export type FileJob = {
	readonly segments: ReadonlySet<number>;
	run(signal: AbortSignal): Promise<unknown>;
};

export type WarmUp = {
	/** 그 구간의 정지 자리에 닿았다 */
	stand(segment: number): void;
	/** 그 구간으로 이동을 시작했다. 새로 받지 않고, 무대가 거기서 올릴 파일을 받던 중이면 끊는다 */
	leave(to: number): void;
	close(): void;
};

/**
 * 덱이 쓰는 파일을 구간의 차례로 받는 일. 같은 파일은 한 번만 받는다. 장면 코드와 그 스타일이 매체보다 먼저다. 코드는 작고, 없으면 화면이
 * 아예 서지 않는다. 구운 파일은 모두 문서 안에 있어 받을 것이 없다
 */
export function deckFileJobs(deck: Pick<BootDeck | BakedDeck, 'source' | 'scenes'>, files: DeckFiles): FileJob[] {
	if (!(deck.scenes instanceof SceneLibrary)) return [];
	const scenes = new Map<unknown, SceneLibrary['scenes'][number]>(deck.scenes.scenes.map((scene) => [scene.name.text, scene]));
	type Files = Map<string, { segments: Set<number>; run: FileJob['run'] }>;
	const code: Files = new Map();
	const media: Files = new Map();
	const add = (jobs: Files, url: string, segment: number, run: FileJob['run']): void => {
		const known = jobs.get(url);
		if (known) known.segments.add(segment);
		else jobs.set(url, { segments: new Set([segment]), run });
	};
	for (const [index, segment] of segmentFiles(deck.source.deck).entries()) {
		const scene = scenes.get(segment.scene);
		if (scene) {
			add(code, scene.js.href, index, () => files.importChunk(scene.js.href));
			for (const css of scene.css) add(code, css.href, index, (signal) => files.read(css.href, signal));
		}
		for (const ref of segment.media) {
			const url = files.resolver(ref);
			add(media, url, index, (signal) => files.read(url, signal));
		}
	}
	return [...code.values(), ...media.values()];
}

/** 정지 자리에 서 있는 동안 일을 하나씩 한다 */
export function createWarmUp(jobs: readonly FileJob[], effects: Pick<StageEffects, 'after'>): WarmUp {
	const waiting = [...jobs];
	let failed: FileJob[] = [];
	/** 지금 선 자리. 닿을 때마다 새 값이다 */
	let here: { readonly segment: number } | null = null;
	let busy: { readonly job: FileJob; readonly stop: AbortController } | null = null;
	let cancel: (() => void) | null = null;
	let closed = false;

	/** 그 구간에 설 때 무대가 올리는 파일인가. 같은 영상을 함께 받으면 무대의 읽기가 이 받기가 끝날 때까지 선다 */
	const staged = (job: FileJob, segment: number): boolean => [segment - 1, segment, segment + 1].some((near) => job.segments.has(near));
	const next = (segment: number): number => waiting.findIndex((job) => !staged(job, segment));
	const later = (ms: number): void => {
		cancel?.();
		cancel = here === null || busy !== null || next(here.segment) < 0 ? null : effects.after(ms, run);
	};
	const run = (): void => {
		cancel = null;
		if (here === null) return;
		const from = here;
		const at = next(from.segment);
		const job = waiting[at];
		if (job === undefined) return;
		waiting.splice(at, 1);
		const stop = new AbortController();
		busy = { job, stop };
		// 받는 길이 약속을 내기 전에 던져도 실패로 센다. 끊은 파일은 줄의 끝에 되돌려, 큰 파일 하나가 나머지를 막지 않게 한다
		void Promise.resolve().then(() => job.run(stop.signal)).catch(() => {
			if (stop.signal.aborted) waiting.push(job);
			else failed.push(job);
		}).then(() => {
			busy = null;
			// 받는 사이에 자리를 옮겼으면 새 자리에서 쉬는 시간을 다시 채운다
			later(here === from ? WARM_UP_GAP_MS : WARM_UP_REST_MS);
		});
	};
	const rest = (): void => {
		here = null;
		cancel?.();
		cancel = null;
	};
	return {
		stand: (segment) => {
			if (closed) return;
			here = { segment };
			waiting.push(...failed);
			failed = [];
			later(WARM_UP_REST_MS);
		},
		leave: (to) => {
			rest();
			if (busy !== null && staged(busy.job, to)) busy.stop.abort();
		},
		close: () => {
			closed = true;
			rest();
			busy?.stop.abort();
		}
	};
}

/** 주소가 내용으로 정해진 파일을 끝까지 받아 브라우저 캐시에 남긴다. 화면이 스스로 받는 것보다 뒤로 미룬다 */
export async function cacheFile(url: string, signal: AbortSignal, get: typeof fetch = fetch): Promise<void> {
	const response = await get(url, { signal, priority: 'low' });
	if (!response.ok) throw new Error(`파일을 받지 못했다(${response.status}): ${url}`);
	const video = response.headers.get('content-type')?.startsWith('video/') ?? false;
	if (video && Number(response.headers.get('content-length')) > CACHED_VIDEO_BYTES) await response.body?.cancel();
	else await response.arrayBuffer();
}
