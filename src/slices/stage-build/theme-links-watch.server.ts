import { lstatSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { TrackedPath } from './generation.values.ts';

/** 폴더 링크로 내려가지 않는다. 대상이 사라지더라도 링크에 적힌 이름으로 삭제를 알린다. */
function linksUnder(root: string, base: 'content' | 'hub-src'): Map<string, string> {
	const links = new Map<string, string>();
	const themes = join(root, 'themes');
	if (!lstatSync(themes, { throwIfNoEntry: false })?.isDirectory()) return links;
	const actual = realpathSync(themes);
	const outside = (path: string) => isAbsolute(path) || path === '..' || path.startsWith('..' + sep);
	const visit = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const file = join(dir, entry.name);
			const name = 'themes/' + relative(actual, file).split(sep).join('/');
			if (!TrackedPath.parse(base, name)) continue;
			if (entry.isDirectory()) visit(file);
			if (!entry.isSymbolicLink()) continue;
			const path = resolve(dir, readlinkSync(file));
			let target = relative(actual, path);
			if (outside(target)) {
				// /var 와 /private/var 처럼 같은 뿌리를 다르게 부를 수 있다. 삭제된 파일은 부모까지만 푼다.
				// 부모까지 사라지면 어느 테마에 영향을 주는지 알 수 없으므로 전체 확인으로 넘긴다.
				target = relative(actual, join(realpathSync(dirname(path)), basename(path)));
				if (outside(target)) continue;
			}
			const key = target ? 'themes/' + target.split(sep).join('/') : 'themes';
			if (TrackedPath.parse(base, key)) links.set(name, key);
		}
	};
	visit(actual);
	return links;
}

/** 실제 파일 알림을 그 파일이나 상위 폴더를 가리키는 테마까지 전한다. 순환 링크는 한 번만 본다. */
export function themeLinks(root: string, base: 'content' | 'hub-src') {
	let links: Map<string, string> | undefined;
	return (path: string | null): string[] => {
		if (!path || !/^themes[/\\]/.test(path) || !TrackedPath.parse(base, path)) return [];
		// 테마가 실제로 바뀐 때에만 링크를 찾는다. 한 번의 훑기에서 바뀐 파일은 같은 표를 쓴다.
		if (!links) {
			queueMicrotask(() => { links = undefined; });
			try {
				links = linksUnder(root, base);
			} catch {
				// 이번 훑기는 전체를 한 번만 알리고 다음 변경 때 링크를 다시 조사한다.
				links = new Map();
				return ['themes'];
			}
		}
		const changed = new Set([path.replaceAll('\\', '/')]);
		for (const current of changed) {
			for (const [alias, target] of links) {
				if (current === target || current.startsWith(target + '/') || target.startsWith(current + '/')) changed.add(alias);
			}
		}
		return [...changed].slice(1);
	};
}
