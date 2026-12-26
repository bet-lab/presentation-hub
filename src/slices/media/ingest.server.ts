import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, readFile, realpath, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { deriveVideo, encodeImage, ENCODING, hasFfmpeg, type DeriveFailedJson, type EncodingJson } from './derive.server.ts';
import { documentFormat, isDocument, MAX_DOCUMENT_BYTES } from './document.server.ts';
import { rankDerived } from './derived.decide.ts';
import { Derivative } from './derived.model.ts';
import { readRelations } from './derived.server.ts';
import { DerivedRole, InvalidDerived, PolicyVersion } from './derived.values.ts';
import { imageType, relationName, RELATION_TEXT } from './derived.wire.ts';
import {
	contentMediaDir,
	derivedDir,
	deviceMediaDir,
	exampleContentDir,
	metaFile,
	objectFile,
	objectsDir,
	tmpDir
} from './homes.server.ts';
import { singleImage } from './image.server.ts';
import { ABANDONED_MS, sweepTemporaries } from './leftover.server.ts';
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
import { InvalidMediaHash, MediaHash, UnsupportedFormat, MediaType } from './media-hash.values.ts';
import { BranchName, FsPath, InvalidPlace } from './media-place.values.ts';
import type { CheckoutJson, ReadCheckout } from './ports.ts';
import { MEDIA_FILE_LIMIT } from './store.values.ts';

// 그림과 영상을 내용 폴더에 들인다. 차례는 넷이다.
// 1. 파일을 모두 매체 폴더의 임시 이름으로 흘려 쓰며 sha256 과 크기를 재고 머리에서 형식을 읽는다.
// 2. 영상과 그림의 파생본을 임시 이름으로 만든다(derive.server.ts). 지금 정책의 판으로 만든 파생본이 관계 파일에
//    적혀 있고 그 바이트가 매체 폴더에 있으면 다시 만들지 않고 그것을 쓴다. 파생본도 해시 이름의 매체다.
// 3. 쓸 자리를 모두 본다. 폴더를 허용한 폴더 안에 만들 수 있는가, 같은 해시 이름의 파일이나 메타 파일이 이미 있으면 이 매체와
//    맞는가. 하나라도 어긋나면 아무것도 걸지 않는다.
// 4. 폴더를 만들고 메타 파일과 관계 파일을 옆 이름으로 모두 써 둔 뒤에 해시 이름, 메타 파일, 관계 파일의 차례로 건다(하드 링크).
//    이미 있는 것은 건드리지 않는다.
// 있던 파일을 덮어쓰지도 지우지도 않고, 커밋하지 않는다. 쓸 수 있는 내용 폴더는 ingest-home.decide.ts 가 정한다.

/**
 * 들인 결과. added 는 넘긴 파일 차례이고 name 은 원래 파일 이름, ref 는 덱에 적을 참조(media:<sha256>)다. 덱은 언제나 원본을
 * 가리키므로 파생본은 added 에 없다. commit 은 커밋에 담을 파일(내용 폴더 기준의 경로)이다: 원본의 메타 파일, 파생본이 있으면 그
 * 메타 파일과 관계 파일. 들이지 못했으면 매체도 메타 파일도 관계 파일도 쓰지 않았고 message 가 그 까닭이다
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

/**
 * 쓸 자리. mediaDir 은 바이트를 둘 매체 폴더이고 mediaRoot 는 그 매체 폴더가 벗어나면 안 되는 폴더다(기기의 매체 폴더는
 * git 공용 폴더, 예제 매체는 내용 폴더). 메타 파일은 내용 폴더(contentRoot)를 벗어나면 안 된다. 두 폴더는 실제 경로다.
 * tracked 는 그 바이트를 git 이 추적하는가(예제 매체), source 는 메타 파일에 적을 출처다
 */
type Target = { contentRoot: string; mediaDir: string; mediaRoot: string; tracked: boolean; source: string | null };

/** 고른 자리와 출처가 맞는지 본다. 예제 매체는 출처를 적어야 하고, 내용 리포의 메타 파일은 바이트로 정해지는 값만 가진다 */
const targetOf = (home: IngestHome, source: string | null): Target | string => {
	if (home instanceof ExampleHome) {
		if (source === null || source.trim() === '') {
			return '허브의 예제 매체는 출처를 적어야 한다. --source <출처> 를 붙인다(직접 만들었거나 공개 라이선스가 분명한 작은 파일만 둔다).';
		}
		const contentRoot = home.folder.text;
		return { contentRoot, mediaDir: contentMediaDir(contentRoot), mediaRoot: contentRoot, tracked: true, source };
	}
	if (home instanceof DeviceHome) {
		if (source !== null) return '--source 는 허브의 예제 매체에만 쓴다. 내용 리포의 메타 파일은 바이트로 정해지는 값만 가진다.';
		const commonDir = home.commonDir.text;
		return { contentRoot: home.folder.text, mediaDir: deviceMediaDir(commonDir), mediaRoot: commonDir, tracked: false, source: null };
	}
	const unreachable: never = home;
	return unreachable;
};

