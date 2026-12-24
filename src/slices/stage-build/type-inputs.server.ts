/** 타입 검사가 내용의 어디까지 읽는지. tsconfig가 고른 파일에서 시작해 그 안에 적힌 경로를 따라간다. */
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import * as v from 'valibot';

const inScenes = v.pipe(
	v.string(), v.regex(/^(?:\.\/)?(?:scenes|\.hub)(?:\/|$)/), v.check((path) => !path.split('/').includes('..'))
);
// ESNext, DOM.Iterable, vite/client처럼 내용의 파일을 가리키지 않는 이름
const name = v.pipe(v.string(), v.regex(/^@?\w[\w.-]*(?:\/\w[\w.-]*)*$/));
const absent = v.optional(v.undefined());

/** 장면 작성 스킬의 설정처럼 scenes/와 허브의 타입(.hub/)만 고르고 별칭도 그 안만 가리키는 tsconfig. 모르는 설정이 있으면 이 꼴이 아니다. */
const SceneConfig = v.strictObject({
	$schema: v.optional(v.string()), include: v.array(inScenes), exclude: v.optional(v.unknown()), files: v.optional(v.array(inScenes)),
	compilerOptions: v.optional(v.objectWithRest(
		{ paths: v.optional(v.record(v.string(), v.array(inScenes))), baseUrl: absent, rootDirs: absent, typeRoots: absent },
		v.union([v.boolean(), name, v.array(name)])
	))
});
/** 두 칸은 내용의 파일에 상대 경로가 아닌 이름을 붙인다. */
const PackageWithoutAliases = v.object({ imports: absent, exports: absent });

// 폴더를 불러오면 그 안의 package.json이 읽을 파일을 정한다.
const SOURCE = /^scenes(?=\/).*(?:\.(?:[cm]?[jt]sx?|svelte)|\/package\.json)$/is;
// 따옴표 안에서 . 이나 .. 조각이 든 경로와 세 조각 이상인 절대 경로. 더 짧으면 '/초' 같은 글일 때가 많다.
const PATHS = /['"`]((?:[^'"`\n]*\/)?\.{1,2}(?:\/[^'"`\n]*)?|(?:\/[^'"`\s/]+){3,})['"`]/g;

// '\x2e\x2e/'나 '..\/'처럼 이스케이프로 적은 점과 빗금
const ESCAPED = /\\(?:(?:x|u00|u\{0*)(2[ef])\}?|([./]))/gi;
const plain = (text: string) => text.replace(ESCAPED, (_, code?: string, sign?: string) => sign ?? (code?.toLowerCase() === '2e' ? '.' : '/'));

/** 소스에 적힌 경로가 모두 scenes/ 안을 가리킨다. 불러오는 경로인지는 가리지 않는다. */
const staysInScenes = (path: string, text: string) => [...plain(text).matchAll(PATHS)].every(([, to]) =>
	posix.join(to.startsWith('.') ? posix.dirname(path) : '', to, '/').startsWith('scenes/'));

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
		if (SOURCE.test(path) && !staysInScenes(path, await read(path))) return false;
	}
	return true;
}
