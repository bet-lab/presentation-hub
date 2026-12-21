import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, readlink, realpath, rename, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { beginBakeWriter } from './bake-recovery.server.ts';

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
export function checkSource(path: string, sources: readonly string[]): void {
	if (sources.some((source) => inside(source, path))) {
		throw new Error(`소스·매체 폴더 안에 굽기 결과나 임시 파일을 쓸 수 없다: ${path}`);
	}
}

/** 각 링크가 바로 가리키는 경로도 처음부터 검사한다. realpath 는 순환·끊어진 링크를 거절하고 최종 경로를 대조하는 데 쓴다. */
export async function outsideSources(dir: string, sources: readonly string[], cache?: string, create = true): Promise<string> {
	const cacheError = () => new Error(`캐시 안에서는 exports 폴더에만 출력할 수 있다: ${dir}`);
	const changed = () => new Error(`쓰려는 폴더가 바뀌었다: ${dir}`);
	async function walk(base: string, path: string): Promise<string> {
		const { root } = parse(path);
		let current = root || base;
		// 링크 안의 .. 를 미리 접으면 그 앞에서 보호 경로를 지난 사실이 사라진다.
		for (const part of path.slice(root.length).split(sep)) {
			if (!part || part === '.') continue;
			const next = join(current, part);
			checkSource(next, sources);
			const found = await entry(next);
			const real = found ? await realpath(next) : next;
			checkSource(real, sources);
			const link = found?.isSymbolicLink() ? await readlink(next) : null;
			if (cache !== undefined && inside(cache, current)) {
				const exportsDir = join(cache, 'exports');
				if (!inside(exportsDir, next) || !inside(exportsDir, real)) throw cacheError();
				if (link !== null && (next === exportsDir || !inside(exportsDir, resolve(current, link)))) throw cacheError();
			}
			if (link !== null && await walk(current, link) !== real) throw changed();
			current = real;
		}
		return current;
	}
	const target = await walk('', isAbsolute(dir) ? dir : resolve(dir));
	if (target === cache) throw cacheError();
	if (create) await mkdir(target, { recursive: true });
	if (await realpath(target) !== target) throw changed();
	return target;
}

/** 종료를 확인한 주인의 잠금만 회수한다. 생존 확인 권한이 없을 때도 경합으로 알린다. */
async function recover(lock: string): Promise<number | null> {
	const found = await entry(lock);
	if (found === null) return null;
	if (!found.isDirectory()) throw new Error(`잠금 경로가 폴더가 아니다: ${lock}`);
	const owners = await readdir(lock).catch((error: unknown) => {
		if (code(error) === 'ENOENT') return [];
		throw error;
	});
	if (!owners.length) return null;
	const owner = owners[0] ?? '';
	const match = /^([1-9]\d*)-[0-9a-f-]{36}$/.exec(owner);
	const pid = Number(match?.[1]);
	if (owners.length !== 1 || !Number.isSafeInteger(pid) || pid > 0x7fffffff) throw new Error(`잠금 주인을 확인할 수 없다: ${lock}`);
	try {
		process.kill(pid, 0);
	} catch (error) {
		if (code(error) === 'EPERM') return pid;
		if (code(error) === 'ESRCH') {
			await rm(join(lock, owner), { recursive: true, force: true });
			return null;
		}
		throw error;
	}
	return pid;
}

/** 비어 있지 않은 폴더끼리의 rename 은 실패한다. 주인의 이름과 빈 작업 폴더가 한 번에 나타난다. */
export async function withBakeLock<T>(
	cache: string, sources: readonly string[], run: (work: string, home: string) => Promise<T>,
	busy: (message: string) => T
): Promise<T> {
	const home = await outsideSources(cache, sources);
	const lock = join(home, LOCK);
	const owner = `${process.pid}-${randomUUID()}`;
	const proposed = await mkdtemp(join(home, '.bake-'));
	const work = join(lock, owner);
	try {
		await mkdir(join(proposed, owner));
		const pid = await recover(lock);
		if (pid !== null) return busy(`이미 다른 굽기가 실행 중이다 (PID ${pid})`);
		try {
			await rename(proposed, lock);
		} catch (error) {
			if (code(error) === 'EEXIST' || code(error) === 'ENOTEMPTY') return busy('이미 다른 굽기가 실행 중이다');
			throw error;
		}
	} finally {
		await rm(proposed, { recursive: true, force: true });
	}
	try {
		return await run(work, home);
	} finally {
		await rm(work, { recursive: true, force: true });
		// 빈 잠금 폴더를 다음 실행이 벌써 갈아 끼웠으면 그 실행이 지운다.
		await rmdir(lock).catch((error: unknown) => {
			if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].some((value) => value === code(error))) throw error;
		});
	}
}

/** 자동 굽기는 서버가 만든 새 폴더만 쓴다. 캐시의 exports 도 이 작업의 출력 자리가 아니다. */
export async function stagingFolder(path: string, sources: readonly string[]): Promise<string> {
	const dir = await outsideSources(path, sources, undefined, false);
	// 경로 끝에 구분자가 있어도 마지막 마디의 링크를 따라가지 않는다.
	if (!(await lstat(resolve(path))).isDirectory() || (await readdir(dir)).length) {
		throw new Error('자동 굽기에는 비어 있는 새 폴더가 필요하다');
	}
	return dir;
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

type BakedFiles = { dir: string; mode: 'inline' | 'folder'; files: readonly string[] };

function exportBytes(baked: BakedFiles): AsyncIterable<Uint8Array> {
	if (!baked.files.includes('index.html')) throw new Error('구운 파일에 index.html 이 없다');
	return baked.mode === 'folder' ? zipFiles(baked.dir, baked.files) : createReadStream(join(baked.dir, 'index.html'));
}

/** 미게시 폴더에는 새 파일만 만들고, ZIP 도 흘려 쓰면서 해시한다. 중단하면 서버가 이 폴더째 버린다. */
export async function writeStaged(dir: string, sources: readonly string[], baked: BakedFiles): Promise<string> {
	if (await realpath(dir) !== dir) throw new Error('자동 굽기 폴더가 바뀌었다');
	const target = join(dir, baked.mode === 'inline' ? 'deck.html' : 'deck.zip');
	checkSource(target, sources);
	checkSource(target + '.writer', sources);
	const hash = createHash('sha256');
	async function* chunks() {
		for await (const bytes of exportBytes(baked)) {
			hash.update(bytes);
			yield bytes;
		}
	}
	const handle = await open(target, 'wx', 0o600);
	try {
		const finish = beginBakeWriter(target, handle.fd);
		let contentHash: string | undefined;
		try {
			await handle.writeFile(chunks());
			contentHash = hash.digest('hex');
			return contentHash;
		} finally {
			finish?.(contentHash);
		}
	} finally {
		await handle.close();
	}
}

/** 쓸 파일의 바로 옆에 다 쓴 뒤 바꾼다. 잠금 폴더나 소스·매체 안에 출력하지 않는다. */
export async function writeExport(
	out: string, cache: string, sources: readonly string[],
	baked: BakedFiles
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
			await handle.writeFile(exportBytes(baked));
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
