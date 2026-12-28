/**
 * 커밋에 묶은 장면의 코드를 그 커밋에서 찾고 꺼낸다. 장면과 장면들이 함께 쓰는 코드는 제자리에서 고치므로, 고치기 전의 모습은
 * 그 커밋의 파일로만 다시 그릴 수 있다.
 *
 * 「그때와 코드가 같다」는 두 번 가린다. 여기서는 장면이 닿을 수 있는 폴더를 넉넉히 잡아 파일 이름과 내용의 해시만 견주고, 모두 같으면
 * 짓지 않는다. 다르면 함께 지은 뒤 모듈 그래프로 실제로 쓴 파일만 다시 견준다(builder.server.ts). 그래서 여기서는 같은 것을 다르다고 볼 수는
 * 있어도 다른 것을 같다고 보지는 않는다.
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, posix, sep } from 'node:path';
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { runSeveral } from '../../platform/run-several.server.ts';
import { TrackedPath, type ManifestJson } from './generation.values.ts';
import { machineTrouble, twice } from './machine-trouble.server.ts';
import { pinOf, type FailedPinJson, type PinsJson } from './pinned-scene.values.ts';
import { deckPins, libraryPins, pinsOf, type PinUseJson } from './pinned-scene.wire.ts';
import type { SceneListJson } from './ports.ts';
import { scenePathKey } from './scene-source.server.ts';

type SceneJson = SceneListJson['scenes'][number];
/** 커밋의 scenes/ 아래 파일 하나. path 는 scenes/ 기준이다. 저장소에 그 객체가 없으면 크기를 몰라 size 가 null 이다 */
export type TreeFile = { path: string; oid: string; size: number | null; link: boolean };
/** 지금 내용에서 scenes/ 기준의 앞머리로 시작하는 파일의 경로(nameKey)와 블롭 이름. 링크가 있거나 읽지 못해 견줄 수 없으면 null */
export type CurrentFiles = (prefix: string) => Promise<ReadonlyMap<string, string> | null>;
/** 견줄 때 쓰는 이름. macOS 의 폴더와 Git 이 같은 한글 이름의 자모를 다르게 적을 수 있어 합친 꼴로 맞춘다 */
export const nameKey = (path: string): string => path.normalize('NFC');

/** 이번 세대에 넣을 묶은 장면. problem 은 커밋이나 장면을 찾지 못한 까닭이다 */
export type NeededPin = { name: string; written: boolean; problem: string | null };

// ---------- 덱과 라이브러리가 적은 이름 ----------

/** 묶은 장면을 적은 파일 하나. file 은 내용 폴더 기준이다 */
export type PinFile = { file: string; uses: PinUseJson[] };

const parsed = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
};

/** 덱과 라이브러리의 파일이면 거기 적힌 묶은 장면. 다른 파일이면 null */
export function pinFile(file: string, text: string): PinFile | null {
	if (/^decks\/[^/]+\/deck\.json$/.test(file)) return { file, uses: deckPins(parsed(text)) };
	return /^library\/.+\.json$/.test(file) ? { file, uses: libraryPins(parsed(text)) } : null;
}

const missingDir = (error: unknown): boolean =>
	error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');

async function jsonFiles(root: string, dir: string): Promise<string[]> {
	const entries = await readdir(join(root, dir), { withFileTypes: true, recursive: true }).catch((error: unknown) => {
		if (missingDir(error)) return [];
		throw error;
	});
	return entries.filter((entry) => !entry.isDirectory() && entry.name.endsWith('.json'))
		.map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1).split(sep).join('/')).sort();
}

/** 내용 폴더에서 묶은 장면을 적은 덱과 라이브러리의 파일 */
export async function readPinFiles(contentRoot: string): Promise<PinFile[]> {
	const files: PinFile[] = [];
	for (const dir of ['decks', 'library']) {
		for (const file of await jsonFiles(contentRoot, dir)) {
			// 읽는 사이 사라진 파일과 끊긴 링크는 덱과 라이브러리를 읽는 쪽이 알린다
			const text = await readFile(join(contentRoot, file), 'utf8').catch(() => '');
			const found = text.includes('scene') ? pinFile(file, text) : null;
			if (found?.uses.length) files.push(found);
		}
	}
	return files;
}

/** 내용 폴더의 덱과 라이브러리가 적은 묶은 장면. repository 를 따로 주지 않으면 그 폴더의 저장소에서 커밋을 찾는다 */
export const readPins = async (contentRoot: string, repository = contentRoot): Promise<PinsJson> =>
	pinsOf(repository, (await readPinFiles(contentRoot)).flatMap(({ uses }) => uses));

