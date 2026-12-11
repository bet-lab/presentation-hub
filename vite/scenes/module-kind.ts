import { extname } from 'node:path';
import { isCSSRequest } from 'vite';
import { stripQuery } from './real-path.ts';

// 장면이 부를 수 있는 것의 허용 목록과, 장면 모듈의 종류. 장면 플러그인의 resolveId·load·transform 이 쓴다.
// resolveId 는 장면의 import 를 이 목록으로 이름에서 거른다. load·transform 은 그렇게 걸러진 꼴만 다루고, import 를
// 거치지 않고 닿는 것(개발 서버에 주소로 바로 한 요청, new Worker(new URL()) 의 첫 파일)도 같은 목록으로 거절한다.

// 장면이 부를 수 있는 파일의 확장자. 이 밖은(확장자가 없는 파일 포함) 거절한다.
export const CODE_EXTENSIONS: ReadonlySet<string> = new Set(['.ts', '.js', '.mjs', '.svelte']);
export const STYLE_EXTENSIONS: ReadonlySet<string> = new Set(['.css']);
export const SCENE_EXTENSIONS: ReadonlySet<string> = new Set([
	...CODE_EXTENSIONS,
	...STYLE_EXTENSIONS,
	'.json',
	...['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg'],
	...['.mp4', '.webm', '.mov', '.mp3', '.wav', '.ogg', '.m4a'],
	...['.woff', '.woff2', '.ttf', '.otf']
]);
// 장면 import 에 붙일 수 있는 질의. 하나만, 이 꼴 그대로다(?worker&inline 처럼 겹친 것도 거절한다).
export const SCENE_QUERIES: ReadonlySet<string> = new Set(['raw', 'url', 'worker', 'sharedworker', 'inline']);
// vite-plugin-svelte 가 .svelte 파일의 컴파일 결과에 스스로 넣는 import 의 질의. 그 파일 자신의 <style> 가상 모듈이다.
export const SVELTE_STYLE_QUERY = 'svelte&type=style&lang.css';
// Vite 가 .css?url 을 구울 때 그 파일 자신에게 넣는 import 의 질의(css 플러그인의 load: removeUrlQuery 뒤 injectQuery).
export const CSS_TRANSFORM_ONLY_QUERY = 'transform-only';

