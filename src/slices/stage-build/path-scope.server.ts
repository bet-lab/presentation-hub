import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import type { BuildRequestJson, PathScopeJson } from './generation.wire.ts';

// 진단의 경로를 바꿀 때 쓰는 폴더를 푼다. 서버는 감시를 시작할 때, 빌더는 빌드를 시작할 때 한 번 부른다.

/** 실제 경로. 풀 수 없으면(아직 없는 폴더) 주어진 그대로다 */
export const realOrSame = (path: string): string => {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
};

const bothForms = (paths: readonly string[]): string[] => paths.flatMap((path) => [path, realOrSame(path)]);

/** 요청의 세 뿌리와 기기의 홈·임시 폴더. 저마다 주어진 꼴과 실제 경로를 함께 둔다 */
export function pathScopeOf(req: BuildRequestJson): PathScopeJson {
	return {
		roots: bothForms([req.contentRoot, req.hubRoot, req.cacheDir]),
		outside: bothForms([homedir(), tmpdir()])
	};
}
