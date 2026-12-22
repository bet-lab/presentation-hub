/** 테마의 실제 입력에서 이를 가리키는 파일·폴더 링크를 거슬러 올라간다. */
import { lstatSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { TrackedPath } from './generation.values.ts';
import { sourceLinkTarget } from './scene-source.server.ts';

/** 사본의 상대 대상을 감시 경로로 돌린다. 빈 대상은 테마 뿌리다. */
export function themeTargets(files: ReadonlyMap<string, string>) {
	const links = new Map<string, string>();
	for (const [path, stamp] of files) {
		if (path.startsWith('themes/') && stamp.startsWith('link:')) {
			links.set(path, join('themes', stamp.slice(5)).split(sep).join('/'));
		}
	}
	return links;
}

/** 새 대상과 사본을 만들 때의 대상을 모두 본다. 순환과 여러 경로가 같은 링크를 만나도 한 번만 알린다. */
export function themeChanges(paths: Iterable<string>, ...tables: ReadonlyMap<string, string>[]) {
	const changed = new Set(paths);
	for (const current of changed) {
		if (!current.startsWith('themes/')) continue;
		for (const links of tables) {
			for (const [alias, target] of links) {
				if (current === target || current.startsWith(target + '/') || target.startsWith(current + '/')) changed.add(alias);
			}
		}
	}
	return changed;
}

/** 대상이 사라진 때에만 마지막 이름을 보존한다. 폴더 링크 뒤의 ..는 OS가 먼저 풀어야 한다. */
function missingTarget(file: string) {
	const text = readlinkSync(file);
	const path = isAbsolute(text) ? text : dirname(file) + sep + text;
	return join(realpathSync.native(dirname(path)), basename(path));
}

/** 폴더 링크로 내려가지 않는다. 빌더처럼 중간 링크를 모두 푼 뒤 같은 테마 뿌리 안인지 확인한다. */
function linksUnder(root: string, base: 'content' | 'hub-src'): Map<string, string> {
	const links = new Map<string, string>();
	const themes = join(root, 'themes');
	if (!lstatSync(themes, { throwIfNoEntry: false })?.isDirectory()) return links;
	const actual = realpathSync.native(themes);
	const visit = (dir: string, prefix: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const name = prefix + '/' + entry.name;
			if (!TrackedPath.parse(base, name)) continue;
			const file = join(dir, entry.name);
			if (entry.isDirectory()) visit(file, name);
			if (!entry.isSymbolicLink()) continue;
			let path: string;
			try { path = realpathSync.native(file); } catch { path = missingTarget(file); }
			const target = sourceLinkTarget(base, 'themes', actual, path);
			if (target !== null) links.set(name, join('themes', target).split(sep).join('/'));
		}
	};
	visit(actual, 'themes');
	return links;
}

/** 같은 훑기에서 바뀐 파일은 현재 표를 공유한다. 빌드에 실패해도 직전 성공 사본의 연결을 잃지 않는다. */
export function themeLinks(root: string, base: 'content' | 'hub-src', pinned: ReadonlyMap<string, string> = new Map()) {
	let links: Map<string, string> | undefined;
	return (path: string | null): string[] => {
		if (!path || !/^themes[/\\]/.test(path) || !TrackedPath.parse(base, path)) return [];
		const names = [path.replaceAll('\\', '/')];
		if (!links) {
			try {
				links = linksUnder(root, base);
			} catch {
				// 대상의 부모까지 사라지는 등 현재 범위가 불명확하면 이번 훑기에는 전체를 한 번 알린다.
				links = new Map();
				names.push('themes');
			}
		}
		return [...themeChanges(names, pinned, links)].slice(1);
	};
}