/** 편집기는 쓰기 차례를 받은 저장소의 기기 폴더에만 놓는다. CLI의 라이브 거절은 그대로다. */
const resolveTarget = async (
	o: { contentDir: string; hubRoot: string; source: string | null },
	readCheckout: ReadCheckout,
	editorCommonDir?: string
): Promise<Target | string> => {
	const site = await siteOf(o.contentDir, o.hubRoot, readCheckout);
	if (site === null) return `내용 폴더가 없거나 폴더가 아니다: ${o.contentDir}`;
	const home = chooseHome(site);
	if (editorCommonDir !== undefined) {
		if (!(home instanceof DeviceHome || home instanceof LiveCheckout) || !(site.checkout instanceof Checkout) ||
			site.checkout.branch instanceof Detached || site.checkout.commonDir.text !== editorCommonDir ||
			site.folder.text !== o.contentDir) return '편집할 작업 공간을 확인할 수 없습니다.';
		return targetOf(new DeviceHome(site.folder, site.checkout.commonDir), null);
	}
	if (!(home instanceof DeviceHome) && !(home instanceof ExampleHome)) return refusal(home);
	return targetOf(home, o.source);
};

const sameTarget = (a: Target, b: Target): boolean =>
	a.contentRoot === b.contentRoot && a.mediaDir === b.mediaDir && a.mediaRoot === b.mediaRoot && a.tracked === b.tracked;

/** 들이는 사이에 쓸 자리가 바뀌었을 때(now 는 다시 정한 자리나 거절의 까닭)의 알림 */
const movedRefusal = (contentDir: string, now: Target | string): string =>
	`들이는 사이에 내용 폴더의 상태가 바뀌어 아무것도 들이지 않았다: ${contentDir}\n` +
	(typeof now === 'string' ? now : `쓸 자리가 처음과 다르다: ${now.contentRoot}`);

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

/** 파일마다 머리에서 읽은 형식. 파일이 없거나 파일이 아니면 null 이다 */
const formatsOf = async (files: readonly string[]): Promise<(MediaType | UnsupportedFormat | null)[]> => {
	const formats: (MediaType | UnsupportedFormat | null)[] = [];
	for (const file of files) {
		const head = await headOf(file);
		formats.push(head === null ? null : readFormat(head));
	}
	return formats;
};

/** 들이기 전에 파일을 모두 본다. 없는 파일과 받지 않는 형식을 한 줄씩 적는다. 다 받을 수 있으면 빈 목록이다 */
const problemsOf = (files: readonly string[], formats: readonly (MediaType | UnsupportedFormat | null)[]): string[] => {
	const missing = files.filter((_, at) => formats[at] === null).map((file) => `파일이 없거나 파일이 아니다: ${file}`);
	const unsupported = files.filter((_, at) => formats[at] instanceof UnsupportedFormat).map((file) => `받지 않는 형식이다: ${file}`);
	return [...missing, ...unsupported, ...(unsupported.length > 0 ? [UNSUPPORTED] : [])];
};

const REDUCE =
	'더 큰 파일은 GitHub 로 주고받을 수 없다. 영상은 길이를 나누거나 해상도와 화질을 낮춰 다시 내보내고, 그림은 크기를 줄인 뒤 들인다.\n' +
	'예: ffmpeg -i 원본.mov -vf scale=-2:1080 -c:v libx264 -crf 24 -c:a aac 줄인.mp4\n아무것도 들이지 않았다.';

/** 한도를 넘은 파일과 그 크기, 줄이는 방법. 모두 한도 안이면 null 이다. 크기는 0.1 MiB 로 올려 적어 한도와 같은 수로 보이지 않게 한다 */
const oversized = (items: readonly { file: string; size: number }[]): string | null => {
	const over = items.filter(({ size }) => size > MEDIA_FILE_LIMIT);
	if (over.length === 0) return null;
	const mib = (size: number): string => (Math.ceil((size / 1024 / 1024) * 10) / 10).toFixed(1);
	return [...over.map(({ file, size }) => `파일 하나는 ${mib(MEDIA_FILE_LIMIT)} MiB 까지 들인다. ${mib(size)} MiB 다: ${file}`), REDUCE].join('\n');
};

/** ffmpeg 가 필요한 영상인가 */
const isVideo = (type: MediaType): boolean => type.text.startsWith('video/');

const noFfmpeg = (ffmpeg: string): string =>
	`영상을 들이려면 ffmpeg 가 있어야 한다(재생용 파생본과 포스터 그림을 만든다). 부르지 못했다: ${ffmpeg}\n` +
	'ffmpeg 를 설치한 뒤 다시 들인다(macOS: brew install ffmpeg, Debian·Ubuntu: sudo apt install ffmpeg). 아무것도 들이지 않았다.';

const isInside = (root: string, path: string): boolean => path === root || path.startsWith(root + sep);

const outside = (dir: string, root: string): string =>
	`매체를 쓸 자리가 링크를 따라가면 허용한 폴더 밖이라 들이지 않았다: ${dir}\n쓰는 곳은 ${root} 안이어야 한다.`;

const blocked = (dir: string, at: string): string =>
	`매체를 쓸 폴더를 만들 수 없어 들이지 않았다: ${dir}\n폴더가 아닌 것이 그 자리에 있다: ${at}`;

/**
 * 폴더(dir)를 root 안에 만들 수 없는 까닭. 만들 수 있으면 null 이다. dir 에서 위로 올라가며 처음 만나는 있는 것을 본다.
 * 그것이 폴더이고 실제 경로가 root 안이어야 한다. 링크를 따라가면 root 밖이거나 끊긴 링크이거나 폴더가 아닌 것이면 만들 수 없다.
 * root 는 실제 경로다
 */
