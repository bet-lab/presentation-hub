import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, open, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { ContentPackageFile } from './generation.values.ts';

const run = promisify(execFile);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** 라이브의 인덱스·필터·훅과 Git의 대체 객체를 거치지 않고 트리의 일반 파일만 꺼낸다. */
export async function extractCandidate(
	root: string, commit: string, dest: string, testResources: boolean, include?: (path: string) => boolean
): Promise<Set<string> | null> {
	if (!oid.test(commit)) return null;
	const env = {
		...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
		GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0'
	};
	const git = async (...args: string[]) =>
		utf8.decode((await run('git', args, { cwd: root, env, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 })).stdout);
	// 다른 형식 저장소의 짧은 id나 커밋을 가리키는 태그를 통과시키지 않는다.
	if ((await git('rev-parse', '--verify', commit + '^{commit}')).trim() !== commit) return null;
	const entries = (await git('ls-tree', '--full-tree', '-rz', commit)).split('\0');
	if (entries.pop() !== '') return null;
	const paths = new Set<string>();
	for (const entry of entries) {
		const [, mode, blob, path] = /^(100644|100755) blob ([0-9a-f]+)\t(.+)$/s.exec(entry) ?? [];
		if (!path || !blob || !oid.test(blob) || path.includes('\\')) return null;
		const parts = path.split('/');
		if (parts.some((part) => !part || /^(?:\.|\.\.|\.git|\.hub|node_modules)$/i.test(part))) return null;
		if (include && !include(path)) continue;
		const resource = parts[0]?.toLowerCase() === 'write-tests';
		if (resource && (!testResources || !/^write-tests\/[a-z0-9-]{1,64}\.json$/.test(path))) return null;
		const file = join(dest, path);
		await mkdir(dirname(file), { recursive: true });
		// 큰 매체는 메모리에 모으지 않는다. 이름이 같은 파일로 풀리면 덮어쓰지 않고 실패한다.
		const handle = await open(file, 'wx', mode === '100755' ? 0o755 : 0o644);
		try {
			const child = spawn('git', ['cat-file', 'blob', blob], { cwd: root, env, stdio: ['ignore', handle.fd, 'ignore'] });
			const [code] = await once(child, 'close');
			if (code !== 0) return null;
		} finally {
			await handle.close();
		}
		if (resource || /^media\/(?:meta|derived)\/.*\.json$/.test(path)) {
			const json: unknown = JSON.parse(utf8.decode(await readFile(file)));
			if (resource && !validTestResource(json)) return null;
		}
		paths.add(path);
	}
	return ContentPackageFile.INSTALL_INPUTS.every((entry) => paths.has(entry.name)) ? paths : null;
}

function validTestResource(value: unknown): boolean {
	return typeof value === 'object' && value !== null && Object.keys(value).length === 1 &&
		'title' in value && typeof value.title === 'string' && value.title.trim().length > 0;
}
