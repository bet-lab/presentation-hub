import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assetRefusal, pathPart, type HashResolves } from './asset-ref.ts';

// 장면 스타일이 부르는 파일을 그 장면 폴더 안으로 묶는다(7.2절).
// Vite 는 CSS 의 url()·image-set()·@import 를 플러그인 resolveId 를 거치지 않고 제 해석기로 풀어
// 그 파일을 굽기 결과에 넣는다. 그래서 Vite 가 손대기 전에 글을 읽어 같은 범위(또는 더 넓게)를 본다.
// 아래 정규식은 Vite 8.4 의 css 플러그인이 쓰는 것과 같은 범위를 잡도록 옮겨 왔다.

// module 은 CSS Modules 가 다른 파일을 가져오는 자리다(composes … from, @value … from, :import, @icss-import).
export type CssRef = { kind: 'url' | 'import' | 'module'; raw: string; value: string | null };
export type CssRefusal = { ref: string; why: string };

// Vite 의 cssUrlRE·cssDataUriRE 와 같다. 대소문자를 가리지 않고 @import 뒤의 url() 도 잡아 더 넓다.
const URL_RE = /(?<=^|[^\w\-\u0080-\uffff])(?:url|data-uri)\((\s*('[^']+'|"[^"]+")\s*|(?:\\.|[^'")\\])+)\)/gi;
const HAS_URL_RE = /(?<=^|[^\w\-\u0080-\uffff])url\(/i;
// Vite 의 cssImageSetRE·imageCandidateRegex 와 같다. -webkit-image-set() 도 잡는다.
const IMAGE_SET_RE = /(?<=image-set\()((?:[\w-]{1,256}\([^)]*\)|[^)])*)(?=\))/gi;
const IMAGE_CANDIDATE_RE = /(?:^|\s|(?<=,))(?<url>[\w-]+\([^)]*\)|"[^"]*"|'[^']*'|[^,]\S*[^,])\s*(?:\s(?<descriptor>[\w.][^,]+))?(?:,|$)/g;
const NOT_PROCESSED_RE = /(?:gradient|element|cross-fade|image)\(/;
const IMPORT_RE = /@import(?![\w-])/gi;
const IMPORT_PARAMS_RE = /^\s*(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^'"()\s]*))\s*\)|"([^"]*)"|'([^']*)')/i;
// 따옴표 없는 url( 의 시작과, 그 앞에 오면 url 이 이름의 일부가 되는 글자
const BARE_URL_START_RE = /^url\([^\s'"]/i;
const IDENT_CHAR_RE = /[\w\-\u0080-\uffff]/;
// CSS Modules(Vite 가 쓰는 postcss-modules)가 다른 파일을 가져오는 꼴. 그 파일은 Vite 가 제 해석기로 풀어 장면 플러그인의
// 검사 없이 읽고, 그 글을 결과 스타일에 넣는다. 그래서 장면 폴더 안의 파일이어도 다른 파일을 가져오는 꼴은 모두 거절한다.
// - composes: <이름…> from <곳>. 곳이 global 이면 파일이 아니다. 쉼표로 여럿을 쓸 수 있다.
// - @value <이름…> from <곳>. 그 플러그인은 이름에 value 가 든 at-rule 을 모두 본다. 곳은 앞서 정한 값의 이름이어도 된다.
// - :import(<곳>) 규칙과 @icss-import <곳>(ICSS).
const COMPOSES_RE = /(?<![\w-])composes\s*:([^;{}]*)/gi;
const VALUE_RULE_RE = /@[\w-]*value[\w-]*(?![\w-])([^;{}]*)/gi;
const FROM_RE = /\sfrom\s+(\S[\s\S]*)$/i;
const ICSS_IMPORT_RE = /:import\(|@icss-import(?![\w-])/gi;
const MODULE_IMPORT_WHY =
	'CSS Modules 로 다른 파일을 가져오지 않는다(composes … from, @value … from, :import, @icss-import). 그 파일은 Vite 가 장면 검사 없이 읽는다';

// 장면 스타일 하나를 본다. @import 한 파일은 그 파일의 자리에서 다시 본다(Vite 가 그 글을 한 덩어리로 넣는다).
// 처음 걸린 것을 돌려주고, 없으면 null.
export async function cssRefusal(
	css: string,
	file: string,
	folder: string,
	hashResolves: HashResolves,
	seen = new Set<string>()
): Promise<CssRefusal | null> {
	for (const ref of cssReferences(css)) {
		if (ref.kind === 'module') return { ref: ref.raw, why: MODULE_IMPORT_WHY };
		const why = ref.value === null ? '@import 의 대상을 읽을 수 없다' : await assetRefusal(ref.kind, ref.value, file, folder, hashResolves);
		if (why) return { ref: ref.raw, why };
		if (ref.kind !== 'import' || !ref.value) continue;
		const target = realpathSync(resolve(dirname(file), pathPart(ref.value)));
		if (seen.has(target)) continue;
		seen.add(target);
		const inner = await cssRefusal(readFileSync(target, 'utf8'), target, folder, hashResolves, seen);
		if (inner) return inner;
	}
	return null;
}

// 글에서 파일을 부르는 자리를 모두 꺼낸다. 주석은 지우고 문자열과 따옴표 없는 url() 은 그대로 둔다.
export function cssReferences(css: string): CssRef[] {
	const text = maskComments(css);
	const refs: CssRef[] = [];
	for (const m of text.matchAll(URL_RE)) refs.push({ kind: 'url', raw: m[0], value: unquote(m[1]!.trim()) });
	for (const m of text.matchAll(IMAGE_SET_RE)) {
		for (const c of imageCandidates(m[1]!)) {
			// url() 은 위에서 본다. 그러데이션 같은 그림 함수는 파일이 아니다.
			if (HAS_URL_RE.test(c) || NOT_PROCESSED_RE.test(c)) continue;
			refs.push({ kind: 'url', raw: c, value: unquote(c) });
		}
	}
	for (const m of text.matchAll(IMPORT_RE)) {
		const params = IMPORT_PARAMS_RE.exec(text.slice(m.index + m[0].length));
		const value = params ? (params[1] ?? params[2] ?? params[3] ?? params[4] ?? params[5] ?? '') : null;
		refs.push({ kind: 'import', raw: params ? `@import${params[0]}` : '@import', value });
	}
	for (const m of text.matchAll(COMPOSES_RE)) {
		for (const part of m[1]!.split(',')) {
			const from = FROM_RE.exec(part.trim())?.[1]?.trim();
			if (from !== undefined && from !== 'global') refs.push({ kind: 'module', raw: m[0].trim(), value: unquote(from) });
		}
	}
	for (const m of text.matchAll(VALUE_RULE_RE)) {
		const from = FROM_RE.exec(m[1]!.trim())?.[1]?.trim();
		if (from !== undefined) refs.push({ kind: 'module', raw: m[0].trim(), value: unquote(from) });
	}
	for (const m of text.matchAll(ICSS_IMPORT_RE)) refs.push({ kind: 'module', raw: m[0], value: null });
	return refs;
}

// 주석을 같은 길이의 빈칸으로 바꾼다. 문자열과 따옴표 없는 url(...) 안의 /* 는 주석이 아니다(PostCSS 와 같다).
function maskComments(css: string): string {
	let out = '';
	let i = 0;
	while (i < css.length) {
		const c = css[i]!;
		if (c === '/' && css[i + 1] === '*') {
			const end = css.indexOf('*/', i + 2);
			const stop = end === -1 ? css.length : end + 2;
			out += ' '.repeat(stop - i);
			i = stop;
		} else if (c === '"' || c === "'") {
			const stop = stringEnd(css, i);
			out += css.slice(i, stop);
			i = stop;
		} else if (BARE_URL_START_RE.test(css.slice(i, i + 5)) && !IDENT_CHAR_RE.test(css[i - 1] ?? ' ')) {
			const stop = closeParen(css, i + 4);
			out += css.slice(i, stop);
			i = stop;
		} else {
			out += c;
			i++;
		}
	}
	return out;
}

function stringEnd(css: string, start: number): number {
	const quote = css[start];
	let j = start + 1;
	while (j < css.length) {
		const c = css[j];
		if (c === '\\') j += 2;
		else if (c === quote) return j + 1;
		else if (c === '\n') return j;
		else j++;
	}
	return css.length;
}

function closeParen(css: string, from: number): number {
	let j = from;
	while (j < css.length) {
		if (css[j] === '\\') j += 2;
		else if (css[j] === ')') return j + 1;
		else j++;
	}
	return css.length;
}

// Vite 의 parseSrcset 과 같게 image-set() 의 후보를 나눈다.
function imageCandidates(list: string): string[] {
	const flat = list
		.trim()
		.replace(/(?: |\\t|\\n|\\f|\\r)+/g, ' ')
		.replace(/,\s+/, ', ')
		.replaceAll(/\s+/g, ' ');
	return Array.from(flat.matchAll(IMAGE_CANDIDATE_RE), (m) => m.groups?.url?.trim() ?? '').filter(Boolean);
}

function unquote(v: string): string {
	const q = v[0];
	return (q === '"' || q === "'") && v.endsWith(q) && v.length >= 2 ? v.slice(1, -1) : v;
}