const dirProblem = async (root: string, dir: string, device = false): Promise<string | null> => {
	let at = dir;
	for (;;) {
		const real = await orNull(realpath(at));
		if (real !== null) {
			if (!isInside(root, real) || (device && real !== at)) return outside(dir, root);
			const info = await orNull(stat(real));
			// 방금 본 뒤에 사라졌다. 같은 자리를 다시 본다
			if (info === null) continue;
			return info.isDirectory() ? null : blocked(dir, at);
		}
		const found = await orNull(lstat(at));
		// 실제 경로는 없는데 링크는 있다. 끊긴 링크다
		if (found?.isSymbolicLink() === true) return outside(dir, root);
		// 링크가 아닌 것이 있다. 방금 본 뒤에 다른 실행이 만든 것이라 같은 자리를 다시 본다
		if (found !== null) continue;
		if (dirname(at) === at) return outside(dir, root);
		at = dirname(at);
	}
};

/** root 안에 폴더를 만든다. 만들 수 없으면 만들지 않고 그 까닭(글)이다. 만들었으면 null 이다 */
const makeDirInside = async (root: string, dir: string, device = false): Promise<string | null> => {
	const problem = await dirProblem(root, dir, device);
	if (problem !== null) return problem;
	await mkdir(dir, { recursive: true });
	const real = await realpath(dir);
	return isInside(root, real) && (!device || real === dir) ? null : outside(dir, root);
};

/**
 * 걸 매체 하나. temp 는 그 바이트가 든 임시 파일이다. 매체 폴더에 이미 있는 파생본을 다시 쓸 때는 걸 것이 없으므로 null 이다
 */
type Piece = { temp: string | null; hash: MediaHash; type: MediaType; size: number };

/** CLI가 수집한 바이트. 이름은 커밋 설명에만 쓰며 열거나 경로에 붙이지 않는다. */
export type ReferenceMediaInput = { name: string; bytes: Uint8Array };

/** 임시 이름으로 옮겨 쓴 원본. file 은 넘겨받은 경로다 */
type Staged = Piece & { temp: string; file: string };

/** 기기 폴더에 쓸 사본 하나에서 형식과 해시를 함께 구한다. 참고 수집에서만 문서도 파싱한다. */
async function stageReference(tmp: string, input: ReferenceMediaInput, temps: string[], documents: boolean): Promise<Staged> {
	if (!(input.bytes instanceof Uint8Array)) throw new Error('참고 매체의 바이트가 필요합니다.');
	if (input.bytes.length > MAX_DOCUMENT_BYTES &&
		readFormat(input.bytes.subarray(0, FORMAT_HEAD_BYTES)) instanceof UnsupportedFormat) {
		throw new Error('참고 문서의 크기가 상한을 넘었습니다.');
	}
	const bytes = new Uint8Array(input.bytes);
	const visual = readFormat(bytes.subarray(0, FORMAT_HEAD_BYTES));
	const type = visual instanceof MediaType || !documents ? visual : await documentFormat(bytes);
	if (type instanceof UnsupportedFormat) throw new Error('참고 매체의 크기나 형식이 올바르지 않습니다.');
	const hash = MediaHash.parse(createHash('sha256').update(bytes).digest('hex'));
	if (hash instanceof InvalidMediaHash) throw new Error('sha256 을 읽지 못했다');
	const temp = join(tmp, `${process.pid}-${randomBytes(8).toString('hex')}`);
	const handle = await open(temp, 'wx', 0o600);
	temps.push(temp);
	try {
		await handle.writeFile(bytes);
		await handle.sync();
	} finally {
		await handle.close();
	}
	return { file: input.name, temp, hash, type, size: bytes.length };
}

/** 파일을 임시 이름으로 흘려 쓰며 해시와 크기를 잰다. 다 쓴 뒤에 형식을 읽어, 받지 않는 형식이면 임시 파일을 버린다 */
const stage = async (tmp: string, file: string): Promise<Staged | UnsupportedFormat> => {
	const temp = join(tmp, `${process.pid}-${randomBytes(8).toString('hex')}`);
	const hashing = createHash('sha256');
	const head = new Uint8Array(FORMAT_HEAD_BYTES);
	let size = 0;
	// 이 실행이 만든 임시 파일만 지운다. 같은 이름이 이미 있어 만들지 못했으면 남의 파일이다
	let created = false;
	let kept = false;
	try {
		const from = await open(file, 'r');
		try {
			const to = await open(temp, 'wx');
			created = true;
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
		kept = true;
		return { file, temp, hash, type, size };
	} finally {
		if (created && !kept) await rm(temp, { force: true });
	}
};

/**
 * 파일의 바이트를 끝까지 읽어 잰 것: sha256, 크기, 머리에서 읽은 형식. durable 이면 다 읽은 뒤 디스크에 내린다(다른 프로그램이
 * 방금 쓴 파일에 해시 이름을 걸기 전에 쓴다)
 */
const measure = async (file: string, durable = false): Promise<{ hash: MediaHash; type: MediaType | UnsupportedFormat; size: number }> => {
	const hashing = createHash('sha256');
	const head = new Uint8Array(FORMAT_HEAD_BYTES);
	let size = 0;
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const before = await handle.stat({ bigint: true });
		if (!before.isFile()) throw new Error('매체가 일반 파일이 아니다.');
		const buffer = new Uint8Array(COPY_BYTES);
		for (;;) {
			const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
			if (bytesRead === 0) break;
			const chunk = buffer.subarray(0, bytesRead);
			if (size < head.length) head.set(chunk.subarray(0, head.length - size), size);
			hashing.update(chunk);
			size += bytesRead;
		}
		if (durable) await handle.sync();
		const after = await handle.stat({ bigint: true });
		if (before.mtimeNs !== after.mtimeNs || after.size !== BigInt(size)) throw new Error('읽는 동안 매체가 바뀌었다.');
	} finally {
		await handle.close();
	}
	const hash = MediaHash.parse(hashing.digest('hex'));
	if (hash instanceof InvalidMediaHash) throw new Error('sha256 을 읽지 못했다');
	return { hash, type: readFormat(head.subarray(0, Math.min(size, head.length))), size };
};

