import { lstatSync, readlinkSync, type BigIntStats } from 'node:fs';
import { lstat, readlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse, relative, sep } from 'node:path';

type LinkResult = { path: string } | { reason: string; missing?: string };
type Lookup = { path: string; readTarget?: true };
type Entry = { info: BigIntStats; target?: string } | undefined;

/** 철자가 다른 부분만 실제 폴더끼리 대조한다. 접두사를 한꺼번에 풀면 밖을 거쳐 돌아오는 링크도 통과한다. */
function* stripRoot(root: string, target: string): Generator<Lookup, string[] | null, Entry> {
	if (target === root) return [];
	if (target.startsWith(root + sep)) return target.slice(root.length + 1).split(sep);
	const volume = parse(root).root;
	if (parse(target).root !== volume) return null;
	const parts = target.slice(volume.length).split(sep);
	let parent = volume;
	for (const name of root.slice(volume.length).split(sep)) {
		const part = parts.shift();
		if (!part || part === '.' || part === '..') return null;
		const dir = join(parent, name);
		if (part !== name) {
			const actual = (yield { path: join(parent, part) })?.info;
			if (!actual?.isDirectory()) return null;
			const expected = (yield { path: dir })?.info;
			if (!expected?.isDirectory() || expected.dev !== actual.dev || expected.ino !== actual.ino) return null;
		}
		parent = dir;
	}
	return parts;
}

/** 실제 폴더 안에 있는 링크를 한 단계씩 푼다. 밖으로 나갔다 돌아오는 링크도 밖에서 열지 않는다. */
function* walk(root: string, link: string): Generator<Lookup, LinkResult, Entry> {
	let current = dirname(link);
	let pending = [relative(current, link)];
	let hops = 0;
	while (pending.length > 0) {
		const part = pending.shift();
		if (!part || part === '.') continue;
		const path = join(current, part);
		const rel = relative(root, path);
		if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return { reason: '링크가 폴더 밖을 가리킨다.' };
		const entry = yield { path, readTarget: true };
		if (!entry) return { reason: '항목이나 링크 대상이 없다.', missing: join(path, ...pending) };
		if (entry.target === undefined) {
			const { info } = entry;
			if (pending.length && !info.isDirectory()) return { reason: '링크 중간 경로가 폴더가 아니다.' };
			current = path;
			continue;
		}
		if (++hops > 40) return { reason: '링크가 순환하거나 너무 깊다.' };
		if (isAbsolute(entry.target)) {
			const rest = yield* stripRoot(root, entry.target);
			if (!rest) return { reason: '링크가 폴더 밖을 가리킨다.' };
			current = root;
			pending = [...rest, ...pending];
		} else {
			pending = [...entry.target.split(sep), ...pending];
		}
	}
	return { path: current };
}

export async function resolveLinkInside(root: string, link: string): Promise<LinkResult> {
	const paths = walk(root, link);
	let step = paths.next();
	while (!step.done) {
		const { path, readTarget } = step.value;
		const info = await lstat(path, { bigint: true }).catch((error: unknown) => {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
			throw error;
		});
		step = paths.next(info && { info, target: readTarget && info.isSymbolicLink() ? await readlink(path) : undefined });
	}
	return step.value;
}

/** 게시 직전의 동기 대조도 빌더가 건너뛴 링크를 따라가지 않는다. */
export function resolveLinkInsideSync(root: string, link: string): LinkResult {
	const paths = walk(root, link);
	let step = paths.next();
	while (!step.done) {
		const { path, readTarget } = step.value;
		const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
		step = paths.next(info && { info, target: readTarget && info.isSymbolicLink() ? readlinkSync(path) : undefined });
	}
	return step.value;
}