// 장면 스타일에서 건너뛰는 질의. Vite 의 css 플러그인이 건너뛰는 질의(SPECIAL_QUERY_RE)와 같아, 이 질의의 CSS 는
// css 플러그인이 url()·@import 를 풀지 않는다.
export const CSS_SKIP_QUERY_RE = /[?&](?:worker|sharedworker|raw|url)\b/;
// 장면 코드에서 건너뛰는 질의. Vite 가 그 파일을 JS 로 묶지 않고 다른 것으로 바꾸는 꼴만 건너뛴다. Vite 의 worker 로더
// (workerOrSharedWorkerRE)와 asset 로더(rawRE·urlRE)가 알아보는 정확한 꼴이다.
export const SCRIPT_SKIP_QUERY_RE = /[?&](?:worker|sharedworker|raw|url)(?:&|$)/;
// vite-plugin-svelte 가 .svelte 의 <style> 을 내는 가상 모듈의 id. 그 플러그인의 SVELTE_VIRTUAL_STYLE_ID_REGEX 와 같은
// 꼴이다(같은지는 단위 시험이 본다). 그 플러그인은 이 꼴의 id 만 따로 불러 컴파일한 CSS 를 낸다.
export const SVELTE_STYLE_ID_RE = /[?&]svelte&type=style&lang.css$/;
// CSS Modules 파일. Vite 의 cssModuleRE 와 같은 꼴이다(대소문자를 가리고, 질의까지 본 id 전체에 건다). Vite 는 이 파일만
// CSS Modules(postcss-modules)로 읽는데, composes … from 의 파일을 장면 검사 없이 읽어 결과에 넣고, 그 전에 @value 를
// 펼치므로 글만 보는 검사로는 다 막을 수 없다. 장면은 Svelte <style> 이 이미 장면 범위로 묶이므로 이 파일을 쓰지 않는다.
export const CSS_MODULE_RE = /\.module\.(css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/;
export const CSS_MODULE_WHY = 'CSS Modules 파일(*.module.css 등)은 장면에서 쓰지 않는다. 장면 스타일은 Svelte <style> 이나 보통 .css 로 쓴다';
// Vite·Rolldown 이 코드로 읽는 확장자(Vite 의 knownJsSrcRE 에 .cjs·.cts 등을 더한 것). 확장자가 없는 파일도 Vite 는
// 코드로 읽는다(isJSRequest).
const CODE_LIKE_RE = /\.(?:[cm]?[jt]sx?|vue|marko|svelte|astro|imba|mdx)$/;

// 'refused' 는 Vite 가 코드나 스타일로 읽지만 장면이 쓰지 않는 종류다.
export type ModuleKind = 'style' | 'script' | 'refused';

// Vite 의 모듈 id 에서 파일 부분. Vite 의 cleanUrl 처럼 질의와 조각(#)을 뗀다.
export function cleanId(id: string): string {
	return id.replace(/[?#][\s\S]*$/, '');
}

// 무엇인지는 질의와 조각을 뗀 파일로 정한다. .svelte 의 가상 스타일 모듈은 스타일이다. 그 밖의 파일(그림·영상·
// 소리·글꼴·JSON 등)은 null 로, 보지 않는다.
export function moduleKind(id: string): ModuleKind | null {
	if (isSvelteStyle(id)) return 'style';
	const file = cleanId(id);
	const ext = extname(file);
	if (STYLE_EXTENSIONS.has(ext)) return 'style';
	if (CODE_EXTENSIONS.has(ext)) return 'script';
	if (ext === '' || CODE_LIKE_RE.test(file) || isCSSRequest(file)) return 'refused';
	return null;
}

// 다른 로더가 코드를 직접 내는 id 다. Vite 의 worker·asset 로더(위의 정확한 꼴)와 vite-plugin-svelte 의 가상 스타일
// 모듈이다. 이 밖의 id 는(맨 svelte 질의 등) Vite 가 파일을 읽고, 그 파일의 원본 맵 주석을 따라간다.
export function loadedByOthers(id: string): boolean {
	return SCRIPT_SKIP_QUERY_RE.test(id) || isSvelteStyle(id);
}

// 가상 스타일 모듈은 .svelte 파일의 것만이다. 다른 파일에 같은 질의를 붙이면 그 플러그인이 CSS 를 찾지 못해 Vite 가
// 파일을 읽는다.
export function isSvelteStyle(id: string): boolean {
	return SVELTE_STYLE_ID_RE.test(id) && stripQuery(id).endsWith('.svelte');
}

// 장면 import 의 이름(조각과 질의)을 본다. 풀기 전에 본다. importer 는 그 import 를 담은 모듈의 id 다.
// Vite 와 Svelte 가 스스로 넣는 import 둘은 그 짝일 때만 받는다. 둘 다 그 파일이 자기 자신을 절대 경로로 부른다.
// - vite-plugin-svelte: X.svelte 가 X.svelte?svelte&type=style&lang.css 를 부른다.
// - Vite 굽기: X.css?url 이 X.css?transform-only 를 부른다.
export function nameRefusal(id: string, importer: string): string | null {
	if (id.includes('#')) return '조각(#)이 붙은 주소는 부르지 않는다';
	const q = id.indexOf('?');
	if (q === -1) return null;
	const query = id.slice(q + 1);
	if (SCENE_QUERIES.has(query)) return null;
	const importerFile = stripQuery(importer);
	const importerQuery = importer.slice(importerFile.length + 1);
	const self = id.slice(0, q) === importerFile;
	if (self && query === SVELTE_STYLE_QUERY && importerFile.endsWith('.svelte')) return null;
	if (self && query === CSS_TRANSFORM_ONLY_QUERY && importerQuery === 'url' && importerFile.endsWith('.css')) return null;
	return `질의는 ?raw·?url·?worker·?sharedworker·?inline 가운데 하나를 그 꼴 그대로만 쓴다: ?${query}`;
}

// 파일 경로로 종류를 본다. CSS Modules 파일이 아니고 확장자가 허용 목록에 있어야 한다.
export function extensionRefusal(file: string): string | null {
	if (CSS_MODULE_RE.test(file)) return CSS_MODULE_WHY;
	const ext = extname(file);
	return SCENE_EXTENSIONS.has(ext) ? null : `장면이 부를 수 있는 파일 종류가 아니다(확장자 ${ext || '없음'})`;
}