/**
 * 같은 해시 이름의 파일이 이미 있는가. 있으면 그 바이트의 해시를 다시 잰다. 크기만 같고 바이트가 다른 깨진 파일을 온전한 것으로
 * 보지 않으려는 것이다. 있고 맞으면 true, 없으면 false, 이 매체가 아닌 것이 있으면 그 까닭(글)이다
 */
const existingObject = async (dest: string, hash: MediaHash): Promise<boolean | string> => {
	const found = await orNull(lstat(dest));
	if (found === null) return false;
	if (!found.isFile()) return `매체 폴더의 해시 이름 자리에 파일이 아닌 것이 있다: ${dest}`;
	if ((await measure(dest)).hash.hex !== hash.hex) return `매체 폴더에 있는 파일의 바이트가 그 해시 이름과 다르다(깨진 파일이다): ${dest}`;
	return true;
};

/** 메타 파일에 적을 값. 키는 이 차례로 쓴다. 출처는 예제 매체에만 있다(파생본의 출처는 그 원본의 것과 같다) */
const metaOf = (piece: Piece, source: string | null): [key: string, value: string | number][] => {
	const wanted: [key: string, value: string | number][] = [
		['sha256', piece.hash.hex],
		['size', piece.size],
		['type', piece.type.text]
	];
	if (source !== null) wanted.push(['source', source]);
	return wanted;
};

/** 메타 파일의 글. 줄바꿈으로 끝낸다 */
const metaText = (wanted: readonly [key: string, value: string | number][]): string =>
	`${JSON.stringify(Object.fromEntries(wanted), null, '\t')}\n`;

/** 서버는 검증한 해시로만 기기 파일을 다시 찾는다. 예제나 작업 사본으로 대체하지 않는다. */
export async function deviceMeta(common: string, hash: MediaHash) {
	const file = objectFile(objectsDir(deviceMediaDir(common)), hash);
	if (await realpath(file) !== file || !(await lstat(file)).isFile()) throw new Error('기기의 매체 경로가 다르다.');
	const measured = await measure(file);
	if (measured.hash.hex !== hash.hex || measured.type instanceof UnsupportedFormat) throw new Error('기기의 매체가 다르다.');
	const piece = { temp: null, hash, size: measured.size, type: measured.type };
	return { text: metaText(metaOf(piece, null)), type: piece.type, size: piece.size };
}

const readJsonObject = (text: string): Map<string, unknown> | null => {
	try {
		const read: unknown = JSON.parse(text);
		return typeof read === 'object' && read !== null && !Array.isArray(read) ? new Map<string, unknown>(Object.entries(read)) : null;
	} catch {
		return null;
	}
};

/**
 * 메타 파일이 이미 있는가. 있으면 적을 값(wanted)이 그 파일에 같은 값으로 있는지 본다. 그 밖의 칸은 보지 않는다.
 * 있고 맞으면 true(그 파일은 그대로 둔다), 없으면 false, 이 매체와 맞지 않으면 그 까닭(글)이다
 */
const existingMeta = async (file: string, wanted: readonly [key: string, value: string | number][]): Promise<boolean | string> => {
	const found = await orNull(lstat(file));
	if (found === null) return false;
	if (!found.isFile()) return `메타 파일 자리에 파일이 아닌 것이 있다: ${file}`;
	const read = readJsonObject(await readFile(file, 'utf8'));
	if (read === null) return `있던 메타 파일을 읽지 못했다: ${file}`;
	const differing = wanted.filter(([key, value]) => read.get(key) !== value).map(([key]) => key);
	if (differing.length === 0) return true;
	return (
		`있던 메타 파일의 값이 들이려는 것과 다르다(${differing.join(', ')}): ${file}` +
		(differing.includes('source') ? '\n출처를 바꾸려면 그 메타 파일을 직접 고친다.' : '')
	);
};

/** 한 매체를 걸 자리와, 그 자리에 이미 있는 것 */
type Plan = {
	piece: Piece;
	object: string;
	meta: string;
	wanted: [key: string, value: string | number][];
	hasObject: boolean;
	hasMeta: boolean;
};

/** 걸기 전에 자리를 본다. 걸 수 없으면 그 까닭(글)이다. 아무것도 쓰지 않는다 */
const planOf = async (target: Target, piece: Piece): Promise<Plan | string> => {
	const object = objectFile(objectsDir(target.mediaDir), piece.hash);
	const meta = metaFile(target.contentRoot, piece.hash);
	const noPlace = (await dirProblem(target.mediaRoot, dirname(object), !target.tracked)) ??
		(await dirProblem(target.contentRoot, dirname(meta)));
	if (noPlace !== null) return noPlace;
	const hasObject = await existingObject(object, piece.hash);
	if (typeof hasObject === 'string') return hasObject;
	// 다시 쓰려던 파생본이 그 사이에 사라졌다
	if (!hasObject && piece.temp === null) return `매체 폴더에 있던 파생본이 들이는 사이에 사라졌다: ${object}`;
	const wanted = metaOf(piece, target.source);
	const hasMeta = await existingMeta(meta, wanted);
	if (typeof hasMeta === 'string') return hasMeta;
	return { piece, object, meta, wanted, hasObject, hasMeta };
};

