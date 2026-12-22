import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { generationsDir } from './builder.server.ts';
import { installGeneration } from './generation-files.server.ts';
import { withGenerationJob } from './generation-use.server.ts';
import { GenerationId, InvalidGenerationId } from './generation.values.ts';
import { readManifestJson, type BuiltGenerationJson } from './generation.wire.ts';

/** 공유 캐시에서 같은 이름을 이미 내주고 있으면 청크·글꼴까지 대조한다. 링크와 특수 파일은 복사하지 않는다. */
async function filesOf(root: string) {
	const files = new Map<string, string>();
	async function walk(folder: string) {
		for (const item of await readdir(join(root, folder), { withFileTypes: true })) {
			const path = join(folder, item.name);
			if (item.isDirectory()) await walk(path);
			else if (item.isFile()) files.set(path, createHash('sha256').update(await readFile(join(root, path))).digest('hex'));
			else throw new Error('세대에 일반 파일이 아닌 항목이 있다');
		}
	}
	if (!(await lstat(root)).isDirectory()) throw new Error('세대 경로가 폴더가 아니다');
	await walk('');
	return files;
}

/** 검증 사본이 살아 있을 때 캐시 안에 준비한다. 쓰기가 성공해야 /g 에서 찾을 수 있는 이름이 된다. */
export async function withPreparedGeneration<T>(
	cacheDir: string, candidate: BuiltGenerationJson,
	use: (generation: BuiltGenerationJson, install: () => Promise<void>) => Promise<T>
): Promise<T> {
	return withGenerationJob(cacheDir, () => prepareGeneration(cacheDir, candidate, use));
}

async function prepareGeneration<T>(
	cacheDir: string, candidate: BuiltGenerationJson, use: Parameters<typeof withPreparedGeneration<T>>[2]
): Promise<T> {
	const { id } = candidate.manifest;
	if (GenerationId.parse(id) instanceof InvalidGenerationId || candidate.themeErrors.length) {
		throw new Error('게시할 수 없는 후보 세대다');
	}
	await mkdir(cacheDir, { recursive: true });
	if (await realpath(cacheDir) !== cacheDir) throw new Error('캐시 경로가 바뀌었다');
	const root = generationsDir(cacheDir);
	await mkdir(root, { recursive: true });
	if (await realpath(root) !== root) throw new Error('세대 캐시 경로가 바뀌었다');
	const dir = join(root, id);
	const files = await filesOf(candidate.dir);
	const manifest = readManifestJson(JSON.parse(await readFile(join(candidate.dir, 'manifest.json'), 'utf8')));
	if (!manifest?.signatures || !isDeepStrictEqual(manifest, readManifestJson(candidate.manifest))) {
		throw new Error('검사한 세대와 목록이 다르다');
	}
	const { player, scenes, themes } = manifest;
	const paths = [
		player.html, player.js, ...player.css,
		...Object.values(scenes).flatMap((scene) => [scene.js, ...scene.css]),
		...Object.values(themes).flatMap((theme) => [theme.css, ...theme.fonts])
	];
	if (paths.some((path) => !files.has(path))) throw new Error('세대 목록에 든 파일이 빠졌다');
	const check = async (path: string) => {
		if (!isDeepStrictEqual(files, await filesOf(path))) throw new Error('검사한 세대와 캐시의 파일이 다르다');
	};
	const exists = await lstat(dir).catch((error: unknown) => {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
		throw error;
	});
	const tmp = exists ? null : await mkdtemp(join(root, '.validated-'));
	const created = tmp ? await lstat(tmp) : null;
	let moved = false;
	try {
		if (tmp) await cp(candidate.dir, tmp, { recursive: true });
		await check(tmp ?? dir);
		return await use({ dir, manifest, themeErrors: [] }, async () => {
			if (await realpath(root) !== root) throw new Error('세대 캐시 경로가 바뀌었다');
			// 긴 파일 반영 도중 준비한 폴더나 기존 캐시가 달라져도 그 내용을 내주지 않는다.
			await check(tmp ?? dir);
			if (tmp) {
				// 그 사이에 작업 공간 빌더가 같은 세대를 먼저 만들 수 있다. 어느 쪽도 덮어쓰지 않는다.
				try {
					await installGeneration(cacheDir, id, tmp);
					moved = true;
				} catch (error) {
					if (!(error instanceof Error && 'code' in error && (error.code === 'ENOTEMPTY' || error.code === 'EEXIST'))) throw error;
					await check(dir);
				}
			}
		});
	} finally {
		// 다른 빌더가 먼저 설치했다면 임시본만 남는다. 정리 오류로 성공한 게시를 다시 시도하지 않는다.
		if (tmp && created && !moved) {
			try {
				const current = await lstat(tmp);
				if (current.dev === created.dev && current.ino === created.ino && await realpath(root) === root) {
					await rm(tmp, { recursive: true, force: true });
				}
			} catch (error) {
				console.error('준비한 세대를 정리하지 못했다', error);
			}
		}
	}
}
