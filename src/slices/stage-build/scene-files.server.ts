/**
 * 커밋의 장면이 부를 수 있는 파일을 글만 읽고 넉넉히 가린다. 여러 장면이 함께 쓰는 폴더에서 이 장면과 상관없는 파일만 바뀌었으면
 * 묶어 보지 않고도 같은 장면이라고 답하기 위해서다. 빠뜨리면 달라진 장면을 같다고 하게 되므로 주석과 문자열 속의 이름도 모두 따르고,
 * 어디를 가리키는지 글만으로 알 수 없으면 null 이다.
 */
import { posix } from 'node:path';
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { committedScenes, type TreeFile } from './pinned-scenes.server.ts';

const TEXT = /\.(?:[cm]?[jt]sx?|svelte|css|json)$/i;
const STYLED = /\.(?:svelte|css)$/i;
// 따로 변환하는 스타일. 장면이 쓰지 않는 것이라 무엇을 부르는지 가리지 않는다
export const OTHER_STYLE = /\.(?:module\.css|scss|sass|less|styl|stylus|p(?:ost)?css|sss)$/;
// 묶는 도구가 따라가지 않는 자리. 무엇을 부르는지 글만으로는 알 수 없다
export const UNKNOWN_PLACE = /\bimport\.meta\b|\bimport\s*\((?!\s*(?:'[^']*'|"[^"]*")\s*\))/;
// 글자 그대로가 아닌 점과, 점 없이 시작해 위로 올라가는 이름
const HIDDEN = /\\(?:x2e|u002e|u\{0*2e\}|0*2e)|&#0*46;|&#x0*2e;|%2e|(?<!\.)\/\.\.(?=[/'"`)])/i;
// 스타일은 점 없이도 옆 파일을 가리킨다
const BARE_STYLE = /url\(\s*(?!['"\s]*(?:#|data:|https?:|\/\/|\.{1,2}\/))|@import\b|image-set\(/i;
const RELATIVE = /(?<![\w.$)\]])\.\.?\/[^'"`)\s?#<>;,]*/g;
const DOTS = /(?<=['"`(])\.\.?(?=['"`)])/g;

/** 그 파일이 가리킬 수 있는 이름의 앞머리. 확장자를 뺐거나 빈칸에서 끊긴 이름도 앞머리로 걸린다 */
function prefixesIn(path: string, text: string): string[] | null {
	if (HIDDEN.test(text) || UNKNOWN_PLACE.test(text)) return null;
	const from = posix.dirname(path);
	const found = [...text.matchAll(RELATIVE)].map(([name]) => ({ name, end: '' }));
	for (const [name] of text.matchAll(DOTS)) found.push({ name, end: '/index.' }, { name, end: '/package.json' });
	if (STYLED.test(path) && BARE_STYLE.test(text)) found.push({ name: './', end: '' });
	const prefixes: string[] = [];
	for (const { name, end } of found) {
		if (/[*${}[\]!%\\]/.test(name)) return null;
		const at = (posix.join(from, name) + end).replace(/^\.\//, '');
		if (at.startsWith('..') || at === '.') return null;
		prefixes.push(at.replace(/\.[cm]?jsx?$/, '.'));
	}
	return prefixes;
}

/** 장면마다 부를 수 있는 파일. 제 폴더의 파일은 모두 넣는다 */
export function sceneFiles(files: readonly TreeFile[], textOf: (oid: string) => string | undefined): (scene: string) => TreeFile[] | null {
	const links = files.filter(({ link }) => link);
	const nexts = new Map<TreeFile, TreeFile[] | null>();

	function read(file: TreeFile): TreeFile[] | null {
		if (file.link || OTHER_STYLE.test(file.path)) return null;
		if (!TEXT.test(file.path)) return [];
		const text = textOf(file.oid);
		const prefixes = text === undefined ? null : prefixesIn(file.path, text);
		if (!prefixes || prefixes.some((prefix) => links.some(({ path }) => prefix.startsWith(path + '/')))) return null;
		return files.filter(({ path }) => prefixes.some((prefix) => path.startsWith(prefix)));
	}

	return (scene) => {
		const reached = new Set(files.filter(({ path }) => path.startsWith(scene + '/')));
		// 도는 동안 더한 파일도 이어서 지난다
		for (const file of reached) {
			const next = nexts.has(file) ? nexts.get(file) : read(file);
			nexts.set(file, next ?? null);
			if (!next) return null;
			for (const other of next) reached.add(other);
		}
		return [...reached].sort((a, b) => (a.path < b.path ? -1 : 1));
	};
}

/** 그 커밋의 장면 파일을 한 번에 읽어 둔다. 저장소에 커밋이 없으면 null */
export async function committedSceneFiles(repository: string, commit: string): Promise<((scene: string) => TreeFile[] | null) | null> {
	const files = await committedScenes(repository, commit);
	if (!files) return null;
	const wanted = new Map(files.filter(({ path, link }) => !link && TEXT.test(path)).map((file) => [file.oid, file]));
	const texts = new Map<string, string>();
	for await (const batch of readBlobs(repository, [...wanted.values()])) {
		for (const [{ oid }, bytes] of batch) texts.set(oid, bytes.toString('utf8'));
	}
	return sceneFiles(files, (oid) => texts.get(oid));
}
