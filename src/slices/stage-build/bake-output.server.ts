import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

const LOCK = '.bake.lock';
const code = (error: unknown): unknown => error instanceof Error && 'code' in error ? error.code : null;

const entry = (path: string) => lstat(path).catch((error: unknown) => {
	if (code(error) === 'ENOENT') return null;
	throw error;
});

function inside(root: string, path: string): boolean {
	const rel = relative(root, path);
	return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

/** sources 에는 폴더 외에도 링크를 푼 deck.json 같은 원본 파일이 들어 있다. */
function checkSource(path: string, sources: readonly string[]): void {
	if (sources.some((source) => inside(source, path))) {
		throw new Error(`소스·매체 폴더 안에 굽기 결과나 임시 파일을 쓸 수 없다: ${path}`);
	}
}

/** 있는 조상의 링크를 먼저 풀고 그 아래만 만든다. 끊어진 링크는 없는 폴더로 치지 않는다. */
async function outsideSources(dir: string, sources: readonly string[], cache?: string): Promise<string> {
	checkSource(dir, sources);
	let current = dir;
	while ((await entry(current)) === null) current = dirname(current);
	const target = join(await realpath(current), relative(current, dir));
	checkSource(target, sources);
	// 바깥의 링크가 소스 안으로 들어왔다가 다른 링크로 다시 나가는 경로도 거절한다.
	for (let parent = dirname(current); parent !== dirname(parent); parent = dirname(parent)) {
		checkSource(await realpath(parent), sources);
	}
	// 캐시의 작업 파일은 덮어쓰지 않는다. exports 자체가 링크이거나 그 안에서 밖으로 나가도 거절한다.
	if (cache !== undefined && (inside(cache, dir) || inside(cache, target))) {
		const exportsDir = join(cache, 'exports');
		if (!inside(exportsDir, target) || (inside(cache, dir) && !inside(exportsDir, dir)) || (await entry(exportsDir))?.isSymbolicLink()) {
			throw new Error(`캐시 안에서는 exports 폴더에만 출력할 수 있다: ${dir}`);
		}
	}
	await mkdir(target, { recursive: true });
	if (await realpath(target) !== target) throw new Error(`쓰려는 폴더가 바뀌었다: ${target}`);
	return target;
}

/** 죽은 프로세스가 잡던 잠금만 회수한다. 다른 실행이 먼저 회수하고 새로 잠가도 그 실행의 이름은 지우지 않는다. */
async function recover(lock: string): Promise<void> {
	const found = await entry(lock);
	if (found === null) return;
	if (!found.isDirectory()) throw new Error(`잠금 경로가 폴더가 아니다: ${lock}`);
	const owners = await readdir(lock);
	if (!owners.length) return;
	const owner = owners[0] ?? '';
	const match = /^([1-9]\d*)-[0-9a-f-]{36}$/.exec(owner);
	const pid = Number(match?.[1]);
	if (owners.length !== 1 || !Number.isSafeInteger(pid) || pid > 0x7fffffff) throw new Error(`잠금 주인을 확인할 수 없다: ${lock}`);
	try {
		process.kill(pid, 0);
	} catch (error) {
		if (code(error) === 'ESRCH') {
			await rm(join(lock, owner), { recursive: true, force: true });
			return;
		}
		throw error;
	}
	throw new Error(`이미 다른 굽기가 실행 중이다 (PID ${pid})`);
}

/** 비어 있지 않은 폴더끼리의 rename 은 실패한다. 주인의 이름과 빈 작업 폴더가 한 번에 나타난다. */
export async function withBakeLock<T>(cache: string, sources: readonly string[], run: (work: string) => Promise<T>): Promise<T> {
	const home = await outsideSources(cache, sources);
	const lock = join(home, LOCK);
	const owner = `${process.pid}-${randomUUID()}`;
	const proposed = await mkdtemp(join(home, '.bake-'));
	const work = join(lock, owner);
	try {
		await mkdir(join(proposed, owner));
		await recover(lock);
		try {
			await rename(proposed, lock);
		} catch (error) {
			if (code(error) === 'EEXIST' || code(error) === 'ENOTEMPTY') throw new Error('이미 다른 굽기가 실행 중이다', { cause: error });
			throw error;
		}
	} finally {
		await rm(proposed, { recursive: true, force: true });
	}
	try {
		return await run(work);
	} finally {
		await rm(work, { recursive: true, force: true });
		// 빈 잠금 폴더를 다음 실행이 벌써 갈아 끼웠으면 그 실행이 지운다.
		await rmdir(lock).catch((error: unknown) => {
			if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].some((value) => value === code(error))) throw error;
		});
	}
}

/** bake 의 파일 목록만 묶는다. HTML 은 압축하고 이미 압축된 매체는 다시 압축하지 않는다.
 * 동기 push 로 나온 조각을 파일에 다 쓴 뒤에 다음 조각을 읽으므로 ZIP 전체를 메모리에 담지 않는다.
 */
async function* zipFiles(dir: string, files: readonly string[]): AsyncGenerator<Uint8Array> {
	const { Zip, ZipDeflate, ZipPassThrough } = await import('fflate');
	const chunks: Uint8Array[] = [];
	let ended = false;
	const zip = new Zip((error, bytes, final) => {
		if (error) throw error;
		chunks.push(bytes);
		ended = final;
	});
	try {
		for (const file of files) {
			if (file !== 'index.html' && !/^media\/[0-9a-f]{64}\.[a-z0-9]+$/.test(file)) throw new Error(`잘못된 옆 파일 이름: ${file}`);
			const input = file === 'index.html' ? new ZipDeflate(file) : new ZipPassThrough(file);
			zip.add(input);
			for await (const bytes of createReadStream(join(dir, file))) {
				input.push(bytes);
				yield* chunks.splice(0);
			}
			input.push(new Uint8Array(), true);
			yield* chunks.splice(0);
		}
		zip.end();
		if (!ended) throw new Error('ZIP 파일을 마치지 못했다');
		yield* chunks;
	} finally {
		zip.terminate();
	}
}

/** 쓸 파일의 바로 옆에 다 쓴 뒤 바꾼다. 잠금 폴더나 소스·매체 안에 출력하지 않는다. */
export async function writeExport(
	out: string, cache: string, sources: readonly string[],
	baked: { dir: string; mode: 'inline' | 'folder'; files: readonly string[] }
): Promise<{ target: string; size: number }> {
	if (!baked.files.includes('index.html')) throw new Error('구운 파일에 index.html 이 없다');
	const dir = await outsideSources(dirname(out), sources, cache);
	const target = join(dir, basename(out));
	checkSource(target, sources);
	const found = await entry(target);
	if (found && !found.isFile()) throw new Error(`출력 자리가 일반 파일이 아니다: ${target}`);
	if (found) checkSource(await realpath(target), sources);
	const temp = join(dir, `.ph-bake-${randomUUID()}.partial`);
	const handle = await open(temp, 'wx', 0o600);
	try {
		let size: number;
		try {
			await handle.writeFile(baked.mode === 'folder'
				? zipFiles(baked.dir, baked.files)
				: createReadStream(join(baked.dir, 'index.html')));
			size = (await handle.stat()).size;
		} finally {
			await handle.close();
		}
		if (await realpath(dir) !== dir) throw new Error(`출력 폴더가 바뀌었다: ${dir}`);
		await rename(temp, target);
		return { target, size };
	} finally {
		await rm(temp, { force: true });
	}
}
