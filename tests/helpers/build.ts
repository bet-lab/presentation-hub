import { existsSync, readdirSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// 세대 빌드 시험이 함께 쓰는 도움 함수. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.

export const HUB = await realpath(fileURLToPath(new URL('../..', import.meta.url)));
/** 허브의 기본 장면 id. 장면을 더할 때 시험을 고치지 않게 src/scenes 의 폴더에서 읽는다 */
export const HUB_SCENES: readonly string[] = readdirSync(join(HUB, 'src/scenes')).filter((name) => existsSync(join(HUB, 'src/scenes', name, 'scene.ts'))).sort();
export const FIXTURE_CONTENT = fileURLToPath(new URL('../fixtures/content/', import.meta.url));
/** 빌더 프로세스. 관문 명령에서 pnpm build 가 통합 시험보다 앞이다 */
export const BUILDER = join(HUB, 'build/builder.js');

/** 시험 안에서 도는 빌드의 기록을 받는 곳. 시험 출력에 섞지 않는다 */
export const quietLog = (): void => {};

/** 임시 폴더 하나. 실제 경로로 둔다(macOS 의 /var 는 /private/var 로 풀린다). */
export async function tempDir(prefix: string): Promise<{ dir: string; cleanup(): Promise<void> }> {
	const dir = await mkdtemp(join(await realpath(tmpdir()), prefix));
	return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** 임시 폴더를 채우다 실패하면 그 폴더를 지우고 오류를 다시 던진다. */
async function filling<T>(tmp: { cleanup(): Promise<void> }, fill: () => Promise<T>): Promise<T> {
	try {
		return await fill();
	} catch (error) {
		await tmp.cleanup();
		throw error;
	}
}

/** examples/content 를 리포 밖으로 복사한다. 빌더가 설치하면서 node_modules 를 만들기 때문이다. */
export async function copyExampleContent(): Promise<{ root: string; cleanup(): Promise<void> }> {
	const tmp = await tempDir('ph-example-');
	const root = join(tmp.dir, 'content');
	await filling(tmp, () =>
		cp(join(HUB, 'examples/content'), root, {
			recursive: true,
			filter: (from) => !from.split(/[/\\]/).includes('node_modules')
		})
	);
	return { root, cleanup: tmp.cleanup };
}

/**
 * 허브 흉내. 허브의 package.json, pnpm-lock.yaml, node_modules, src/apps 로 가는 링크, src/scenes 사본과 고른 테마만 가진다.
 * 허브의 src/themes 를 건드리지 않고 테마 뿌리가 없거나 겹치는 경우를 본다.
 */
export async function fakeHub(themes: Record<string, string>): Promise<{ root: string; cleanup(): Promise<void> }> {
	const tmp = await tempDir('ph-hub-');
	const root = join(tmp.dir, 'hub');
	await filling(tmp, async () => {
		await mkdir(join(root, 'src'), { recursive: true });
		for (const name of ['package.json', 'pnpm-lock.yaml', 'node_modules']) await symlink(join(HUB, name), join(root, name));
		await symlink(join(HUB, 'src/apps'), join(root, 'src/apps'));
		await cp(join(HUB, 'src/scenes'), join(root, 'src/scenes'), { recursive: true });
		for (const [id, css] of Object.entries(themes)) {
			await mkdir(join(root, 'src/themes', id), { recursive: true });
			await writeFile(join(root, 'src/themes', id, 'theme.css'), css);
		}
	});
	return { root, cleanup: tmp.cleanup };
}

/** 폴더 아래 파일의 상대 경로. 없는 폴더는 빈 목록이다. */
export async function listFiles(dir: string, skip: (rel: string) => boolean = () => false): Promise<string[]> {
	const out: string[] = [];
	const walk = async (current: string): Promise<void> => {
		let entries;
		try {
			entries = await readdir(current, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = join(current, entry.name);
			const rel = relative(dir, full);
			if (skip(rel)) continue;
			if (entry.isDirectory()) await walk(full);
			else out.push(rel);
		}
	};
	await walk(dir);
	return out.sort();
}

/** 묶은 JS 가 정적으로 부르는 상대 주소 */
export const staticImports = (code: string): string[] =>
	[...code.matchAll(/(?:\bfrom\s*|\bimport\s*)["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1] ?? '');

/** 청크 하나와 그 청크가 정적으로 부르는 청크들(세대 폴더 기준 경로) */
export async function importClosure(genDir: string, file: string): Promise<string[]> {
	const seen = new Set<string>();
	const visit = async (rel: string): Promise<void> => {
		if (seen.has(rel)) return;
		seen.add(rel);
		const code = await readFile(join(genDir, rel), 'utf8');
		for (const spec of staticImports(code)) await visit(relative(genDir, join(dirname(join(genDir, rel)), spec)));
	};
	await visit(file);
	return [...seen].sort();
}

export const isFile = async (path: string): Promise<boolean> => {
	try {
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
};
