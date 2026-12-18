import { createHash, randomBytes } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, realpath, rm, stat } from 'node:fs/promises';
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

// 그림과 영상을 내용 폴더에 들인다. 차례는 셋이다.
// 1. 파일을 모두 매체 폴더의 임시 이름으로 흘려 쓰며 sha256 과 크기를 재고 머리에서 형식을 읽는다.
// 2. 쓸 자리를 모두 본다. 폴더를 허용한 폴더 안에 만들 수 있는가, 같은 해시 이름의 파일이나 메타 파일이 이미 있으면 이 매체와
//    맞는가. 하나라도 어긋나면 아무것도 걸지 않는다.
// 3. 폴더를 만들고 메타 파일을 옆 이름으로 모두 써 둔 뒤에 해시 이름과 메타 파일을 건다(하드 링크). 이미 있는 것은 건드리지 않는다.
// 있던 파일을 덮어쓰지도 지우지도 않고, 커밋하지 않는다. 쓸 수 있는 내용 폴더는 ingest-home.decide.ts 가 정한다.

/**
 * 들인 결과. added 는 넘긴 파일 차례이고 name 은 원래 파일 이름, ref 는 덱에 적을 참조(media:<sha256>)다.
 * commit 은 커밋에 담을 파일(내용 폴더 기준의 경로)이다. 들이지 못했으면 매체도 메타 파일도 쓰지 않았고 message 가 그 까닭이다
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
const dirProblem = async (root: string, dir: string): Promise<string | null> => {
	let at = dir;
	for (;;) {
		const real = await orNull(realpath(at));
		if (real !== null) {
			if (!isInside(root, real)) return outside(dir, root);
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
const makeDirInside = async (root: string, dir: string): Promise<string | null> => {
	const problem = await dirProblem(root, dir);
	if (problem !== null) return problem;
	await mkdir(dir, { recursive: true });
	return isInside(root, await realpath(dir)) ? null : outside(dir, root);
};

type Staged = { file: string; temp: string; hash: MediaHash; type: MediaType; size: number };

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

/** 파일의 바이트를 끝까지 읽어 잰 sha256(16진수) */
const sha256Of = async (file: string): Promise<string> => {
	const hashing = createHash('sha256');
	const handle = await open(file, 'r');
	try {
		const buffer = new Uint8Array(COPY_BYTES);
		for (;;) {
			const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
			if (bytesRead === 0) break;
			hashing.update(buffer.subarray(0, bytesRead));
		}
	} finally {
		await handle.close();
	}
	return hashing.digest('hex');
};

/**
 * 같은 해시 이름의 파일이 이미 있는가. 있으면 그 바이트의 해시를 다시 잰다. 크기만 같고 바이트가 다른 깨진 파일을 온전한 것으로
 * 보지 않으려는 것이다. 있고 맞으면 true, 없으면 false, 이 매체가 아닌 것이 있으면 그 까닭(글)이다
 */
const existingObject = async (dest: string, hash: MediaHash): Promise<boolean | string> => {
	const found = await orNull(lstat(dest));
	if (found === null) return false;
	if (!found.isFile()) return `매체 폴더의 해시 이름 자리에 파일이 아닌 것이 있다: ${dest}`;
	if ((await sha256Of(dest)) !== hash.hex) return `매체 폴더에 있는 파일의 바이트가 그 해시 이름과 다르다(깨진 파일이다): ${dest}`;
	return true;
};

/** 메타 파일에 적을 값. 키는 이 차례로 쓴다. 출처는 예제 매체에만 있다 */
const metaOf = (staged: Staged, source: string | null): [key: string, value: string | number][] => {
	const wanted: [key: string, value: string | number][] = [
		['sha256', staged.hash.hex],
		['size', staged.size],
		['type', staged.type.text]
	];
	if (source !== null) wanted.push(['source', source]);
	return wanted;
};

/** 메타 파일의 글. 줄바꿈으로 끝낸다 */
const metaText = (wanted: readonly [key: string, value: string | number][]): string =>
	`${JSON.stringify(Object.fromEntries(wanted), null, '\t')}\n`;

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
	staged: Staged;
	object: string;
	meta: string;
	wanted: [key: string, value: string | number][];
	hasObject: boolean;
	hasMeta: boolean;
};

/** 걸기 전에 자리를 본다. 걸 수 없으면 그 까닭(글)이다. 아무것도 쓰지 않는다 */
const planOf = async (target: Target, staged: Staged): Promise<Plan | string> => {
	const object = objectFile(objectsDir(target.mediaDir), staged.hash);
	const meta = metaFile(target.contentRoot, staged.hash);
	const noPlace = (await dirProblem(target.mediaRoot, dirname(object))) ?? (await dirProblem(target.contentRoot, dirname(meta)));
	if (noPlace !== null) return noPlace;
	const hasObject = await existingObject(object, staged.hash);
	if (typeof hasObject === 'string') return hasObject;
	const wanted = metaOf(staged, target.source);
	const hasMeta = await existingMeta(meta, wanted);
	if (typeof hasMeta === 'string') return hasMeta;
	return { staged, object, meta, wanted, hasObject, hasMeta };
};