/** 덱 하나의 구간이 지금 쓰는 묶은 장면. 쓰지 않는 버전의 것은 뺀다. 덱을 읽지 못한 까닭은 덱을 여는 쪽이 알린다 */
export async function deckPinNames(contentRoot: string, id: string): Promise<string[]> {
	const text = await readFile(join(contentRoot, 'decks', id, 'deck.json'), 'utf8').catch(() => '');
	return deckPins(parsed(text)).filter(({ path }) => /^\/segments\/\d+\/scene$/.test(path)).map(({ name }) => name);
}

// ---------- 커밋의 장면 ----------

// 커밋의 내용은 바뀌지 않는다. 서버가 덱을 저장할 때마다 같은 커밋을 다시 읽지 않게 기억한다. 저장마다 모든 덱의 버전을 차례로 견주므로,
// 버전이 한도를 넘으면 모두 다시 읽는다. 목록은 커밋마다 수백 KB이고 자리는 장면마다 짧은 글 몇 개다
const TREES = 256;
const REACHES = 16_384;
const REFS = 16_384;
const STORES = 64;
const remember = <T>(
	memory: Map<string, Promise<T | null>>, limit: number, key: string, whole: (value: T) => boolean, read: () => Promise<T | null>
): Promise<T | null> => {
	const known = memory.get(key);
	if (known) return known;
	const reading = read();
	memory.set(key, reading);
	const oldest = memory.keys().next();
	if (memory.size > limit && !oldest.done) memory.delete(oldest.value);
	// 아직 받아 오지 않은 커밋과 객체는 나중에 생길 수 있다
	const forget = () => { if (memory.get(key) === reading) memory.delete(key); };
	reading.then((value) => { if (value === null || !whole(value)) forget(); }, forget);
	return reading;
};

const stores = new Map<string, Promise<string | null>>();
/**
 * 커밋을 기억할 때 쓰는 저장소의 이름. 라이브와 실험은 한 저장소의 작업 폴더라 이름이 같고, 한쪽이 읽은 커밋을 함께 쓴다.
 * 저장소 안의 폴더에서는 scenes/ 가 다른 자리이므로 그 폴더까지 적는다. 저장소를 알 수 없으면 폴더의 이름을 그대로 쓴다
 */
