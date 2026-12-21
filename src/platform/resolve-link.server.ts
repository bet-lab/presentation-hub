import { lstat, readlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

/** 실제 폴더 안에 있는 링크를 한 단계씩 푼다. 밖으로 나갔다 돌아오는 링크도 밖에서 열지 않는다. */
export async function resolveLinkInside(root: string, link: string): Promise<{ path: string } | { reason: string }> {
	let current = dirname(link);
	let pending = [relative(current, link)];
	let hops = 0;
	while (pending.length > 0) {
		const part = pending.shift();
		if (!part || part === '.') continue;
		const path = join(current, part);
		const rel = relative(root, path);
		if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return { reason: '링크가 폴더 밖을 가리킨다.' };
		const info = await lstat(path);
		if (!info.isSymbolicLink()) {
			if (pending.length && !info.isDirectory()) return { reason: '링크 중간 경로가 폴더가 아니다.' };
			current = path;
			continue;
		}
		if (++hops > 40) return { reason: '링크가 순환하거나 너무 깊다.' };
		let target = await readlink(path);
		if (isAbsolute(target)) {
			if (target !== root && !target.startsWith(root + sep)) return { reason: '링크가 폴더 밖을 가리킨다.' };
			current = root;
			target = target.slice(root.length);
		}
		pending = [...target.split(sep), ...pending];
	}
	return { path: current };
}
