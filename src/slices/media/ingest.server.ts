import { createHash, randomBytes } from 'node:crypto';
import { link, mkdir, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { contentMediaDir, deviceMediaDir, exampleContentDir, metaFile, objectFile, objectsDir, tmpDir } from './homes.server.ts';
import { chooseHome } from './ingest-home.decide.ts';
import {
	Checkout,
	Detached,
	DeviceHome,
	ExampleHome,
	HubCheckout,
	IngestSite,
	LiveCheckout,
	NoCheckout,
	NoFolder,
	NotWorktreeTop,
	type HomeRefused,
	type IngestHome
} from './ingest.model.ts';
import { FORMAT_HEAD_BYTES, readFormat } from './media-format.wire.ts';
import { InvalidMediaHash, MediaHash, UnsupportedFormat, type MediaType } from './media-hash.values.ts';
import { BranchName, FsPath, InvalidPlace } from './media-place.values.ts';
import type { CheckoutJson, ReadCheckout } from './ports.ts';

// 그림과 영상을 내용 폴더에 들인다. 파일을 매체 폴더의 임시 이름으로 흘려 쓰며 sha256 과 크기를 재고, 머리에서 형식을 읽은 뒤
// 해시 이름으로 건다. 같은 해시가 이미 있으면 임시 파일만 버린다. 메타 파일(sha256, size, type)은 내용 폴더에 쓴다.
// 메타 파일의 글은 그 매체의 바이트만으로 정해지므로 같은 경로에는 언제나 같은 글이 쓰인다(예제 매체의 출처 칸은 예외다).
// 커밋하지 않고, 있던 파일을 지우지 않는다. 쓸 수 있는 내용 폴더는 ingest-home.decide.ts 가 정한다.

/**
 * 들인 결과. added 는 넘긴 파일 차례이고 name 은 원래 파일 이름, ref 는 덱에 적을 참조(media:<sha256>)다.
 * commit 은 커밋에 담을 파일(내용 폴더 기준의 경로)이다. 들이지 못했으면 아무것도 쓰지 않았고 message 가 그 까닭이다
 */
export type AddMediaJson =
	| { ok: true; added: { name: string; ref: string; type: string; size: number }[]; commit: string[] }
	| { ok: false; message: string };

// 파일을 옮겨 쓸 때 한 번에 읽는 크기
const COPY_BYTES = 256 * 1024;

const codeOf = (error: unknown): string | null =>
	error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

const NOT_FOUND = new Set(['ENOENT', 'ENOTDIR']);

/** 없으면 null 로 바꾼다. 읽지 못한 다른 까닭(권한 등)은 그대로 던진다 */
const orNull = async <T>(found: Promise<T>): Promise<T | null> => {
	try {
		return await found;
	} catch (error) {
		if (NOT_FOUND.has(codeOf(error) ?? '')) return null;
		throw error;
	}
};

/** realpath 와 join 을 거친 경로라 늘 절대 경로다. 아니면 결함이다 */
const fsPath = (raw: string): FsPath => {
	const path = FsPath.parse(raw);
	if (path instanceof InvalidPlace) throw new Error(`절대 경로가 아니다: ${raw}`);
	return path;
};

const checkoutOf = (read: CheckoutJson | null): Checkout | NoCheckout => {
	if (read === null) return new NoCheckout();
	const branch = read.branch === null ? new InvalidPlace() : BranchName.parse(read.branch);
	return new Checkout(fsPath(read.commonDir), branch instanceof InvalidPlace ? new Detached() : branch);
};

/** 들일 내용 폴더에서 읽은 것. 그 폴더가 없거나 폴더가 아니면 null 이다 */
const siteOf = async (contentDir: string, hubRoot: string, readCheckout: ReadCheckout): Promise<IngestSite | null> => {
	const folder = await orNull(realpath(contentDir));
	if (folder === null || !(await stat(folder)).isDirectory()) return null;
	const example = await orNull(realpath(exampleContentDir(hubRoot)));
	return new IngestSite(
		fsPath(folder),
		example === null ? new NoFolder() : fsPath(example),
		checkoutOf(await readCheckout(folder)),
		checkoutOf(await readCheckout(hubRoot))
	);
};

const refusal = (refused: HomeRefused): string => {
	if (refused instanceof NotWorktreeTop) {
		return (
			`내용 리포 워크트리의 맨 위가 아니라 들이지 않았다: ${refused.folder.text}\n` +
			'매체는 내용 리포의 작업 워크트리 맨 위에서 들인다.'
		);
	}
	if (refused instanceof HubCheckout) {
		return (
			`허브 리포의 체크아웃이라 들이지 않았다: ${refused.folder.text}\n` +
			'매체는 내용 리포의 작업 워크트리에서 들인다. 허브의 예제 매체는 허브 폴더에서 pnpm media:add --source <출처> <파일> 로 들인다.'
		);
	}
	if (refused instanceof LiveCheckout) {
		return (
			`라이브(main 을 체크아웃한 작업 공간)라 들이지 않았다: ${refused.folder.text}\n` +
			'라이브의 작업 트리는 허브 서버만 바꾼다. 다른 브랜치의 워크트리에서 들인다.'
		);
	}
	const unreachable: never = refused;
	return unreachable;
};

/** 쓸 자리. mediaDir 은 바이트를 둘 매체 폴더, tracked 는 그 바이트를 git 이 추적하는가(예제 매체), source 는 메타 파일에 적을 출처다 */
type Target = { contentRoot: string; mediaDir: string; tracked: boolean; source: string | null };

/** 고른 자리와 출처가 맞는지 본다. 예제 매체는 출처를 적어야 하고, 내용 리포의 메타 파일은 바이트로 정해지는 값만 가진다 */
const targetOf = (home: IngestHome, source: string | null): Target | string => {
	if (home instanceof ExampleHome) {
		if (source === null || source.trim() === '') {
			return '허브의 예제 매체는 출처를 적어야 한다. --source <출처> 를 붙인다(직접 만들었거나 공개 라이선스가 분명한 작은 파일만 둔다).';
		}
		return { contentRoot: home.folder.text, mediaDir: contentMediaDir(home.folder.text), tracked: true, source };
	}
	if (home instanceof DeviceHome) {
		if (source !== null) return '--source 는 허브의 예제 매체에만 쓴다. 내용 리포의 메타 파일은 바이트로 정해지는 값만 가진다.';
		return { contentRoot: home.folder.text, mediaDir: deviceMediaDir(home.commonDir.text), tracked: false, source: null };
	}
	const unreachable: never = home;
	return unreachable;
};

/** 파일의 머리(형식을 읽을 만큼). 파일이 없거나 파일이 아니면 null 이다 */
const headOf = async (file: string): Promise<Uint8Array | null> => {
	const handle = await orNull(open(file, 'r'));
	if (handle === null) return null;
	try {
		if (!(await handle.stat()).isFile()) return null;
		const buffer = new Uint8Array(FORMAT_HEAD_BYTES);
		let done = 0;
		while (done < buffer.length) {
			const { bytesRead } = await handle.read(buffer, done, buffer.length - done, done);
			if (bytesRead === 0) break;
			done += bytesRead;
		}
		return buffer.subarray(0, done);
	} finally {
		await handle.close();
	}
};

const UNSUPPORTED = '받는 형식은 그림 png·jpeg·webp·avif·gif·svg 와 영상 mp4·webm·mov 다. 형식은 파일 이름이 아니라 바이트의 머리에서 읽는다.';

/** 들이기 전에 파일을 모두 본다. 없는 파일과 받지 않는 형식을 한 줄씩 적는다. 다 받을 수 있으면 빈 목록이다 */
const problemsOf = async (files: readonly string[]): Promise<string[]> => {
	const missing: string[] = [];
	const unsupported: string[] = [];
	for (const file of files) {
		const head = await headOf(file);
		if (head === null) missing.push(`파일이 없거나 파일이 아니다: ${file}`);
		else if (readFormat(head) instanceof UnsupportedFormat) unsupported.push(`받지 않는 형식이다: ${file}`);
	}
	return [...missing, ...unsupported, ...(unsupported.length > 0 ? [UNSUPPORTED] : [])];
};

type Stored = { hash: MediaHash; type: MediaType; size: number };

/**
 * 임시 파일을 해시 이름으로 건다(하드 링크). 있던 파일을 덮어쓰지 않는다. 같은 해시가 이미 있으면 그대로 둔다.
 * 이름이 내용의 해시라 같은 바이트다. 크기가 다르면 있던 파일이 깨진 것이라 던진다
 */
const place = async (temp: string, dest: string, size: number): Promise<void> => {
	try {
		await link(temp, dest);
	} catch (error) {
		if (codeOf(error) !== 'EEXIST') throw error;
		const existing = await stat(dest);
		if (!existing.isFile() || existing.size !== size) {
			throw new Error(`매체 폴더에 같은 해시 이름의 다른 파일이 있다: ${dest}`, { cause: error });
		}
	}
};

/** 파일을 매체 폴더에 넣는다. 다 쓴 뒤에 형식을 읽어, 받지 않는 형식이면 넣지 않는다 */
const store = async (mediaDir: string, file: string): Promise<Stored | UnsupportedFormat> => {
	const tmp = tmpDir(mediaDir);
	await mkdir(tmp, { recursive: true });
	const temp = join(tmp, `${process.pid}-${randomBytes(8).toString('hex')}`);
	const hashing = createHash('sha256');
	const head = new Uint8Array(FORMAT_HEAD_BYTES);
	let size = 0;
	try {
		const from = await open(file, 'r');
		try {
			const to = await open(temp, 'wx');
			try {
				const buffer = new Uint8Array(COPY_BYTES);
				for (;;) {
					const { bytesRead } = await from.read(buffer, 0, buffer.length, null);
					if (bytesRead === 0) break;
					const chunk = buffer.subarray(0, bytesRead);
					if (size < head.length) head.set(chunk.subarray(0, head.length - size), size);
					hashing.update(chunk);
					await to.writeFile(chunk);
					size += bytesRead;
				}
				// 해시 이름을 얻은 파일은 온전하다고 믿는다. 이름을 걸기 전에 디스크에 내린다
				await to.sync();
			} finally {
				await to.close();
			}
		} finally {
			await from.close();
		}
		const type = readFormat(head.subarray(0, Math.min(size, head.length)));
		if (type instanceof UnsupportedFormat) return type;
		const hash = MediaHash.parse(hashing.digest('hex'));
		if (hash instanceof InvalidMediaHash) throw new Error('sha256 을 읽지 못했다');
		const dest = objectFile(objectsDir(mediaDir), hash);
		await mkdir(dirname(dest), { recursive: true });
		await place(temp, dest, size);
		return { hash, type, size };
	} finally {
		await rm(temp, { force: true });
	}
};

/** 메타 파일의 글. 키는 정해진 차례로 쓰고 줄바꿈으로 끝낸다 */
const metaText = (stored: Stored, source: string | null): string => {
	const meta = { sha256: stored.hash.hex, size: stored.size, type: stored.type.text };
	return `${JSON.stringify(source === null ? meta : { ...meta, source }, null, '\t')}\n`;
};

/** 메타 파일을 쓴다. 같은 글이 이미 있으면 건드리지 않는다. 옆 이름으로 쓴 뒤 제자리로 옮긴다 */
const writeMeta = async (file: string, text: string): Promise<void> => {
	if ((await orNull(readFile(file, 'utf8'))) === text) return;
	await mkdir(dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}-${randomBytes(8).toString('hex')}.tmp`;
	try {
		await writeFile(temp, text, { flag: 'wx' });
		await rename(temp, file);
	} finally {
		await rm(temp, { force: true });
	}
};

const posix = (path: string): string => path.split(sep).join('/');

/**
 * 파일들을 내용 폴더(contentDir)에 들인다. hubRoot 는 이 허브 체크아웃이고, source 는 예제 매체의 출처다(내용 리포에는 null).
 * 들일 수 없는 폴더이거나 파일 가운데 하나라도 없거나 받지 않는 형식이면 아무것도 쓰지 않는다.
 * 커밋하지 않는다. 부르는 쪽이 commit 의 파일을 덱과 함께 커밋한다
 */
export async function addMedia(
	o: { contentDir: string; hubRoot: string; files: readonly string[]; source: string | null },
	ports: { readCheckout: ReadCheckout }
): Promise<AddMediaJson> {
	const site = await siteOf(o.contentDir, o.hubRoot, ports.readCheckout);
	if (site === null) return { ok: false, message: `내용 폴더가 없거나 폴더가 아니다: ${o.contentDir}` };
	const home = chooseHome(site);
	if (!(home instanceof DeviceHome) && !(home instanceof ExampleHome)) return { ok: false, message: refusal(home) };
	const target = targetOf(home, o.source);
	if (typeof target === 'string') return { ok: false, message: target };
	const problems = await problemsOf(o.files);
	if (problems.length > 0) return { ok: false, message: problems.join('\n') };
	const added: { name: string; ref: string; type: string; size: number }[] = [];
	const commit = new Set<string>();
	for (const file of o.files) {
		const stored = await store(target.mediaDir, file);
		// 앞에서 본 뒤에 파일이 바뀌었다
		if (stored instanceof UnsupportedFormat) throw new Error(`들이는 사이에 파일이 바뀌어 형식을 읽지 못했다: ${file}`);
		const meta = metaFile(target.contentRoot, stored.hash);
		await writeMeta(meta, metaText(stored, target.source));
		commit.add(posix(relative(target.contentRoot, meta)));
		if (target.tracked) commit.add(posix(relative(target.contentRoot, objectFile(objectsDir(target.mediaDir), stored.hash))));
		added.push({ name: basename(file), ref: `media:${stored.hash.hex}`, type: stored.type.text, size: stored.size });
	}
	return { ok: true, added, commit: [...commit] };
}