/**
 * 임시 파일을 해시 이름으로 건다(하드 링크). 있던 파일을 덮어쓰지 않는다. 자리를 본 뒤에 다른 실행이 같은 이름을 걸었으면
 * 그 바이트가 맞는지 보고 그대로 둔다
 */
const placeObject = async (plan: Plan): Promise<void> => {
	const temp = plan.piece.temp;
	if (temp === null) throw new Error(`걸 바이트가 없다: ${plan.object}`);
	try {
		await link(temp, plan.object);
	} catch (error) {
		if (codeOf(error) !== 'EEXIST') throw error;
		const existing = await existingObject(plan.object, plan.piece.hash);
		if (existing !== true) throw new Error(existing === false ? `걸려던 자리가 사라졌다: ${plan.object}` : existing, { cause: error });
	}
};

/**
 * 옆 이름으로 다 써 둔 메타 파일(temp)을 제 이름으로 건다(하드 링크). 있던 파일을 덮어쓰지 않는다. 자리를 본 뒤에 다른 실행이
 * 같은 이름을 걸었으면 그 값이 맞는지 보고 그대로 둔다
 */
const placeMeta = async (plan: Plan, temp: string): Promise<void> => {
	try {
		await link(temp, plan.meta);
	} catch (error) {
		if (codeOf(error) !== 'EEXIST') throw error;
		const existing = await existingMeta(plan.meta, plan.wanted);
		if (existing !== true) throw new Error(existing === false ? `걸려던 자리가 사라졌다: ${plan.meta}` : existing, { cause: error });
	}
};

/**
 * 내용 폴더의 파일(file)에 걸 글을 그 옆 이름으로 다 써 둔다. 그 폴더가 없으면 만든다. 만들 수 없거나 쓸 수 없으면 던진다.
 * 옆 이름을 돌려준다. 옆 이름은 만든 바로 뒤에 temps 에 적어, 부르는 쪽이 어느 갈래에서도 지운다
 */
const writeBeside = async (target: Target, file: string, text: string, temps: string[]): Promise<string> => {
	const problem = await makeDirInside(target.contentRoot, dirname(file));
	if (problem !== null) throw new Error(problem);
	const temp = `${file}.${process.pid}-${randomBytes(8).toString('hex')}.tmp`;
	const handle = await open(temp, 'wx');
	temps.push(temp);
	try {
		await handle.writeFile(text);
	} finally {
		await handle.close();
	}
	return temp;
};

/**
 * 걸 준비를 한다. 폴더를 만들고 메타 파일을 옆 이름으로 다 써 둔다. 보이는 이름은 아직 걸지 않는다. 폴더를 만들 수 없거나
 * 쓸 수 없으면 여기서 던지므로, 그때는 매체도 메타 파일도 걸리지 않았다.
 * 옆 이름을 돌려준다(메타 파일이 이미 있으면 null)
 */
const prepare = async (target: Target, plan: Plan, temps: string[], defer: boolean): Promise<string | null> => {
	if (!plan.hasObject) {
		const problem = await makeDirInside(target.mediaRoot, dirname(plan.object), !target.tracked);
		if (problem !== null) throw new Error(problem);
	}
	return defer || plan.hasMeta ? null : writeBeside(target, plan.meta, metaText(plan.wanted), temps);
};

// ---------- 영상과 그림의 파생본 ----------

/** 원본 하나의 파생본 하나. piece 는 그 파생본의 매체다 */
type Made = { original: MediaHash; derivative: Derivative; piece: Piece };

// sharp 가 출력 형식마다 받는 한 변의 최대 픽셀 수다(AssertImageTypeDimensions).
const WEBP_MAX_EDGE = 16_383;
const AVIF_MAX_EDGE = 16_384;

/** 한 장짜리 그림은 원본과 다른 형식 가운데 해상도를 그대로 담을 수 있는 것만 만든다 */
const rolesOf = async (original: Staged): Promise<DerivedRole[]> => {
	if (isDocument(original.type.text)) return [];
	if (isVideo(original.type)) return [DerivedRole.PLAY, DerivedRole.POSTER];
	const image = await singleImage(original.temp, original.type);
	if (image === null) return [];
	const edge = Math.max(image.info.width, image.info.height);
	const roles: DerivedRole[] = [];
	if (original.type !== MediaType.WEBP && edge <= WEBP_MAX_EDGE) roles.push(DerivedRole.WEBP);
	if (original.type !== MediaType.AVIF && edge <= AVIF_MAX_EDGE) roles.push(DerivedRole.AVIF);
	return roles;
};

/** 매체 폴더에 있는 그 해시의 매체. 없거나, 파일이 아니거나, 바이트가 그 해시가 아니거나, 받지 않는 형식이면 null 이다 */
const storedPiece = async (file: string, hash: MediaHash): Promise<Piece | null> => {
	const found = await orNull(lstat(file));
	if (found === null || !found.isFile()) return null;
	const measured = await measure(file);
	if (measured.hash.hex !== hash.hex || measured.type instanceof UnsupportedFormat) return null;
	return { temp: null, hash, type: measured.type, size: measured.size };
};

