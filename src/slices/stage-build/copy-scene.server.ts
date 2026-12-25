/**
 * 장면 하나를 새 이름의 폴더로 꺼낸다. 커밋을 적으면 그 커밋의 코드다. 장면들이 함께 쓰는 파일은 제자리에서 고치므로, 그때와 지금이 다른 것은
 * 새 폴더 안으로 가져오고 부르는 자리를 고친다. 파일을 쓰지는 않는다.
 */
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, matchesGlob, posix, sep } from 'node:path';
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { gitText } from '../../platform/git.server.ts';
import { TrackedPath } from './generation.values.ts';
import { committedScenes, folderFiles, inHubScenes, type TreeFile } from './pinned-scenes.server.ts';
import { isSheet, mayRefer, readSceneRefs, renameScene, type SceneRef, type SceneRefs } from './scene-refs.server.ts';
import { refCandidates } from './style-refs.server.ts';

const SCENE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
/** Vite가 확장자를 빼고 적은 이름에 붙여 보는 차례다. 형만 부르는 선언 파일을 끝에 더한다 */
const ENDINGS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json', '.d.ts'];

export type CopiedScene = {
	/** path는 새 장면 폴더 기준이다 */
	files: { path: string; bytes: Buffer }[];
	/** 새 폴더 안으로 가져온, 함께 쓰는 파일과 지금 것을 그대로 부르는 파일. scenes/ 기준이다. 커밋을 적지 않으면 비어 있다 */
	brought: string[];
	shared: string[];
	/** 꺼낸 장면이 부르는 파일 가운데 문서 전체에 닿는 .css. 꺼낸 뒤의 자리이고 scenes/ 기준이다 */
	sheets: string[];
	/** 꺼낸 커밋 */
	commit: string | null;
};

/** 까닭을 적어 거절한 오류를 다른 오류와 가린다 */
const REFUSED = Symbol('복사하지 않은 까닭');
const stop = (message: string): never => { throw new Error(message, { cause: REFUSED }); };

const top = (path: string): string => path.split('/', 1)[0] ?? '';
const under = (path: string, dir: string): boolean => dir === '' || path === dir || path.startsWith(dir + '/');

