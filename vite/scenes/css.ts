import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isFile, isInside, realFile } from './real-path.ts';

// 장면 스타일이 부르는 파일을 그 장면 폴더 안으로 묶는다(7.2절).
// Vite 는 CSS 의 url()·image-set()·@import 를 플러그인 resolveId 를 거치지 않고 제 해석기로 풀어
// 그 파일을 굽기 결과에 넣는다. 그래서 Vite 가 손대기 전에 글을 읽어 같은 범위(또는 더 넓게)를 본다.
// 아래 정규식은 Vite 8.4 의 css 플러그인이 쓰는 것과 같은 범위를 잡도록 옮겨 왔다.

export type CssRef = { kind: 'url' | 'import'; raw: string; value: string | null };
export type CssRefusal = { ref: string; why: string };
// '#이름' 이 모듈로 풀리는가(패키지 imports). 풀리지 않으면 SVG 조각 주소로 본다.
export type HashResolves = (value: string, importer: string) => Promise<boolean>;

// Vite 의 cssUrlRE·cssDataUriRE 와 같다. 대소문자를 가리지 않고 @import 뒤의 url() 도 잡아 더 넓다.
const URL_RE = /(?<=^|[^\w\-\u0080-\uffff])(?:url|data-uri)\((\s*('[^']+'|"[^"]+")\s*|(?:\\.|[^'")\\])+)\)/gi;
const HAS_URL_RE = /(?<=^|[^\w\-\u0080-\uffff])url\(/i;
// Vite 의 cssImageSetRE·imageCandidateRegex 와 같다. -webkit-image-set() 도 잡는다.
const IMAGE_SET_RE = /(?<=image-set\()((?:[\w-]{1,256}\([^)]*\)|[^)])*)(?=\))/gi;
const IMAGE_CANDIDATE_RE = /(?:^|\s|(?<=,))(?<url>[\w-]+\([^)]*\)|"[^"]*"|'[^']*'|[^,]\S*[^,])\s*(?:\s(?<descriptor>[\w.][^,]+))?(?:,|$)/g;
const NOT_PROCESSED_RE = /(?:gradient|element|cross-fade|image)\(/;
const IMPORT_RE = /@import(?![\w-])/gi;
const IMPORT_PARAMS_RE = /^\s*(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^'"()\s]*))\s*\)|"([^"]*)"|'([^']*)')/i;
// Vite 가 풀지 않고 그대로 두는 값: var() 같은 함수 호출
const FUNCTION_CALL_RE = /^[A-Z_][.\w-]*\(/i;
const DATA_RE = /^\s*data:/i;
const SCHEME_RE = /^[a-z][a-z\d+.-]*:/i;
// 따옴표 없는 url( 의 시작과, 그 앞에 오면 url 이 이름의 일부가 되는 글자
const BARE_URL_START_RE = /^url\([^\s'"]/i;
const IDENT_CHAR_RE = /[\w\-\u0080-\uffff]/;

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
		const why = await refusal(ref, file, folder, hashResolves);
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
	return refs;
}

// 거절하는 까닭을, 받아들이면 null 을 돌려준다.
async function refusal(ref: CssRef, file: string, folder: string, hashResolves: HashResolves): Promise<string | null> {
	const v = ref.value;
	if (v === null) return '@import 의 대상을 읽을 수 없다';
	if (v === '') return ref.kind === 'import' ? '빈 @import 다' : null;
	if (DATA_RE.test(v)) return null;
	if (ref.kind === 'url' && FUNCTION_CALL_RE.test(v)) return null;
	if (v.startsWith('#')) {
		if (ref.kind === 'import') return '# 이름은 부르지 않는다. 장면 폴더 안의 ./ 상대 경로를 쓴다';
		// SVG 조각(url(#grad))은 받는다. 패키지 imports 로 풀리면 파일을 부르는 것이다.
		return (await hashResolves(v, file)) ? '# 이름은 부르지 않는다. 장면 폴더 안의 ./ 상대 경로를 쓴다' : null;
	}
	if (v.includes('\\')) return '역슬래시(\\)가 든 주소는 쓰지 않는다';
	if (SCHEME_RE.test(v) || v.startsWith('//')) return '바깥 주소는 부르지 않는다';
	if (v.startsWith('/')) return '절대 경로는 부르지 않는다. 장면 폴더 안의 ./ 상대 경로를 쓴다';
	if (!v.startsWith('./') && !v.startsWith('../')) return '상대 경로는 ./ 나 ../ 로 시작한다';
	// Vite 는 url() 을 decodeURI 한 뒤 풀고, @import 는 그대로 푼다. 폴더 안인지는 두 꼴을 다 본다.
	const raw = pathPart(v);
	const used = ref.kind === 'url' ? decode(raw) : raw;
	for (const p of new Set([raw, used])) {
		const real = realFile(resolve(dirname(file), p));
		if (!isInside(folder, real)) return `장면 폴더 밖의 파일이다: ${real}`;
	}
	// 없는 파일은 Vite 가 다른 이름(확장자, index, package.json)으로 찾아 나설 수 있어 받지 않는다.
	const real = realFile(resolve(dirname(file), used));
	if (!isFile(real)) return `장면 폴더 안에 그런 파일이 없다: ${real}`;
	return null;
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

function pathPart(v: string): string {
	return v.split(/[?#]/, 1)[0]!;
}

function decode(p: string): string {
	try {
		return decodeURI(p);
	} catch {
		return p;
	}
}
