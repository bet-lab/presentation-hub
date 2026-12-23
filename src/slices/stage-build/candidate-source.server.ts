import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, open, readFile, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { ContentPackageFile } from './generation.values.ts';

type CandidateFile = { path: string; blob: string; mode: number; resource: boolean };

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
	const files: CandidateFile[] = [];
	for (const entry of entries) {
		const [, mode, blob, path] = /^(100644|100755) blob ([0-9a-f]+)\t(.+)$/s.exec(entry) ?? [];
		if (!path || !blob || !oid.test(blob) || path.includes('\\')) return null;
		const parts = path.split('/');
		if (parts.some((part) => !part || /^(?:\.|\.\.|\.git|\.hub|node_modules)$/i.test(part))) return null;
		if (include && !include(path)) continue;
		const resource = parts[0]?.toLowerCase() === 'write-tests';
		if (resource && (!testResources || !/^write-tests\/[a-z0-9-]{1,64}\.json$/.test(path))) return null;
		files.push({ path, blob, mode: mode === '100755' ? 0o755 : 0o644, resource });
	}

	const paths = new Set<string>();
	const blobs = await streamBlobs(root, env, files.map(({ blob }) => blob));
	try {
		for (const { path, blob, mode, resource } of files) {
			const file = join(dest, path);
			await mkdir(dirname(file), { recursive: true });
			// 이름이 같은 파일로 풀리면 덮어쓰지 않고 실패한다.
			const handle = await open(file, 'wx', mode);
			try {
				if (!await blobs.copy(blob, handle)) return null;
			} finally {
				await handle.close();
			}
			if (resource || /^media\/(?:meta|derived)\/.*\.json$/.test(path)) {
				const json: unknown = JSON.parse(utf8.decode(await readFile(file)));
				if (resource && !validTestResource(json)) return null;
			}
			paths.add(path);
		}
		if (!await blobs.ended()) return null;
	} finally {
		await blobs.close();
	}
	return ContentPackageFile.INSTALL_INPUTS.every((entry) => paths.has(entry.name)) ? paths : null;
}

/** 고른 순서대로 원문을 이어 보내는 Git 하나를 읽는다. 파일마다 Git을 띄우면 파일 수만큼 저장이 느려진다. */
async function streamBlobs(root: string, env: NodeJS.ProcessEnv, blobs: readonly string[]) {
	const child = spawn('git', ['cat-file', '--batch', '--buffer'], { cwd: root, env, stdio: ['pipe', 'pipe', 'ignore'] });
	const succeeded = once(child, 'close').then(([code]) => code === 0, () => false);
	// 뜨지 못하면 파이프가 없을 수도 있다. 쓰기 전에 그 까닭을 그대로 던진다.
	await once(child, 'spawn');
	// Git이 먼저 끝나면 Node는 듣는 곳이 없는 출력을 흘려 버린다. 첫 파일을 여는 동안에도 남도록 바로 듣는다.
	child.stdout.on('readable', () => undefined);
	// Git이 먼저 끝나 받지 못한 입력은 모자란 출력과 종료 코드로 드러난다.
	child.stdin.on('error', () => undefined);
	child.stdin.end(blobs.map((blob) => blob + '\n').join(''));
	const output: AsyncIterator<Buffer, undefined> = child.stdout[Symbol.asyncIterator]();
	let rest = Buffer.alloc(0);

	/** 받은 만큼만 들고 있는다. 출력이 끝났으면 거짓이다. */
	async function more(): Promise<boolean> {
		const next = await output.next();
		if (next.value) rest = Buffer.concat([rest, next.value]);
		return !next.done;
	}
	async function line(): Promise<string | null> {
		while (!rest.includes('\n')) if (!await more()) return null;
		const end = rest.indexOf('\n');
		const text = rest.toString('latin1', 0, end);
		rest = rest.subarray(end + 1);
		return text;
	}

	return {
		/** 다음 원문을 파일에 쓴다. 큰 매체도 메모리에 모으지 않는다. */
		async copy(blob: string, file: FileHandle): Promise<boolean> {
			const [name, type, size] = (await line())?.split(' ') ?? [];
			if (name !== blob || type !== 'blob' || !size) return false;
			for (let left = Number(size); left > 0;) {
				if (!rest.length && !await more()) return false;
				const part = rest.subarray(0, left);
				await file.appendFile(part);
				rest = rest.subarray(part.length);
				left -= part.length;
			}
			return await line() === '';
		},
		/** 요청한 만큼만 보내고 성공으로 끝났는지 본다. */
		async ended(): Promise<boolean> {
			return !rest.length && !await more() && await succeeded;
		},
		/** 도중에 그만둬도 출력이 막힌 Git을 남기지 않는다. */
		async close(): Promise<void> {
			child.stdout.destroy();
			child.kill();
			await succeeded;
		}
	};
}

function validTestResource(value: unknown): boolean {
	return typeof value === 'object' && value !== null && Object.keys(value).length === 1 &&
		'title' in value && typeof value.title === 'string' && value.title.trim().length > 0;
}