async function storeOf(repository: string): Promise<string> {
	const seen = async (path: string) => lstat(path, { bigint: true }).catch(() => null);
	const ask = () => gitText(repository, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-prefix']).catch(() => null);
	// .git 이 바뀌면 다른 저장소를 가리킬 수 있어 다시 묻는다. .git 이 위 폴더에 있으면 바뀐 것을 알 수 없어 늘 묻는다
	const git = await seen(join(repository, '.git'));
	const place = git ? await remember(stores, STORES, [repository, git.dev, git.ino, git.ctimeNs].join('\0'), () => true, ask) : await ask();
	if (place === null) return repository;
	// 같은 자리에 저장소를 새로 만들어도 앞 저장소에서 읽은 커밋을 쓰지 않는다
	const common = await seen(place.split('\n')[0]);
	return [place, common?.dev, common?.ino, common?.birthtimeNs].join('\0');
}

const trees = new Map<string, Promise<TreeFile[] | null>>();
/** 장면이 닿을 수 있는 자리의 앞머리. 읽지 못한 파일이 있으면 whole 이 false 이고, 그 파일이 가리키는 자리는 빠져 있다 */
type Reach = { prefixes: string[]; whole: boolean };
const reaches = new Map<string, Promise<Reach | null>>();
/** 파일이 가리키는 바깥 자리. 커밋이 달라도 이름과 내용이 같으면 답이 같다. 버전이 많은 덱은 거의 같은 파일을 커밋마다 부른다 */
const refs = new Map<string, readonly string[]>();
const refKey = (store: string, { path, oid, link }: TreeFile): string => [store, oid, link ? 'link' : 'file', path].join('\0');

/** 객체가 없거나, 깨졌거나, 한 번에 읽기에 너무 커서 난 실패인가. Git 을 띄우지 못했거나 기기의 사정으로 끊긴 것은 아니다 */
const badObject = (error: unknown): boolean => error instanceof Error && !machineTrouble(error) &&
	(!('code' in error) || typeof error.code === 'number' || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER');

/** 블롭 이름마다의 원문. 묶어 읽은 것 가운데 읽지 못하는 객체가 섞이면 반씩 나눠 그것만 뺀다 */
export async function readFiles(repository: string, files: readonly TreeFile[]): Promise<Map<string, Buffer>> {
	const found = new Map<string, Buffer>();
	const read = async (part: readonly { oid: string; size: number }[]): Promise<void> => {
		try {
			await twice(async () => {
				for await (const batch of readBlobs(repository, part)) for (const [{ oid }, bytes] of batch) found.set(oid, bytes);
			});
		} catch (error) {
			if (!badObject(error)) throw error;
			if (part.length === 1) return;
			const half = Math.ceil(part.length / 2);
			await read(part.slice(0, half));
			await read(part.slice(half));
		}
	};
	await read(files.flatMap(({ oid, size }) => (size === null ? [] : [{ oid, size }])));
	return found;
}

const unread = (commit: string, { path }: TreeFile): string =>
	`커밋 ${commit.slice(0, 12)} 의 scenes/${path} 파일을 저장소에서 읽지 못했습니다. 그 파일의 Git 객체가 없거나 깨졌습니다.`;

/** 커밋의 scenes/ 목록. 그 커밋이 저장소에 없으면 null. 여러 번 부르는 쪽은 저장소를 한 번만 알아보게 store 를 넘긴다 */
export const committedScenes = async (repository: string, commit: string, store = storeOf(repository)): Promise<TreeFile[] | null> =>
	remember(trees, TREES, await store + '\0' + commit, (files) => files.every(({ size }) => size !== null), async () => {
		const listed = await twice(() => gitBytes(repository, ['ls-tree', '-rz', '--long', commit, '--', 'scenes'])).catch((error: unknown) => {
			// Git 이 답한 실패만 없는 커밋으로 본다. 시간 초과 같은 실패를 기록에 남기지 않는다
			if (error instanceof Error && 'code' in error && typeof error.code === 'number' && !machineTrouble(error)) return null;
			throw error;
		});
		if (listed === null) return null;
		return listed.toString('utf8').split('\0').flatMap((entry) => {
			const [, mode, oid, size, path] = /^(100644|100755|120000) blob ([0-9a-f]+) +(\d+|BAD)\tscenes\/(.+)$/s.exec(entry) ?? [];
			// 숨은 파일과 설치 폴더, 구분자로 읽힐 이름은 지금 장면을 지을 때도 빼는 것이다
			if (!mode || !oid || !size || !path || path.includes('\\') || TrackedPath.parse('content', 'scenes/' + path) === null) return [];
			return [{ path, oid, size: size === 'BAD' ? null : Number(size), link: mode === '120000' }];
		});
	});

const TEXT = /\.(?:[cm]?[jt]sx?|svelte|p?css|scss|less|svg|html?)$/i;
// 글자 그대로가 아닌 점. 어디를 가리키는지 훑어서는 알 수 없다
const HIDDEN_DOT = /\\(?:x2e|u002e|u\{0*2e\}|0*2e)|&#0*46;|&#x0*2e;|%2e/i;
// 두 점 사이에 역슬래시를 끼운 상위 경로. '.\./a' 는 '../a' 와 같다. 정규식의 '\.' 하나는 걸리지 않는다
const SPLIT_DOTS = /\.\\(?:\r?\n)?\.(?=[/\\'"`$)])/;
// 뜻이 없는 마디. '.././../a' 와 '..//../a' 는 '../../a' 와 같다
const EMPTY_STEPS = /(?<=\/)(?:\.?\/)+/g;
// 올라갔다가 내려간 뒤 또 올라가는 경로. 잇달아 올라간 수만으로는 어디인지 알 수 없다
const UP_AGAIN = /(?<!\.)\.\.\/(?!\.\.(?!\.))[^'"`;\n]*?\/\.\.(?!\.)/;

/**
 * 파일이 제 장면 폴더 밖에서 닿을 수 있는 자리. scenes/ 기준의 앞머리이고, 빈 글은 어디인지 알 수 없다는 뜻이다(모두 본다).
 * 주석 속 글도 함께 걸린다. 넓게 잡는 쪽은 틀려도 한 번 더 지어 볼 뿐이다.
 */
export function outsideRefs(path: string, written: string): string[] {
	const text = written.replace(EMPTY_STEPS, '');
	if (HIDDEN_DOT.test(text) || SPLIT_DOTS.test(text) || UP_AGAIN.test(text)) return [''];
	const depth = path.split('/').length - 1;
	const found = new Set<string>();
	for (const match of text.matchAll(/(?<!\.)\.\.(?=[/\\'"`$)])/g)) {
		const hops = /^\.\.(?:\/\.\.(?!\.))*/.exec(text.slice(match.index))?.[0] ?? '..';
		const left = depth - (hops.length + 1) / 3;
		if (left > 0) continue;
		const rest = text.slice(match.index + hops.length);
		const [, name = '', end = ''] = /^\/([^/'"`)\s?#<>;,]+)(.?)/s.exec(rest) ?? [];
		if (left < 0 || name === '' || /[*${}[\](!%\\]/.test(name)) return [''];
		// 확장자를 빼고 적은 파일이나 빈칸이 든 이름일 수 있다. 폴더 이름까지 다 읽은 때만 그 폴더로 좁힌다
		found.add(end === '/' ? name + '/' : name);
	}
	return [...found];
}

/** 그 커밋에서 장면이 닿을 수 있는 자리. 저장소에 커밋이 없으면 null */
export async function committedReach(repository: string, commit: string, scene: string, from = storeOf(repository)): Promise<Reach | null> {
	const store = await from;
	return remember(reaches, REACHES, [store, commit, scene].join('\0'), ({ whole }) => whole, async () => {
		const files = await committedScenes(repository, commit, from);
		if (files === null) return null;
		const reach = new Set([scene + '/']);
		const seen = new Set<TreeFile>();
		let whole = true;
		for (;;) {
			if (reach.has('')) return { prefixes: [''], whole };
			const next = files.filter((file) => !seen.has(file) && (file.link || TEXT.test(file.path)) &&
				[...reach].some((prefix) => nameKey(file.path).startsWith(prefix)));
			if (next.length === 0) return { prefixes: [...reach].sort(), whole };
			// 크기를 모르는 파일은 객체가 없는 것이라 기억이 있어도 읽지 못한 것으로 둔다
			const known = next.map((file) => file.size === null ? undefined : refs.get(refKey(store, file)));
			const texts = await readFiles(repository, next.filter((_, i) => known[i] === undefined));
			for (const [i, file] of next.entries()) {
				seen.add(file);
				const text = texts.get(file.oid)?.toString('utf8');
				const found = known[i] ?? (text === undefined ? undefined : file.link ? linkRefs(file.path, text) : outsideRefs(file.path, text));
				if (found === undefined) {
					whole = false;
					continue;
				}
				refs.set(refKey(store, file), found);
				for (const prefix of found) reach.add(nameKey(prefix));
			}
			for (const key of refs.keys()) {
				if (refs.size <= REFS) break;
				refs.delete(key);
			}
		}
	});
}

const linkRefs = (path: string, target: string): string[] =>
	target.startsWith('/') ? [''] : outsideRefs(path, `'${target}'`);

export const within = (files: readonly TreeFile[], reach: readonly string[]): TreeFile[] =>
	files.filter((file) => reach.some((prefix) => nameKey(file.path).startsWith(prefix)));

/** 한 번 견주는 동안 같은 것을 거듭 읽지 않게, 처음 읽은 답을 이어 쓴다 */
export function once<T>(read: (key: string) => Promise<T>): (key: string) => Promise<T> {
	const known = new Map<string, Promise<T>>();
	return (key) => {
		const found = known.get(key) ?? read(key);
		known.set(key, found);
		return found;
	};
}

/** 장면이 닿을 수 있는 자리의 파일이 모두 같은가 */
async function sameFiles(files: readonly TreeFile[], reach: readonly string[], current: CurrentFiles): Promise<boolean> {
	if (files.some((file) => file.link)) return false;
	const now = new Map<string, string>();
	for (const prefix of reach) {
		const found = await current(prefix);
		if (found === null) return false;
		for (const [path, oid] of found) now.set(path, oid);
	}
	return files.length === now.size && files.every((file) => now.get(nameKey(file.path)) === file.oid);
}

/**
 * 이번 세대에 넣을 묶은 장면. 이름의 차례는 늘 같다. at 으로 적은 것은 그때와 파일이 모두 같으면 뺀다.
 * inHub 는 지금 허브가 주는 장면인지다. 허브의 장면은 내용의 커밋에 없는 것이 맞다
 */
export async function neededPins(
	{ repository, written, kept }: PinsJson,
	current: CurrentFiles,
	inHub: (scene: string) => Promise<boolean>
): Promise<NeededPin[]> {
	// 버전마다 거의 같은 자리를 묻는다. 물을 때마다 읽으면 지금 폴더를 버전의 수만큼 훑는다
	const saved = once(current);
	const names = [...written.map((name) => ({ name, written: true })), ...kept.map((name) => ({ name, written: false }))];
	if (names.length === 0) return [];
	const store = storeOf(repository);
	const judge = async (name: string, written: boolean): Promise<NeededPin[]> => {
		const pin = pinOf(name);
		if (pin === null) return [];
		const files = await committedScenes(repository, pin.commit, store);
		if (files === null) return [{ name, written, problem: `커밋 ${pin.commit.slice(0, 12)} 을 저장소에서 찾지 못했습니다.` }];
		const own = pin.scene + '/';
		if (!files.some((file) => file.path === own + 'scene.ts')) {
			if (!written && (await saved(own))?.size === 0 && await inHub(pin.scene)) return [];
			return [{ name, written, problem: `커밋 ${pin.commit.slice(0, 12)} 에 없는 슬라이드 코드입니다: ${pin.scene}` }];
		}
		if (written && files.every(({ size }) => size !== null)) return [{ name, written, problem: null }];
		const reach = await committedReach(repository, pin.commit, pin.scene, store);
		const near = within(files, reach?.prefixes ?? []);
		if (!written && reach?.whole && await sameFiles(near, reach.prefixes, saved)) return [];
		// 없는 객체는 나중에 받아 올 수 있다. 커밋이 없을 때처럼 여기서 알려, 생긴 뒤에는 다른 세대로 다시 짓게 한다
		const lost = near.find(({ size }) => size === null);
		return [{ name, written, problem: lost ? unread(pin.commit, lost) : null }];
	};
	const found: NeededPin[] = [];
	// 커밋마다 Git 을 띄운다. 버전이 많은 덱이 기기를 한꺼번에 붙들지 않게 나눠 묻는다
	for (let i = 0; i < names.length; i += 8) {
		found.push(...(await Promise.all(names.slice(i, i + 8).map((pin) => judge(pin.name, pin.written)))).flat());
	}
	return found.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/**
 * 세대 id 와 저장 검사의 열쇠에 넣을 글. 같은 코드여도 이름으로 적은 것은 싣고 at 으로 남긴 것은 빼므로 둘을 가르고,
 * 커밋이나 객체를 받아 오기 전과 뒤의 세대가 같은 id 를 갖지 않게 찾지 못한 것도 가른다
 */
export const pinKeys = (pins: readonly NeededPin[]): string[] =>
	pins.map(({ name, written, problem }) => name + (written ? '' : ':at') + (problem === null ? '' : ':missing'));

/**
 * 이미 가진 세대가 필요한 묶은 장면을 모두 아는가. 지었거나, 짓지 못했거나, 지어 보니 지금 장면과 같았던 것이다.
 * 그때 커밋이나 객체를 찾지 못했는데 지금은 있는 것은 모르는 것으로 친다
 */
export function coversPins(
	{ scenes, pins = [], failedPins = [], samePins = [] }: Pick<ManifestJson, 'scenes' | 'pins' | 'failedPins' | 'samePins'>,
	needed: readonly NeededPin[]
): boolean {
	return needed.every(({ name, written, problem }) => Object.hasOwn(scenes, name) || (!written && samePins.includes(name)) ||
		(failedPins.some((failed) => failed.name === name) &&
			(problem !== null || !pins.some((key) => key.startsWith(name + ':') && key.endsWith(':missing')))));
}

/**
 * 필요한 것 가운데 이미 가진 세대로는 넉넉하지 않아 다시 지어야 하는 것. needed 는 그 내용에 필요한 것 전부다.
 * 묶은 장면끼리 겹쳐 하나를 뺐는데(against) 남긴 쪽이 이제 쓰이지 않으면 뺐던 쪽을 다시 짓는다
 */
export function lackingPins(manifest: Parameters<typeof coversPins>[0], needed: readonly NeededPin[]): string[] {
	const names = new Set(needed.map(({ name }) => name));
	const freed = new Set(manifest.failedPins?.flatMap(({ name, against }) => against === undefined || names.has(against) ? [] : [name]));
	return needed.filter((pin) => !coversPins(manifest, [pin]) || freed.has(pin.name)).map(({ name }) => name);
}

// ---------- 지금 내용의 파일 ----------

const blobName = (bytes: Uint8Array): string => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** 저장한 파일. 닿을 수 있는 폴더만 읽는다. ignored 는 견주지 않을 파일의 이름(nameKey)이다 */
export const folderFiles = (contentRoot: string, ignored: ReadonlySet<string> = new Set()): CurrentFiles => {
	const root = join(contentRoot, 'scenes');
	return async (prefix) => {
		type Files = [string, string][];
		const visit = async (dir: string): Promise<Files | null> => {
			const entries = await readdir(join(root, dir), { withFileTypes: true }).catch((error: unknown) => {
				if (missingDir(error)) return [];
				throw error;
			});
			// 편집기를 열 때 장면 수백 개를 대조한다. 맨 위에서만 나눠 폴더가 깊어져도 동시에 읽는 수를 늘리지 않는다.
			const groups = await runSeveral(entries, dir === '' ? 8 : 1, async (entry): Promise<Files | null> => {
				const path = dir + entry.name;
				const name = nameKey(path);
				if (!(name + '/').startsWith(prefix) && !name.startsWith(prefix)) return [];
				if (ignored.has(name) || TrackedPath.parse('content', 'scenes/' + path) === null) return [];
				if (entry.isDirectory()) return visit(path + '/');
				if (!entry.isFile()) return null;
				return [[name, blobName(await readFile(join(root, path)))]];
			});
			const files: Files = [];
			for (const group of groups) {
				if (group === null) return null;
				for (const file of group) files.push(file);
			}
			return files;
		};
		if ((await lstat(root).catch(() => null))?.isSymbolicLink()) return null;
		const files = await visit('');
		return files && new Map(files);
	};
};

/**
 * .gitignore 로 무시한 파일을 뺀 목록. 그런 파일은 커밋에 실릴 일이 없으므로 있다고 해서 장면이 달라진 것은 아니다.
 * uses 는 무시했어도 지금 장면이 쓰는 파일인지다. 쓰면 커밋의 모습과 다르므로 남긴다. Git 은 처음 견줄 때 한 번만 부른다
 */
export function withoutIgnored(
	contentRoot: string, uses: (path: string) => boolean, files: (ignored: ReadonlySet<string>) => CurrentFiles
): CurrentFiles {
	const list = async (): Promise<CurrentFiles> => {
		const command = ['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', 'scenes'];
		const listed = await twice(() => gitText(contentRoot, command)).catch((error: unknown) => {
			// 저장소에서 목록을 얻지 못하면 아무것도 빼지 않는다. 같은 것을 다르다고 볼 뿐이다
			if (machineTrouble(error)) throw error;
			return '';
		});
		const paths = listed.split('\0').filter(Boolean).map((path) => path.slice('scenes/'.length));
		return files(new Set(paths.filter((path) => !uses(path)).map(nameKey)));
	};
	let known: Promise<CurrentFiles> | undefined;
	return async (prefix) => (await (known ??= list()))(prefix);
}

/** 저장한 파일 가운데 커밋과 견줄 것 */
export const savedFiles = (contentRoot: string, uses: (path: string) => boolean = () => false): CurrentFiles =>
	withoutIgnored(contentRoot, uses, (ignored) => folderFiles(contentRoot, ignored));

/** 그 세대의 지금 장면이 쓴 파일인가. 쓴 파일의 표가 없으면 모두 쓴다고 본다 */
export function usedIn({ sceneInputs }: Pick<ManifestJson, 'sceneInputs'>): (path: string) => boolean {
	const keys = new Set(sceneInputs?.map(([key]) => key));
	return (path) => sceneInputs === undefined ||
		[path, path.normalize('NFC'), path.normalize('NFD')].some((name) => keys.has(scenePathKey('content', 'scenes/' + name)));
}

// 부르는 파일의 이름이 글에 그대로 적히지 않는 꼴. 동적 import 와 glob, 글자를 숫자로 적은 이름이다
const HIDDEN_NAME = /\bimport\s*[(./]|\\[xu\d]|%[\da-f]{2}|&#/i;

/**
 * 지금 장면이 부를 수 있는 파일인가. 짓기 전에는 무엇을 쓰는지 모르므로 이름이 어디든 적혔으면 부른다고 본다.
 * 확장자와 index 는 적지 않고도 부를 수 있다. 넓게 잡는 쪽은 틀려도 한 번 더 지어 볼 뿐이다
 */
export function mayUse(files: Iterable<[string, Uint8Array]>): (path: string) => boolean {
	const fold = (text: string): string => nameKey(text).toLowerCase();
	const texts = fold([...files].flatMap(([path, bytes]) => (TEXT.test(path) ? [Buffer.from(bytes).toString('utf8')] : [])).join('\n'));
	const hidden = HIDDEN_NAME.test(texts);
	return (path) => {
		const name = fold(posix.basename(path)).replace(/\.(?:[cm]?[jt]sx?|json|svelte|p?css|scss|less)$/, '');
		return hidden || name === 'index' || name === 'package' || texts.includes(name);
	};
}

/** 커밋이나 목록에서 이미 얻은 파일 이름과 블롭. 값이 null 인 것은 링크다 */
export const listedFiles = (files: ReadonlyMap<string, string | null>): CurrentFiles => async (prefix) => {
	const out = new Map<string, string>();
	for (const [path, oid] of files) {
		const name = nameKey(path);
		if (!name.startsWith(prefix) && !(oid === null && (name + '/').startsWith(prefix))) continue;
		if (oid === null) return null;
		out.set(name, oid);
	}
	return out;
};

/** 빌드 입력의 사본. files 는 scenes/ 기준의 경로와 바이트이고, 링크는 null 이다 */
export const copiedFiles = (files: Iterable<[string, Uint8Array | null]>): CurrentFiles =>
	listedFiles(new Map([...files].map(([path, bytes]) => [path, bytes && blobName(bytes)])));

/** 커밋의 scenes/ 목록. 저장소에 커밋이 없으면 어느 장면과도 같지 않다 */
export const committedFiles = (repository: string, commit: string): CurrentFiles => async (prefix) => {
	const files = await committedScenes(repository, commit);
	return files && listedFiles(new Map(files.map(({ path, oid, link }) => [path, link ? null : oid])))(prefix);
};

/** 지금 허브가 주는 장면인가 */
export const inHubScenes = (hubRoot: string) => async (scene: string): Promise<boolean> =>
	(await lstat(join(hubRoot, 'src/scenes', scene, 'scene.ts')).catch(() => null))?.isFile() === true;

/** from 에서 닿는 커밋 가운데 scenes/ 를 마지막으로 바꾼 것. 바꾼 적이 없으면 from 이다. 커밋의 이름이 40자가 아니면 null */
export async function lastSceneCommit(repository: string, from = 'HEAD'): Promise<string | null> {
	const commit = await gitText(repository, ['log', '-1', '--format=%H', from, '--', 'scenes']) ||
		await gitText(repository, ['rev-parse', '--verify', from + '^{commit}']);
	return /^[0-9a-f]{40}$/.test(commit) ? commit : null;
}

/**
 * 지금 폴더의 scenes/ 와 내용이 모두 같은 커밋. 지금 가지에서 scenes/ 를 마지막으로 바꾼 커밋이라 덱만 저장하는 동안 이름이 그대로다.
 * 커밋하지 않은 변경이나 링크가 있거나 저장소를 읽지 못하면 null 이다. uses 는 무시한 파일도 장면이 쓰면 견주게 한다(savedFiles)
 */
export async function sceneCommit(contentRoot: string, uses?: (path: string) => boolean): Promise<string | null> {
	try {
		const commit = await lastSceneCommit(contentRoot);
		if (commit === null) return null;
		const files = await committedScenes(contentRoot, commit);
		return files !== null && await sameFiles(files, [''], savedFiles(contentRoot, uses)) ? commit : null;
	} catch {
		return null;
	}
}

// ---------- 후보의 이력 ----------

/**
 * 덱과 라이브러리가 적은 커밋 가운데 head 에서 닿지 않는 것. 닿지 않는 커밋은 가지를 지우면 함께 사라져, 그 장면을 다시 그릴 수 없게 된다
 */
export async function strayCommits(repository: string, head: string, files: readonly PinFile[]): Promise<Set<string>> {
	const commits = [...new Set(files.flatMap(({ uses }) => uses.flatMap(({ name }) => pinOf(name)?.commit ?? [])))];
	if (commits.length === 0) return new Set();
	// 모두 조상이면 남는 것이 없다. 없는 커밋이 섞이면 Git 이 실패한다
	const beyond = await gitText(repository, ['rev-list', '--max-count=1', ...commits, '^' + head]).catch(() => null);
	if (beyond === '') return new Set();
	const history = new Set((await gitText(repository, ['rev-list', head])).split('\n'));
	return new Set(commits.filter((commit) => !history.has(commit)));
}

// ---------- 꺼내기 ----------

/** 두 이름이 한 자리에 부딪혔다. 대소문자나 자모만 다른 이름을 가르지 않는 기기에서 난다 */
const clashed = (error: unknown): boolean =>
	error instanceof Error && 'code' in error && (error.code === 'EEXIST' || error.code === 'ENOTDIR' || error.code === 'EISDIR');

/**
 * 커밋에서 장면이 닿을 수 있는 파일만 꺼내 dir/<커밋>/scenes 에 둔다. 같은 내용은 한 번만 읽고, 원문을 sources 에 더한다.
 * 그 커밋의 장면은 지금의 의존성으로 짓는다. 그래서 커밋 폴더마다 지금 내용의 package.json 과 설치 폴더를 건다.
 * 꺼내지 못한 파일이 있으면 그 파일에 닿는 장면만 빼고 까닭을 failed 로 돌려준다
 */
export async function capturePins(o: {
	pins: readonly NeededPin[]; repository: string; dir: string; packageJson: Uint8Array; install: string; sources: Map<string, Buffer>;
}): Promise<{ scenes: SceneJson[]; packages: string[]; failed: FailedPinJson[] }> {
	const scenes: SceneJson[] = [];
	const packages: string[] = [];
	/** 꺼낼 파일과 거기 닿는 묶은 장면의 이름 */
	const wanted: { file: TreeFile; commit: string; root: string; users: string[] }[] = [];
	for (const [commit, pins] of Map.groupBy(o.pins, (pin) => pinOf(pin.name)?.commit ?? '')) {
		const root = join(o.dir, commit);
		const files = await committedScenes(o.repository, commit) ?? [];
		const users = new Map(files.map((file): [TreeFile, string[]] => [file, []]));
		for (const { name } of pins) {
			const scene = pinOf(name)?.scene ?? '';
			const reach = await committedReach(o.repository, commit, scene);
			for (const file of within(files, reach?.prefixes ?? [])) users.get(file)?.push(name);
			scenes.push({
				id: name, root: 'content', dir: join(root, 'scenes', scene), preview: null,
				entry: files.some((file) => file.path === scene + '/Scene.svelte') ? 'svelte' : 'module'
			});
		}
		await mkdir(join(root, 'scenes'), { recursive: true });
		await writeFile(join(root, 'package.json'), o.packageJson, { flag: 'wx', mode: 0o400 });
		await symlink(o.install, join(root, 'node_modules'));
		packages.push(root);
		for (const [file, names] of users) if (names.length > 0) wanted.push({ file, commit, root, users: names });
	}
	const blobs = await readFiles(o.repository, [...new Map(wanted.map(({ file }) => [file.oid, file])).values()]);
	const failed = new Map<string, string>();
	for (const { file, commit, root, users } of wanted) {
		const dest = join(root, 'scenes', ...file.path.split('/'));
		const bytes = blobs.get(file.oid);
		let problem = bytes ? null : unread(commit, file);
		try {
			if (bytes) await place(file, dest, bytes, o.sources);
		} catch (error) {
			if (!clashed(error)) throw error;
			problem = `커밋 ${commit.slice(0, 12)} 의 scenes/${file.path} 파일을 꺼내지 못했습니다. ` +
				'이 기기는 대소문자나 한글 자모만 다른 이름을 나눠 두지 못하는데, 그 커밋에 그런 파일이 함께 있습니다.';
		}
		if (problem !== null) for (const name of users) failed.set(name, failed.get(name) ?? problem);
	}
	return {
		packages,
		scenes: scenes.filter(({ id }) => !failed.has(id)).sort((a, b) => (a.id < b.id ? -1 : 1)),
		failed: [...failed].map(([name, message]) => ({ name, message }))
	};
}

async function place(file: TreeFile, dest: string, bytes: Buffer, sources: Map<string, Buffer>): Promise<void> {
	if (!file.link) {
		await mkdir(dirname(dest), { recursive: true });
		await writeFile(dest, bytes, { flag: 'wx', mode: 0o400 });
		sources.set(dest, bytes);
		return;
	}
	// 그 커밋의 장면 뿌리 안을 가리키는 링크만 다시 건다
	const target = bytes.toString('utf8');
	if (target.startsWith('/') || posix.normalize(posix.join('scenes', dirname(file.path), target)).split('/')[0] !== 'scenes') return;
	await mkdir(dirname(dest), { recursive: true });
	await symlink(target, dest);
}
