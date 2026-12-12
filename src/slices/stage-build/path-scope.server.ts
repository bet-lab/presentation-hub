import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { relative } from 'node:path';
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

// 시스템 임시 폴더. os.tmpdir() 과 다를 수 있다(macOS 는 사용자마다 /var/folders/… 를 주고, /tmp 는 /private/tmp 다)
const SYSTEM_TMP = process.platform === 'win32' ? [] : ['/tmp'];

/** 요청의 세 뿌리와 기기의 홈·임시 폴더(os.tmpdir(), /tmp). 저마다 주어진 꼴과 실제 경로를 함께 둔다 */
export function pathScopeOf(req: BuildRequestJson): PathScopeJson {
	return {
		roots: bothForms([req.contentRoot, req.hubRoot, req.cacheDir]),
		outside: bothForms([homedir(), tmpdir(), ...SYSTEM_TMP])
	};
}

/**
 * 뿌리를 작업 폴더 기준 상대 꼴로도 둔다. 컴파일러가 진단 본문에 상대 경로로 적는 파일명이 있어서다.
 * 한 마디뿐인 꼴(cache)과 위로 오르기만 하는 꼴(.., ../..)은 넣지 않는다. 진단의 낱말이나 적힌 지정자(../../x.css)와
 * 겹치고, 기기의 폴더 구성을 드러내지도 않는다.
 */
export function relativeRoots(roots: readonly string[], cwd: string): string[] {
	return roots
		.map((root) => relative(cwd, root))
		.filter((path) => {
			const parts = path.split(/[\\/]/);
			return parts.length > 1 && parts.some((part) => part !== '..');
		});
}
