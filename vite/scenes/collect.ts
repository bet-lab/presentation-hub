import { readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SCENE_ID } from '../../src/lib/scene-kit/types.ts';

export type SceneRoot = { dir: string; origin: 'builtin' | 'content' };
export type SceneFolder = {
	id: string;
	origin: SceneRoot['origin'];
	dir: string;
	def: string;
	component: string;
	preview: string | null;
};
export type SceneSkip = { path: string; reason: 'incomplete' | 'invalid-name' };
export type SceneScan = { scenes: SceneFolder[]; skipped: SceneSkip[] };

export class DuplicateSceneError extends Error {
	override name = 'DuplicateSceneError';
	readonly id: string;
	readonly paths: [string, string];

	constructor(id: string, paths: [string, string]) {
		super(`장면 id 가 두 곳에 있다: ${id}\n  ${paths[0]}\n  ${paths[1]}`);
		this.id = id;
		this.paths = paths;
	}
}

// 두 뿌리를 훑어 장면 목록을 만든다. 장면 코드는 돌리지 않는다. 폴더 이름이 id다.
// 같은 id가 두 곳에 있으면 DuplicateSceneError 를 던진다.
export function collectScenes(roots: SceneRoot[]): SceneScan {
	const { folders, skipped } = scanSceneFolders(roots);
	const byId = new Map<string, SceneFolder>();
	for (const f of folders) {
		const earlier = byId.get(f.id);
		if (earlier) throw new DuplicateSceneError(f.id, [earlier.dir, f.dir]);
		byId.set(f.id, f);
	}
	return { scenes: [...byId.values()].sort(compareById), skipped };
}

// 갖춰진 장면 폴더를 뿌리 순서대로 모두 돌려준다. 겹친 id도 그대로 둔다.
// 실행 중에 겹친 id를 다루는 장면 플러그인이 쓴다.
export function scanSceneFolders(roots: SceneRoot[]): { folders: SceneFolder[]; skipped: SceneSkip[] } {
	const folders: SceneFolder[] = [];
	const skipped: SceneSkip[] = [];
	for (const root of roots) {
		for (const name of listDir(root.dir)) {
			// 운영체제 파일, 편집기 임시 파일, 쓰다 만 폴더는 조용히 건너뛴다.
			if (name.startsWith('.') || name.startsWith('_')) continue;
			const dir = realDir(join(root.dir, name));
			if (!dir) continue;
			if (!SCENE_ID.test(name)) {
				skipped.push({ path: dir, reason: 'invalid-name' });
				continue;
			}
			const def = join(dir, 'scene.ts');
			const component = join(dir, 'Scene.svelte');
			if (!isFile(def) || !isFile(component)) {
				skipped.push({ path: dir, reason: 'incomplete' });
				continue;
			}
			const preview = join(dir, 'preview.json');
			folders.push({ id: name, origin: root.origin, dir, def, component, preview: isFile(preview) ? preview : null });
		}
	}
	return { folders, skipped };
}

function compareById(a: SceneFolder, b: SceneFolder): number {
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// 없는 뿌리는 빈 것으로 본다.
function listDir(dir: string): string[] {
	try {
		return readdirSync(dir).sort();
	} catch (e) {
		const code = (e as NodeJS.ErrnoException).code;
		if (code === 'ENOENT' || code === 'ENOTDIR') return [];
		throw e;
	}
}

// 폴더면 실제 경로를, 아니면(파일, 끊긴 링크, 그사이 지워진 항목) null 을 돌려준다.
function realDir(path: string): string | null {
	try {
		const real = realpathSync(path);
		return statSync(real).isDirectory() ? real : null;
	} catch {
		return null;
	}
}

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}
