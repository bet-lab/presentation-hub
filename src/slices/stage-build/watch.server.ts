import { realpathSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { runBuilderProcess } from './builder-process.server.ts';
import { TrackedPath } from './generation.values.ts';
import {
	buildEventOf,
	type BuildEventJson,
	type BuildRequestJson,
	type BuiltGenerationJson,
	type GenerationsJson
} from './generation.wire.ts';
import { serveGenerationFile } from './serve.server.ts';

// 감시 빌드('계획에서 정한 것'의 1단계의 감시). 세대 id 와 설치 표식에 드는 파일이 바뀌면 다시 빌드한다.
// 감시는 늘 있는 위쪽 폴더(허브의 src/, 내용 뿌리)에 걸고, 바뀐 경로는 TrackedPath.parse 로 가린다.
// 아직 없는 폴더(themes/)에는 감시를 걸 수 없고, 폴더째 지웠다 다시 만들면 바뀐 경로가 그 폴더 이름으로 온다.

/** 변화가 멈춘 뒤 빌드를 시작하기까지 */
const SETTLE_MS = 150;
/** 빌더 프로세스의 제한 시간 */
const BUILD_TIMEOUT_MS = 120_000;

export type Generations = {
	/** 첫 빌드가 끝날 때까지 기다린 뒤, 마지막으로 성공한 세대와 마지막 빌드 시도의 결과를 준다 */
	current(): Promise<GenerationsJson>;
	/** 캐시에 있는 세대의 파일. 세대 폴더 밖이나 없는 파일은 404 다 */
	file(generation: string, path: string): Promise<Response>;
	/** 감시를 멈추고, 도는 빌드를 끝낸다 */
	close(): Promise<void>;
};

const realOrSame = (path: string): string => {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
};

export function createGenerations(o: {
	settings: BuildRequestJson;
	builderJs: string;
	onBuild(event: BuildEventJson): void;
}): Generations {
	// 경로는 한 번 실제 경로로 푼다. 빌더도 같은 뿌리로 오류의 경로를 상대 경로로 바꾼다
	const request: BuildRequestJson = {
		hubRoot: realOrSame(o.settings.hubRoot),
		contentRoot: realOrSame(o.settings.contentRoot),
		cacheDir: o.settings.cacheDir
	};
	let generation: BuiltGenerationJson | null = null;
	let lastBuild: BuildEventJson | null = null;
	let closed = false;
	let timer: NodeJS.Timeout | undefined;
	let running: Promise<void> | null = null;
	let again = false;
	const stop = new AbortController();

	const buildOnce = async (): Promise<void> => {
		const reply = await runBuilderProcess(request, {
			builderJs: o.builderJs,
			timeoutMs: BUILD_TIMEOUT_MS,
			signal: stop.signal
		});
		if (closed) return;
		const event = buildEventOf(reply);
		if (reply.ok) generation = { dir: reply.dir, manifest: reply.manifest };
		lastBuild = event;
		try {
			o.onBuild(event);
		} catch (error) {
			console.error('빌드 알림을 보내다 실패했다', error);
		}
	};

	// 빌드는 한 번에 하나만 돈다. 도는 동안 온 변화는 끝난 뒤 한 번 더 빌드한다
	const start = (): Promise<void> => {
		if (running !== null) {
			again = true;
			return running;
		}
		const loop = async (): Promise<void> => {
			do {
				again = false;
				await buildOnce();
			} while (again && !closed);
		};
		running = loop().finally(() => {
			running = null;
		});
		return running;
	};

	const changed = (base: 'hub-src' | 'content', filename: string | null): void => {
		if (closed) return;
		// 이름 없이 오는 알림은 무엇이 바뀌었는지 모르므로 빌드한다
		if (filename !== null && TrackedPath.parse(base, filename) === null) return;
		clearTimeout(timer);
		timer = setTimeout(() => void start(), SETTLE_MS);
	};

	const watchers: FSWatcher[] = [];
	const watchRoot = (base: 'hub-src' | 'content', dir: string): void => {
		try {
			const watcher = watch(dir, { recursive: true }, (_event, filename) => changed(base, filename));
			watcher.on('error', (error) => console.error(`감시가 멈췄다: ${base}`, error));
			watchers.push(watcher);
		} catch (error) {
			console.error(`감시를 걸지 못했다: ${base}`, error);
		}
	};
	watchRoot('hub-src', join(request.hubRoot, 'src'));
	watchRoot('content', request.contentRoot);

	const first = start();

	return {
		current: async () => {
			await first;
			return { generation, lastBuild };
		},
		file: (id, path) => serveGenerationFile(request.cacheDir, id, path),
		close: async () => {
			closed = true;
			clearTimeout(timer);
			for (const watcher of watchers) watcher.close();
			stop.abort();
			await running;
		}
	};
}
