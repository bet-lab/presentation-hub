import { realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

// file 이 dir 안의 절대 경로인가. 같은 경로이거나 가상 모듈 id 처럼 경로가 아닌 것은 밖으로 본다.
export function isInside(dir: string, file: string): boolean {
	if (!isAbsolute(file)) return false;
	const rel = relative(dir, file);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function stripQuery(id: string): string {
	return id.split('?', 1)[0]!;
}

// 질의를 뗀 실제 경로. 파일이 아직 없으면(예: 최적화 중인 의존성) 있는 가장 가까운 조상의 실제 경로에 잇는다.
// Vite 의 모듈 id 에 쓴다. 파일 시스템의 경로(굽기의 출력 폴더 등)에는 ? 를 떼지 않는 realPath 를 쓴다.
export function realFile(id: string): string {
	const file = stripQuery(id);
	if (!isAbsolute(file)) return file;
	return realPath(file);
}

// 파일 시스템의 경로만 보는 실제 경로. ? 와 # 도 이름의 글자로 둔다. 경로가 아직 없으면 있는 가장 가까운 조상의
// 실제 경로에 나머지를 잇는다. 절대 경로를 준다.
export function realPath(file: string): string {
	const rest: string[] = [];
	let cur = file;
	for (;;) {
		try {
			return join(realpathSync(cur), ...rest.toReversed());
		} catch {
			const parent = dirname(cur);
			if (parent === cur) return file;
			rest.push(basename(cur));
			cur = parent;
		}
	}
}

export function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}
