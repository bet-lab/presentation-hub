import { isAbsolute, relative, sep } from 'node:path';

/** 운영체제가 링크를 모두 푼 두 경로를 견준다. 뿌리 자체는 하위 경로에 포함하지 않는다. */
export function isDescendant(root: string, file: string): boolean {
	const rel = relative(root, file);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
