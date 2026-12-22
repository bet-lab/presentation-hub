import { lstatSync, readlinkSync } from 'node:fs';
import { lstat, readlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

type Entry = { target: string } | { directory: boolean };
type Result = { path: string } | { reason: string };

/** 실제 폴더 안에 있는 링크를 한 단계씩 푼다. 밖으로 나갔다 돌아오는 링크도 밖에서 열지 않는다. */
function* walk(root: string, link: string): Generator<string, Result, Entry> {
	let current = dirname(link);
	let pending = [relative(current, link)];
	let hops = 0;
	while (pending.length > 0) {
		const part = pending.shift();
		if (!part || part === '.') continue;
		const path = join(current, part);
		const rel = relative(root, path);
		if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return { reason: '링크가 폴더 밖을 가리킨다.' };
		const info = yield path;
		if ('directory' in info) {
			if (pending.length && !info.directory) return { reason: '링크 중간 경로가 폴더가 아니다.' };
			current = path;
			continue;
		}
		if (++hops > 40) return { reason: '링크가 순환하거나 너무 깊다.' };
		let target = info.target;
		if (isAbsolute(target)) {
			if (target !== root && !target.startsWith(root + sep)) return { reason: '링크가 폴더 밖을 가리킨다.' };
			current = root;
			target = target.slice(root.length);
		}
		pending = [...target.split(sep), ...pending];
	}
	return { path: current };
}

/** 목록과 빌더는 비동기로, 게시 직전의 원본 확인은 같은 경계 규칙으로 동기 처리한다. */
export async function resolveLinkInside(root: string, link: string): Promise<Result> {
	const steps = walk(root, link);
	let step = steps.next();
	while (!step.done) {
		const info = await lstat(step.value);
		step = steps.next(info.isSymbolicLink() ? { target: await readlink(step.value) } : { directory: info.isDirectory() });
	}
	return step.value;
}

export function resolveLinkInsideSync(root: string, link: string): Result {
	const steps = walk(root, link);
	let step = steps.next();
	while (!step.done) {
		const info = lstatSync(step.value);
		step = steps.next(info.isSymbolicLink() ? { target: readlinkSync(step.value) } : { directory: info.isDirectory() });
	}
	return step.value;
}
