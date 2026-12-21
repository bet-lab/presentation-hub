import { lstatSync, readlinkSync, type Stats } from 'node:fs';
import { lstat, readlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

type LinkResult = { path: string } | { reason: string; missing?: string };
type Entry = { info: Stats; target?: string } | undefined;

/** 실제 폴더 안에 있는 링크를 한 단계씩 푼다. 밖으로 나갔다 돌아오는 링크도 밖에서 열지 않는다. */
function* walk(root: string, link: string): Generator<string, LinkResult, Entry> {
	let current = dirname(link);
	let pending = [relative(current, link)];
	let hops = 0;
	while (pending.length > 0) {
		const part = pending.shift();
		if (!part || part === '.') continue;
		const path = join(current, part);
		const rel = relative(root, path);
		if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return { reason: '링크가 폴더 밖을 가리킨다.' };
		const entry = yield path;
		if (!entry) return { reason: '항목이나 링크 대상이 없다.', missing: join(path, ...pending) };
		if (entry.target === undefined) {
			const { info } = entry;
			if (pending.length && !info.isDirectory()) return { reason: '링크 중간 경로가 폴더가 아니다.' };
			current = path;
			continue;
		}
		if (++hops > 40) return { reason: '링크가 순환하거나 너무 깊다.' };
		let target = entry.target;
		if (isAbsolute(target)) {
			if (target !== root && !target.startsWith(root + sep)) return { reason: '링크가 폴더 밖을 가리킨다.' };
			current = root;
			target = target.slice(root.length);
		}
		pending = [...target.split(sep), ...pending];
	}
	return { path: current };
}

export async function resolveLinkInside(root: string, link: string): Promise<LinkResult> {
	const paths = walk(root, link);
	let step = paths.next();
	while (!step.done) {
		const path = step.value;
		const info = await lstat(path).catch((error: unknown) => {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
			throw error;
		});
		step = paths.next(info && { info, target: info.isSymbolicLink() ? await readlink(path) : undefined });
	}
	return step.value;
}

/** 게시 직전의 동기 대조도 빌더가 건너뛴 링크를 따라가지 않는다. */
export function resolveLinkInsideSync(root: string, link: string): LinkResult {
	const paths = walk(root, link);
	let step = paths.next();
	while (!step.done) {
		const path = step.value;
		const info = lstatSync(path, { throwIfNoEntry: false });
		step = paths.next(info && { info, target: info.isSymbolicLink() ? readlinkSync(path) : undefined });
	}
	return step.value;
}
