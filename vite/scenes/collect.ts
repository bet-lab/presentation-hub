import { readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SCENE_ID } from '../../src/lib/scene-kit/types.ts';
import { isFile, isInside } from './real-path.ts';

export type SceneRoot = { dir: string; origin: 'builtin' | 'content' };
export type SceneFolder = {
	id: string;
	origin: SceneRoot['origin'];
	dir: string;
	def: string;
	component: string;
	preview: string | null;
};
// outside-root: 폴더나 장면 파일(scene.ts·Scene.svelte·preview.json)의 실제 경로가 제자리 밖이다.
// 링크로 밖의 파일(덱, 내용 리포 밖)을 장면처럼 들여오지 못하게 한다.
export type SceneSkip = { path: string; reason: 'incomplete' | 'invalid-name' | 'outside-root' };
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
		// 없는 뿌리는 빈 것으로 본다.
		const rootDir = realDir(root.dir);
		if (!rootDir) continue;
		for (const name of listDir(rootDir)) {
			// 운영체제 파일, 편집기 임시 파일, 쓰다 만 폴더는 조용히 건너뛴다.
			if (name.startsWith('.') || name.startsWith('_')) continue;
			const entry = join(rootDir, name);
			const dir = realDir(entry);
			if (!dir) continue;
			if (!SCENE_ID.test(name)) {
				skipped.push({ path: dir, reason: 'invalid-name' });
				continue;
			}
			if (!isInside(rootDir, dir)) {
				skipped.push({ path: entry, reason: 'outside-root' });
				continue;
			}
			const def = realFileIn(dir, 'scene.ts');
			const component = realFileIn(dir, 'Scene.svelte');
			const preview = realFileIn(dir, 'preview.json');
			if (def === null || component === null) {
				skipped.push({ path: dir, reason: 'incomplete' });
				continue;
			}
			if (def === OUTSIDE || component === OUTSIDE || preview === OUTSIDE) {
				skipped.push({ path: entry, reason: 'outside-root' });
				continue;
			}
			folders.push({ id: name, origin: root.origin, dir, def, component, preview });
		}
	}
	return { folders, skipped };
}

const OUTSIDE = Symbol('outside');

// 폴더 안 파일의 실제 경로. 없으면 null, 실제 경로가 폴더 밖이면 OUTSIDE.
// 훑는 사이에 지워진 파일(stat 은 되었는데 realpath 가 실패)도 없는 것으로 본다. 감시자 안에서 던지면 서버가 죽는다.
function realFileIn(dir: string, name: string): string | null | typeof OUTSIDE {
	const path = join(dir, name);
	if (!isFile(path)) return null;
	let real: string;
	try {
		real = realpathSync(path);
	} catch {
		return null;
	}
	return isInside(dir, real) ? real : OUTSIDE;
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