/**
 * 임시 파일을 해시 이름으로 건다(하드 링크). 있던 파일을 덮어쓰지 않는다. 자리를 본 뒤에 다른 실행이 같은 이름을 걸었으면
 * 그 바이트가 맞는지 보고 그대로 둔다
 */
const placeObject = async (plan: Plan): Promise<void> => {
	try {
		await link(plan.staged.temp, plan.object);
	} catch (error) {
		if (codeOf(error) !== 'EEXIST') throw error;
		const existing = await existingObject(plan.object, plan.staged.hash);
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
 * 걸 준비를 한다. 폴더를 만들고 메타 파일을 옆 이름으로 다 써 둔다. 보이는 이름은 아직 걸지 않는다. 폴더를 만들 수 없거나
 * 쓸 수 없으면 여기서 던지므로, 그때는 매체도 메타 파일도 걸리지 않았다.
 * 옆 이름을 돌려준다(메타 파일이 이미 있으면 null). 옆 이름은 만든 바로 뒤에 temps 에 적어, 부르는 쪽이 어느 갈래에서도 지운다
 */
const prepare = async (target: Target, plan: Plan, temps: string[]): Promise<string | null> => {
	if (!plan.hasObject) {
		const problem = await makeDirInside(target.mediaRoot, dirname(plan.object));
		if (problem !== null) throw new Error(problem);
	}
	if (plan.hasMeta) return null;
	const problem = await makeDirInside(target.contentRoot, dirname(plan.meta));
	if (problem !== null) throw new Error(problem);
	const temp = `${plan.meta}.${process.pid}-${randomBytes(8).toString('hex')}.tmp`;
	const handle = await open(temp, 'wx');
	temps.push(temp);
	try {
		await handle.writeFile(metaText(plan.wanted));
	} finally {
		await handle.close();
	}
	return temp;
};

const posix = (path: string): string => path.split(sep).join('/');

const KEPT = '있던 파일은 그대로 두었고 아무것도 들이지 않았다.';

/**
 * 파일들을 내용 폴더(contentDir)에 들인다. hubRoot 는 이 허브 체크아웃이고, source 는 예제 매체의 출처다(내용 리포에는 null).
 * 들일 수 없는 폴더이거나, 파일 가운데 하나라도 없거나 받지 않는 형식이거나, 쓸 자리 가운데 하나라도 허용한 폴더 밖이거나
 * 이미 있는 파일과 맞지 않으면 매체도 메타 파일도 쓰지 않는다.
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
	const tmp = tmpDir(target.mediaDir);
	const noTmp = await makeDirInside(target.mediaRoot, tmp);
	if (noTmp !== null) return { ok: false, message: noTmp };
	const staged: Staged[] = [];
	const metaTemps: string[] = [];
	try {
		for (const file of o.files) {
			const one = await stage(tmp, file);
			// 앞에서 본 뒤에 파일이 바뀌었다
			if (one instanceof UnsupportedFormat) throw new Error(`들이는 사이에 파일이 바뀌어 형식을 읽지 못했다: ${file}`);
			staged.push(one);
		}
		// 같은 바이트를 여러 이름으로 넘겼으면 한 번만 건다
		const plans: Plan[] = [];
		const conflicts: string[] = [];
		for (const one of new Map(staged.map((each) => [each.hash.hex, each])).values()) {
			const plan = await planOf(target, one);
			if (typeof plan === 'string') conflicts.push(plan);
			else plans.push(plan);
		}
		if (conflicts.length > 0) return { ok: false, message: [...conflicts, KEPT].join('\n') };
		// 폴더를 만들고 메타 파일을 옆 이름으로 써 두는 일을 모두 마친 뒤에야 보이는 이름을 건다
		const ready: { plan: Plan; metaTemp: string | null }[] = [];
		for (const plan of plans) ready.push({ plan, metaTemp: await prepare(target, plan, metaTemps) });
		for (const { plan } of ready) if (!plan.hasObject) await placeObject(plan);
		for (const { plan, metaTemp } of ready) if (metaTemp !== null) await placeMeta(plan, metaTemp);
		const commit = new Set<string>();
		for (const one of staged) {
			commit.add(posix(relative(target.contentRoot, metaFile(target.contentRoot, one.hash))));
			if (target.tracked) commit.add(posix(relative(target.contentRoot, objectFile(objectsDir(target.mediaDir), one.hash))));
		}
		return {
			ok: true,
			added: staged.map((one) => ({ name: basename(one.file), ref: `media:${one.hash.hex}`, type: one.type.text, size: one.size })),
			commit: [...commit]
		};
	} finally {
		for (const temp of [...staged.map((one) => one.temp), ...metaTemps]) await rm(temp, { force: true });
	}
}
