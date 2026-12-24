import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { GIT_BUFFER_LIMIT, gitText } from '../../platform/git.server.ts';
import { runSeveral } from '../../platform/run-several.server.ts';
import { ContentPackageFile } from './generation.values.ts';

type CandidateFile = { path: string; oid: string; size: number; mode: string };

/** 함께 쓰는 파일의 수. 저장할 때마다 내용의 모든 파일을 꺼내므로 하나씩 쓰면 기기가 바쁠수록 저장이 늦어진다. */
const TOGETHER = 8;

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const testResource = (path: string) => path.split('/', 1)[0].toLowerCase() === 'write-tests';

/**
 * 라이브의 인덱스·필터·훅과 Git의 대체 객체를 거치지 않고 트리의 일반 파일만 꺼낸다. 커밋에 받지 않는 내용이 있으면 null이다.
 * 꺼낸 경로마다 커밋의 모드와 객체 이름을 Git이 준 순서로 돌려준다.
 * 기기에서 Git이나 파일을 다루지 못했거나 저장소의 원문이 없거나 이름과 다르면 그 까닭을 던진다.
 */
export async function extractCandidate(
	root: string, commit: string, dest: string, testResources: boolean, include?: (path: string) => boolean
): Promise<Map<string, string> | null> {
	if (!oid.test(commit)) return null;
	// 다른 형식 저장소의 짧은 id나 커밋을 가리키는 태그를 통과시키지 않는다.
	if (await gitText(root, ['rev-parse', '--verify', commit + '^{commit}']) !== commit) return null;
	const entries = (await gitText(root, ['ls-tree', '--full-tree', '--long', '-rz', commit])).split('\0');
	if (entries.pop() !== '') return null;
	const files: CandidateFile[] = [];
	for (const entry of entries) {
		const [, mode, blob, size, path] = /^(100644|100755) blob ([0-9a-f]+) +(\d+|BAD)\t(.+)$/s.exec(entry) ?? [];
		if (!path || !blob || !oid.test(blob) || path.includes('\\')) return null;
		if (path.split('/').some((part) => !part || /^(?:\.|\.\.|\.git|\.hub|node_modules)$/i.test(part))) return null;
		if (include && !include(path)) continue;
		if (testResource(path) && (!testResources || !/^write-tests\/[a-z0-9-]{1,64}\.json$/.test(path))) return null;
		// Git은 없거나 깨진 객체의 크기를 BAD로 적는다. 내용이 아니라 저장소의 문제다.
		if (size === 'BAD') throw new Error('파일의 원문을 읽지 못했습니다.');
		// 저장과 반영도 받지 않는 크기다.
		if (Number(size) > GIT_BUFFER_LIMIT) return null;
		files.push({ path, oid: blob, size: Number(size), mode });
	}

	for await (const batch of readBlobs(root, files)) {
		if (!batch.every(([{ path }, bytes]) => validJson(path, bytes))) return null;
		const folders = new Set(batch.map(([{ path }]) => dirname(join(dest, path))));
		await runSeveral([...folders], TOGETHER, (folder) => mkdir(folder, { recursive: true }));
		// 이름이 같은 파일로 풀리면 덮어쓰지 않고 실패한다.
		await runSeveral(batch, TOGETHER, ([{ path, mode }, bytes]) =>
			writeFile(join(dest, path), bytes, { flag: 'wx', mode: mode === '100755' ? 0o755 : 0o644 }));
	}
	const taken = new Map(files.map(({ path, oid, mode }) => [path, mode + ' ' + oid]));
	return ContentPackageFile.INSTALL_INPUTS.every((entry) => taken.has(entry.name)) ? taken : null;
}

/** 매체의 메타와 관계 파일, 시험 자원은 검사가 읽기 전에 JSON인지 본다. 시험 자원은 제목 하나만 받는다. */
function validJson(path: string, bytes: Uint8Array): boolean {
	const resource = testResource(path);
	if (!resource && !/^media\/(?:meta|derived)\/.*\.json$/.test(path)) return true;
	let value: unknown;
	try {
		value = JSON.parse(utf8.decode(bytes));
	} catch {
		return false;
	}
	return !resource || (typeof value === 'object' && value !== null && Object.keys(value).length === 1 &&
		'title' in value && typeof value.title === 'string' && value.title.trim().length > 0);
}
