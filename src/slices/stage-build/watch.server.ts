import { join } from 'node:path';
import { createBuildQueue } from './build-queue.server.ts';
import { runBuilder } from './builder-process.server.ts';
import { rememberGeneration, withGenerationJob } from './generation-use.server.ts';
import { TrackedPath, type DrawingSignaturesJson } from './generation.values.ts';
import { pathScopeOf, realOrSame } from './path-scope.server.ts';
import {
	buildEventOf,
	type BuildEventJson,
	type BuildJson,
	type BuildRequestJson,
	type BuiltGenerationJson,
	type FontNoticeFolderJson,
	type GenerationsJson,
	type SourcePinJson
} from './generation.wire.ts';
import { createLostChanges } from './lost-changes.server.ts';
import { pinOf } from './pinned-scene.values.ts';
import { pictureCodes } from './picture-codes.server.ts';
import { createPinWatch } from './pin-watch.server.ts';
import { coversPins, sceneCommit, usedIn } from './pinned-scenes.server.ts';
import { affected, liveSourcePins, sourceChanges, type SourceUse } from './source-check.server.ts';
import { serveGenerationFile } from './serve.server.ts';
import { DEFAULT_WATCH_MODE, watchTree, type TreeWatch, type WatchMode } from './tree-watch.server.ts';

// 감시 빌드('계획에서 정한 것'의 1단계의 감시). 세대 id 와 설치 표식에 드는 파일이 바뀌면 다시 빌드한다.
// 감시는 늘 있는 위쪽 폴더(허브의 src/, 내용 뿌리)에 걸고, 바뀐 경로는 TrackedPath.parse 로 가린다.
// 아직 없는 폴더(themes/)에는 감시를 걸 수 없고, 폴더째 지웠다 다시 만들면 바뀐 경로가 그 폴더 이름으로 온다.
// 감시를 거는 방식은 기기마다 다르다(tree-watch.server.ts).
// 덱과 라이브러리는 세대에 들지 않는다. 그것들이 부르는 커밋에 묶은 장면이 세대에 없을 때만 빌드를 부른다(pin-watch.server.ts).

/** 변화가 멈춘 뒤 빌드를 시작하기까지 */
const SETTLE_MS = 150;
/** 빌더 프로세스의 제한 시간 */
const BUILD_TIMEOUT_MS = 120_000;
/** 기기 탓으로 끊긴 빌드를 다시 시작하기까지. 잇달아 끊기면 다음 값으로 넘어가고 마지막 값에 머문다 */
const RETRY_MS: readonly number[] = [10_000, 30_000, 60_000, 300_000];

/**
 * 감시가 받은 변화 하나. path 는 감시를 건 폴더(허브의 src/, 내용 뿌리) 기준의 상대 경로이고, 이름 없이 온 알림은 null 이다.
 * build 는 세대에 드는 변화인지다. 그 변화로 빌드를 부르거나, 이미 시작한 빌드가 그 변화를 읽었다
 */
export type WatchChangeJson = { base: 'hub-src' | 'content'; path: string | null; build: boolean };

export type Generations = {
	/** 첫 빌드가 끝날 때까지 기다린 뒤, 마지막으로 성공한 세대와 마지막 빌드 시도의 결과를 준다 */
	current(): Promise<GenerationsJson>;
	/**
	 * current 와 같고, 그 세대의 장면 코드(scenes/ 전체)와 내용이 모두 같은 커밋도 준다. 빌더의 답은 다른 커밋에서도 다시 쓰므로 물을 때마다
	 * 정한다. 그 세대를 지은 뒤 장면이 바뀌었거나 커밋하지 않은 장면 변경이 있으면 null 이다
	 */
	withCommit(): Promise<GenerationsJson & { commit: string | null }>;
	/** 캐시에 있는 세대의 파일. 세대 폴더 밖이나 없는 파일은 404 다 */
	file(generation: string, path: string): Promise<Response>;
	/**
	 * 감시가 받은 변화로 기다리는 빌드도 도는 빌드도 없을 때 풀린다. 그 빌드들의 onBuild 는 풀리기 전에 불린다.
	 * 감시가 아직 받지 못한 변화는 모른다. 변화 콜백(onChange) 안에서 부르면 그 변화의 빌드가 끝났다는 보장이 없다
	 * (콜백은 그 변화를 차례에 넣기 전에 불린다. 그때 도는 빌드도 기다리는 빌드도 없으면 바로 풀리고, 있으면 그 빌드들을 기다린다).
	 * 라이브 굽기는 이때 마지막 빌드의 성공과 세대 서명을 확인한다
	 */
	idle(): Promise<void>;
	/** 세대 사본과 원본을 동기 대조한다. 감시가 아직 모르는 관련 저장은 같은 큐로 보낸다. */
	confirmSources(source: SourceUse): boolean;
	/** 마지막 세대가 지금 파일로 지은 것인지. source를 주면 해당 장면과 테마의 입력만 대조한다. 빌드를 부르지 않는다. */
	settled(source?: SourceUse): boolean;
	/** 사본의 세대가 알려진 세대와 다를 때(예를 들어 허브 HEAD 변경) 다시 대조한다. */
	rebuild(): void;
	/** 감시를 멈추고, 도는 빌드를 끝낸다 */
	close(): Promise<void>;
};