/**
 * 다시 쓸 수 있는 파생본. 그 원본의 그 역할로 지금 정책의 판(또는 그 뒤의 판)에서 만든 것이 관계 파일에 적혀 있고 그 바이트가
 * 매체 폴더에 온전히 있으면 그것이다(쓸 차례의 앞에서부터 본다). 없으면 null 이고, 그때는 새로 만든다
 */
const reusable = async (target: Target, original: MediaHash, role: DerivedRole, version: PolicyVersion): Promise<Made | null> => {
	for (const derivative of rankDerived(await readRelations(target.contentRoot, original), role)) {
		// 쓸 차례는 판이 큰 것부터다. 지금 판보다 앞선 판이 나오면 그 뒤도 모두 앞선 판이다
		if (derivative.version.compare(version) < 0) return null;
		const piece = await storedPiece(objectFile(objectsDir(target.mediaDir), derivative.hash), derivative.hash);
		if (piece !== null && (imageType(role) ?? piece.type) === piece.type) return { original, derivative, piece };
	}
	return null;
};

const roleLabel = (role: DerivedRole): string => (role.equals(DerivedRole.PLAY) ? '재생용' : role.equals(DerivedRole.POSTER) ? '포스터' : role.text);

const deriveRefusal = (file: string, role: DerivedRole, failed: DeriveFailedJson): string =>
	failed.noVideo
		? `영상 트랙이 없어 들이지 않았다(소리만 든 파일이다): ${file}`
		: `영상의 파생본(${roleLabel(role)})을 만들지 못해 들이지 않았다: ${file}\n${failed.detail}`;

/**
 * 원본 하나의 파생본들. 다시 쓸 수 있는 것은 그대로 쓰고, 없는 것은 원본의 임시 파일에서 임시 이름에 만들어
 * 해시와 크기를 잰다. 영상은 실패하면 그 까닭을 돌려주고, 그림은 실패한 역할만 건너뛴다. 파일 오류는 그대로 던진다.
 * 새로 만들기 전에 한 번, 그림 후보를 건너뛸 때마다 한 번 report 로 알린다.
 */
const derivativesOf = async (
	target: Target,
	original: Staged,
	o: { tmp: string; ffmpeg: string; version: PolicyVersion },
	temps: string[],
	report: (line: string) => void
): Promise<Made[] | string> => {
	const made: Made[] = [];
	let announced = false;
	let input: Buffer | undefined;
	for (const role of await rolesOf(original)) {
		const reused = await reusable(target, original.hash, role, o.version);
		if (reused !== null) {
			made.push(reused);
			continue;
		}
		if (!announced) {
			const label = isVideo(original.type) ? '영상의 파생본(재생용, 포스터)' : '그림의 파생본';
			report(`${label}을 만든다: ${basename(original.file)}`);
			announced = true;
		}
		let encoded: Buffer | null = null;
		if (imageType(role) !== null) {
			input ??= await readFile(original.temp);
			encoded = await encodeImage(role, input);
			if (encoded === null) {
				report(`그림을 인코딩하지 못해 ${role.text} 파생본을 건너뛴다: ${basename(original.file)}`);
				continue;
			}
		}
		const temp = join(o.tmp, `${process.pid}-${randomBytes(8).toString('hex')}`);
		// 쓰다가 실패해도 이 실행이 차지한 임시 파일만 지운다.
		const handle = await open(temp, 'wx');
		temps.push(temp);
		try {
			if (encoded !== null) await handle.writeFile(encoded);
		} finally {
			await handle.close();
		}
		if (encoded === null) {
			const failed = await deriveVideo(o.ffmpeg, role, original.temp, temp);
			if (failed !== null) return deriveRefusal(original.file, role, failed);
		}
		const measured = await measure(temp, true);
		if (measured.type instanceof UnsupportedFormat || (imageType(role) ?? measured.type) !== measured.type) {
			throw new Error(`만든 파생본(${role.text})의 형식이 맞지 않는다: ${original.file}`);
		}
		made.push({
			original: original.hash,
			derivative: new Derivative(role, o.version, measured.hash),
			piece: { temp, hash: measured.hash, type: measured.type, size: measured.size }
		});
	}
	return made;
};

/** 그 파생본의 관계 파일 */
const relationFile = (target: Target, made: Made): string => join(derivedDir(target.contentRoot, made.original), relationName(made.derivative));

/** 관계 파일 하나를 걸 자리와, 그 자리에 이미 있는가 */
type RelationPlan = { file: string; has: boolean };

/** 관계 파일이 이미 있는가. 내용은 언제나 같으므로 파일이면 맞는 것이다. 파일이 아닌 것이 있으면 그 까닭(글)이다 */
const existingRelation = async (file: string): Promise<boolean | string> => {
	const found = await orNull(lstat(file));
	if (found === null) return false;
	return found.isFile() ? true : `관계 파일 자리에 파일이 아닌 것이 있다: ${file}`;
};

/** 걸기 전에 관계 파일의 자리를 본다. 걸 수 없으면 그 까닭(글)이다. 아무것도 쓰지 않는다 */
const relationPlanOf = async (target: Target, made: Made): Promise<RelationPlan | string> => {
	const file = relationFile(target, made);
	const noPlace = await dirProblem(target.contentRoot, dirname(file));
	if (noPlace !== null) return noPlace;
	const has = await existingRelation(file);
	return typeof has === 'string' ? has : { file, has };
};

