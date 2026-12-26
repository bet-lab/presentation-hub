import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { relative } from 'node:path';
import type { BuildRequestJson, PathScopeJson } from './generation.wire.ts';

// 진단의 경로를 바꿀 때 쓰는 폴더를 푼다. 서버는 감시를 시작할 때, 빌더는 빌드를 시작할 때 한 번 부른다.

/** 실제 경로. 풀 수 없으면(아직 없는 폴더) 주어진 그대로다 */
export const realOrSame = (path: string): string => {
	try {
		return realpathSync.native(path);
	} catch {
		return path;
	}
};

const bothForms = (paths: readonly string[]): string[] => paths.flatMap((path) => [path, realOrSame(path)]);

// 시스템 임시 폴더. os.tmpdir() 과 다를 수 있다(macOS 는 사용자마다 /var/folders/… 를 주고, /tmp 는 /private/tmp 다)
const SYSTEM_TMP = process.platform === 'win32' ? [] : ['/tmp'];

/** 요청의 세 뿌리와 기기의 홈·임시 폴더(os.tmpdir(), /tmp). 저마다 주어진 꼴과 실제 경로를 함께 둔다 */
export function pathScopeOf(req: Pick<BuildRequestJson, 'hubRoot' | 'contentRoot' | 'cacheDir'>): PathScopeJson {
	return {
		roots: bothForms([req.contentRoot, req.hubRoot, req.cacheDir]),
		outside: bothForms([homedir(), tmpdir(), ...SYSTEM_TMP])
	};
}

/**
 * 빌드 입력 사본의 뿌리를 더한다. 절대 꼴과 함께 작업 폴더 기준 상대 꼴도 둔다. 컴파일러가 진단 본문에 상대 경로로 적는
 * 파일명이 있어서다. 상대 꼴은 사본의 뿌리에만 둔다. 사본 폴더의 이름(.sources-<pid>-<임의 글자>)이 들어 있어 작성자가
 * 쓴 글과 겹치지 않는다. 캐시나 다른 뿌리의 상대 꼴(../cache, api/v1)은 적힌 지정자나 코드 조각과 겹치므로 두지 않는다.
 */
export function withSnapshotRoots(scope: PathScopeJson, snapshotRoots: readonly string[], cwd: string): PathScopeJson {
	return { ...scope, roots: [...scope.roots, ...snapshotRoots, ...snapshotRoots.map((root) => relative(cwd, root))] };
}