type Options = {
	settings: BuildRequestJson;
	builderJs: string;
	onBuild(event: BuildEventJson): void;
	/** 작업 공간의 덱 변경은 세대 빌드를 예약하지 않고 목록과 비교 입력에만 알린다. 어느 덱인지 모르면 null 이다. */
	onDeckChange?(ids: ReadonlySet<string> | null): void;
	/** 감시가 변화를 받을 때마다 받은 차례대로 부른다. 라이브 굽기는 영향 받은 덱의 앞선 판정을 거둔다 */
	onChange?(change: WatchChangeJson, affects: (source: SourceUse) => boolean): void;
	/** 감시의 방식. 없으면 이 기기의 것(tree-watch.server.ts)이다. 시험이 다른 기기의 길을 볼 때 고른다. 서버는 쓰지 않는다 */
	watchMode?: WatchMode | undefined;
	/** 끊긴 빌드를 다시 시작하기까지. 시험만 짧게 준다 */
	retryMs?: readonly number[] | undefined;
};

export function createGenerations(o: Options, startBlocked = false) {
	const watch = createGenerationWatch(o, startBlocked);
	return { ...watch.generations, suspend: () => watch.pause(true), restart: () => watch.resume(true) };
}

/** 라이브 반영과 실험의 따라잡기 중에는 새 빌드와 게시를 보류한다. */
export function createGenerationWatch(o: Options, startBlocked = false) {
	// 경로는 여기서 한 번 푼다. 빌더에는 실제 경로를 보내고, 진단의 경로는 주어진 꼴과 실제 경로 둘 다로 바꾼다
	const request: BuildRequestJson = {
		hubRoot: realOrSame(o.settings.hubRoot),
		contentRoot: realOrSame(o.settings.contentRoot),
		cacheDir: o.settings.cacheDir
	};
	const scope = pathScopeOf(o.settings);
	let generation: BuiltGenerationJson | null = null;
	let lastBuild: BuildEventJson | null = null;
	let changes: ReturnType<typeof sourceChanges> | undefined;
	let pins: SourcePinJson[] | undefined;
	let inputs = new Map<string, string[]>();
	let fontNoticeFolders: FontNoticeFolderJson[] = [];
	// 게시 중 앞당긴 훑기에서 이미 받은 경로를 두 번 알리지 않는다.
	let missing: Map<string, WatchChangeJson> | undefined;
	let closed = false;
	let paused = startBlocked;
	let pendingContent = false;
	let pendingHub = false;
	let confirmAdopted = false;
	let cleanup: Promise<void> | undefined;
	const retryMs = o.retryMs ?? RETRY_MS;
	/** 기기 탓으로 잇달아 끊긴 횟수 */
	let interruptions = 0;
	let retry: ReturnType<typeof setTimeout> | undefined;
	const stop = new AbortController();

	// 같은 빌드의 원본 상태와 의존 표를 한 번에 교체한다. 실패 뒤 복구 알림에도 직전 표가 필요하다.
	const remember = (
		next: BuiltGenerationJson, sources: SourcePinJson[] | undefined, folders: FontNoticeFolderJson[], drawing: DrawingSignaturesJson | undefined
	) => {
		const { signatures } = next.manifest;
		generation = signatures ? { ...next, codes: pictureCodes(request.cacheDir, signatures, drawing) } : next;
		inputs = new Map(next.manifest.sceneInputs);
		pins = sources;
		fontNoticeFolders = folders;
		changes = pins && sourceChanges(request, pins);
		// 빌더가 덱을 읽은 뒤에 저장한 덱이 있을 수 있다.
		pinned.changed();
	};

	// 제한 시간이나 자원 때문에 끊긴 빌드는 파일이 바뀌지 않아도 다시 한다. 내용을 거절한 빌드는 고칠 때까지 기다린다.
	const retryInterrupted = (reply: BuildJson) => {
		if (reply.ok || !reply.interrupted) {
			interruptions = 0;
			return;
		}
		retry = setTimeout(() => queue.changed(), retryMs[Math.min(interruptions, retryMs.length - 1)]);
		interruptions += 1;
	};

	const buildOnce = async (): Promise<void> => withGenerationJob(request.cacheDir, async () => {
		clearTimeout(retry);
		if (paused) {
			pendingContent = true;
			return;
		}
		const buildingHub = pendingHub;
		const confirming = confirmAdopted;
		confirmAdopted = false;
		pendingHub = false;
		// 빌더가 읽는 동안 바뀐 파일도 찾도록 띄우기 전에 잰다.
		lost?.building();
		const { reply, lingering } = await runBuilder(request, {
			builderJs: o.builderJs,
			timeoutMs: BUILD_TIMEOUT_MS,
			signal: stop.signal,
			scope
		});
		if (closed) return;
		// 빌더의 그룹이 기한 안에 비지 않았다. 그 그룹이 빌 때까지 다음 빌드를 시작하지 않는다(닫으면 기다리기를 그만둔다).
		// 막힘은 이 빌드를 마치기 전에 건다. 그래야 기다리던 빌드가 이 빌드를 마친 때에 시작하지 않는다
		if (lingering !== null) {
			cleanup = lingering.gone(stop.signal).then(() => undefined);
			queue.block(cleanup);
		}
		if (paused) {
			pendingContent = true;
			pendingHub ||= buildingHub;
			return;
		}
		retryInterrupted(reply);
		const event = buildEventOf(reply);
		if (reply.ok) {
			await rememberGeneration(request.cacheDir, request.contentRoot, reply.manifest.id);
			if (closed || paused) {
				pendingContent = true;
				pendingHub ||= buildingHub;
				return;
			}
			const same = confirming && !reply.themeErrors.length && reply.manifest.id === generation?.manifest.id;
			remember({ dir: reply.dir, manifest: reply.manifest, themeErrors: reply.themeErrors }, reply.sourcePins, reply.fontNoticeFolders ?? [], reply.drawing);
			if (same) return;
		}
		lastBuild = event;
		try {
			o.onBuild(event);
		} catch (error) {
			console.error('빌드 알림을 보내다 실패했다', error);
		}
	});

	/**
	 * 받은 변화를 알리고, 빌드를 부르는 변화면 차례에 넣는다. 차례에 넣었는지를 돌려준다.
	 * read 는 마지막으로 시작한 빌드가 그 변화를 이미 읽었다는 뜻이다. 알리기만 하고 다시 빌드하지 않는다
	 */
	const changed = (base: 'hub-src' | 'content', filename: string | null, read = false): boolean => {
		if (closed) return false;
		// 이름 없이 오는 알림은 무엇이 바뀌었는지 모르므로 빌드한다
		const build = filename === null || TrackedPath.parse(base, filename) !== null;
		const due = build && !read;
		if (due && base === 'hub-src') pendingHub = true;
		if (paused) {
			if (due && base === 'content') pendingContent = true;
			return false;
		}
		if (due) confirmAdopted = false;
		if (filename) missing?.delete(base + '/' + filename);
		try {
			const change = { base, path: filename, build };
			o.onChange?.(change, affected(change, inputs, fontNoticeFolders));
		} catch (error) {
			console.error('감시의 변화를 알리다 실패했다', error);
		}
		if (due) queue.changed();
		return due;
	};

	const watchers: TreeWatch[] = [];
	let contentWatch: ReturnType<typeof watchTree> | undefined;
	/** 훑어 견주는 감시가 건 막힘을 푼다(닫을 때) */
	const holds: (() => void)[] = [];
	const mode = o.watchMode ?? DEFAULT_WATCH_MODE;
	// 훑어 견주는 감시는 스스로 모든 변화를 찾는다. 운영체제의 알림을 쓰는 감시만 빠진 알림을 메운다
	const lost = mode === 'native'
		? createLostChanges({ request, ready: () => !closed && !paused && queue.work() === null, changed })
		: undefined;
	const watchRoot = (base: 'hub-src' | 'content', dir: string): void => {
		// 훑어 견주는 감시는 저장의 한가운데(파일을 자른 뒤 내용을 쓰기 전)를 볼 수 있다. 그 상태로 빌드하면 빈 파일을 읽거나,
		// 다음 훑기가 다 쓴 파일을 또 찾아 같은 내용으로 한 번 더 빌드한다. 그래서 빌드를 부르는 변화를 받은 훑기가 있으면,
		// 뒤의 훑기가 그런 변화를 하나도 찾지 못할 때까지 새 빌드를 시작하지 않는다(뿌리마다 따로 건다)
		let moved = false;
		let release: (() => void) | null = null;
		const unhold = (): void => {
			release?.();
			release = null;
		};
		holds.push(unhold);
		const scanned = (): void => {
			if (moved && release === null) {
				queue.block(
					new Promise<void>((resolve) => {
						release = resolve;
					})
				);
			} else if (!moved) unhold();
			moved = false;
		};
		try {
			const watcher = watchTree(
				dir, base, mode,
				(path) => {
					// 기다리는 빌드가 있으면 어차피 그 빌드가 읽는다.
					const read = path !== null && queue.work() !== 'waiting' && lost?.alreadyRead(base, path);
					if (changed(base, path, read)) moved = true;
				},
				// 운영체제의 감시가 멈췄거나, 훑어 견주는 감시가 어떤 항목을 읽지 못했다(훑기는 이어 간다)
				(error) => console.error(`감시 오류: ${base}`, error),
				scanned,
				() => changes?.links(base)
			);
			if (base === 'content') contentWatch = watcher;
			watchers.push(watcher);
		} catch (error) {
			console.error(`감시를 걸지 못했다: ${base}`, error);
		}
	};
	const pinned = createPinWatch({
		...request, manifest: () => generation?.manifest, ready: () => !closed && !paused,
		idle: () => queue.idle(), missing: () => queue.changed()
	});
	// 감시를 첫 빌드보다 먼저 건다. 훑어 견주는 감시의 첫 훑기가 첫 빌드가 읽기 전에 끝난다(알림은 이 함수가 끝난 뒤에 온다)
	const start = () => {
		watchRoot('hub-src', join(request.hubRoot, 'src'));
		watchRoot('content', request.contentRoot);
		if (lost) watchers.push(lost.watch());
		watchers.push(pinned.watch(mode, o.onDeckChange));
	};
	if (!startBlocked) start();

	const stopWatching = () => {
		for (const watcher of watchers) watcher.close();
		for (const unhold of holds) unhold();
		watchers.length = holds.length = 0;
		contentWatch = undefined;
	};

	// 첫 빌드는 바로 시작한다. 그 뒤의 차례는 build-queue 가 정한다
	const queue = createBuildQueue({ settleMs: SETTLE_MS, run: buildOnce });

	const snapshot = (): GenerationsJson => ({ generation, lastBuild });
	/** 그 세대를 지은 뒤 장면 폴더가 그대로인가. 다른 파일의 변경은 장면 코드를 바꾸지 않는다 */
	const sameScenes = (built: BuiltGenerationJson): boolean => generation === built && !!changes &&
		!changes().some(({ base, path }) => base === 'content' && (path === null || path === 'scenes' || path.startsWith('scenes/')));
	/** 세대가 커밋에 묶인 장면을 해당 판으로 그릴 수 있는지 확인한다. */
	const hasPins = (source: SourceUse) => generation && coversPins(generation.manifest,
		source.scenes.flatMap((name) => (pinOf(name) ? [{ name, written: true, problem: null }] : [])));
	const generations: Generations = {
		current: async () => {
			await queue.ready;
			return snapshot();
		},
		async withCommit() {
			await queue.ready;
			const now = snapshot();
			if (!now.generation || !sameScenes(now.generation)) return { ...now, commit: null };
			const commit = await sceneCommit(request.contentRoot, usedIn(now.generation.manifest));
			// 커밋과 견주는 사이 장면을 고쳤으면 그 커밋은 이 세대의 것이 아닐 수 있다
			return { ...now, commit: sameScenes(now.generation) ? commit : null };
		},
		file: (id, path) => serveGenerationFile(request.cacheDir, id, path),
		idle: () => queue.idle(),
		confirmSources(source) {
			if (closed || !lastBuild?.ok) return false;
			if (!changes) throw new Error('세대 빌더가 원본 파일 상태를 보내지 않았다');
			if (generation && !hasPins(source)) {
				pinned.changed();
				return false;
			}
			const relevant = changes().filter((change) => affected(change, inputs, fontNoticeFolders)(source));
			if (!relevant.length) return true;
			// 주기 감시는 이전 훑기도 함께 전진시켜 같은 저장을 다음 주기에 또 빌드하지 않는다.
			// 재귀 감시나 누락된 알림은 확인한 경로를 직접 알린다.
			const pending = new Map(relevant.map((change) => [change.base + '/' + change.path, change]));
			missing = pending;
			try {
				for (const watcher of watchers) watcher.scan?.();
			} finally {
				missing = undefined;
			}
			for (const { base, path } of pending.values()) changed(base, path);
			return false;
		},
		settled: (source) => {
			if (!source) return paused || (queue.work() === null && !!changes && !changes().length && pinned.covered());
			const compare = changes;
			if (closed || !compare || !hasPins(source)) return false;
			// 요청에서 가리킨 그림만 확인한다. 의존 표나 뿌리 glob 기록이 없으면 감시와 같은 범위를 쓴다.
			const globs = inputs.size ? generation?.manifest.sceneRootGlobs : undefined;
			return !compare().some((change) => {
				const addedFileGlobs = globs && compare.added(change) ? globs[change.base] : undefined;
				return affected(change, inputs, fontNoticeFolders, addedFileGlobs)(source);
			});
		},
		// 사본과 세대가 어긋나면 영향 범위를 모른다. 반영 중에도 허브 쪽 변경 가능성은 재개 때 대조한다.
		rebuild: () => { changed('hub-src', null); },
		close: async () => {
			closed = true;
			changes = undefined;
			clearTimeout(retry);
			stopWatching();
			// 도는 빌더는 끝내고, 그 프로세스가 끝날 때까지 기다린다
			stop.abort();
			await queue.close();
			await pinned.idle();
		}
	};
	return {
		generations, snapshot,
		async pause(detach = false) {
			paused = true;
			if (detach) stopWatching();
			await queue.idle();
			await cleanup;
		},
		/** 쓰기가 성공한 바로 그때의 파일을 기억한다. 덱을 읽는 동안 다시 바뀌면 재개 후 빌드한다. */
		checkpoint() {
			if (!watchers.length) start();
			contentWatch?.checkpoint();
			pendingContent = false;
		},
		sourcesFor(candidate: BuiltGenerationJson & { sourcePins?: SourcePinJson[]; fontNoticeFolders?: FontNoticeFolderJson[] }) {
			const fixed = candidate === generation ? pins : candidate.sourcePins;
			if (!fixed?.length || fixed.some(([, , stamp, digest]) => !digest && !stamp.startsWith('link:'))) {
				throw new Error('검사한 세대에 원본 파일 상태가 없다.');
			}
			// 검증 사본의 글꼴 고지 경로도 원본 상태와 같은 판에서 넘긴다. 캐시 목록에는 두 정보가 없다.
			const folders = candidate === generation ? fontNoticeFolders : candidate.fontNoticeFolders ?? [];
			return async () => {
				const live = await liveSourcePins(request, fixed);
				return live && { live, folders };
			};
		},
		/** drawing 은 후보를 묶을 때 빌더가 준 서명이다. */
		adopt(
			next: BuiltGenerationJson, { live, folders }: { live: SourcePinJson[]; folders: FontNoticeFolderJson[] }, drawing?: DrawingSignaturesJson
		) {
			if (sourceChanges(request, live)().length) return null;
			remember(next, live, folders, drawing);
			// 허브가 쓴 파일이다. 앞 빌드의 상태와 견주면 저장할 때마다 한 번 더 빌드한다.
			lost?.building(live);
			lastBuild = buildEventOf({ ...next, ok: true });
			confirmAdopted = pendingHub;
			return lastBuild;
		},
		resume(reattach = false) {
			// 실험은 감시를 끈 동안 바뀐 파일을 전부 다시 읽는다. 앞 세대와 알림 연결은 유지한다.
			if (reattach) {
				if (closed || !paused) return;
				if (!watchers.length) start();
				pendingContent = true;
			}
			paused = false;
			// 허브 변경은 내용 커밋으로 확인할 수 없다. 막 게시한 것과 같으면 덱 판정도 알림도 그대로 둔다.
			if (confirmAdopted && !pendingContent) queue.changed();
			else if (pendingContent || pendingHub) changed(pendingHub ? 'hub-src' : 'content', null);
			pendingContent = false;
			pinned.changed();
		}
	};
}