/** 부른 글이 가리킬 수 있는 자리. scenes/ 기준이고, 패키지 이름처럼 파일이 아닌 것은 비어 있다. ending은 물음표나 # 뒤의 글이다 */
function placesOf(from: string, { spec, css }: SceneRef): { paths: string[]; ending: string } {
	const cut = spec.search(/[?#]/);
	const ending = cut < 0 ? '' : spec.slice(cut);
	const written = cut < 0 ? spec : spec.slice(0, cut);
	if (written === '' || written.startsWith('/') || (!css && !/^\.\.?(?:\/|$)/.test(written))) return { paths: [], ending };
	const names = css ? refCandidates(written) : [written];
	return { paths: names.map((name) => posix.join(posix.dirname(from), name).replace(/\/$/, '')), ending };
}

/** Vite가 고를 파일. TypeScript에서 .js로 적은 이름은 .ts일 수 있다 */
function pick(path: string, has: (path: string) => boolean): string | null {
	const script = /^(.+)\.([cm]?)js(x?)$/.exec(path);
	const tries = [
		path, ...(script ? [`${script[1]}.${script[2]}ts${script[3]}`] : []),
		...ENDINGS.map((ending) => path + ending), ...ENDINGS.map((ending) => posix.join(path, 'index' + ending))
	];
	return tries.find(has) ?? null;
}

/** 펼치는 꼴에서 어느 폴더까지가 정해진 글인지. scenes/ 전체면 빈 글이다 */
function patternRoot(from: string, pattern: string): string {
	const at = pattern.search(/[*?{[(]/);
	const fixed = at < 0 ? pattern : pattern.slice(0, at);
	return posix.join(posix.dirname(from), fixed.slice(0, fixed.lastIndexOf('/') + 1) || '.').replace(/^\.?\/$|\/$/, '');
}

/**
 * 펼치는 꼴이 그 파일을 부르는지. 대괄호와 소괄호, 폴더 이름의 일부로 적은 ** 는 Vite와 다르게 읽을 수 있어, 정해진 폴더 아래의 모든 파일을
 * 부르는 것으로 본다
 */
function spreads(from: string, pattern: string, file: string): boolean {
	const whole = posix.join(posix.dirname(from), pattern);
	return /[[(\\]|[^/]\*\*|\*\*[^/]/.test(whole) ? under(file, patternRoot(from, pattern)) : matchesGlob(file, whole);
}

type Source = {
	files: ReadonlyMap<string, string>;
	read(paths: readonly string[]): Promise<Map<string, Buffer>>;
};

/** 지금 폴더의 그 장면. 다른 폴더의 파일은 복사하지 않으므로 이름만 알고, 읽지 못하면 뺀다 */
async function folderSource(contentRoot: string, scene: string): Promise<Source> {
	const root = join(contentRoot, 'scenes');
	const own = await folderFiles(contentRoot)(scene + '/') ??
		stop(`scenes/${scene}에 링크나 읽을 수 없는 파일이 있어 복사하지 않았습니다. 일반 파일로 바꾼 뒤 다시 실행하세요.`);
	const others = (await readdir(root, { withFileTypes: true, recursive: true })).filter((entry) => entry.isFile())
		.map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1).split(sep).join('/').normalize('NFC'))
		.filter((path) => !under(path, scene) && TrackedPath.parse('content', 'scenes/' + path) !== null);
	return {
		files: new Map([...others.map((path): [string, string] => [path, '']), ...own]),
		read: async (paths) => new Map((await Promise.all(paths.map(async (path): Promise<[string, Buffer][]> => {
			const bytes = readFile(join(root, path));
			return under(path, scene) ? [[path, await bytes]] : bytes.then((read): [string, Buffer][] => [[path, read]], () => []);
		}))).flat())
	};
}

async function commitSource(contentRoot: string, commit: string): Promise<Source> {
	const listed = await committedScenes(contentRoot, commit) ?? stop(`${commit.slice(0, 12)} 커밋을 읽을 수 없습니다.`);
	const files = new Map(listed.map((file): [string, TreeFile] => [file.path, file]));
	return {
		files: new Map(listed.map(({ path, oid }) => [path, oid])),
		read: async (paths) => {
			const wanted = paths.flatMap((path) => files.get(path) ?? []).map(({ path, oid, size, link }) => {
				if (link) stop(`그 커밋의 scenes/${path}가 링크라서 복사하지 않았습니다.`);
				return { path, oid, size: size ?? stop(`그 커밋의 scenes/${path}를 저장소에서 읽을 수 없어 복사하지 않았습니다. 그 파일의 Git 객체가 없거나 깨졌습니다.`) };
			});
			const out = new Map<string, Buffer>();
			for await (const batch of readBlobs(contentRoot, wanted)) for (const [{ path }, bytes] of batch) out.set(path, bytes);
			return out;
		}
	};
}

/** 파일 하나가 부르는 것. ways는 부른 글마다 찾은 파일이고, wide는 펼치는 꼴과 그것이 닿는 폴더다 */
type Node = { bytes: Buffer; refs: SceneRefs | null; ways: { ref: SceneRef; written: string; ending: string; target: string }[]; wide: { pattern: string; root: string }[] };

/** strict면 장면이 부르는 것을 모두 찾아야 한다 */
async function readNodes(source: Source, scene: string, strict: boolean): Promise<Map<string, Node>> {
	const nodes = new Map<string, Node>();
	const has = (path: string) => source.files.has(path);
	let next = [...source.files.keys()].filter((path) => under(path, scene));
	while (next.length) {
		const wave = await source.read(next);
		const found = new Set<string>();
		for (const [path, bytes] of wave) {
			const refs = mayRefer(path) ? await readSceneRefs(path, bytes.toString('utf8')) : null;
			if (refs && 'problem' in refs && (strict || under(path, scene))) stop(`scenes/${path}를 읽지 못해 복사하지 않았습니다. ${refs.problem}`);
			const read = refs && 'rewrite' in refs ? refs : null;
			const ways = (read?.refs ?? []).flatMap((ref) => {
				const { paths, ending } = placesOf(path, ref);
				const outside = paths.find((at) => under(at, '..'));
				if (strict && outside !== undefined) stop(`scenes/${path}가 scenes/ 밖의 파일을 불러 복사할 수 없습니다. ${ref.spec}`);
				for (const written of paths) {
					const target = pick(written, has);
					if (target !== null) return [{ ref, written, ending, target }];
				}
				// 없는 파일을 부르는 자리다. 새 폴더에서 다른 파일이 걸리지 않게, 장면 밖을 가리키면 멈춘다
				if (strict && ref.spec.startsWith('.') && paths.some((at) => !under(at, scene))) stop(`scenes/${path}가 부르는 파일이 그 커밋에 없습니다. ${ref.spec}`);
				return [];
			});
			const wide = (read?.patterns ?? []).filter((pattern) => /^\.\.?\//.test(pattern))
				.map((pattern) => ({ pattern, root: patternRoot(path, pattern) }));
			nodes.set(path, { bytes, refs: read, ways, wide });
			for (const { target } of ways) found.add(target);
			for (const { root } of wide) {
				if (strict && under(root, '..')) stop(`scenes/${path}가 scenes/ 밖의 파일을 불러 복사할 수 없습니다.`);
				for (const file of source.files.keys()) if (under(file, root)) found.add(file);
			}
		}
		next = [...found].filter((path) => !nodes.has(path));
	}
	return nodes;
}

/** 문서 전체에 닿는 .css. CSS 모듈과, 글이나 주소로만 받는 것은 닿지 않는다 */
function globalSheets(nodes: ReadonlyMap<string, Node>, scene: string): string[] {
	const seen = new Set([...nodes.keys()].filter((path) => under(path, scene) && !isSheet(path)));
	const local = (path: string, ending = '') => isSheet(path) && (/\.module\.\w+$/i.test(path) || /[?&](?:raw|inline|url)\b/.test(ending));
	// 도는 동안 더한 것도 돈다
	for (const path of seen) {
		const { ways = [], wide = [] } = nodes.get(path) ?? {};
		for (const { target, ending } of ways) if (!local(target, ending)) seen.add(target);
		for (const { pattern } of wide) for (const file of nodes.keys()) if (!local(file) && spreads(path, pattern, file)) seen.add(file);
	}
	return [...seen].filter(isSheet);
}

/** changed는 그때와 내용이 다르거나 다른 것을 부르는 파일이고, uneven은 펼치는 꼴에 걸리는 파일의 목록이 달라진 파일이다 */
async function changedFiles(nodes: ReadonlyMap<string, Node>, source: Source, contentRoot: string): Promise<{ changed: Set<string>; uneven: Set<string> }> {
	const folder = folderFiles(contentRoot);
	const tops = new Map<string, ReadonlyMap<string, string> | null>();
	const now = async (path: string) => {
		const name = top(path);
		if (!tops.has(name)) tops.set(name, await folder(name));
		return tops.get(name) ?? null;
	};
	const changed = new Set<string>();
	const uneven = new Set<string>();
	for (const [path, { ways, wide }] of nodes) {
		if ((await now(path))?.get(path) !== source.files.get(path)) changed.add(path);
		for (const { written, target } of ways) {
			const files = await now(target);
			if (files === null || pick(written, (at) => files.has(at)) !== target) changed.add(target);
		}
		for (const { root } of wide) {
			const files = root === '' ? await folder('') : await now(root);
			const names = (all: Iterable<string>) => [...all].filter((file) => under(file, root)).sort().join('\n');
			if (files === null || names(files.keys()) !== names(source.files.keys())) uneven.add(path);
		}
	}
	for (const path of uneven) changed.add(path);
	for (let grown = true; grown;) {
		grown = false;
		for (const [path, { ways, wide }] of nodes) {
			if (changed.has(path)) continue;
			if (ways.some(({ target }) => changed.has(target)) || wide.some(({ root }) => [...changed].some((file) => under(file, root)))) {
				changed.add(path);
				grown = true;
			}
		}
	}
	return { changed, uneven };
}

async function copied(contentRoot: string, hubRoot: string, scene: string, commit: string | null, id: string): Promise<CopiedScene> {
	const source = commit === null ? await folderSource(contentRoot, scene) : await commitSource(contentRoot, commit);
	if (!source.files.has(scene + '/scene.ts')) {
		if (await inHubScenes(hubRoot)(scene)) stop(`${scene}은 허브에 든 장면이라 내용 폴더에 복사할 코드가 없습니다.`);
		stop(commit === null ? `${scene} 장면이 scenes/에 없습니다.` : `${commit.slice(0, 12)} 커밋에 ${scene} 장면이 없습니다.`);
	}
	const nodes = await readNodes(source, scene, commit !== null);
	const { changed, uneven } = commit === null ? { changed: new Set<string>(), uneven: new Set<string>() } : await changedFiles(nodes, source, contentRoot);
	const own = (path: string) => under(path, scene);
	const outer = [...nodes.keys()].filter((path) => !own(path)).sort();
	const brought = outer.filter((path) => changed.has(path));
	const moves = (path: string) => own(path) || changed.has(path);
	// 펼치는 꼴은 자리를 고칠 수 없다. 장면 안에서만 펼치거나, 지금도 똑같이 펼쳐지는 것만 둔다
	const steady = (path: string, { pattern, root }: Node['wide'][number]) => {
		if (!own(path)) return false;
		if (own(root)) return patternRoot(id + path.slice(scene.length), pattern) === id + root.slice(scene.length);
		return !uneven.has(path) && ![...nodes.keys()].some((file) => under(file, root) && moves(file));
	};
	// 장면에 같은 이름이 있으면 섞이지 않는 폴더에 둔다. 대소문자를 가리지 않는 디스크도 있다
	const taken = new Set([...source.files.keys()].filter(own).map((path) => top(path.slice(scene.length + 1)).toLowerCase()));
	let shelf = '';
	for (let n = 1; brought.some((path) => taken.has(top(shelf + path).toLowerCase())); n++) shelf = `_copied${n > 1 ? n : ''}/`;
	const place = (path: string, moved: boolean) => under(path, scene) ? id + path.slice(scene.length) : moved ? `${id}/${shelf}${path}` : path;
	for (const [path, { wide }] of nodes) for (const one of moves(path) ? wide : []) {
		const refused = (reason: string) => stop(`scenes/${path}가 여러 파일을 한꺼번에 부르고(${one.pattern}) ${reason} 필요한 파일을 손으로 옮기세요.`);
		if (!steady(path, one)) refused('새 폴더에서는 같은 파일을 부르게 할 수 없습니다.');
		const caught = brought.filter((file) => spreads(place(path, true), one.pattern, place(file, true)));
		if (caught.length) refused(`새 폴더로 가져올 파일까지 부르게 됩니다. ${caught.join(', ')}.`);
	}

	const files = [...nodes].filter(([path]) => moves(path)).map(([path, { bytes, refs, ways }]) => {
		const home = place(path, true);
		const text = refs?.rewrite((ref) => {
			const way = ways.find((one) => one.ref.spec === ref.spec && one.ref.css === ref.css);
			if (!way) return ref.spec;
			const written = place(way.written, moves(way.target));
			// 적힌 그대로도 같은 자리면 글을 건드리지 않는다
			if (placesOf(home, ref).paths.includes(written)) return ref.spec;
			const near = posix.relative(posix.dirname(home), written);
			return (near.startsWith('.') ? near : './' + near) + way.ending;
		});
		return { path: home.slice(id.length + 1), bytes: text === undefined || text === bytes.toString('utf8') ? bytes : Buffer.from(text) };
	});
	const declared = files.find(({ path }) => path === 'scene.ts');
	const named = declared && await renameScene(declared.bytes.toString('utf8'), id);
	if (!declared || !named) return stop(`${scene} 장면의 scene.ts에서 id를 찾지 못했습니다. defineScene({ id: '…' })을 기본으로 내보내는지 확인하세요.`);
	declared.bytes = Buffer.from(named);
	return {
		files: files.sort((a, b) => (a.path < b.path ? -1 : 1)), brought, commit,
		shared: commit === null ? [] : outer.filter((path) => !changed.has(path)),
		sheets: globalSheets(nodes, scene).map((path) => place(path, moves(path))).sort()
	};
}

/** wanted는 `<장면>`이나 `<장면>@<커밋>`이고, 커밋은 앞자리만 적어도 된다 */
export async function copyScene(contentRoot: string, hubRoot: string, wanted: string, id: string): Promise<CopiedScene | { problem: string }> {
	const [scene = '', short, ...rest] = wanted.split('@');
	try {
		if (!SCENE_ID.test(scene) || rest.length || (short !== undefined && !/^[0-9a-f]{4,64}$/.test(short))) {
			stop(`${wanted}는 장면의 이름이 아닙니다. <장면>이나 <장면>@<커밋>으로 적으세요.`);
		}
		if (!SCENE_ID.test(id)) stop(`${id}는 장면의 이름으로 쓸 수 없습니다. 소문자와 숫자를 붙임표로 이어 적으세요.`);
		if (id.includes('--') && id.split('--')[0] !== scene.split('--')[0]) {
			stop(`${id}는 ${id.split('--')[0]} 장면의 변형 이름입니다. ${scene}에서 복사하면 ${scene.split('--')[0]}--<이름>이나 --가 없는 이름을 쓰세요.`);
		}
		if (await lstat(join(contentRoot, 'scenes', id)).catch(() => null)) stop(`scenes/${id}가 이미 있습니다. 다른 이름을 고르세요.`);
		if (await inHubScenes(hubRoot)(id)) stop(`${id}는 허브에 든 장면의 이름입니다. 다른 이름을 고르세요.`);
		const commit = short === undefined ? null : await gitText(contentRoot, ['rev-parse', '--verify', '--quiet', short + '^{commit}'])
			.catch(() => stop(`${short} 커밋을 찾지 못했습니다. 없는 커밋이거나 앞자리가 여러 커밋과 맞습니다.`));
		return await copied(contentRoot, hubRoot, scene, commit, id);
	} catch (error) {
		if (error instanceof Error && error.cause === REFUSED) return { problem: error.message };
		throw error;
	}
}