/** 옆 이름으로 써 둔 관계 파일(temp)을 제 이름으로 건다(하드 링크). 다른 실행이 먼저 걸었으면 그대로 둔다 */
const placeRelation = async (plan: RelationPlan, temp: string): Promise<void> => {
	try {
		await link(temp, plan.file);
	} catch (error) {
		if (codeOf(error) !== 'EEXIST') throw error;
		const existing = await existingRelation(plan.file);
		if (existing !== true) throw new Error(existing === false ? `걸려던 자리가 사라졌다: ${plan.file}` : existing, { cause: error });
	}
};

const posix = (path: string): string => path.split(sep).join('/');

const KEPT = '있던 파일은 그대로 두었고 아무것도 들이지 않았다.';

/** 같은 해시는 처음 나온 것 하나만 남긴다 */
const uniqueByHash = <T extends Piece>(pieces: readonly T[]): T[] => {
	const first = new Map<string, T>();
	for (const piece of pieces) if (!first.has(piece.hash.hex)) first.set(piece.hash.hex, piece);
	return [...first.values()];
};

/** 경로로 들이는 종전 명령에는 문서 바이트 입력을 열지 않는다. */
type AddOptions = { contentDir: string; hubRoot: string; files: readonly string[]; source: string | null; encoding: EncodingJson };

/** 실험은 파일 목록만 돌려주고, 기존 독립 명령은 작업 폴더에도 메타와 관계를 쓴다. */
type AddPorts = {
	readCheckout: ReadCheckout;
	report: (line: string) => void;
	deferContent?: (files: { path: string; text: string }[]) => void;
};

/**
 * 파일들을 내용 폴더(contentDir)에 들인다. hubRoot 는 이 허브 체크아웃이고, source 는 예제 매체의 출처다(내용 리포에는 null).
 * encoding 은 영상과 그림의 파생본을 만드는 정책이다(derive.server.ts 의 ENCODING).
 * 들일 수 없는 폴더이거나, 파일 가운데 하나라도 없거나 받지 않는 형식이거나, 영상이 있는데 ffmpeg 를 부르지 못하거나
 * 영상 파생본을 만들지 못하거나, 들이는 사이에 그 폴더의 상태가 바뀌어 쓸 자리가 처음과 다르거나, 쓸 자리 가운데 하나라도 허용한
 * 폴더 밖이거나 이미 있는 파일과 맞지 않으면 매체도 메타 파일도 관계 파일도 쓰지 않는다.
 * 파생본을 만들기 시작할 때와 그림 인코딩 실패로 해당 역할을 건너뛸 때 ports.report 로 알린다.
 * 커밋하지 않는다. 부르는 쪽이 commit 의 파일을 덱과 함께 커밋한다
 */
export function addMedia(o: AddOptions, ports: AddPorts): Promise<AddMediaJson> {
	return ingest(o, ports);
}

/** 경로를 열지 않고 바이트만 준비한다. 편집기에서만 쓰기 권한을 확인한 공용 폴더를 지정한다. */
export function stageReferences(
	o: Omit<AddOptions, 'source' | 'files'> & { inputs: readonly ReferenceMediaInput[] },
	ports: Required<AddPorts>,
	editorCommonDir?: string
): Promise<AddMediaJson> {
	return ingest({ ...o, files: [], source: null }, ports, o.inputs, editorCommonDir);
}

