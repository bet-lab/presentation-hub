/** 쓰기 검사가 최근 빌더의 답을 기억한다. 빌더가 읽는 것이 모두 그대로인 후보에서만 다시 쓴다. */
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { volume } from '../../platform/volume.server.ts';
import { gitText } from '../../platform/git.server.ts';
import { declaredPackages } from './content-package.server.ts';
import type { DrawingSignaturesJson } from './generation.values.ts';
import type { BuiltGenerationJson, SourcePinJson } from './generation.wire.ts';
import { lackingPins, type NeededPin } from './pinned-scenes.server.ts';

export type PinnedGeneration = BuiltGenerationJson & { sourcePins: SourcePinJson[]; drawing?: DrawingSignaturesJson };
/** 세대 폴더는 후보와 함께 지워졌다. 답의 목록만 다시 쓸 수 있어 폴더는 담지 않는다. */
export type RememberedAnswer = Omit<PinnedGeneration, 'dir'>;
/** 열쇠마다의 답. 열쇠는 빌더의 입력과 그 세대에 넣은 묶은 장면이다. 나중에 쓴 것이 뒤에 온다. */
export type BuildMemory = Map<string, RememberedAnswer>;

// 라이브와 여러 실험을 번갈아 고쳐도 서로의 답을 밀어내지 않을 만큼 둔다.
const LIMIT = 8;

/**
 * 빌더와 타입 검사, 그려 보는 검사가 열지 않는 파일. 저장이 늘 바꾸는 것만 넣고, 쓰임을 모르는 파일은 읽는 것으로 친다. 빌더는
 * 장면·테마·꾸러미 선언만 연다(captureSources). 테마 폴더에서도 출처와 판정을 적은 theme.json은 열지 않는다(TrackedPath). 매체의
 * 원본은 장면의 미리보기가 쓸 수 있다. 덱과 라이브러리가 부르는 커밋에 묶은 장면은 답마다 따로 견준다(recall). 보관한 최종본은 다 구운
 * 파일이라 어느 검사도 열지 않는다. 후보의 사본에도 꺼내지 않는다(write-candidate.server.ts).
 */
const UNREAD = /^(?:(?:decks|finals|library|media(?!\/objects\/)|write-tests)\/|themes\/[^/]+\/theme\.json$)/;
const HUB_FILES = ['build/builder.js', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'node_modules/.modules.yaml'];

/**
 * 빌더의 답을 정하는 입력의 열쇠. 세대 id에는 내용의 package.json과 허브에서 커밋하지 않은 src·설치가 들지 않으므로 쓰지 않는다.
 * 내용은 커밋의 경로·모드·객체 이름으로, 허브는 판과 파일의 신원으로 견준다. files는 Git이 준 순서 그대로다.
 */
export async function builderInputs(hubRoot: string, files: ReadonlyMap<string, string>): Promise<string> {
	const src = join(hubRoot, 'src');
	const below = await readdir(src, { recursive: true });
	const hub = [src, ...below.sort().map((name) => join(src, name)), ...HUB_FILES.map((name) => join(hubRoot, name))];
	const stats = await Promise.all(hub.map(async (path) => [path, await identity(path)]));
	const content = readFiles(files);
	const commit = await gitText(hubRoot, ['rev-parse', 'HEAD']);
	// 답은 서버보다 오래 남는다(kept-answers.server.ts). 빌더를 돌리는 Node의 판도 답을 정한다.
	const runtime = [process.version, process.platform, process.arch];
	return createHash('sha256').update(JSON.stringify([runtime, commit, stats, content])).digest('hex');
}

async function identity(path: string): Promise<string | null> {
	try {
		const { dev, ino, mode, size, mtimeNs, ctimeNs } = await lstat(path, { bigint: true });
		return [volume(dev), ino, mode, size, mtimeNs, ctimeNs].join(':');
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
		throw error;
	}
}

/** 내용의 커밋에서 이 검사들이 읽는 파일. 차례는 Git이 준 그대로다. */
const readFiles = (files: ReadonlyMap<string, string>) => [...files].filter(([path]) => !UNREAD.test(path));

/** 두 커밋에서 읽는 파일의 경로·모드·객체가 모두 같다. 더한 것, 지운 것, 옮긴 것이 하나라도 있으면 다르다. */
export const sameInputs = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) =>
	JSON.stringify(readFiles(a)) === JSON.stringify(readFiles(b));

/** 앞 판의 커밋과 그 트리. 작업 트리는 보지 않는다. 읽지 못하면 던진다. 링크와 서브모듈도 그 모드로 적는다. */
export async function committedFiles(root: string, revision: string): Promise<{ commit: string; files: Map<string, string> }> {
	const commit = await gitText(root, ['rev-parse', '--verify', '--end-of-options', revision + '^{commit}']);
	const entries = (await gitText(root, ['ls-tree', '--full-tree', '-rz', commit])).split('\0');
	if (entries.pop() !== '') throw new Error('앞 판의 파일 목록이 끊겼습니다.');
	const files = new Map(entries.map((entry): [string, string] => {
		const [, mode, oid, path] = /^(\d{6}) \w+ ([0-9a-f]+)\t(.+)$/s.exec(entry) ?? [];
		if (!mode || !oid || !path) throw new Error('앞 판의 파일 목록을 읽지 못했습니다.');
		return [path, mode + ' ' + oid];
	}));
	return { commit, files };
}

