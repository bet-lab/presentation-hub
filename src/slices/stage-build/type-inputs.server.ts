/** 타입 검사가 내용의 어디까지 읽는지. tsconfig가 고른 파일에서 시작해 그 안에 적힌 경로를 따라간다. */
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import * as v from 'valibot';

const inScenes = v.pipe(
	v.string(), v.regex(/^(?:\.\/)?(?:scenes|\.hub)(?:\/[^\\]*)?$/), v.check((path) => !path.split('/').includes('..'))
);
// '#kit/*'처럼 *가 한 조각 전체인 별칭. '#*'이면 '#../decks/a.json'의 앞 두 점이 폴더를 올라가는데 글에서는 다른 이름으로 보인다.
const alias = v.pipe(v.string(), v.regex(/^[^*]+(?:\/\*)?$/));
// ESNext, DOM.Iterable, vite/client처럼 내용의 파일을 가리키지 않는 이름
const name = v.pipe(v.string(), v.regex(/^@?\w[\w.-]*(?:\/\w[\w.-]*)*$/));
const absent = v.optional(v.undefined());

/** 장면 작성 스킬의 설정처럼 scenes/와 허브의 타입(.hub/)만 고르고 별칭도 그 안만 가리키는 tsconfig. 모르는 설정이 있으면 이 꼴이 아니다. */
const SceneConfig = v.strictObject({
	$schema: v.optional(v.string()), include: v.array(inScenes), exclude: v.optional(v.unknown()), files: v.optional(v.array(inScenes)),
	compilerOptions: v.optional(v.objectWithRest(
		{ paths: v.optional(v.record(alias, v.array(inScenes))), baseUrl: absent, rootDirs: absent, typeRoots: absent },
		v.union([v.boolean(), name, v.array(name)])
	))
});
/** 두 칸은 내용의 파일에 상대 경로가 아닌 이름을 붙인다. */
const PackageWithoutAliases = v.object({ imports: absent, exports: absent });

// 폴더를 불러오면 그 안의 package.json이 읽을 파일을 정한다.
const SOURCE = /^scenes(?=\/).*(?:\.(?:[cm]?[jt]sx?|svelte)|\/package\.json)$/is;

// 줄 끝의 \는 문자열을 다음 줄로 이어 적는 표시다.
const CONTINUED = /\\(?:\r\n|[\n\r\u2028\u2029])/g;
// 문자열에 이스케이프로 적은 글자
const ESCAPED = /\\(?:x([\da-f]{2})|u([\da-f]{4})|u\{0*([\da-f]{1,5})\}|([^]))/gi;
const decoded = (text: string) => text.replace(ESCAPED, (_, x?: string, u?: string, long?: string, sign = '') => {
	const code = x ?? u ?? long;
	return code === undefined ? sign : String.fromCodePoint(Number.parseInt(code, 16));
});

// 더 짧은 절대 경로는 '/초' 같은 글일 때가 많다.
const ABSOLUTE = /^(?:\/[^\s/]+){3,}$/;
// 폴더를 올라가는 두 점. 앞이 무엇이든 본다. 줄임표(...)는 아니다.
const CLIMB = /(?<!\.)\.\.(?:\/|$)/;
const RELATIVE = /^\.\.?(?:\/|$)/;
const LINE_END = /[\n\r]/;
// 따옴표 없이 불러올 경로를 적는 지시문. 주석에 적는다.
const PRAGMA = /@jsxImportSource\b/i;

/**
 * 소스에 적힌 경로가 모두 scenes/ 안을 가리킨다. 따옴표로 나눈 토막마다 보고, 불러오는 경로인지는 가리지 않는다. 줄바꿈이 든 토막은
 * 따옴표 밖의 코드와 주석이거나 여러 줄로 적은 글이라 경로가 아니다. 폴더를 올라가는 토막은 상대 경로일 때만 어디에 닿는지 안다.
 * 별칭이나 패키지 이름 뒤에서 올라가면 알 수 없다. 타입스크립트는 \도 /로 읽는다.
 */
const staysInScenes = (path: string, text: string) => !PRAGMA.test(text) && text.replace(CONTINUED, '').split(/['"`]/).every((written) => {
	if (LINE_END.test(written)) return true;
	const part = decoded(written);
	const to = part.replaceAll('\\', '/');
	if (ABSOLUTE.test(part)) return false;
	return !CLIMB.test(to) || (RELATIVE.test(to) && posix.join(posix.dirname(path), to).startsWith('scenes/'));
});

/**
 * 타입 검사가 내용에서 scenes/의 파일만 읽는다. 장면은 다른 폴더의 소스나 JSON도 타입으로 불러올 수 있는데, 타입만 부르는 것은 빌더가
 * 막지 않는다. 그런 내용에서는 덱이나 참고만 바꾼 커밋도 타입 검사의 답을 바꾼다. 확실하지 않으면 false다.
 */
export async function typesStayInScenes(contentRoot: string, files: ReadonlyMap<string, string>): Promise<boolean> {
	const read = (path: string) => readFile(join(contentRoot, path), 'utf8');
	if (files.has('tsconfig.json')) {
		const { parseConfigFileTextToJson } = await import('typescript');
		const { config, error } = parseConfigFileTextToJson('tsconfig.json', await read('tsconfig.json'));
		if (error || !v.is(SceneConfig, config)) return false;
	}
	if (!v.is(PackageWithoutAliases, JSON.parse(await read('package.json')))) return false;
	for (const path of files.keys()) {
		// 이름에 줄바꿈이 든 파일은 여러 줄로 적은 경로로도 불러온다.
		if (LINE_END.test(path)) return false;
		if (SOURCE.test(path) && !staysInScenes(path, await read(path))) return false;
	}
	return true;
}