/** 명령과 화면이 같은 폴더 검사, 중복 제거, 파생본 생성과 원자적 파일 공개 순서를 쓴다. */
async function ingest(
	o: AddOptions, ports: AddPorts, references: readonly ReferenceMediaInput[] = [], editorCommonDir?: string
): Promise<AddMediaJson> {
	const version = PolicyVersion.of(o.encoding.version);
	if (version instanceof InvalidDerived) throw new Error(`인코딩 정책의 판이 1 이상의 정수가 아니다: ${o.encoding.version}`);
	const imageVersion = PolicyVersion.of(o.encoding.imageVersion ?? ENCODING.imageVersion);
	if (imageVersion instanceof InvalidDerived) throw new Error(`그림 인코딩 정책의 판이 1 이상의 정수가 아니다: ${o.encoding.imageVersion}`);
	const target = await resolveTarget(o, ports.readCheckout, editorCommonDir);
	if (typeof target === 'string') return { ok: false, message: target };
	if (ports.deferContent && target.tracked) return { ok: false, message: '작업 사본에서만 매체를 넣을 수 있다.' };
	const formats = await formatsOf(o.files);
	const problems = problemsOf(o.files, formats);
	if (problems.length > 0) return { ok: false, message: problems.join('\n') };
	const tooLarge = oversized([
		...await Promise.all(o.files.map(async (file) => ({ file, size: (await stat(file)).size }))),
		...references.map(({ name, bytes }) => ({ file: name, size: bytes.length }))
	]);
	if (tooLarge !== null) return { ok: false, message: tooLarge };
	// 영상을 옮겨 쓰기 전에 본다. 큰 파일을 다 옮긴 뒤에 거절하지 않으려는 것이다
	const hasVideo = formats.some((format) => format !== null && !(format instanceof UnsupportedFormat) && isVideo(format));
	if (hasVideo && !(await hasFfmpeg(o.encoding.ffmpeg))) return { ok: false, message: noFfmpeg(o.encoding.ffmpeg) };
	const tmp = tmpDir(target.mediaDir);
	const noTmp = await makeDirInside(target.mediaRoot, tmp, !target.tracked);
	if (noTmp !== null) return { ok: false, message: noTmp };
	await sweepTemporaries(tmp, Date.now() - ABANDONED_MS);
	const staged: Staged[] = [];
	// 이 실행이 만든 임시 파일(옮겨 쓴 원본, 만든 파생본, 옆 이름으로 쓴 메타 파일과 관계 파일). 어느 갈래에서도 지운다
	const temps: string[] = [];
	try {
		for (const file of o.files) {
			const one = await stage(tmp, file);
			// 앞에서 본 뒤에 파일이 바뀌었다
			if (one instanceof UnsupportedFormat) throw new Error(`들이는 사이에 파일이 바뀌어 형식을 읽지 못했다: ${file}`);
			temps.push(one.temp);
			staged.push(one);
		}
		for (const input of references) staged.push(await stageReference(tmp, input, temps, editorCommonDir === undefined));
		if (references.length && staged.some((item) => isVideo(item.type)) && !(await hasFfmpeg(o.encoding.ffmpeg))) {
			return { ok: false, message: noFfmpeg(o.encoding.ffmpeg) };
		}
		// 같은 바이트를 여러 이름으로 넘겼으면 한 번만 다룬다
		const originals = uniqueByHash(staged);
		const made: Made[] = [];
		for (const one of originals) {
			const policy = { tmp, ffmpeg: o.encoding.ffmpeg, version: isVideo(one.type) ? version : imageVersion };
			const derived = await derivativesOf(target, one, policy, temps, ports.report);
			if (typeof derived === 'string') return { ok: false, message: derived };
			made.push(...derived);
			// 압축이 잘된 원본은 재생용으로 바꾸면 더 커질 수 있다
			const grown = oversized(derived.map(({ derivative, piece }) => (
				{ file: `${one.file} (${roleLabel(derivative.role)} 파생본)`, size: piece.size }
			)));
			if (grown !== null) return { ok: false, message: grown };
		}
		// 두 원본의 파생본이 같은 바이트일 수 있다(같은 포스터). 그 매체는 한 번만 걸고, 관계 파일은 원본마다 건다
		const plans: Plan[] = [];
		const relationPlans: RelationPlan[] = [];
		const conflicts: string[] = [];
		for (const piece of uniqueByHash<Piece>([...originals, ...made.map((one) => one.piece)])) {
			const plan = await planOf(target, piece);
			if (typeof plan === 'string') conflicts.push(plan);
			else plans.push(plan);
		}
		for (const one of made) {
			const plan = await relationPlanOf(target, one);
			if (typeof plan === 'string') conflicts.push(plan);
			else relationPlans.push(plan);
		}
		if (conflicts.length > 0) return { ok: false, message: [...conflicts, KEPT].join('\n') };
		// 처음 정한 뒤로 시간이 흘렀다(인코딩과, 이미 있는 큰 매체의 해시 재기는 오래 걸릴 수 있다). 그 사이에 그 폴더가 라이브의
		// 브랜치로 바뀌었거나 다른 리포를 가리키게 되었으면 아무것도 쓰지 않는다. 첫 쓰기 바로 앞에서 쓸 자리를 다시 정해 처음과 견준다
		const now = await resolveTarget(o, ports.readCheckout, editorCommonDir);
		if (typeof now === 'string' || !sameTarget(target, now)) return { ok: false, message: movedRefusal(o.contentDir, now) };
		// 폴더를 만들고 메타 파일과 관계 파일을 옆 이름으로 써 두는 일을 모두 마친 뒤에야 보이는 이름을 건다.
		// 관계 파일은 맨 뒤에 건다. 걸린 관계 파일이 가리키는 파생본은 이 기기에 바이트와 메타 파일이 있다
		const ready: { plan: Plan; metaTemp: string | null }[] = [];
		for (const plan of plans) ready.push({ plan, metaTemp: await prepare(target, plan, temps, !!ports.deferContent) });
		const relations: { plan: RelationPlan; temp: string }[] = [];
		for (const plan of relationPlans.filter((each) => !ports.deferContent && !each.has)) {
			relations.push({ plan, temp: await writeBeside(target, plan.file, RELATION_TEXT, temps) });
		}
		for (const { plan } of ready) if (!plan.hasObject) await placeObject(plan);
		for (const { plan, metaTemp } of ready) if (metaTemp !== null) await placeMeta(plan, metaTemp);
		for (const { plan, temp } of relations) await placeRelation(plan, temp);
		const inContent = (file: string): string => posix(relative(target.contentRoot, file));
		ports.deferContent?.([
			...plans.map((plan) => ({ path: inContent(plan.meta), text: metaText(plan.wanted) })),
			...relationPlans.map((plan) => ({ path: inContent(plan.file), text: RELATION_TEXT }))
		]);
		const filesOf = (hash: MediaHash): string[] => [
			inContent(metaFile(target.contentRoot, hash)),
			...(target.tracked ? [inContent(objectFile(objectsDir(target.mediaDir), hash))] : [])
		];
		const commit = new Set<string>();
		for (const one of staged) {
			for (const file of filesOf(one.hash)) commit.add(file);
			for (const derived of made.filter((each) => each.original.hex === one.hash.hex)) {
				for (const file of filesOf(derived.piece.hash)) commit.add(file);
				commit.add(inContent(relationFile(target, derived)));
			}
		}
		return {
			ok: true,
			added: staged.map((one) => ({ name: basename(one.file), ref: `media:${one.hash.hex}`, type: one.type.text, size: one.size })),
			commit: [...commit]
		};
	} finally {
		for (const temp of temps) await rm(temp, { force: true });
	}
}