/**
 * 설치할 패키지의 내용이 package.json과 잠금 파일로 정해진다. 레지스트리의 패키지는 잠금 파일의 무결성 값이 정한다.
 * 내용 폴더 안의 패키지나 패치를 설치하면 decks·library·media의 파일도 빌드에 들어올 수 있으므로 그런 내용은 늘 새로 검사한다.
 */
export async function lockedPackages(contentRoot: string): Promise<boolean> {
	const files = await Promise.all(['package.json', 'pnpm-lock.yaml'].map((name) => readFile(join(contentRoot, name), 'utf8')));
	return !files.some((text) => /\b(?:file|link|portal|workspace|directory|path):|patchedDependencies/.test(text));
}

/** 그려 볼 장면도 설치할 패키지도 없으면 뒤의 검사가 세대와 설치 폴더를 읽지 않는다. */
export async function needsNoFolder(answer: RememberedAnswer, contentRoot: string): Promise<boolean> {
	return !answer.sourcePins.some(([base, path]) => base === 'content' && path.startsWith('scenes/')) &&
		!(await declaredPackages(contentRoot)).length;
}

/** 입력이 같고 필요한 묶은 장면을 모두 가진 답. 더 가진 답도 쓴다. 버전을 바꾸거나 지운 저장은 필요한 것이 줄 뿐이다. */
export function recall(memory: BuildMemory, inputs: string, needed: readonly NeededPin[] = []): RememberedAnswer | undefined {
	const known = [...memory].findLast(([key, { manifest }]) => key.split('\n', 1)[0] === inputs && lackingPins(manifest, needed).length === 0);
	if (!known) return undefined;
	const [key, answer] = known;
	memory.delete(key);
	memory.set(key, answer);
	return answer;
}

/** 테마에 걸린 답은 남기지 않는다. */
export function remember(memory: BuildMemory, inputs: string, { manifest, themeErrors, sourcePins, drawing }: PinnedGeneration): void {
	if (themeErrors.length) return;
	const key = [inputs, ...manifest.pins ?? []].join('\n');
	memory.delete(key);
	memory.set(key, { manifest, themeErrors, sourcePins, drawing });
	for (const old of memory.keys()) {
		if (memory.size <= LIMIT) return;
		memory.delete(old);
	}
}

const contained = new WeakMap<BuildMemory, Set<string>>();

/**
 * 이 입력의 패키지와 타입이 그 밖의 파일에 기대지 않는다고 확인했는가(lockedPackages, typesStayInScenes). 두 답은 열쇠에 든 파일과
 * 파일의 이름만으로 정해진다. 이름은 부르는 쪽이 따로 본다(plainNames).
 */
export const isContained = (memory: BuildMemory, inputs: string): boolean => contained.get(memory)?.has(inputs) ?? false;

export function rememberContained(memory: BuildMemory, inputs: string): void {
	const known = contained.get(memory) ?? new Set();
	contained.set(memory, known);
	known.delete(inputs);
	known.add(inputs);
	for (const old of known) {
		if (known.size <= LIMIT) return;
		known.delete(old);
	}
}

const building = new WeakMap<BuildMemory, Map<string, Promise<unknown>>>();

/**
 * 같은 입력으로 도는 빌드가 끝나기를 기다리는 약속. 없으면 undefined다. 그 자리에서 바로 답하므로, 없다는 답을 받고 쉬지 않고
 * sharedBuild를 부르면 그 사이에 다른 빌드가 끼지 않는다. 그 빌드가 실패해도 던지지 않는다. signal이 오면 기다리기를 그만둔다.
 */
export function othersBuild(memory: BuildMemory, inputs: string, signal?: AbortSignal): Promise<void> | undefined {
	const job = building.get(memory)?.get(inputs);
	if (!job) return undefined;
	const { promise, resolve } = Promise.withResolvers<void>();
	const done = () => {
		signal?.removeEventListener('abort', done);
		resolve();
	};
	if (signal?.aborted) done();
	else signal?.addEventListener('abort', done);
	job.then(done, done);
	return promise;
}

/** 입력이 같은 다른 검사가 이 빌드를 기다릴 수 있게 도는 동안 적어 둔다. 먼저 적은 빌드가 있으면 그대로 두고 일만 한다. */
export async function sharedBuild<T>(memory: BuildMemory, inputs: string, run: () => Promise<T>): Promise<T> {
	const running = building.get(memory) ?? new Map<string, Promise<unknown>>();
	building.set(memory, running);
	if (running.has(inputs)) return run();
	const job = run();
	running.set(inputs, job);
	try {
		return await job;
	} finally {
		running.delete(inputs);
	}
}
