/** 저장 검사가 마지막 빌더의 답을 기억한다. 빌더가 읽는 것이 모두 그대로인 후보에서만 다시 쓴다. */
import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { declaredPackages } from './content-package.server.ts';
import type { BuiltGenerationJson, SourcePinJson } from './generation.wire.ts';

export type PinnedGeneration = BuiltGenerationJson & { sourcePins: SourcePinJson[] };
/** 세대 폴더는 후보와 함께 지워졌다. 답의 목록만 다시 쓸 수 있다. */
export type BuildMemory = { last?: { key: string; generation: PinnedGeneration } };

// 빌더는 장면·테마·꾸러미 선언만 연다(captureSources). 저장이 늘 바꾸는 폴더만 빼고, 쓰임을 모르는 파일은 모두 열쇠에 넣는다.
const UNREAD = /^(?:decks|library|media|write-tests)\//;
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
	const content = [...files].filter(([path]) => !UNREAD.test(path));
	const commit = await gitText(hubRoot, ['rev-parse', 'HEAD']);
	return createHash('sha256').update(JSON.stringify([commit, stats, content])).digest('hex');
}

async function identity(path: string): Promise<string | null> {
	try {
		const { dev, ino, mode, size, mtimeNs, ctimeNs } = await lstat(path, { bigint: true });
		return [dev, ino, mode, size, mtimeNs, ctimeNs].join(':');
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
		throw error;
	}
}

/** 그려 볼 장면이나 설치할 패키지가 있으면 뒤의 검사가 세대나 설치 폴더를 읽는다. 테마에 걸린 답도 남기지 않는다. */
export async function repeatable(generation: PinnedGeneration, contentRoot: string): Promise<boolean> {
	return !generation.themeErrors.length &&
		!generation.sourcePins.some(([base, path]) => base === 'content' && path.startsWith('scenes/')) &&
		!(await declaredPackages(contentRoot)).length;
}
