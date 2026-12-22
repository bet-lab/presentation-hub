import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { resolveLinkInsideSync } from '../../platform/resolve-link.server.ts';
import { ContentPackageFile, TrackedPath } from './generation.values.ts';
import type { BuildRequestJson, FontNoticeFolderJson, SourcePinJson } from './generation.wire.ts';
import { scenePathKey, sourceLinkTarget, sourceStamp } from './scene-source.server.ts';
import { themeChanges, themeTargets } from './theme-links-watch.server.ts';
import { isFontNotice } from './theme-notices.server.ts';
import type { WatchChangeJson } from './watch.server.ts';

export type SourceUse = { scenes: readonly string[]; theme: string };

/** 마지막 성공 세대에서 이 모듈을 쓴 장면을 찾는다. 범위를 모르면 다음 성공 전까지 판정을 보류한다. */
export function affected(
	{ base, path }: WatchChangeJson, inputs: ReadonlyMap<string, string[]>, fontNoticeFolders: readonly FontNoticeFolderJson[] = []
): (source: SourceUse) => boolean {
	const parts = path?.split(/[/\\]/) ?? [];
	const [area, name] = parts;
	if (area === 'themes' && name) {
		const themes = new Set([name]);
		if (isFontNotice(parts.at(-1) ?? '')) {
			const folder = parts.slice(0, -1).join('/');
			for (const [root, dir, id] of fontNoticeFolders) {
				if (base === root && dir === folder) themes.add(id);
			}
		}
		return (source) => themes.has(source.theme);
	}
	// 뿌리째 바뀌면 반대편 뿌리의 어떤 장면과 이름이 겹칠지 알 수 없다.
	if (area === 'scenes' && name) {
		const depth = parts.length;
		while (parts.length) {
			const owners = inputs.get(scenePathKey(base, parts.join('/')));
			if (owners?.length) {
				const ids = new Set(owners);
				// 새 경로나 장면 폴더 자체의 교체는 다른 뿌리의 같은 id와 충돌할 수 있다.
				// 이미 아는 공유 파일의 저장은 여전히 그 파일을 쓰는 장면에만 알린다.
				if (depth === 2 || parts.length < depth) ids.add(name);
				return (source) => source.scenes.some((id) => ids.has(id));
			}
			parts.pop();
		}
	}
	return () => true;
}

/** 목록을 읽은 뒤 사라진 경로는 사본의 기록과 삭제로 대조한다. 그 밖의 읽기 오류는 숨기지 않는다. */
function present<T>(read: () => T): T | undefined {
	try {
		return read();
	} catch (error) {
		if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return;
		throw error;
	}
}

/**
 * 사본을 만들 때와 같은 실제 파일과 링크만 본다. 폴더 시각은 무관한 형제 파일을 써도 달라진다.
 * 링크를 따라 폴더를 거듭 훑지 않는다. 대상은 제 경로에서, 링크는 사본으로 옮긴 대상 이름으로 대조한다.
 */
function originals(root: string, base: WatchChangeJson['base']) {
	const files = new Map<string, string>();
	for (const top of ['scenes', 'themes'] as const) {
		const folder = join(root, top);
		const info = present(() => lstatSync(folder, { throwIfNoEntry: false }));
		if (!info) continue;
		if (info.isSymbolicLink()) {
			if (top === 'scenes') continue;
			files.set(top, 'invalid');
			continue;
		}
		const actual = present(() => realpathSync.native(folder));
		if (!actual) continue;
		const visit = (dir: string, prefix: string) => {
			for (const entry of present(() => readdirSync(dir, { withFileTypes: true })) ?? []) {
				const name = prefix + '/' + entry.name;
				if ((top === 'scenes' && sep === '/' && entry.name.includes('\\')) || !TrackedPath.parse(base, name)) continue;
				const file = join(dir, entry.name);
				if (entry.isDirectory()) visit(file, name);
				else if (entry.isSymbolicLink()) {
					let real: string | null;
					try {
						const link = top === 'scenes' ? resolveLinkInsideSync(actual, file) : { path: file };
						real = 'path' in link ? realpathSync.native(link.path) : null;
					} catch { real = null; }
					const target = sourceLinkTarget(base, top, actual, real);
					if (target !== null) files.set(name, 'link:' + target);
					else if (top === 'themes') files.set(name, 'invalid');
				} else if (entry.isFile()) {
					const state = present(() => lstatSync(file, { bigint: true, throwIfNoEntry: false }));
					if (state) files.set(name, sourceStamp(state));
				}
			}
		};
		visit(actual, top);
	}
	if (base === 'content') {
		for (const { name } of ContentPackageFile.WATCHED) {
			const file = present(() => statSync(join(root, name), { bigint: true, throwIfNoEntry: false }));
			if (file) files.set(name, sourceStamp(file));
		}
	}
	return files;
}

/** 직전 훑기가 아니라 빌더가 실제로 연 파일을 기준으로 한다. 사라진 경로와 새 경로도 감시와 같은 판정을 거친다. */
export function sourceChanges(roots: BuildRequestJson, pins: SourcePinJson[]) {
	const scopes = [
		{ base: 'hub-src', root: join(roots.hubRoot, 'src') },
		{ base: 'content', root: roots.contentRoot }
	] as const;
	const sources = scopes.map(({ base, root }) => {
		const fixed = new Map<string, string>();
		for (const [from, path, stamp] of pins) if (from === base) fixed.set(path, stamp);
		return { base, root, fixed, links: themeTargets(fixed) };
	});
	const compare = (): WatchChangeJson[] => {
		const changes: WatchChangeJson[] = [];
		for (const { base, root, fixed, links } of sources) {
			const current = originals(root, base);
			const changed = new Set<string>();
			for (const name of new Set([...fixed.keys(), ...current.keys()])) {
				if (current.get(name) !== fixed.get(name)) changed.add(name);
			}
			// 새로 훑지 않는다. 같은 시점에 읽은 링크와 사본의 링크를 함께 따라간다.
			for (const path of themeChanges(changed, links, themeTargets(current))) {
				changes.push({ base, path, build: true });
			}
		}
		return changes;
	};
	compare.links = (base: WatchChangeJson['base']) => sources.find((source) => source.base === base)?.links;
	return compare;
}
