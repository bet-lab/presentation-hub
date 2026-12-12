/**
 * Vite 8.4.2 의 node_modules/vite/dist/node/chunks/node.js 에서 cssUrlRE, cssImageSetRE,
 * imageCandidateRegex 와 parseSrcset 을 따른다. 대소문자도 함께 본다.
 * 문자열 안과 연산자 뒤도 Vite 가 바꾸므로 원문 전체와 PostCSS 가 정리한 선언 값 모두에서 찾는다.
 */
const CSS_URL = /(?<!@import\s+)(?<=^|[^\w\-\u0080-\uffff])url\((\s*('[^']+'|"[^"]+")\s*|(?:\\.|[^'")\\])+)\)/gi;
const IMAGE_SET = /(?<=image-set\()((?:[\w-]{1,256}\([^)]*\)|[^)])*)(?=\))/gi;
const CANDIDATE = /(?:^|\s|(?<=,))(?<url>[\w-]+\([^)]*\)|"[^"]*"|'[^']*'|[^,]\S*[^,])\s*(?:\s(?<descriptor>[\w.][^,]+))?(?:,|$)/g;

/** Vite 의 doUrlReplace 처럼 바깥 따옴표만 뗀다. 이스케이프는 경로 후보를 만들 때 푼다. */
const unquote = (value: string): string =>
	value.startsWith('"') || value.startsWith("'") ? value.slice(1, -1) : value;

/** 해상도·type() 같은 설명과 그림 함수 자체는 파일 이름이 아니다. */
function imageSetRefs(value: string, refs: Set<string>): void {
	for (const [options] of value.matchAll(IMAGE_SET)) {
		const list = options.trim().replace(/(?: |\\t|\\n|\\f|\\r)+/g, ' ').replace(/\s+/g, ' ');
		for (const candidate of list.matchAll(CANDIDATE)) {
			const url = candidate.groups?.url?.trim();
			if (url && !/^[a-z_][.\w-]*\(/i.test(url) && !/(?:gradient|element|cross-fade|image)\(/.test(url)) {
				refs.add(unquote(url));
			}
		}
	}
}

/** url() 과 접두사에 관계없이 image-set() 이 참조한 주소를 찾는다. */
export function valueRefs(value: string): string[] {
	const refs = new Set<string>();
	const rewritten = value.replace(CSS_URL, (_match, raw: string) => {
		refs.add(unquote(raw.trim()));
		return 'url()';
	});
	// Vite 는 url() 을 먼저 바꾸고 image-set() 을 읽는다. 주소 안의 괄호가 다음 선택지를 가릴 수 있다.
	imageSetRefs(value, refs);
	if (rewritten !== value) imageSetRefs(rewritten, refs);
	return [...refs];
}

// Vite 의 importCssRE 는 .css 로 끝나는 주소만 찾는다. postcss-import 는 패키지 이름과 확장자 없는 경로도 푼다.
const IMPORT = /@import(?:\s|\/\*[\s\S]*?\*\/)*(?:url\(\s*)?('[^']+'|"[^"]+"|[^'"\s);]+)/gi;

/** PostCSS 가 @import 를 없애기 전에 원문에서 불러올 파일을 찾는다. */
export function importRefs(text: string): string[] {
	return Array.from(text.matchAll(IMPORT), (match) => unquote(match[1] ?? ''));
}

/** @import 의 대상. 첫 문자열이나 url() 이다. 읽을 수 없으면 null */
export function importSource(params: string): string | null {
	if (!/^\s*(?:url\(|['"])/i.test(params)) return null;
	return importRefs(`@import ${params}`)[0] ?? null;
}

/** CSS 모듈의 composes 값에서 from 뒤의 파일. from 이 없거나 from global 이면 null */
export function composesSource(value: string): string | null {
	const ref = /(?:^|\s)from\s+('[^']+'|"[^"]+"|[^\s;]+)/.exec(value)?.[1];
	return ref === undefined || ref === 'global' ? null : unquote(ref);
}

const cssUnescape = (text: string): string =>
	text.replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_all, hex: string | undefined, char: string | undefined) =>
		hex === undefined ? (char ?? '') : String.fromCodePoint(Number.parseInt(hex, 16))
	);

const decodeOrSame = (text: string): string => {
	try {
		return decodeURI(text);
	} catch {
		return text;
	}
};

/**
 * 주소가 가리킬 수 있는 파일 경로들. 적힌 꼴(Vite 가 쓰는 것), % 풀이(Vite 가 풀 때 하는 것), CSS 이스케이프 풀이(브라우저가 읽는 것).
 * 물음표 뒤와 # 뒤는 뗀다.
 */
export function refCandidates(ref: string): string[] {
	const path = ref.split(/[?#]/, 1)[0] ?? ref;
	const vitePath = path.replace(/\\(\W)/g, '$1');
	const unescaped = cssUnescape(path);
	return [...new Set([path, decodeOrSame(path), vitePath, decodeOrSame(vitePath), unescaped, decodeOrSame(unescaped)])];
}
